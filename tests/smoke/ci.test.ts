import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { run } from '../../src/cli.ts';
import { agentWarnConfigSource } from '../fixtures/configs.ts';
import { CI_VARS, clearCiEnv } from '../helpers/ci-env.ts';
import { createFixtureRepo } from '../helpers/fixture-repo.ts';
import { gitEnv } from '../helpers/git-env.ts';

// Start from an environment without CI variables; each test adds exactly the
// ones it needs, so a GitLab test never sees GitHub's variables on a GitHub
// runner.
clearCiEnv();

const execFileAsync = promisify(execFile);

/**
 * Run `fn` with exactly these CI variables set — every other CI variable is
 * deleted first — and restore `process.env` afterwards.
 */
async function withCiEnv(vars: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  const saved = new Map<string, string | undefined>();
  for (const name of CI_VARS) {
    saved.set(name, process.env[name]);
    delete process.env[name];
  }
  Object.assign(process.env, vars);
  try {
    await fn();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

describe('CLI run() CI pull request detection', () => {
  let dir: string;
  let previousCwd: string;
  let baseSha: string;

  const git = (args: string[]) => execFileAsync('git', args, { cwd: dir, env: gitEnv });

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-ci-', [
      'chore: bootstrap fixture',
      'feat: base work',
      'feat: pr one',
      'bad message',
      'feat: pr three',
    ]);
    // The ref the detection names: origin/main at the second commit, so the
    // range origin/main..HEAD holds the three pull request commits, with one
    // bad commit in the middle.
    baseSha = (await git(['rev-parse', 'HEAD~3'])).stdout.trim();
    await git(['update-ref', 'refs/remotes/origin/main', baseSha]);
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('checks the pull request commits on GitHub Actions', async () => {
    await withCiEnv({ GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' }, async () => {
      const result = await run([]);
      assert.equal(result.exitCode, 2);
      assert.equal(result.stdout, '');
      assert.ok(
        result.stderr.startsWith(
          'ℹ GitHub Actions: checking the commits of the pull request (origin/main..HEAD).\n',
        ),
      );
      assert.match(result.stderr, /feat: pr one/);
      assert.match(result.stderr, /bad message/);
      assert.match(result.stderr, /feat: pr three/);
      assert.doesNotMatch(result.stderr, /feat: base work/);
    });
  });

  it('checks the merge request commits on GitLab CI, without annotations', async () => {
    await withCiEnv(
      { GITLAB_CI: 'true', CI_MERGE_REQUEST_DIFF_BASE_SHA: baseSha },
      async () => {
        const result = await run([]);
        assert.equal(result.exitCode, 2);
        assert.ok(
          result.stderr.startsWith(
            `ℹ GitLab CI: checking the commits of the merge request (${baseSha}..HEAD).\n`,
          ),
        );
        assert.match(result.stderr, /feat: pr one/);
        assert.match(result.stderr, /bad message/);
        assert.doesNotMatch(result.stderr, /::error/);
      },
    );
  });

  it('prefers the target branch sha over the diff base sha on GitLab CI', async () => {
    const firstSha = (await git(['rev-parse', 'HEAD~4'])).stdout.trim();
    await withCiEnv(
      {
        GITLAB_CI: 'true',
        CI_MERGE_REQUEST_TARGET_BRANCH_SHA: baseSha,
        CI_MERGE_REQUEST_DIFF_BASE_SHA: firstSha,
      },
      async () => {
        const result = await run([]);
        // A fast-forward merge request: HEAD is not a merge commit, so the
        // base must come from the shas — HEAD^1 would check only the last
        // commit, and the bad commit in the middle would pass unnoticed.
        assert.equal(result.exitCode, 2);
        assert.ok(
          result.stderr.startsWith(
            `ℹ GitLab CI: checking the commits of the merge request (${baseSha}..HEAD).\n`,
          ),
        );
        assert.match(result.stderr, /feat: pr one/);
        assert.match(result.stderr, /bad message/);
        assert.match(result.stderr, /feat: pr three/);
        // The target sha wins: the diff base sha would also reach the base work.
        assert.doesNotMatch(result.stderr, /feat: base work/);
      },
    );
  });

  for (const [name, vars] of [
    ['GitHub job that is not a pull request', { GITHUB_ACTIONS: 'true' }],
    ['GitLab pipeline that is not a merge request', { GITLAB_CI: 'true' }],
  ] as const) {
    it(`checks HEAD in a ${name}`, async () => {
      await withCiEnv(vars, async () => {
        const result = await run([]);
        // HEAD is 'feat: pr three' — one valid commit, not the range.
        assert.equal(result.exitCode, 0);
        assert.equal(result.stdout, '✔ Valid commit message: feat: pr three\n');
        assert.equal(result.stderr, '');
      });
    });
  }

  describe('explicit sources turn the detection off', () => {
    let messageFile: string;
    let configPath: string;

    beforeEach(async () => {
      messageFile = join(dir, 'message.txt');
      await writeFile(messageFile, 'feat: add login\n');
      configPath = join(dir, 'agent-warn.config.ts');
      await writeFile(configPath, agentWarnConfigSource());
    });

    // Built lazily: the fixture paths exist only once beforeEach has run.
    const sources: Array<[string, () => string[]]> = [
      ['--message', () => ['--message', 'feat: add login']],
      ['--file', () => ['--file', messageFile]],
      ['--commit', () => ['--commit', 'HEAD']],
      ['--range', () => ['--range', 'HEAD~1..HEAD']],
      ['--base', () => ['--base', 'HEAD~1']],
      ['--pr-body', () => ['--pr-body', 'Add login', '--config', configPath]],
    ];

    for (const [name, makeArgs] of sources) {
      it(`behaves exactly as without CI for ${name}`, async () => {
        const args = makeArgs();
        const baseline = await run(args);
        assert.equal(baseline.exitCode, 0);
        await withCiEnv({ GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' }, async () => {
          const result = await run(args);
          assert.equal(result.exitCode, baseline.exitCode);
          assert.equal(result.stdout, baseline.stdout);
          assert.equal(result.stderr, baseline.stderr);
        });
      });
    }
  });

  it('prints the CI line after the ignored-preset line', async () => {
    await writeFile(
      join(dir, 'commit-sentinel.config.ts'),
      `export default { extends: 'strict' };\n`,
    );
    await withCiEnv({ GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' }, async () => {
      const result = await run(['--preset', 'conventional']);
      // process.cwd() resolves symlinks, matching the CLI's derived config path.
      const notice = `ℹ Ignored --preset conventional: using the config file ${join(process.cwd(), 'commit-sentinel.config.ts')}.\n`;
      assert.ok(
        result.stderr.startsWith(
          notice +
            'ℹ GitHub Actions: checking the commits of the pull request (origin/main..HEAD).\n',
        ),
      );
    });
  });

  it('hides the CI line under --quiet but keeps the error annotations', async () => {
    await withCiEnv({ GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' }, async () => {
      const result = await run(['--quiet']);
      assert.equal(result.exitCode, 2);
      assert.doesNotMatch(result.stderr, /checking the commits/);
      assert.match(result.stderr, /^::error title=Commit [0-9a-f]{8}::/);
      assert.doesNotMatch(result.stderr, /::warning/);
    });
  });

  it('exits 1 with the history hint when the base is missing', async () => {
    await git(['update-ref', '-d', 'refs/remotes/origin/main']);
    await withCiEnv({ GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' }, async () => {
      const result = await run([]);
      assert.equal(result.exitCode, 1);
      assert.equal(result.stdout, '');
      assert.equal(
        result.stderr,
        'Cannot check the pull request: the history between origin/main and HEAD is not complete in this clone. Set "fetch-depth: 0" in actions/checkout, or choose what to check with --base, --range or --commit.\n',
      );
    });
  });

  it('exits 1 when HEAD has no commit the base lacks', async () => {
    await git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    await withCiEnv({ GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' }, async () => {
      const result = await run([]);
      assert.equal(result.exitCode, 1);
      assert.equal(result.stdout, '');
      assert.equal(
        result.stderr,
        'Cannot check the pull request: HEAD has no commit that is not already in origin/main. Check out the code of the pull request, or choose what to check with --base, --range or --commit.\n',
      );
    });
  });

  it('names the GitLab setting in the history error', async () => {
    const missing = 'b'.repeat(40);
    await withCiEnv(
      { GITLAB_CI: 'true', CI_MERGE_REQUEST_DIFF_BASE_SHA: missing },
      async () => {
        const result = await run([]);
        assert.equal(result.exitCode, 1);
        assert.equal(result.stdout, '');
        assert.equal(
          result.stderr,
          `Cannot check the merge request: the history between ${missing} and HEAD is not complete in this clone. Set the variable "GIT_DEPTH: 0", or choose what to check with --base, --range or --commit.\n`,
        );
      },
    );
  });

  it('gives a JSON array and only the note on stderr with --json', async () => {
    await withCiEnv({ GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' }, async () => {
      const result = await run(['--json']);
      assert.equal(result.exitCode, 2);
      const parsed = JSON.parse(result.stdout);
      assert.ok(Array.isArray(parsed));
      assert.equal(parsed.length, 3);
      assert.equal(
        result.stderr,
        'ℹ GitHub Actions: checking the commits of the pull request (origin/main..HEAD).\n',
      );
    });
  });

  describe('annotations on GitHub Actions', () => {
    let configPath: string;
    const warningMessage = 'feat: add login\n\nCo-Authored-By: Claude <noreply@anthropic.com>';

    beforeEach(async () => {
      configPath = join(dir, 'agent-warn.config.ts');
      await writeFile(configPath, agentWarnConfigSource());
    });

    it('annotates a failure on stderr and leaves stdout empty', async () => {
      await withCiEnv({ GITHUB_ACTIONS: 'true' }, async () => {
        const result = await run(['--message', 'bad message']);
        assert.equal(result.exitCode, 2);
        assert.equal(result.stdout, '');
        assert.ok(result.stderr.startsWith('::error title=Commit message::bad message%0A'));
      });
    });

    it('annotates warnings on stderr and keeps the report on stdout', async () => {
      await withCiEnv({ GITHUB_ACTIONS: 'true' }, async () => {
        const result = await run(['--message', warningMessage, '--config', configPath]);
        assert.equal(result.exitCode, 0);
        assert.ok(result.stdout.startsWith('✔ Valid commit message: feat: add login\n'));
        assert.doesNotMatch(result.stdout, /::warning/);
        assert.ok(result.stderr.startsWith('::warning title=Commit message::'));
      });
    });

    it('prints no annotation for a valid report with warnings under --quiet', async () => {
      await withCiEnv({ GITHUB_ACTIONS: 'true' }, async () => {
        const result = await run(['--message', warningMessage, '--config', configPath, '--quiet']);
        assert.equal(result.exitCode, 0);
        assert.equal(result.stdout, '');
        assert.equal(result.stderr, '');
      });
    });

    for (const [name, vars] of [
      ['GitLab CI', { GITLAB_CI: 'true' }],
      ['no CI', {}],
    ] as const) {
      it(`prints no annotation with ${name}`, async () => {
        await withCiEnv(vars, async () => {
          const result = await run(['--message', 'bad message']);
          assert.equal(result.exitCode, 2);
          assert.doesNotMatch(result.stderr, /::error/);
        });
      });
    }
  });
});
