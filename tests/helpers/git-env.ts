import { access, constants } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach } from 'node:test';
import { CI_VARS } from './ci-env.ts';
import { saveEnv } from './env.ts';

/**
 * Variables that point git at a repository or feed it configuration from the
 * environment. Ambient values must never leak into test git commands — git
 * sets some of them for the hooks it runs (GIT_DIR in a linked worktree) —
 * because they would make the tests read or write a real repository.
 */
const GIT_REPO_VARS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_PREFIX',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
] as const;

/** `process.env` without the variables that point git at a repository. */
function isolatedEnv(): Record<string, string> {
  const env: Record<string, string | undefined> = { ...process.env };
  // CI_VARS go too: gitEnv and hookEnv are built while this module loads,
  // before any statement of a test file runs, so clearCiEnv() there would be
  // too late — a spawned CLI or hook would see the ambient CI variables.
  for (const name of [...GIT_REPO_VARS, ...CI_VARS]) delete env[name];
  return env as Record<string, string>;
}

/**
 * Isolated Git environment for tests that need git's own hooks directory, so
 * a `commit-msg` hook can be installed and run. Must not be used where hooks
 * have to stay disabled — that is `gitEnv`.
 *
 * Carries the fixed test identity (user.name/user.email) as configuration:
 * the `GIT_AUTHOR_NAME` & co. environment variables still win over it, so
 * fixtures with distinct identities keep working.
 */
export const hookEnv: Record<string, string> = {
  ...isolatedEnv(),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_COUNT: '3',
  GIT_CONFIG_KEY_0: 'commit.gpgsign',
  GIT_CONFIG_VALUE_0: 'false',
  GIT_CONFIG_KEY_1: 'user.name',
  GIT_CONFIG_VALUE_1: 'Test',
  GIT_CONFIG_KEY_2: 'user.email',
  GIT_CONFIG_VALUE_2: 'test@example.com',
};

/**
 * Isolated Git environment for test fixtures.
 *
 * Prevents user signing configuration, hooks, and global settings
 * from interfering with test Git operations: `hookEnv` plus a
 * `core.hooksPath` entry that disables every hook.
 */
export const gitEnv: Record<string, string> = {
  ...hookEnv,
  GIT_CONFIG_COUNT: '4',
  GIT_CONFIG_KEY_3: 'core.hooksPath',
  GIT_CONFIG_VALUE_3: '/dev/null',
};

/**
 * Isolate `process.env` for tests that let git inherit it — in-process calls
 * such as `installHook`, or spawned CLIs. Removes the variables that point
 * git at a repository and `GIT_CONFIG_COUNT`, pins the global and system
 * config to /dev/null, and sets the locale to C (some tests compare git's
 * English messages). Call it before the first git command. Returns a function
 * that restores every touched variable exactly — unset ones included.
 */
function isolateGit(): () => void {
  const restore = saveEnv([
    ...GIT_REPO_VARS,
    'GIT_CONFIG_COUNT',
    'GIT_CONFIG_NOSYSTEM',
    'GIT_CONFIG_GLOBAL',
    'LC_ALL',
  ]);
  for (const name of [...GIT_REPO_VARS, 'GIT_CONFIG_COUNT']) delete process.env[name];
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.LC_ALL = 'C';
  return restore;
}

/**
 * Isolate `process.env` before each test of the current `describe` and
 * restore it after each test. Call it before `useTempDir` when the setup runs
 * git: hooks run in the order they are registered, so the isolation must be
 * in place before the setup's first git command.
 */
export function useIsolatedGit(): void {
  let restore: (() => void) | undefined;
  beforeEach(() => {
    restore = isolateGit();
  });
  afterEach(() => {
    const saved = restore;
    restore = undefined;
    saved?.();
  });
}

/**
 * `true` when `ssh-keygen` is installed — the SSH signature tests skip with
 * a clear reason when it is not. Detected by scanning `PATH` rather than
 * executing it: a bare `ssh-keygen` starts an interactive key generation.
 */
export async function hasSshKeygen(): Promise<boolean> {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    try {
      await access(join(dir, 'ssh-keygen'), constants.X_OK);
      return true;
    } catch {
      // Not in this directory — keep looking.
    }
  }
  return false;
}
