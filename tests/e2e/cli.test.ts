import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import { access, chmod, constants, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { runCli, runNode } from '../helpers/spawn.ts';
import { clearCiEnv } from '../helpers/ci-env.ts';
import { gitEnv, hookEnv, isolateGit, hasSshKeygen } from '../helpers/git-env.ts';
import { commitFileIn, createFixtureRepo } from '../helpers/fixture-repo.ts';
import { agentWarnConfigSource } from '../fixtures/configs.ts';
import { INDEX_URL } from '../helpers/index-url.ts';

// Ambient CI variables would change what the spawned CLI checks and add
// annotations to the output compared below.
clearCiEnv();

const execFileAsync = promisify(execFile);

const skipSsh = (await hasSshKeygen()) ? false : 'ssh-keygen is not installed';

/** Whether any entry exists at `path` (plain existence, any kind). */
async function entryExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether any directory at or above `startDir` contains a `package.json`.
 * Independent oracle for fixtures under the host's tmpdir: what lies above
 * them depends on the machine.
 */
async function hasPackageJsonAbove(startDir: string): Promise<boolean> {
  for (let dir = startDir; ; ) {
    if (await entryExists(join(dir, 'package.json'))) return true;
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

describe('CLI e2e', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-e2e-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  // ── happy paths ──

  it('exits 0 with --help', async () => {
    const result = await runCli(['--help']);
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /Usage: commit-sentinel/);
    assert.match(result.stdout, /--message/);
    assert.match(result.stdout, /--range/);
    assert.match(result.stdout, /--base/);
    assert.match(result.stdout, /--max-warnings/);
    assert.match(result.stdout, /--quiet/);
  });

  it('exits 1 for an invalid --max-warnings value', async () => {
    const result = await runCli(['--message', 'feat: add login', '--max-warnings', 'abc']);
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Option --max-warnings requires a non-negative integer, got: "abc"\./);
  });

  it('exits 2 with a threshold line when warnings exceed --max-warnings', async () => {
    const configPath = join(dir, 'agent-warn.config.ts');
    await writeFile(configPath, agentWarnConfigSource());

    const message = 'feat: add login\n\nCo-Authored-By: Claude <noreply@anthropic.com>';
    const result = await runCli(['--message', message, '--config', configPath, '--max-warnings', '0']);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Found 1 warning\(s\), exceeds --max-warnings limit of 0\./);
  });

  it('--quiet prints nothing for a valid message', async () => {
    const result = await runCli(['--message', 'feat: add login', '--quiet']);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  });

  it('--quiet with --json still prints the full report', async () => {
    const configPath = join(dir, 'agent-warn.config.ts');
    await writeFile(configPath, agentWarnConfigSource());

    const message = 'feat: add login\n\nCo-Authored-By: Claude <noreply@anthropic.com>';
    const result = await runCli(['--message', message, '--config', configPath, '--quiet', '--json']);
    assert.equal(result.exitCode, 0);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.valid, true);
    assert.equal(parsed.warningCount, 1);
  });

  it('exits 0 with --version', async () => {
    const result = await runCli(['--version']);
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /\d+\.\d+\.\d+/);
  });

  it('exits 0 for a valid message', async () => {
    const result = await runCli(['--message', 'chore: bootstrap project']);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stderr, '');
  });

  it('exits 0 for valid message with scope', async () => {
    const result = await runCli(['--message', 'feat(api): add endpoint']);
    assert.equal(result.exitCode, 0);
  });

  it('reads from stdin when --stdin is passed', async () => {
    const result = await runCli(['--stdin'], 'feat(ui): add button\n');
    assert.equal(result.exitCode, 0);
  });

  it('reads from a commit message file', async () => {
    const messageFile = join(dir, 'message.txt');
    await writeFile(messageFile, 'fix: handle edge case\n', 'utf8');
    const result = await runCli(['--file', messageFile]);
    assert.equal(result.exitCode, 0);
  });

  it('validates HEAD commit by default (no source flag)', async () => {
    const result = await runCli([]);
    // May pass or fail depending on HEAD commit format, but should not crash
    assert.ok(result.exitCode === 0 || result.exitCode === 2);
  });

  it('validates a specific commit with --commit', async () => {
    const result = await runCli(['--commit', 'HEAD']);
    assert.ok(result.exitCode === 0 || result.exitCode === 2);
    assert.ok(result.stdout.length > 0 || result.stderr.length > 0);
  });

  // ── output formats ──

  it('outputs JSON with --json for valid message', async () => {
    const result = await runCli(['--message', 'feat: add login', '--json']);
    assert.equal(result.exitCode, 0);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.valid, true);
    assert.ok(parsed.commit);
    assert.equal(parsed.commit.type, 'feat');
    assert.equal(parsed.commit.subject, 'add login');
  });

  it('outputs JSON with --json for invalid message', async () => {
    const result = await runCli(['--message', 'bad message', '--json']);
    assert.equal(result.exitCode, 2);
    // Structured output goes to stdout regardless of validation result (F12).
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.valid, false);
    assert.ok(parsed.errorCount > 0);
    assert.ok(parsed.results.length > 0);
  });

  it('outputs SARIF with --sarif for valid message', async () => {
    const result = await runCli(['--message', 'feat: add login', '--sarif']);
    assert.equal(result.exitCode, 0);
    const sarif = JSON.parse(result.stdout);
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].tool.driver.name, 'commit-sentinel');
    assert.equal(sarif.runs[0].results.length, 0);
  });

  it('outputs SARIF with --sarif for invalid message', async () => {
    const result = await runCli(['--message', 'bad message', '--sarif']);
    assert.equal(result.exitCode, 2);
    // Structured output goes to stdout regardless of validation result (F12).
    const sarif = JSON.parse(result.stdout);
    assert.equal(sarif.version, '2.1.0');
    assert.ok(sarif.runs[0].results.length > 0);
    assert.equal(sarif.runs[0].results[0].level, 'error');
  });

  // ── range validation ──

  it('validates a commit range with --range', async () => {
    const result = await runCli(['--range', 'HEAD~1..HEAD']);
    assert.ok(result.exitCode === 0 || result.exitCode === 2);
    assert.ok(result.stdout.length > 0 || result.stderr.length > 0);
  });

  it('validates commits with --base shorthand', async () => {
    const result = await runCli(['--base', 'HEAD~1']);
    assert.ok(result.exitCode === 0 || result.exitCode === 2);
    assert.ok(result.stdout.length > 0 || result.stderr.length > 0);
  });

  it('reports no commits for empty range', async () => {
    const result = await runCli(['--range', 'HEAD..HEAD']);
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /No commits found/);
  });

  it('validates range with --json output as array', async () => {
    const result = await runCli(['--range', 'HEAD~1..HEAD', '--json']);
    assert.ok(result.exitCode === 0 || result.exitCode === 2);
    const output = result.stdout || result.stderr;
    const parsed = JSON.parse(output);
    assert.ok(Array.isArray(parsed));
    assert.ok(parsed.length > 0);
    assert.equal(typeof parsed[0].valid, 'boolean');
  });

  it('validates range with --sarif output as single document', async () => {
    const result = await runCli(['--range', 'HEAD~1..HEAD', '--sarif']);
    assert.ok(result.exitCode === 0 || result.exitCode === 2);
    const output = result.stdout || result.stderr;
    const sarif = JSON.parse(output);
    assert.equal(sarif.version, '2.1.0');
  });

  it('exits 2 for a range when the config rejects every commit', async () => {
    const configPath = join(dir, 'reject-range.config.ts');
    await writeFile(configPath, `
      export default {
        extends: 'strict',
        rules: {
          'type-enum': ['error', { allowed: ['zzz'] }],
        },
      };
    `);

    const result = await runCli(['--range', 'HEAD~1..HEAD', '--config', configPath]);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.length > 0);
  });

  // ── config ──

  it('uses custom config with --config', async () => {
    const configContent = `
      export default {
        extends: 'conventional',
        rules: {
          'type-enum': ['error', { allowed: ['feat', 'fix', 'docs', 'refactor'] }],
        },
      };
    `;
    const configPath = join(dir, 'custom.config.ts');
    await writeFile(configPath, configContent);

    // 'docs' is allowed by this config, not by default strict preset
    const result = await runCli(['--message', 'docs: update readme', '--config', configPath]);
    assert.equal(result.exitCode, 0);
  });

  it('rejects type not in custom config', async () => {
    const configContent = `
      export default {
        extends: 'strict',
        rules: {
          'type-enum': ['error', { allowed: ['feat'] }],
        },
      };
    `;
    const configPath = join(dir, 'strict.config.ts');
    await writeFile(configPath, configContent);

    const result = await runCli(['--message', 'fix: something', '--config', configPath]);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /Unsupported commit type "fix"/);
  });

  // ── custom rules (plugins) ──

  const pluginConfigContent = `
    import { defineRule } from '${INDEX_URL}';

    const noWipRule = defineRule({
      meta: {
        name: 'no-wip',
        description: 'Subject must not start with WIP',
        category: 'content',
        requiresGit: false,
        defaultSeverity: 'error',
      },
      validate({ commit }) {
        if (commit.subject?.toUpperCase().startsWith('WIP')) {
          return [{ message: 'WIP commits are not allowed.', suggestion: 'Remove the WIP prefix.' }];
        }
        return [];
      },
    });

    export default {
      extends: 'strict',
      plugins: [noWipRule],
    };
  `;

  it('runs a defineRule() plugin from config and exits 2 on violation', async () => {
    const configPath = join(dir, 'plugin.config.ts');
    await writeFile(configPath, pluginConfigContent);

    const result = await runCli(['--message', 'feat: WIP do not merge', '--config', configPath]);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /no-wip/);
    assert.match(result.stderr, /WIP commits are not allowed/);
  });

  it('exits 0 when the plugin rule passes', async () => {
    const configPath = join(dir, 'plugin.config.ts');
    await writeFile(configPath, pluginConfigContent);

    const result = await runCli(['--message', 'feat: add login', '--config', configPath]);
    assert.equal(result.exitCode, 0);
  });

  it('exits 1 for an unknown rule name in config', async () => {
    const configPath = join(dir, 'unknown-rule.config.ts');
    await writeFile(configPath, `
      export default {
        extends: 'strict',
        rules: {
          'no-such-rule': 'error',
        },
      };
    `);

    const result = await runCli(['--message', 'feat: add login', '--config', configPath]);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /Unknown rule "no-such-rule"/);
  });

  // ── config option validation ──

  it('exits 1 for invalid rule options in config', async () => {
    const configPath = join(dir, 'bad-options.config.ts');
    await writeFile(configPath, `
      export default {
        extends: 'strict',
        rules: {
          'header-max-length': ['error', { max: 'big' }],
        },
      };
    `);

    const result = await runCli(['--message', 'feat: add login', '--config', configPath]);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /Invalid options for rule "header-max-length"/);
  });

  it('exits 1 for invalid subject-case option in config', async () => {
    const configPath = join(dir, 'bad-case.config.ts');
    await writeFile(configPath, `
      export default {
        extends: 'strict',
        rules: {
          'subject-case': ['warn', { case: 'camelCase' }],
        },
      };
    `);

    const result = await runCli(['--message', 'feat: add login', '--config', configPath]);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /Invalid options for rule "subject-case"/);
  });

  it('exits 1 for invalid agent-attribution allow option in config', async () => {
    const configPath = join(dir, 'bad-agent.config.ts');
    await writeFile(configPath, `
      export default {
        extends: 'strict',
        rules: {
          'agent-attribution': ['error', { allow: ['cluade'] }],
        },
      };
    `);

    const result = await runCli(['--message', 'feat: add login', '--config', configPath]);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /Invalid options for rule "agent-attribution"/);
    assert.match(result.stderr, /Unknown agent ID/);
  });

  it('exits 1 for a typo\'d severity in config', async () => {
    const configPath = join(dir, 'bad-severity.config.ts');
    await writeFile(configPath, `
      export default {
        extends: 'strict',
        rules: {
          'header-max-length': ['oops', { max: 100 }],
        },
      };
    `);

    const result = await runCli(['--message', 'feat: add login', '--config', configPath]);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /Unknown severity "oops" for rule/);
  });

  it('config validation error outputs plain text even with --json', async () => {
    const configPath = join(dir, 'bad-json.config.ts');
    await writeFile(configPath, `
      export default {
        extends: 'strict',
        rules: {
          'header-max-length': ['error', { max: -1 }],
        },
      };
    `);

    const result = await runCli(['--message', 'feat: add login', '--config', configPath, '--json']);
    assert.equal(result.exitCode, 1);
    // Config errors bypass the formatter — stderr is plain text, not JSON
    assert.match(result.stderr, /Invalid options for rule/);
    assert.throws(() => JSON.parse(result.stderr), 'stderr should not be valid JSON');
  });

  // ── negative / error paths ──

  it('exits 2 for invalid format (no colon)', async () => {
    const result = await runCli(['--message', 'fix bug']);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /must match/);
  });

  it('exits 2 for unsupported type', async () => {
    const result = await runCli(['--message', 'yolo: move files']);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /Unsupported commit type "yolo"/);
  });

  it('exits 2 for empty message', async () => {
    const result = await runCli(['--message', '']);
    assert.equal(result.exitCode, 2);
  });

  it('exits 1 for non-existent file', async () => {
    const result = await runCli(['--file', join(dir, 'ghost.txt')]);
    assert.equal(result.exitCode, 1);
    assert.ok(result.stderr.length > 0);
  });

  it('exits 1 for non-existent config file', async () => {
    const result = await runCli(['--message', 'feat: ok', '--config', join(dir, 'nope.ts')]);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /Config file not found|Failed to load/);
  });

  it('exits 1 for unknown flag', async () => {
    const result = await runCli(['--nope']);
    assert.equal(result.exitCode, 1);
  });

  it('exits 1 when multiple sources given', async () => {
    const result = await runCli(['--message', 'feat: x', '--stdin']);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /Choose only one/);
  });

  it('exits 1 when --json and --sarif combined', async () => {
    const result = await runCli(['--message', 'feat: x', '--json', '--sarif']);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /Cannot use both/);
  });

  it('exits 1 for invalid git range', async () => {
    const result = await runCli(['--range', 'nonexistent-branch..HEAD']);
    assert.equal(result.exitCode, 1);
    assert.ok(result.stderr.length > 0);
  });

  it('exits 1 for invalid commit ref', async () => {
    const result = await runCli(['--commit', 'nonexistent-ref-abc123']);
    assert.equal(result.exitCode, 1);
    assert.ok(result.stderr.length > 0);
  });

  it('handles message with only whitespace', async () => {
    const result = await runCli(['--message', '   ']);
    assert.equal(result.exitCode, 2);
  });

  it('handles file with CRLF line endings', async () => {
    const messageFile = join(dir, 'crlf.txt');
    await writeFile(messageFile, 'feat: crlf test\r\n\r\nbody\r\n', 'utf8');
    const result = await runCli(['--file', messageFile]);
    assert.equal(result.exitCode, 0);
  });

  it('handles commit message with unicode', async () => {
    const result = await runCli(['--message', 'feat: ajouter la connexion 🚀']);
    assert.equal(result.exitCode, 0);
  });
});

describe('CLI e2e range with merge commits', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-e2e-merge-'));

    const git = (args: string[]) => execFileAsync('git', args, { cwd: dir, env: gitEnv });
    const commit = (message: string) =>
      git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '--allow-empty', '-m', message]);

    // main: A -- C -- M (merge of side)
    // side:     \-- B --/
    await git(['init', '-q', '-b', 'main']);
    await commit('feat: first feature');
    await git(['checkout', '-q', '-b', 'side']);
    await commit('feat: side feature');
    await git(['checkout', '-q', 'main']);
    await commit('feat: second feature');
    await git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
      'merge', '--no-edit', 'side']);
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('skips merge commits when validating a range', async () => {
    const result = await runCli(['--range', 'HEAD~2..HEAD']);
    // The merge commit message ("Merge branch 'side'") would fail validation,
    // so exit 0 proves it was excluded from the range.
    assert.equal(result.exitCode, 0);
    assert.equal((result.stdout.match(/Valid commit message/g) ?? []).length, 2);
    assert.match(result.stdout, /feat: side feature/);
    assert.match(result.stdout, /feat: second feature/);
    assert.ok(!result.stdout.includes('Merge branch'));
  });
});

describe('CLI e2e git-generated commits (issue #24 acceptance)', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-e2e-revert-'));
    await execFileAsync('git', ['init', '-q', '-b', 'main'], { cwd: dir, env: gitEnv });
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  const gitRevertHead = () =>
    execFileAsync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'revert', '--no-edit', 'HEAD'],
      { cwd: dir, env: gitEnv },
    );

  for (const preset of ['strict', 'conventional', 'angular', 'hardened']) {
    it(`accepts a real git revert on --commit HEAD with the ${preset} preset`, async () => {
      await commitFileIn(dir, 'a.txt', 'one\n', 'feat(core): add file\n\nAdd the fixture file.');
      await gitRevertHead();
      const configPath = join(dir, `${preset}.config.ts`);
      await writeFile(configPath, `export default { extends: '${preset}' };`);

      const result = await runCli(['--commit', 'HEAD', '--config', configPath]);
      assert.equal(result.exitCode, 0);
      assert.equal(result.stderr, '');
      assert.match(result.stdout, /Ignored revert commit message: Revert "feat\(core\): add file"/);
    });
  }

  it('accepts a real merge commit on the default --commit HEAD path', async () => {
    const git = (args: string[]) => execFileAsync('git', args, { cwd: dir, env: gitEnv });
    const commit = (message: string) =>
      git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '--allow-empty', '-m', message]);

    await commit('feat: first feature');
    await git(['checkout', '-q', '-b', 'side']);
    await commit('feat: side feature');
    await git(['checkout', '-q', 'main']);
    await commit('feat: second feature');
    await git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
      'merge', '--no-edit', 'side']);

    // Single-commit validation of the merge commit itself (the gap range
    // mode never had, thanks to --no-merges).
    const result = await runCli([]);
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /Ignored merge commit message: Merge branch 'side'/);
  });

  it('strips template comments from a COMMIT_EDITMSG file', async () => {
    await commitFileIn(dir, 'a.txt', 'one\n', 'chore: bootstrap');
    const editMsg = join(dir, '.git', 'COMMIT_EDITMSG');
    await writeFile(
      editMsg,
      'feat: add login\n\n' +
        '# Please enter the commit message for your changes. Lines starting\n' +
        "# with '#' will be ignored, and an empty message aborts the commit.\n" +
        '#\n' +
        '# On branch main\n' +
        '# Changes to be committed:\n' +
        '#\tmodified:   a.txt\n' +
        '#\n',
      'utf8',
    );

    const result = await runCli(['--file', editMsg, '--json']);
    assert.equal(result.exitCode, 0);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.valid, true);
    assert.equal(parsed.commit.body, null);
  });

  it('strips everything below the scissors line from stdin', async () => {
    const scissors = '# ------------------------ >8 ------------------------';
    const message =
      'feat: add login\n\n' +
      `${scissors}\n` +
      '# Do not modify or remove the line above.\n' +
      'diff --git a/a.txt b/a.txt\n' +
      '+bad message that is not a comment\n';

    const result = await runCli(['--stdin', '--json'], message);
    assert.equal(result.exitCode, 0);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.valid, true);
    assert.equal(parsed.commit.body, null);
  });
});

describe('CLI e2e symlinked entry (npm bin shims)', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-e2e-symlink-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const makeBinShim = () =>
    symlink(resolve(import.meta.dirname, '..', '..', 'src', 'bin.ts'), join(dir, 'commit-sentinel'));

  it('prints the version when invoked through a symlinked bin path', async () => {
    await makeBinShim();
    const result = await runNode(join(dir, 'commit-sentinel'), ['--version']);
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /\d+\.\d+\.\d+/);
  });

  it('exits 2 with output for an invalid message when invoked through a symlinked bin path', async () => {
    await makeBinShim();
    const result = await runNode(join(dir, 'commit-sentinel'), ['--message', 'bad message']);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /bad message/);
  });

  it('stays silent when imported as a library, not run as a script', async () => {
    const driver = join(dir, 'driver.mjs');
    await writeFile(
      driver,
      `const mod = await import('${pathToFileURL(resolve(import.meta.dirname, '..', '..', 'index.ts')).href}');\n` +
        `console.log('imported', typeof mod.parseCommit);\n`,
    );
    const result = await runNode(driver, []);
    assert.equal(result.exitCode, 0);
    assert.match(result.stdout, /imported function/);
  });
});

describe('CLI e2e max-commits range rule', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-e2e-maxcommits-', [
      'chore: first',
      'chore: second',
      'chore: third',
      'chore: fourth',
    ]);
    await writeFile(
      join(dir, 'max.config.ts'),
      `export default { extends: 'strict', rules: { 'max-commits': ['error', { max: 2 }] } };`,
    );
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('fails a range containing more commits than the maximum', async () => {
    const result = await runCli(['--range', 'HEAD~3..HEAD', '--config', 'max.config.ts']);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Invalid commit range: HEAD~3\.\.HEAD/);
    assert.match(result.stderr, /\[max-commits\]/);
  });

  it('appends the synthetic range report to the JSON output', async () => {
    const result = await runCli([
      '--range', 'HEAD~3..HEAD', '--json', '--config', 'max.config.ts',
    ]);
    assert.equal(result.exitCode, 2);
    const reports = JSON.parse(result.stdout);
    assert.ok(Array.isArray(reports));
    assert.equal(reports.length, 4);
    assert.equal(reports[3].range, 'HEAD~3..HEAD');
    assert.equal(reports[3].valid, false);
    assert.equal(reports[3].results[0].ruleName, 'max-commits');
  });

  it('exits 1 for an empty --base value (unset CI variable scenario)', async () => {
    const result = await runCli(['--base', '', '--config', 'max.config.ts']);
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Option --base requires a non-empty value\./);
  });
});

describe('CLI e2e identity rules', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-e2e-identity-', ['chore: bootstrap fixture']);
    // Author name `root`, a committer email outside the company domain and a
    // malformed Co-authored-by line. The environment variables take
    // precedence over the `-c` identity of the fixture helpers.
    await execFileAsync(
      'git',
      ['commit', '--allow-empty', '-m', 'feat: bad identity\n\nCo-authored-by: Jane Doe'],
      {
        cwd: dir,
        env: {
          ...gitEnv,
          GIT_AUTHOR_NAME: 'root',
          GIT_AUTHOR_EMAIL: 'ada@company.com',
          GIT_COMMITTER_NAME: 'Ada Lovelace',
          GIT_COMMITTER_EMAIL: 'root@example.com',
        },
      },
    );
    await writeFile(
      join(dir, 'identity.config.ts'),
      `export default {
        extends: 'strict',
        rules: {
          'author-name': ['error', { pattern: '^\\\\S+ \\\\S+$' }],
          'committer-email': ['error', { pattern: '@company\\\\.com$' }],
          'co-authored-by': 'error',
        },
      };\n`,
    );
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('--commit HEAD exits 2 and names all three rules', async () => {
    const result = await runCli(['--commit', 'HEAD', '--config', 'identity.config.ts']);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /\[author-name\]/);
    assert.match(result.stderr, /\[committer-email\]/);
    assert.match(result.stderr, /\[co-authored-by\]/);
  });

  it('--range exits 2 and names all three rules', async () => {
    const result = await runCli(['--range', 'HEAD~1..HEAD', '--config', 'identity.config.ts']);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /\[author-name\]/);
    assert.match(result.stderr, /\[committer-email\]/);
    assert.match(result.stderr, /\[co-authored-by\]/);
  });

  it('a correct commit exits 0', async () => {
    await execFileAsync(
      'git',
      [
        'commit', '--allow-empty', '-m',
        'feat: good identity\n\nCo-authored-by: Jane Doe <jane@example.com>',
      ],
      {
        cwd: dir,
        env: {
          ...gitEnv,
          GIT_AUTHOR_NAME: 'Ada Lovelace',
          GIT_AUTHOR_EMAIL: 'ada@company.com',
          GIT_COMMITTER_NAME: 'Bob Builder',
          GIT_COMMITTER_EMAIL: 'bob@company.com',
        },
      },
    );
    const result = await runCli(['--commit', 'HEAD', '--config', 'identity.config.ts']);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stderr, '');
  });

  it('--message skips the git rules with the notice and still checks co-authored-by', async () => {
    const result = await runCli([
      '--message', 'feat: bad identity\n\nCo-authored-by: Jane Doe',
      '--config', 'identity.config.ts',
    ]);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, '');
    assert.match(
      result.stderr,
      /Skipped git-metadata rules \(not available\): author-name, committer-email/,
    );
    assert.match(result.stderr, /\[co-authored-by\]/);
    assert.match(result.stderr, /Co-authored-by "Jane Doe" must have the form "Name <email>"/);
  });
});

describe('CLI e2e message-pattern rule', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-e2e-msgpattern-', ['chore: seed']);
    await writeFile(
      join(dir, 'commit-sentinel.config.ts'),
      `export default {
        rules: {
          'format': 'off',
          'message-pattern': ['error', { pattern: '^[A-Z]+-\\\\d+ .+\\\\n\\\\n.+\\\\n\\\\nRefs #\\\\d+$' }],
        },
      };\n`,
    );
    const messageFile = join(dir, 'message.txt');
    await writeFile(
      messageFile,
      'ABC-1 Add x\n\n# Why?\n\nbecause  \n\n\n\nRefs #1\n# Please enter the commit message\n',
    );
    await execFileAsync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '--allow-empty', '--cleanup=strip', '-F', messageFile],
      { cwd: dir, env: gitEnv },
    );
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('--file, --commit HEAD and --range HEAD~1..HEAD all exit 0', async () => {
    for (const args of [
      ['--file', join(dir, 'message.txt')],
      ['--commit', 'HEAD'],
      ['--range', 'HEAD~1..HEAD'],
    ]) {
      const result = await runCli(args);
      assert.equal(result.exitCode, 0, `${args.join(' ')}: ${result.stderr}`);
    }
  });

  it('exits 2 for a commit that does not match the pattern', async () => {
    await execFileAsync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '--allow-empty', '-m', 'feat: add y'],
      { cwd: dir, env: gitEnv },
    );
    const result = await runCli(['--commit', 'HEAD']);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /\[message-pattern\]/);
  });
});

describe('CLI e2e --preset', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-e2e-preset-', ['feat: add login']);
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('uses hardened in a config-less repository', async () => {
    const result = await runCli(['--preset', 'hardened', '--message', 'feat: add login']);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /scope-required/);
  });
});

describe('CLI e2e monorepo config walking', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-e2e-walk-', ['chore: seed']);
    await writeFile(
      join(dir, 'commit-sentinel.config.ts'),
      `export default { extends: 'strict', rules: { 'subject-max-length': ['error', { max: 5 }] } };`,
    );
    await mkdir(join(dir, 'packages', 'app'), { recursive: true });
    process.chdir(join(dir, 'packages', 'app'));
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    // Guard: beforeEach may throw before `dir` is assigned.
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('finds the repo-root config from a nested package directory without --config', async () => {
    const result = await runCli(['--message', 'feat: this subject is longer than five chars']);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /\[subject-max-length\]/);
  });

  it('passes a short subject against the walked-up config', async () => {
    const result = await runCli(['--message', 'feat: ok']);
    assert.equal(result.exitCode, 0);
  });
});

describe('CLI e2e monorepo config in the root package.json field', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-e2e-pkgfield-', ['chore: seed']);
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        'commit-sentinel': {
          extends: 'strict',
          rules: { 'subject-max-length': ['error', { max: 5 }] },
        },
      }),
    );
    const app = join(dir, 'packages', 'app');
    await mkdir(app, { recursive: true });
    // The package's own package.json has no field — it must not stop the walk.
    await writeFile(join(app, 'package.json'), '{}');
    process.chdir(app);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    // Guard: beforeEach may throw before `dir` is assigned.
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('applies the root package.json field from a nested package directory', async () => {
    const result = await runCli(['--message', 'feat: this subject is longer than five chars']);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /\[subject-max-length\]/);
  });

  it('passes a short subject against the root config', async () => {
    const result = await runCli(['--message', 'feat: ok']);
    assert.equal(result.exitCode, 0);
  });
});

describe('CLI e2e .js config in a CommonJS project', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-e2e-cjsconfig-', ['chore: seed']);
    await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'commonjs' }));
    await writeFile(
      join(dir, 'commit-sentinel.config.js'),
      `module.exports = { extends: 'strict', rules: { 'subject-max-length': ['error', { max: 5 }] } };\n`,
    );
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    // Guard: beforeEach may throw before `dir` is assigned.
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('applies the commit-sentinel.config.js', async () => {
    const result = await runCli(['--message', 'feat: this subject is longer than five chars']);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /\[subject-max-length\]/);
  });

  it('passes a short subject against the .js config', async () => {
    const result = await runCli(['--message', 'feat: ok']);
    assert.equal(result.exitCode, 0);
  });
});

describe('CLI e2e signed rule with a real SSH signature', { skip: skipSsh }, () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-e2e-signed-'));
    const git = (args: string[]) => execFileAsync('git', args, { cwd: dir, env: gitEnv });
    await git(['init', '-q', '-b', 'main']);
    const key = join(dir, 'key');
    await execFileAsync(
      'ssh-keygen',
      ['-q', '-t', 'ed25519', '-N', '', '-f', key, '-C', 'test@example.com'],
      { cwd: dir, env: gitEnv },
    );
    await git([
      '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
      'commit', '--allow-empty', '-m', 'chore: root',
    ]);
    // Signed, but no gpg.ssh.allowedSignersFile anywhere: the signature
    // cannot be checked where the CLI runs.
    await git([
      '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
      '-c', 'gpg.format=ssh', '-c', `user.signingkey=${key}`,
      'commit', '--allow-empty', '-S', '-m', 'feat: signed commit',
    ]);
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('exits 0 with signed at error when the signature cannot be checked', async () => {
    const configPath = join(dir, 'present.config.ts');
    await writeFile(configPath, `export default { extends: 'strict', rules: { 'signed': 'error' } };`);
    const result = await runCli(['--commit', 'HEAD', '--config', configPath], undefined, gitEnv);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stderr, '');
  });

  it('exits 2 with require valid and the unchecked message', async () => {
    const configPath = join(dir, 'valid.config.ts');
    await writeFile(
      configPath,
      `export default { extends: 'strict', rules: { 'signed': ['error', { require: 'valid' }] } };`,
    );
    const result = await runCli(['--commit', 'HEAD', '--config', configPath], undefined, gitEnv);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /\[signed\]/);
    assert.match(result.stderr, /could not be checked/);
  });
});

describe('CLI e2e init', () => {
  let dir: string;
  let previousCwd: string;
  let cwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-e2e-init-'));
    // The spawn helpers take no cwd, so the child inherits this directory.
    process.chdir(dir);
    cwd = process.cwd();
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  for (const [name, packageJson] of [
    ['commonjs', { type: 'commonjs' }],
    ['module', { type: 'module' }],
    ['absent', {}],
  ] as const) {
    it(`creates a config Node loads without warnings (package.json type ${name})`, async () => {
      await writeFile(join(cwd, 'package.json'), JSON.stringify(packageJson));
      // The own .git stops the config walk at this directory.
      await mkdir(join(cwd, '.git'));

      const init = await runCli(['init']);
      assert.equal(init.exitCode, 0);
      assert.equal(init.stderr, '');

      const result = await runCli(['--message', 'feat: add login']);
      assert.equal(result.exitCode, 0);
      assert.equal(result.stderr, '');
    });
  }

  it('creates a config Node loads without warnings (no package.json)', async (t) => {
    if (await hasPackageJsonAbove(cwd)) {
      t.skip('host has a package.json above tmpdir; the written form would depend on it');
      return;
    }
    await mkdir(join(cwd, '.git'));

    const init = await runCli(['init']);
    assert.equal(init.exitCode, 0);
    assert.equal(init.stderr, '');

    const result = await runCli(['--message', 'feat: add login']);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stderr, '');
  });
});

describe('CLI e2e commit-msg hook', () => {
  let dir: string;
  let previousCwd: string;
  let restoreGit: () => void;

  const git = (args: string[], options: { cwd?: string; env?: Record<string, string> } = {}) =>
    execFileAsync('git', args, { cwd: options.cwd ?? dir, env: options.env ?? hookEnv });

  const commit = (
    message: string,
    args: string[] = [],
    options: { cwd?: string; env?: Record<string, string> } = {},
  ) =>
    git(
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '--allow-empty', ...args, '-m', message],
      options,
    );

  const head = async () => (await git(['rev-parse', 'HEAD'])).stdout.trim();

  /** The absolute path of an executable on the current PATH. */
  const findExecutable = async (name: string): Promise<string> => {
    for (const binDir of (process.env.PATH ?? '').split(delimiter)) {
      const candidate = join(binDir, name);
      try {
        await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        // Not in this directory — keep looking.
      }
    }
    throw new Error(`${name} not found on PATH`);
  };

  /**
   * An executable `sh` script that writes `message` in front of what git put
   * in the commit message file, plus the environment to pass to the commit
   * only — so the commit goes through the editor flow and the hook sees git's
   * own template below the message.
   */
  const prependEditor = async (message: string): Promise<Record<string, string>> => {
    const text = join(dir, 'editor-message.txt');
    const script = join(dir, 'editor.sh');
    await writeFile(text, message);
    await writeFile(
      script,
      '#!/bin/sh\ncat "$COMMIT_MSG_TEXT" "$1" > "${1}.tmp"\nmv "${1}.tmp" "$1"\n',
    );
    await chmod(script, 0o755);
    return { GIT_EDITOR: script, COMMIT_MSG_TEXT: text };
  };

  /** Commit through the editor (no `-m`), with a staged change for the diff. */
  const commitViaEditor = async (args: string[], editorEnv: Record<string, string>) => {
    await writeFile(join(dir, 'a.txt'), `change ${args.join(' ')}\n`);
    await git(['add', 'a.txt']);
    return git(
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', ...args],
      { env: { ...hookEnv, ...editorEnv } },
    );
  };

  beforeEach(async () => {
    previousCwd = process.cwd();
    // The CLI is spawned as a child and inherits process.env: isolate it
    // before the first git command — no ambient repository variables, no
    // user git configuration.
    restoreGit = isolateGit();
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-e2e-cmsg-'));
    await git(['init', '-q', '-b', 'main']);
    // A local install the hook can find: a small executable script that runs
    // src/bin.ts with the current node.
    const binDir = join(dir, 'node_modules', '.bin');
    await mkdir(binDir, { recursive: true });
    const tool = join(binDir, 'commit-sentinel');
    await writeFile(
      tool,
      `#!/bin/sh\nexec "${process.execPath}" "${resolve(import.meta.dirname, '..', '..', 'src', 'bin.ts')}" "$@"\n`,
    );
    await chmod(tool, 0o755);
    process.chdir(dir);
    const installed = await runCli(['hooks', 'install']);
    assert.equal(installed.exitCode, 0, installed.stderr);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    restoreGit();
    await rm(dir, { recursive: true, force: true });
  });

  it('lets a good message commit', async () => {
    await commit('feat: add login');
    assert.equal((await git(['log', '-1', '--format=%s'])).stdout.trim(), 'feat: add login');
  });

  it('blocks a bad message', async () => {
    await commit('chore: root');
    const before = await head();
    await assert.rejects(
      () => commit('bad message'),
      (err: Error & { stderr?: string }) => {
        assert.match(err.stderr ?? '', /\[format\]/);
        return true;
      },
    );
    assert.equal(await head(), before);
  });

  it('lets a bad message through with --no-verify', async () => {
    await commit('chore: root');
    const before = await head();
    await commit('bad message', ['--no-verify']);
    assert.notEqual(await head(), before);
  });

  it('blocks a bad message from a subdirectory', async () => {
    await commit('chore: root');
    const before = await head();
    const sub = join(dir, 'sub');
    await mkdir(sub);
    await assert.rejects(() => commit('bad message', [], { cwd: sub }));
    assert.equal(await head(), before);
  });

  it('lets a bad message through with a warning when node is not on PATH', async () => {
    await commit('chore: root');
    const before = await head();
    // A PATH with git and sh but no node: the hook warns and lets the commit
    // through, because a missing tool never blocks a commit.
    const binDir = join(dir, 'no-node-bin');
    await mkdir(binDir);
    for (const name of ['git', 'sh']) {
      await symlink(await findExecutable(name), join(binDir, name));
    }
    const { stderr } = await execFileAsync(
      await findExecutable('git'),
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '--allow-empty', '-m', 'bad message'],
      { cwd: dir, env: { ...hookEnv, PATH: binDir } },
    );
    assert.match(
      stderr,
      /commit-sentinel: node or commit-sentinel not found, commit message not checked\./,
    );
    assert.notEqual(await head(), before);
  });

  it('lets a bad message through after hooks uninstall', async () => {
    await commit('chore: root');
    const removed = await runCli(['hooks', 'uninstall']);
    assert.equal(removed.exitCode, 0);
    const before = await head();
    await commit('bad message');
    assert.notEqual(await head(), before);
  });

  it('validates the message without git\'s own comments when committing with -v', async () => {
    // No `extends`: the strict preset applies, plus the rule under test.
    await writeFile(
      join(dir, 'commit-sentinel.config.ts'),
      `export default { rules: { 'signed-off-by': 'error' } };`,
    );
    const editorEnv = await prependEditor(
      'feat: add x\n\n# Why?\nbecause\n\nSigned-off-by: Test <test@example.com>\n',
    );
    for (const args of [[], ['-v'], ['-vv'], ['--cleanup=scissors', '-v']]) {
      await commitViaEditor(args, editorEnv);
      const stored = (await git(['log', '-1', '--format=%B'])).stdout;
      // git keeps the user's own # lines only in cleanup=scissors mode.
      assert.equal(
        stored.includes('# Why?'),
        args[0] === '--cleanup=scissors',
        `stored message for arguments [${args.join(' ')}]:\n${stored}`,
      );
    }
  });

  it('blocks a body-less message committed with -v', async () => {
    // Before the config is written, so the root commit passes the strict
    // fallback that applies when no config exists.
    await commit('chore: root');
    await writeFile(
      join(dir, 'commit-sentinel.config.ts'),
      `export default { rules: { 'body-required': 'error' } };`,
    );
    const before = await head();
    const editorEnv = await prependEditor('feat: add x\n');
    await assert.rejects(
      () => commitViaEditor(['-v'], editorEnv),
      (err: Error & { stderr?: string }) => {
        assert.match(err.stderr ?? '', /\[body-required\]/);
        return true;
      },
    );
    assert.equal(await head(), before);
  });
});

describe('CLI e2e --pr-body', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-e2e-prbody-'));
    // An empty .git directory stops the config lookup here, and any git
    // command would fail — --pr-body must never run one.
    await mkdir(join(dir, '.git'));
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  /**
   * A 60,000-character CRLF description starting with a dash (a Markdown
   * list), so it can only be passed with `--pr-body=<text>`.
   */
  const longDescription = (withCredit: boolean): string => {
    const head = '- item\r\n';
    const tail = withCredit
      ? '\r\n_Generated by [Claude Code](https://claude.ai/code/x)_\r\n'
      : '\r\n';
    return head + 'x'.repeat(60000 - head.length - tail.length) + tail;
  };

  it('exits 2 for a long CRLF description with a credit', async () => {
    const body = longDescription(true);
    assert.equal(body.length, 60000);
    const result = await runCli([`--pr-body=${body}`, '--preset', 'hardened']);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /\[agent-attribution\]/);
  });

  it('exits 0 for the same description without a credit', async () => {
    const body = longDescription(false);
    assert.equal(body.length, 60000);
    const result = await runCli([`--pr-body=${body}`, '--preset', 'hardened']);
    assert.equal(result.exitCode, 0);
  });

  it('exits 1 when the value is a separate argument starting with a dash', async () => {
    // Node rejects the ambiguous value; the exact text is Node's own.
    const result = await runCli(['--pr-body', '- item', '--preset', 'hardened']);
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /--pr-body/);
  });
});
