import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import {
  access,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { HOOK_SCRIPT, installHook, uninstallHook } from '../../src/hooks.ts';
import { hookEnv, isolateGit } from '../helpers/git-env.ts';

const execFileAsync = promisify(execFile);

/**
 * The help `installHook` appends to both of its errors, mirrored here to pin
 * it byte-for-byte.
 */
const INSTALL_HELP = `To check messages, add this line to the commit-msg hook you use:
  npx --no -- @silverwalls-labs/commit-sentinel --file "$1" || exit 1
Husky and lefthook: https://github.com/silverwalls-labs/commit-sentinel/blob/main/docs/integrations.md`;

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
 * Whether any directory at or above `startDir` contains an entry named
 * `name`. Independent oracle for fixtures under the host's tmpdir: what lies
 * above them depends on the machine.
 */
async function hasAbove(startDir: string, name: string): Promise<boolean> {
  for (let dir = startDir; ; ) {
    if (await entryExists(join(dir, name))) return true;
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

describe('hooks', () => {
  let root: string;
  let restoreGit: () => void;

  const git = (args: string[], cwd: string = root) =>
    execFileAsync('git', args, { cwd, env: hookEnv });

  const initRepo = (dir: string = root) => git(['init', '-q', '-b', 'main'], dir);

  /** The commit-msg hook path in the repository's own hooks directory. */
  const hookPath = (dir: string = root) => join(dir, '.git', 'hooks', 'commit-msg');

  beforeEach(async () => {
    // installHook/uninstallHook spawn git with the process environment, so
    // keep it away from the user's own git configuration and repositories.
    restoreGit = isolateGit();
    // realpath: git prints resolved paths, and the tmpdir may be a symlink.
    root = await realpath(await mkdtemp(join(tmpdir(), 'commit-sentinel-cmsg-')));
  });

  afterEach(async () => {
    restoreGit();
    await rm(root, { recursive: true, force: true });
  });

  describe('installHook in a fresh repository', () => {
    beforeEach(() => initRepo());

    it('writes our content with the executable bit', async () => {
      const result = await installHook(root);
      assert.equal(result.created, true);
      assert.equal(result.path, hookPath());
      assert.equal(await readFile(result.path, 'utf8'), HOOK_SCRIPT);
      assert.notEqual((await lstat(result.path)).mode & 0o111, 0);
      assert.equal(result.toolMissingIn, root);
    });

    it('reports the hook as already installed on a second run', async () => {
      const first = await installHook(root);
      const second = await installHook(root);
      assert.equal(second.created, false);
      assert.equal(second.path, first.path);
      assert.equal(await readFile(second.path, 'utf8'), HOOK_SCRIPT);
    });

    it('restores the executable bit on our own content', async () => {
      const first = await installHook(root);
      await chmod(first.path, 0o644);
      assert.equal((await lstat(first.path)).mode & 0o111, 0);
      const second = await installHook(root);
      assert.equal(second.created, false);
      assert.notEqual((await lstat(second.path)).mode & 0o111, 0);
    });

    it('installs from a subdirectory', async () => {
      const sub = join(root, 'sub');
      await mkdir(sub);
      const result = await installHook(sub);
      assert.equal(result.created, true);
      assert.equal(result.path, hookPath());
      assert.equal(await readFile(hookPath(), 'utf8'), HOOK_SCRIPT);
    });

    it('installs into the main repository from a linked worktree', async () => {
      await git([
        '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '--allow-empty', '-m', 'chore: root',
      ]);
      const wt = join(root, 'wt');
      await git(['worktree', 'add', '-b', 'linked', wt]);
      const result = await installHook(wt);
      assert.equal(result.created, true);
      // Linked worktrees share the hooks of the main repository.
      assert.equal(result.path, hookPath());
      assert.equal(await readFile(hookPath(), 'utf8'), HOOK_SCRIPT);
    });
  });

  describe('installHook in a repository without a hooks directory', () => {
    beforeEach(async () => {
      // --template= creates no hooks directory at all.
      await git(['init', '-q', '-b', 'main', '--template=']);
      assert.equal(await entryExists(join(root, '.git', 'hooks')), false);
    });

    it('creates the directory and writes the hook', async () => {
      const result = await installHook(root);
      assert.equal(result.created, true);
      assert.equal(result.path, hookPath());
      assert.equal(await readFile(result.path, 'utf8'), HOOK_SCRIPT);
      assert.notEqual((await lstat(result.path)).mode & 0o111, 0);
    });
  });

  describe('a foreign entry at the hook path', () => {
    const foreign: Array<[
      string,
      (path: string) => Promise<void>,
      (path: string) => Promise<void>,
    ]> = [
      [
        'a different hook',
        async (path) => {
          await writeFile(path, '#!/bin/sh\necho other\n');
        },
        async (path) => {
          assert.equal(await readFile(path, 'utf8'), '#!/bin/sh\necho other\n');
        },
      ],
      [
        'a directory',
        async (path) => {
          await mkdir(path);
        },
        async (path) => {
          assert.equal((await lstat(path)).isDirectory(), true);
        },
      ],
      [
        'a dangling symlink',
        async (path) => {
          await symlink(join(dirname(path), 'no-such-target'), path);
        },
        async (path) => {
          // Nothing was written through the link: it is still dangling.
          assert.equal((await lstat(path)).isSymbolicLink(), true);
          assert.equal(await entryExists(join(dirname(path), 'no-such-target')), false);
        },
      ],
    ];

    for (const [name, place, assertUnchanged] of foreign) {
      describe(name, () => {
        beforeEach(async () => {
          await initRepo();
          await mkdir(join(root, '.git', 'hooks'), { recursive: true });
          await place(hookPath());
        });

        it('install refuses and changes nothing', async () => {
          await assert.rejects(
            () => installHook(root),
            (err: Error) => {
              assert.equal(
                err.message,
                `A different commit-msg hook already exists and was not changed: ${hookPath()}\n\n${INSTALL_HELP}`,
              );
              return true;
            },
          );
          await assertUnchanged(hookPath());
        });

        it('uninstall refuses and changes nothing', async () => {
          await assert.rejects(
            () => uninstallHook(root),
            (err: Error) => {
              assert.equal(
                err.message,
                `The commit-msg hook was not installed by commit-sentinel, or was changed since, and was not removed: ${hookPath()}`,
              );
              return true;
            },
          );
          await assertUnchanged(hookPath());
        });
      });
    }
  });

  describe('core.hooksPath set to another directory', () => {
    const elsewhere = () => join(root, 'elsewhere');

    beforeEach(async () => {
      await initRepo();
      await git(['config', 'core.hooksPath', elsewhere()]);
    });

    it('install refuses and writes nothing', async () => {
      await assert.rejects(
        () => installHook(root),
        (err: Error) => {
          assert.equal(
            err.message,
            `Git reads its hooks from another directory here, so nothing was installed: ${elsewhere()}\n\n${INSTALL_HELP}`,
          );
          return true;
        },
      );
      assert.equal(await entryExists(hookPath()), false);
      assert.equal(await entryExists(elsewhere()), false);
    });

    it('install refuses even when our hook is already there', async () => {
      // Install first, then point git elsewhere: git would not run our hook.
      await git(['config', '--unset', 'core.hooksPath']);
      const installed = await installHook(root);
      assert.equal(installed.created, true);
      await git(['config', 'core.hooksPath', elsewhere()]);
      await assert.rejects(
        () => installHook(root),
        (err: Error) => {
          assert.equal(
            err.message,
            `Git reads its hooks from another directory here, so nothing was installed: ${elsewhere()}\n\n${INSTALL_HELP}`,
          );
          return true;
        },
      );
      assert.equal(await readFile(installed.path, 'utf8'), HOOK_SCRIPT);
    });
  });

  describe('core.hooksPath set to .git/hooks', () => {
    beforeEach(async () => {
      await initRepo();
      await git(['config', 'core.hooksPath', '.git/hooks']);
    });

    it('installs from the root', async () => {
      const result = await installHook(root);
      assert.equal(result.created, true);
      assert.equal(result.path, hookPath());
    });

    it('installs from a subdirectory', async () => {
      const sub = join(root, 'sub');
      await mkdir(sub);
      const result = await installHook(sub);
      assert.equal(result.created, true);
      assert.equal(result.path, hookPath());
    });
  });

  describe('core.hooksPath set to ../.git/hooks', () => {
    beforeEach(async () => {
      await initRepo();
      await git(['config', 'core.hooksPath', '../.git/hooks']);
    });

    it('install from a subdirectory refuses and writes nothing', async () => {
      const sub = join(root, 'sub');
      await mkdir(sub);
      // A relative core.hooksPath is relative to the root of the working
      // tree, so this points outside the repository.
      const used = join(dirname(root), '.git', 'hooks');
      await assert.rejects(
        () => installHook(sub),
        (err: Error) => {
          assert.equal(
            err.message,
            `Git reads its hooks from another directory here, so nothing was installed: ${used}\n\n${INSTALL_HELP}`,
          );
          return true;
        },
      );
      assert.equal(await entryExists(hookPath()), false);
    });
  });

  describe('the hooks directory replaced by a plain file', () => {
    beforeEach(async () => {
      await initRepo();
      await rm(join(root, '.git', 'hooks'), { recursive: true, force: true });
      await writeFile(join(root, '.git', 'hooks'), 'not a directory\n');
    });

    it('install fails with the system error and changes nothing', async () => {
      await assert.rejects(
        () => installHook(root),
        (err: NodeJS.ErrnoException) => {
          assert.equal(err.code, 'EEXIST');
          return true;
        },
      );
      assert.equal(await readFile(join(root, '.git', 'hooks'), 'utf8'), 'not a directory\n');
    });
  });

  describe('locateHooks failures', () => {
    it('a bare repository', async () => {
      const bare = join(root, 'bare.git');
      await git(['init', '-q', '--bare', bare]);
      await assert.rejects(
        () => installHook(bare),
        (err: Error) => {
          assert.equal(
            err.message,
            `Cannot find a git working tree in ${bare}: fatal: this operation must be run in a work tree`,
          );
          return true;
        },
      );
    });

    it('a broken git config', async () => {
      await initRepo();
      await writeFile(join(root, '.git', 'config'), '[broken\n');
      await assert.rejects(
        () => installHook(root),
        (err: Error) => {
          assert.equal(
            err.message,
            `Cannot find a git working tree in ${root}: fatal: bad config line 1 in file .git/config`,
          );
          return true;
        },
      );
    });

    it('git missing from PATH', async () => {
      await initRepo();
      const previousPath = process.env.PATH;
      const emptyBin = join(root, 'empty-bin');
      await mkdir(emptyBin);
      process.env.PATH = emptyBin;
      try {
        await assert.rejects(
          () => installHook(root),
          (err: Error) => {
            assert.equal(
              err.message,
              `Cannot find a git working tree in ${root}: spawn git ENOENT`,
            );
            return true;
          },
        );
      } finally {
        if (previousPath === undefined) delete process.env.PATH;
        else process.env.PATH = previousPath;
      }
    });

    it('outside a repository', async (t) => {
      // Guard: without it the install could write into a real repository
      // above the temporary directory.
      if (await hasAbove(root, '.git')) {
        t.skip('host has a .git above tmpdir; refusing to run outside a repository');
        return;
      }
      await assert.rejects(
        () => installHook(root),
        (err: Error) => {
          // git's wording after "not a git repository" depends on the host's
          // mount layout, so only the stable prefix is pinned.
          assert.ok(
            err.message.startsWith(`Cannot find a git working tree in ${root}: fatal: not a git repository`),
            err.message,
          );
          return true;
        },
      );
    });
  });

  describe('uninstallHook', () => {
    beforeEach(() => initRepo());

    it('removes our hook', async () => {
      const installed = await installHook(root);
      const result = await uninstallHook(root);
      assert.deepEqual(result, { path: installed.path, removed: true });
      assert.equal(await entryExists(installed.path), false);
    });

    it('reports nothing to remove', async () => {
      const result = await uninstallHook(root);
      assert.deepEqual(result, { path: hookPath(), removed: false });
    });

    it('refuses a hook changed by one character', async () => {
      const installed = await installHook(root);
      const changed = HOOK_SCRIPT.replace('hooks uninstall', 'hooks Uninstall');
      assert.notEqual(changed, HOOK_SCRIPT);
      await writeFile(installed.path, changed);
      await assert.rejects(
        () => uninstallHook(root),
        (err: Error) => {
          assert.equal(
            err.message,
            `The commit-msg hook was not installed by commit-sentinel, or was changed since, and was not removed: ${installed.path}`,
          );
          return true;
        },
      );
      assert.equal(await readFile(installed.path, 'utf8'), changed);
    });

    it('removes our hook even when core.hooksPath was set afterwards', async () => {
      const installed = await installHook(root);
      await git(['config', 'core.hooksPath', join(root, 'elsewhere')]);
      const result = await uninstallHook(root);
      assert.deepEqual(result, { path: installed.path, removed: true });
      assert.equal(await entryExists(installed.path), false);
    });
  });

  describe('toolMissingIn', () => {
    beforeEach(() => initRepo());

    it('names the toplevel when commit-sentinel is not installed there', async () => {
      const result = await installHook(root);
      assert.equal(result.toolMissingIn, root);
    });

    it('is null when node_modules/.bin/commit-sentinel exists', async () => {
      const bin = join(root, 'node_modules', '.bin');
      await mkdir(bin, { recursive: true });
      await writeFile(join(bin, 'commit-sentinel'), '#!/bin/sh\n');
      const result = await installHook(root);
      assert.equal(result.toolMissingIn, null);
    });
  });
});
