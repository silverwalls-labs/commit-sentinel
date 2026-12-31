import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach } from 'node:test';

/**
 * Temp-directory helpers shared by the tests.
 *
 * This file must not import anything from the project — not even types:
 * `tests/integration/config-file.test.ts` uses it and will leave the
 * repository together with `src/config-file/`, so this file has to stay
 * stand-alone (only `node:` built-ins).
 */

/**
 * Give every test of the current `describe` its own temp directory. `setup` receives its path and may
 * `chdir` into it. After each test the working directory is restored and the directory deleted, also
 * when `setup` failed.
 *
 * Hook order in `node:test` (checked on Node 24 and 26): hooks run in the order they are registered,
 * for `afterEach` too; when a `beforeEach` throws, the later `beforeEach` hooks do not run but every
 * `afterEach` does. So the cwd is saved before the directory is created, the state is set only once
 * the directory exists, and `afterEach` clears the state before it cleans up — a later failed setup
 * can never act on the previous test's directory.
 */
export function useTempDir(prefix: string, setup: (path: string) => void | Promise<void>): void {
  let state: { cwd: string; path: string } | undefined;
  beforeEach(async () => {
    const cwd = process.cwd();
    const path = await mkdtemp(join(tmpdir(), prefix));
    state = { cwd, path };
    await setup(path);
  });
  afterEach(async () => {
    const current = state;
    state = undefined;
    if (current === undefined) return;
    process.chdir(current.cwd);
    await rm(current.path, { recursive: true, force: true });
  });
}

/** Whether any entry exists at `path` (plain existence, any kind). */
export async function entryExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether any directory at or above `startDir` contains an entry named
 * `name`. Independent oracle for fixtures under the host's tmpdir: what lies
 * above them depends on the machine.
 */
export async function hasAbove(startDir: string, name: string): Promise<boolean> {
  for (let dir = startDir; ; ) {
    if (await entryExists(join(dir, name))) return true;
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}
