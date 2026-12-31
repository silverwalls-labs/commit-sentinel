import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Whether `path` exists as a regular file. Deliberately private to this
 * module: the hook code must not depend on the internals of a folder that
 * will leave the repository.
 */
async function isFile(path: string): Promise<boolean> {
  try {
    const entry = await stat(path);
    return entry.isFile();
  } catch {
    return false;
  }
}

/**
 * The exact content `hooks install` writes to the `commit-msg` hook.
 *
 * The hook prefers the repository's own `node_modules/.bin` (hooks run with
 * the root of the working tree as current directory), falls back to a global
 * install, and lets the commit through with a warning when `node` or
 * commit-sentinel is missing — a missing tool never blocks a commit, while
 * any failure of commit-sentinel itself (broken configuration included) does.
 * Pinned byte-for-byte by the tests: `uninstall` removes the hook only while
 * its content is exactly this string.
 */
export const HOOK_SCRIPT = `#!/bin/sh
# Installed by commit-sentinel. Remove it with: commit-sentinel hooks uninstall
tool=./node_modules/.bin/commit-sentinel
[ -x "$tool" ] || tool=$(command -v commit-sentinel)
if [ -n "$tool" ] && command -v node >/dev/null 2>&1; then
  exec "$tool" --file "$1"
fi
echo 'commit-sentinel: node or commit-sentinel not found, commit message not checked.' >&2
exit 0
`;

/** The help appended to both `installHook` errors, after an empty line. */
const INSTALL_HELP = `To check messages, add this line to the commit-msg hook you use:
  npx --no -- @silverwalls-labs/commit-sentinel --file "$1" || exit 1
Husky and lefthook: https://github.com/silverwalls-labs/commit-sentinel/blob/main/docs/integrations.md`;

/** What `locateHooks` found out about the repository around `dir`. */
interface HooksLocation {
  /** Root of the working tree (`git rev-parse --show-toplevel`). */
  toplevel: string;
  /** The `commit-msg` hook in the repository's own hooks directory. */
  path: string;
  /** The hooks directory git really runs (`git rev-parse --git-path hooks`). */
  hooksDir: string;
}

/**
 * Ask git where the repository's own hooks live and which hooks directory it
 * actually uses, so the two can be compared: they are the same only when
 * `core.hooksPath` is unset or points back at the repository's own directory.
 *
 * The last two lines of the output may be relative to `dir` — git prints a
 * relative `core.hooksPath` already adjusted to the current directory — so
 * both are resolved against `dir`.
 *
 * @throws `Cannot find a git working tree in <dir>: <why>` when git rejects
 * the command — outside a repository, in a bare repository, inside `.git`,
 * with a broken git config, or when git is not installed at all.
 */
async function locateHooks(dir: string): Promise<HooksLocation> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      'git',
      ['rev-parse', '--show-toplevel', '--git-common-dir', '--git-path', 'hooks'],
      { cwd: dir },
    ));
  } catch (err) {
    const error = err as Error & { stderr?: string };
    // git explains rejections on stderr; a git that is not installed rejects
    // with an empty stderr, so fall back to the error message.
    const detail = (error.stderr || '').trim() || error.message;
    throw new Error(`Cannot find a git working tree in ${dir}: ${detail}`);
  }
  const [toplevel, commonDir, hooksPath] = stdout.split('\n');
  const ownHooksDir = resolve(dir, commonDir, 'hooks');
  return {
    toplevel,
    path: join(ownHooksDir, 'commit-msg'),
    hooksDir: resolve(dir, hooksPath),
  };
}

/** The state of the entry at the hook path. */
type HookState = 'none' | 'ours' | 'other';

/**
 * Classify the entry at `path`: nothing there, exactly {@link HOOK_SCRIPT},
 * or anything else — a different hook, a directory, a dangling symlink, or an
 * unreadable file. No error is rethrown: an entry that cannot be read as our
 * script is simply not ours, and must never be overwritten or removed.
 */
async function hookState(path: string): Promise<HookState> {
  try {
    await lstat(path);
  } catch {
    return 'none';
  }
  try {
    return (await readFile(path, 'utf8')) === HOOK_SCRIPT ? 'ours' : 'other';
  } catch {
    return 'other';
  }
}

/** Build one of the two `installHook` errors: the reason, an empty line, the help. */
function installError(firstLine: string): Error {
  return new Error(`${firstLine}\n\n${INSTALL_HELP}`);
}

/** The result of {@link installHook}. */
export interface InstallResult {
  /** Absolute path of the `commit-msg` hook. */
  path: string;
  /** `true` when the hook was written, `false` when ours was already there. */
  created: boolean;
  /**
   * The toplevel when `<toplevel>/node_modules/.bin/commit-sentinel` is not a
   * file — the hook then relies on a global install — otherwise `null`.
   */
  toolMissingIn: string | null;
}

/**
 * Install the `commit-msg` hook in the repository around `dir`.
 *
 * Never overwrites and never edits a hook it did not write: when git reads
 * its hooks from another directory (`core.hooksPath` — Husky, or a directory
 * shared by all repositories) or a different hook already exists, it throws
 * before anything is written. Running it again over our own hook is fine and
 * restores the executable bit, which git requires — a hook that is not
 * executable is ignored.
 *
 * Errors of `mkdir`, `writeFile` and `chmod` are not caught here; the CLI
 * prints their message with exit 1.
 *
 * @throws When git finds no working tree around `dir`, when git uses another
 * hooks directory, or when a foreign entry sits at the hook path.
 */
export async function installHook(dir: string): Promise<InstallResult> {
  const { toplevel, path, hooksDir } = await locateHooks(dir);
  if (dirname(path) !== hooksDir) {
    throw installError(
      `Git reads its hooks from another directory here, so nothing was installed: ${hooksDir}`,
    );
  }
  const state = await hookState(path);
  if (state === 'other') {
    throw installError(`A different commit-msg hook already exists and was not changed: ${path}`);
  }
  let created = false;
  if (state === 'none') {
    // `wx` never overwrites a file that appeared after the check above.
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, HOOK_SCRIPT, { flag: 'wx' });
    created = true;
  }
  await chmod(path, 0o755);
  const toolMissingIn = (await isFile(join(toplevel, 'node_modules', '.bin', 'commit-sentinel')))
    ? null
    : toplevel;
  return { path, created, toolMissingIn };
}

/** The result of {@link uninstallHook}. */
export interface UninstallResult {
  /** Absolute path of the `commit-msg` hook. */
  path: string;
  /** `true` when our hook was removed, `false` when nothing was installed. */
  removed: boolean;
}

/**
 * Remove the hook installed by {@link installHook}, but only while its
 * content is exactly {@link HOOK_SCRIPT} — a hook changed since, or never
 * installed by commit-sentinel, is left untouched and reported as an error.
 *
 * Unlike {@link installHook}, the directory git reads its hooks from is not
 * checked: a hook installed before `core.hooksPath` was set (Husky) can still
 * be removed from the repository's own hooks directory. Nothing installed is
 * not an error.
 *
 * Errors of `unlink` are not caught here; the CLI prints their message with
 * exit 1.
 *
 * @throws When git finds no working tree around `dir`, or when the entry at
 * the hook path is not ours.
 */
export async function uninstallHook(dir: string): Promise<UninstallResult> {
  const { path } = await locateHooks(dir);
  const state = await hookState(path);
  if (state === 'none') return { path, removed: false };
  if (state === 'other') {
    throw new Error(
      `The commit-msg hook was not installed by commit-sentinel, or was changed since, and was not removed: ${path}`,
    );
  }
  await unlink(path);
  return { path, removed: true };
}
