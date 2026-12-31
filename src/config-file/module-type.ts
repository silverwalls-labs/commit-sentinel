import { dirname, join, resolve } from 'node:path';
import { isFile, readJsonFile } from './files.ts';

/**
 * Whether Node will load a `.ts` file in `dir` as an ES module, decided by the
 * nearest `package.json` walking up to the filesystem root. Entries that are
 * not regular files are skipped; no `package.json` at all means ES module.
 * One leading byte order mark is removed before parsing, like Node's own
 * package.json reader does. The parsed value must be an object (not an array)
 * whose `type`, when present, is a string: Node rejects every config below a
 * package.json that violates this ("Invalid package config"), so the caller
 * must fail there rather than writing a config Node cannot load. Any string
 * other than `"module"` — including `"Module"` — counts as not a module.
 */
export async function usesEsModuleSyntax(dir: string): Promise<boolean> {
  const packageJson = await findNearestPackageJson(dir);
  if (packageJson === null) return true;
  try {
    const parsed = await readJsonFile(packageJson);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('expected an object with an optional string "type"');
    }
    const type = (parsed as { type?: unknown }).type;
    if (type !== undefined && typeof type !== 'string') {
      throw new Error('expected an object with an optional string "type"');
    }
    return type === 'module';
  } catch (err) {
    // Node could not load any config under this package.json either.
    throw new Error(`Cannot read ${packageJson}: ${(err as Error).message}`);
  }
}

async function findNearestPackageJson(dir: string): Promise<string | null> {
  let current = resolve(dir);
  for (;;) {
    const candidate = join(current, 'package.json');
    if (await isFile(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}
