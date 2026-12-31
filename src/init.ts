import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { findConfigFile, usesEsModuleSyntax } from './config-file/index.ts';
import { CONFIG_NAME } from './config/loader.ts';
import { getPreset, PRESET_NAMES } from './config/presets.ts';

/** The file `init` writes: `<name>.config.ts` in the target directory. */
const CONFIG_FILE = `${CONFIG_NAME}.config.ts`;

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

  const existing = await findConfigFile({ name: CONFIG_NAME, cwd: dir });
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
