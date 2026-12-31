import { access, readFile, stat } from 'node:fs/promises';

/**
 * Whether `path` exists, as an entry of any kind. Used for the `.git`
 * boundary marker only: it may be a directory, a file (worktrees/submodules),
 * or a symlink. The check follows filesystem semantics, so on
 * case-insensitive filesystems (the default on macOS and Windows) a
 * differently-cased entry such as `.GIT` also matches.
 */
export async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether `path` exists as a regular file, so a directory named like a
 * config file never matches the walk or an explicit path.
 */
export async function isFile(path: string): Promise<boolean> {
  try {
    const entry = await stat(path);
    return entry.isFile();
  } catch {
    return false;
  }
}

/**
 * Read a JSON file as UTF-8 and parse it. One leading byte order mark is
 * removed first — JSON.parse rejects a BOM that Node's own package.json
 * reader accepts. The raw error is let through: each caller adds its own
 * context.
 */
export async function readJsonFile(path: string): Promise<unknown> {
  const text = await readFile(path, 'utf8');
  return JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text);
}

/**
 * Whether `value` is a non-null, non-array object.
 */
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether `value` is a non-null, non-array object that has `name` as an own
 * property — an inherited name does not count.
 */
export function hasOwnField(value: unknown, name: string): value is Record<string, unknown> {
  return isObject(value) && Object.hasOwn(value, name);
}
