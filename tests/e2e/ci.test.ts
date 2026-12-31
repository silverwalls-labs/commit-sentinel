import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { runCli } from '../helpers/spawn.ts';
import { clearCiEnv } from '../helpers/ci-env.ts';
import { commitIn } from '../helpers/fixture-repo.ts';
import { gitEnv } from '../helpers/git-env.ts';

// Start from an environment without CI variables; the tests add exactly the
// ones the spawned CLI needs.
clearCiEnv();

const execFileAsync = promisify(execFile);

const git = (args: string[], cwd: string) => execFileAsync('git', args, { cwd, env: gitEnv });

/**
 * Origin repository laid out like GitHub has it for a pull request: `main`
 * carries one extra commit whose message is not conventional, and the merge
 * commit GitHub creates — from the current tip of the base branch — is kept
 * at `refs/pull/7/merge`. That extra commit is reachable from the merge
 * commit, so only the right base keeps it out of the checked range.
 */
async function buildOrigin(root: string): Promise<string> {
  const origin = join(root, 'origin');
  await git(['init', '-q', '-b', 'main', origin], root);
  await commitIn(origin, 'chore: base commit');
  await git(['checkout', '-q', '-b', 'pr'], origin);
  await commitIn(origin, 'feat: add login');
  await commitIn(origin, 'fix: handle timeout');
  await git(['checkout', '-q', 'main'], origin);
  await commitIn(origin, 'wip not conventional');
  // The merge commit, created from the current tip of the base branch.
  await git(['checkout', '-q', '--detach', 'main'], origin);
  await git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
    'merge', '--no-ff', '--no-edit', 'pr'], origin);
  await git(['update-ref', 'refs/pull/7/merge', 'HEAD'], origin);
  await git(['checkout', '-q', 'main'], origin);
  return origin;
}

/** Full clone with the pull request merge ref checked out, like actions/checkout. */
async function checkoutClone(root: string, origin: string): Promise<string> {
  const clone = join(root, 'clone');
  await git(['clone', '-q', '--single-branch', `file://${origin}`, clone], root);
  await git(['fetch', '-q', 'origin', 'refs/pull/7/merge:refs/remotes/pull/7/merge'], clone);
  await git(['checkout', '-q', '--detach', 'refs/remotes/pull/7/merge'], clone);
  return clone;
}

/** Depth-1 clone: only the base ref and the checked-out merge ref, both cut. */
async function shallowClone(root: string, origin: string): Promise<string> {
  const clone = join(root, 'shallow');
  await git(['init', '-q', '-b', 'main', clone], root);
  await git(['fetch', '-q', '--depth', '1', `file://${origin}`,
    'main:refs/remotes/origin/main',
    'refs/pull/7/merge:refs/remotes/pull/7/merge'], clone);
  await git(['checkout', '-q', '--detach', 'refs/remotes/pull/7/merge'], clone);
  return clone;
}

describe('CLI e2e CI pull request detection', () => {
  let root: string;
  let previousCwd: string;
  let origin: string;

  const githubEnv = (): Record<string, string> => ({
    ...process.env,
    GITHUB_ACTIONS: 'true',
    GITHUB_BASE_REF: 'main',
  });

  beforeEach(async () => {
    previousCwd = process.cwd();
    root = await mkdtemp(join(tmpdir(), 'commit-sentinel-e2e-ci-'));
    origin = await buildOrigin(root);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(root, { recursive: true, force: true });
  });

  it('checks only the pull request commits with the full history', async () => {
    process.chdir(await checkoutClone(root, origin));
    const result = await runCli([], undefined, githubEnv());
    assert.equal(result.exitCode, 0);
    assert.equal(
      result.stderr,
      'ℹ GitHub Actions: checking the commits of the pull request (origin/main..HEAD).\n',
    );
    assert.match(result.stdout, /feat: add login/);
    assert.match(result.stdout, /fix: handle timeout/);
    // The extra commit on main and the merge commit itself are not checked —
    // the former would fail validation.
    assert.doesNotMatch(result.stdout, /wip not conventional/);
    assert.doesNotMatch(result.stdout, /Merge/);
  });

  it('exits 1 with the fetch-depth hint at depth 1', async () => {
    process.chdir(await shallowClone(root, origin));
    const result = await runCli([], undefined, githubEnv());
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, '');
    assert.equal(
      result.stderr,
      'Cannot check the pull request: the history between origin/main and HEAD is not complete in this clone. Set "fetch-depth: 0" in actions/checkout, or choose what to check with --base, --range or --commit.\n',
    );
  });

  it('exits 1 when the base branch is checked out', async () => {
    // A full clone left on main: HEAD is origin/main itself, so nothing of the
    // pull request would be checked. The commit on main is not conventional —
    // checking HEAD instead would exit 2, not 1.
    const clone = join(root, 'base');
    await git(['clone', '-q', '--single-branch', `file://${origin}`, clone], root);
    process.chdir(clone);
    const result = await runCli([], undefined, githubEnv());
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, '');
    assert.equal(
      result.stderr,
      'Cannot check the pull request: HEAD has no commit that is not already in origin/main. Check out the code of the pull request, or choose what to check with --base, --range or --commit.\n',
    );
  });

  it('turns the detection off for --stdin', async () => {
    process.chdir(await checkoutClone(root, origin));
    const result = await runCli(['--stdin'], 'feat: add login\n', githubEnv());
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, '✔ Valid commit message: feat: add login\n');
    assert.equal(result.stderr, '');
  });
});
