import { dirname, join, resolve } from 'node:path';
import { exists, hasOwnField, isFile, readJsonFile } from './files.ts';

export interface FindConfigFileOptions {
  /** Tool name: the `package.json` field and the `<name>.config.*` prefix. */
  name: string;
  /** Directory where the search starts. */
  cwd: string;
}

/**
 * Walk from `cwd` upward looking for a config: the `name` field of
 * `package.json`, then `<name>.config.ts`, `.js`, `.json` — the first one
 * found in a directory wins, and the nearest directory wins. A config in
 * `cwd` itself always applies, but a config found in an ancestor directory
 * only applies inside a git repository. The walk stops after checking the
 * first directory that contains a `.git` entry (the repo root — a directory,
 * or a file for worktrees/submodules); when no `.git` entry exists anywhere
 * up to the filesystem root, ancestor configs are ignored.
 *
 * This is a best-effort guard against accidentally importing an unrelated
 * config — not a security boundary: `.git` presence is detected by a plain
 * existence check and is trivial to forge, and `.ts`/`.js` configs are
 * executable while JSON is not. Only run the tool in directories you trust.
 */
export async function findConfigFile(options: FindConfigFileOptions): Promise<string | null> {
  const start = resolve(options.cwd);
  const found = await searchDirectory(start, options.name);
  if (found !== null) return found; // a config in the start directory always applies

  // Compute the parent directories that count before looking inside any of
  // them: a broken `package.json` above the repository root, or outside any
  // repository, is never read. The list is empty when the start directory
  // holds `.git`, or when no `.git` exists up to the filesystem root.
  const parents: string[] = [];
  let dir = start;
  for (;;) {
    if (await exists(join(dir, '.git'))) break; // repo root reached (boundary is inclusive)
    const parent = dirname(dir);
    if (parent === dir) return null; // filesystem root, no repo: ancestor configs ignored
    dir = parent;
    parents.push(dir);
  }

  for (const parent of parents) {
    const config = await searchDirectory(parent, options.name);
    if (config !== null) return config; // the nearest directory wins
  }
  return null;
}

/**
 * Search one directory: the `package.json` field first, then
 * `<name>.config.ts`, `.js`, `.json`. A `package.json` that is read and
 * cannot be parsed is an error — it may hold the config, and falling back
 * silently would hide it. A valid `package.json` without the field is not a
 * config and does not stop the search.
 */
async function searchDirectory(dir: string, name: string): Promise<string | null> {
  const packageJson = join(dir, 'package.json');
  if (await isFile(packageJson)) {
    let parsed: unknown;
    try {
      parsed = await readJsonFile(packageJson);
    } catch (err) {
      throw new Error(`Cannot read ${packageJson}: ${(err as Error).message}`);
    }
    if (hasOwnField(parsed, name)) return packageJson;
  }
  for (const extension of ['ts', 'js', 'json']) {
    const candidate = join(dir, `${name}.config.${extension}`);
    if (await isFile(candidate)) return candidate;
  }
  return null;
}
