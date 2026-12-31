import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import { promisify } from 'node:util';
import { createFixtureRepo } from '../helpers/fixture-repo.ts';
import { gitEnv } from '../helpers/git-env.ts';
import { runCli, runNode } from '../helpers/spawn.ts';

const cwd = process.cwd();
let dir: string;

beforeEach(async () => {
  dir = await createFixtureRepo('sentinel-wizard-e2e-', ['chore: initial']);
  process.chdir(dir);
});

afterEach(async () => {
  process.chdir(cwd);
  await rm(dir, { recursive: true, force: true });
});

it('rejects a pipe even if it contains a complete set of answers', async () => {
  const result = await runCli(['commit'], 'feat\n\nadd flag\n\ny\n', gitEnv);
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /interactive terminal/);
  assert.equal(result.stdout, '');
});

it('previews, commits a staged file and validates the stored message', async () => {
  const git = async (...args: string[]) =>
    (await promisify(execFile)('git', args, { env: gitEnv })).stdout.trim();
  await git('config', 'user.name', 'Test');
  await git('config', 'user.email', 'test@example.com');
  await writeFile('staged', 'content');
  await git('add', 'staged');
  await writeFile('commit-sentinel.config.ts', `export default {
    rules: { 'body-required': 'error', 'signed-off-by': 'error', 'references-required': 'error' },
  };`);

  // Simulate the TTY flag only in this child process. No production override.
  const bin = resolve(import.meta.dirname, '../../src/bin.ts');
  const wizard = (...flags: string[]) => runNode('--import=data:text/javascript,process.stdin.isTTY=true',
    [bin, 'commit', ...flags], 'fix\napi\nretry request\nexplain why\n\n#42\ny\n', gitEnv);
  const original = await git('rev-parse', 'HEAD');
  const preview = await wizard('--dry-run');
  assert.equal(preview.exitCode, 0, preview.stderr);
  assert.equal(preview.stdout,
    'fix(api): retry request\n\nexplain why\n\nSigned-off-by: Test <test@example.com>\nRefs: #42\n');
  assert.equal(await git('rev-parse', 'HEAD'), original);
  assert.equal(await git('diff', '--cached', '--name-only'), 'staged');

  const committed = await wizard();
  assert.equal(committed.exitCode, 0, committed.stderr);
  assert.equal(await git('rev-parse', 'HEAD^'), original);
  assert.equal(await git('log', '-1', '--format=%B'), preview.stdout.trim());
  assert.equal(await git('show', 'HEAD:staged'), 'content');
  const check = await runCli(['--commit', 'HEAD'], undefined, gitEnv);
  assert.equal(check.exitCode, 0, check.stderr);
});
