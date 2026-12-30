import { access, constants } from 'node:fs/promises';
import { delimiter, join } from 'node:path';

/**
 * Isolated Git environment for test fixtures.
 *
 * Prevents user signing configuration, hooks, and global settings
 * from interfering with test Git operations.
 */
export const gitEnv: Record<string, string> = {
  ...process.env as Record<string, string>,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'commit.gpgsign',
  GIT_CONFIG_VALUE_0: 'false',
  GIT_CONFIG_KEY_1: 'core.hooksPath',
  GIT_CONFIG_VALUE_1: '/dev/null',
};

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
