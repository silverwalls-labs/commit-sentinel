import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { afterEach, beforeEach, describe, it, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { run } from '../../src/cli.ts';
import { createFixtureRepo } from '../helpers/fixture-repo.ts';
import { isolateGit } from '../helpers/git-env.ts';

const git = (...args: string[]) => promisify(execFile)('git', args);

describe('commit wizard', () => {
  const cwd = process.cwd();
  let dir: string;
  let restore: () => void;

  beforeEach(async () => {
    restore = isolateGit();
    dir = await createFixtureRepo('sentinel-wizard-', []);
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(cwd);
    restore();
    await rm(dir, { recursive: true, force: true });
  });

  // A terminal can deliver several lines in one paste. Drive the same readline
  // interface with a stream, without requiring a physical terminal in CI.
  async function session(t: TestContext, answers: string[], ...flags: string[]) {
    const input = Object.assign(Readable.from(answers.map(line => line + '\n')), { isTTY: true });
    const output = new PassThrough();
    t.mock.getter(process, 'stdin', () => input as unknown as NodeJS.ReadStream & { fd: 0 });
    t.mock.getter(process, 'stderr', () => output as unknown as NodeJS.WriteStream & { fd: 2 });
    const result = await run(['commit', ...flags]);
    return { ...result, prompts: output.read()?.toString() ?? '' };
  }

  it('prints usage and rejects extra positionals and validation options', async () => {
    const help = await run(['commit', '-h']);
    assert.equal(help.exitCode, 0);
    assert.match(help.stdout, /commit-sentinel commit .*--dry-run/);
    for (const args of [['commit', 'extra'], ['commit', '--stdin'], ['--dry-run'], ['other']]) {
      assert.equal((await run(args)).exitCode, 1);
    }
  });

  it('uses the normal config errors before prompting', async () => {
    for (const flags of [['--config='], ['--preset='], ['--config', 'a', '--preset', 'strict'],
      ['--preset', 'unknown'], ['--config', 'missing.ts']]) {
      const result = await run(['commit', ...flags]);
      assert.equal(result.exitCode, 1);
      assert.match(result.stderr, /non-empty|Cannot use both|Unknown preset|Config file not found/);
    }
  });

  it('previews and commits only after confirmation', async t => {
    await git('config', 'user.name', 'Test');
    await git('config', 'user.email', 'test@example.com');
    await writeFile('change', 'ready');
    await git('add', 'change');
    const result = await session(t, ['feat', 'cli', 'add wizard', '', 'yes']);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.match(result.prompts, /feat\(cli\): add wizard[\s\S]*confirm/i);
    assert.doesNotMatch(result.prompts, /BREAKING CHANGE|Signed-off-by|Issue reference/);
    assert.equal((await git('log', '-1', '--format=%B')).stdout.trim(), 'feat(cli): add wizard');
  });

  it('aborts on EOF or a declined confirmation', async t => {
    for (const answers of [[], ['fix', '', 'fix it', '', 'n']]) {
      const result = await session(t, answers);
      assert.equal(result.exitCode, 1);
      assert.match(result.stderr, /abort/i);
      assert.equal(result.stdout, '');
    }
  });

  it('distinguishes git failure from cancellation', async t => {
    await git('config', 'user.name', 'Test');
    await git('config', 'user.email', 'test@example.com');
    const result = await session(t, ['fix', '', 'fix it', '', 'y']);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /git commit failed: .*nothing to commit/is);
  });

  it('returns git diagnostics on stderr when a commit cannot be created', async t => {
    await writeFile(join('.git', 'index.lock'), '');
    const result = await session(t, ['fix', '', 'fix it', '', 'y']);
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /git commit failed: .*fatal/is);
  });

  it('reports a missing git executable', async t => {
    const path = process.env.PATH!;
    process.env.PATH = dir;
    try {
      const result = await session(t, ['fix', '', 'fix it', '', 'y']);
      assert.equal(result.exitCode, 2);
      assert.match(result.stderr, /ENOENT/);
    } finally {
      process.env.PATH = path;
    }
  });

  it('offers the git identity and accepts a replacement', async t => {
    await git('config', 'user.name', 'Test');
    await git('config', 'user.email', 'test@example.com');
    await writeFile('commit-sentinel.config.ts', "export default { rules: { 'signed-off-by': 'error' } };");
    const result = await session(t, ['1', '', 'support it', '', 'Other <other@example.com>', 'y'],
      '--preset', 'angular', '--dry-run');
    assert.equal(result.exitCode, 0, result.stderr);
    assert.match(result.prompts, /Signed-off-by \[Test <test@example.com>\]/);
    assert.match(result.stderr, /Ignored --preset/);
    assert.equal(result.stdout, 'feat: support it\n\nSigned-off-by: Other <other@example.com>\n');
  });

  it('aborts on Ctrl+C while the terminal is waiting for input', async t => {
    const input = Object.assign(new PassThrough(), { isTTY: true });
    const output = Object.assign(new PassThrough(), { isTTY: true });
    t.mock.getter(process, 'stdin', () => input as unknown as NodeJS.ReadStream & { fd: 0 });
    t.mock.getter(process, 'stderr', () => output as unknown as NodeJS.WriteStream & { fd: 2 });
    output.once('data', () => input.write('\x03'));
    const result = await run(['commit']);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /abort/i);
  });

  it('refuses non-interactive stdin before opening readline', async t => {
    t.mock.getter(process, 'stdin', () => new PassThrough() as unknown as NodeJS.ReadStream & { fd: 0 });
    const result = await run(['commit']);
    assert.equal(result.exitCode, 1);
    assert.match(result.stderr, /TTY/);
  });

  it('retries a long line in a multiline body and preserves paragraphs', async t => {
    await writeFile('commit-sentinel.config.ts',
      "export default { rules: { 'body-max-line-length': ['error', { max: 8 }] } };");
    const result = await session(t, ['2', '', 'retry', ':multi', 'one', '', 'a long line', '  two', '.', 'y'],
      '--dry-run');
    assert.equal(result.exitCode, 0, result.stderr);
    assert.match(result.prompts, /max 8 characters per line/);
    assert.match(result.prompts, /body-max-line-length/);
    assert.equal(result.stdout, 'fix: retry\n\none\n\n  two\n');
  });

  it('applies the fallback preset without asking for git metadata', async t => {
    const result = await session(t, [
      'feat', 'cli', 'add wizard', 'guide users through the commit', '', 'Test <test@example.com>', '#50', 'yes',
    ], '--preset', 'hardened', '--dry-run');
    assert.equal(result.exitCode, 0, result.stderr);
    assert.match(result.stdout, /feat\(cli\): add wizard/);
    assert.match(result.stdout, /Signed-off-by: Test <test@example.com>\nRefs: #50/);
    assert.doesNotMatch(result.prompts, /author-email|committer-email|max-commits/);
  });

  it('re-prompts on active rules and prints only the message to dry-run stdout', async t => {
    await writeFile(join(dir, 'rules.ts'), 'export default ' + JSON.stringify({
      extends: 'angular',
      rules: {
        'scope-enum': ['error', { allowed: ['app', 'api'] }],
        'scope-required': 'error',
        'subject-min-length': ['error', { min: 3 }],
        'subject-max-length': ['error', { max: 8 }],
        'body-required': 'error',
        'body-min-length': ['warn', { min: 10 }],
        'body-max-line-length': ['error', { max: 12 }],
        'signed-off-by': 'error',
        'references-required': 'error',
      },
    }));
    const result = await session(t, [
      'oops', 'fix', '', 'cli', 'api', 'x', 'WAY TOO LONG', 'Upper', 'period.', 'retry',
      '', 'this line is too long', 'explain', 'new API', 'invalid', 'Test <test@example.com>',
      'missing', '#42', 'Y',
    ], '--dry-run', '--config', 'rules.ts');
    assert.equal(result.exitCode, 0, result.stderr);
    for (const rule of ['type-enum', 'scope-required', 'scope-enum', 'subject-min-length',
      'subject-max-length', 'subject-case', 'subject-no-trailing-period', 'body-required',
      'body-min-length', 'body-max-line-length', 'signed-off-by', 'references-required']) {
      assert.ok(result.prompts.includes(rule), rule);
    }
    assert.match(result.prompts, /app.*api/);
    assert.equal(result.stdout, 'fix(api)!: retry\n\nexplain\n\nBREAKING CHANGE: new API\nSigned-off-by: Test <test@example.com>\nRefs: #42\n');
  });
});
