import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { CONFIG_FILE, findConfigFile, isFile } from './config/loader.ts';
import { getPreset, PRESET_NAMES } from './config/presets.ts';

/**
 * Write a starter `commit-sentinel.config.ts` in `dir` and return its absolute
 * path. Never overwrites: a config that already applies to `dir` — the same
 * upward lookup validation uses — or any entry at the target path fails before
 * a byte is written.
 *
 * The written form matches how Node will load the file: `export default` when
 * the nearest `package.json` has `"type": "module"` or there is no
 * `package.json` at all, `module.exports =` otherwise. Type stripping erases
 * `import type` and `satisfies`, so the file never needs the package at run
 * time.
 *
 * @throws When the preset name is unknown, a config file already applies, the
 * nearest `package.json` cannot be read or parsed or is not an object with an
 * optional string `type`, or the target path already exists.
 */
export async function createConfigFile(dir: string, presetName = 'strict'): Promise<string> {
  // An unknown preset fails before anything touches the filesystem.
  getPreset(presetName);

  const existing = await findConfigFile(dir);
  if (existing !== null) {
    throw new Error(`A config file already applies here: ${existing}`);
  }

  const esModule = await usesEsModuleSyntax(dir);
  const path = join(resolve(dir), CONFIG_FILE);
  try {
    await writeFile(path, configSource(presetName, esModule), { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    // `wx` also fails when something appeared at the path after the check
    // above — a file, a directory, or a dangling symlink.
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`Cannot create ${path}: something with that name already exists.`);
    }
    throw err;
  }
  return path;
}

/**
 * Whether Node will load a `.ts` file in `dir` as an ES module, decided by the
 * nearest `package.json` walking up to the filesystem root. Entries that are
 * not regular files are skipped; no `package.json` at all means ES module.
 * One leading byte order mark is removed before parsing, like Node's own
 * package.json reader does. The parsed value must be an object (not an array)
 * whose `type`, when present, is a string: Node rejects every config below a
 * package.json that violates this ("Invalid package config"), so init fails
 * there rather than writing a config Node cannot load. Any string other than
 * `"module"` — including `"Module"` — counts as not a module.
 */
async function usesEsModuleSyntax(dir: string): Promise<boolean> {
  const packageJson = await findNearestPackageJson(dir);
  if (packageJson === null) return true;
  try {
    const text = await readFile(packageJson, 'utf8');
    // JSON.parse rejects a byte order mark that Node's own reader accepts.
    const parsed: unknown = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text);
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

function configSource(presetName: string, esModule: boolean): string {
  const statement = esModule ? 'export default {' : 'module.exports = {';
  return `import type { UserConfig } from '@silverwalls-labs/commit-sentinel';

// Presets: ${PRESET_NAMES.join(', ')}
// Rules: https://github.com/silverwalls-labs/commit-sentinel/blob/main/docs/rules.md
${statement}
  extends: '${presetName}',
  rules: {
    // 'subject-max-length': ['warn', { max: 72 }],
  },
} satisfies UserConfig;
`;
}
