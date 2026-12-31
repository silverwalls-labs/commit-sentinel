import { access, constants } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { CI_VARS } from './ci-env.ts';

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
 */
export const hookEnv: Record<string, string> = {
  ...isolatedEnv(),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'commit.gpgsign',
  GIT_CONFIG_VALUE_0: 'false',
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
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_1: 'core.hooksPath',
  GIT_CONFIG_VALUE_1: '/dev/null',
};

/**
 * Isolate `process.env` for tests that let git inherit it — in-process calls
 * such as `installHook`, or spawned CLIs. Removes the variables that point
 * git at a repository and `GIT_CONFIG_COUNT`, pins the global and system
 * config to /dev/null, and sets the locale to C (some tests compare git's
 * English messages). Call it before the first git command. Returns a function
 * that restores every touched variable exactly — unset ones included.
 */
export function isolateGit(): () => void {
  const names = [
    ...GIT_REPO_VARS,
    'GIT_CONFIG_COUNT',
    'GIT_CONFIG_NOSYSTEM',
    'GIT_CONFIG_GLOBAL',
    'LC_ALL',
  ];
  const saved = new Map<string, string | undefined>();
  for (const name of names) {
    saved.set(name, process.env[name]);
    delete process.env[name];
  }
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.LC_ALL = 'C';
  return () => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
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
