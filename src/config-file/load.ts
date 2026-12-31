import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hasOwnField, isFile, readJsonFile } from './files.ts';
import { findConfigFile, type FindConfigFileOptions } from './find.ts';

export interface LoadConfigFileOptions extends FindConfigFileOptions {
  /** Explicit file, resolved against `cwd`. Skips the search. */
  path?: string;
}

export interface LoadedConfigFile {
  /** Absolute path of the file the config came from. */
  path: string;
  /** The config as found, not validated. `undefined` when a module has no default export. */
  config: unknown;
}

/**
 * Find and read a config file. An explicit `path` skips the search; an empty
 * one still means "search". How a file is read depends only on its name,
 * never on how it was found: base name `package.json` contributes its `name`
 * field, any other `.json` file is parsed whole, everything else is
 * imported and its default export read.
 *
 * @throws `Config file not found: <path>` when an explicit path is not a
 * regular file, `Cannot read <path>: <reason>` when a `package.json` met
 * during the search cannot be read or parsed (passed on unchanged), and
 * `Failed to load config file "<path>": <reason>` for anything that fails
 * while reading or importing.
 */
export async function loadConfigFile(
  options: LoadConfigFileOptions,
): Promise<LoadedConfigFile | null> {
  let filePath: string;
  if (options.path) {
    filePath = resolve(options.cwd, options.path);
    if (!(await isFile(filePath))) {
      throw new Error(`Config file not found: ${filePath}`);
    }
  } else {
    // Outside the try below: an error thrown by the search passes on unchanged.
    const found = await findConfigFile(options);
    if (found === null) return null;
    filePath = found;
  }

  try {
    return { path: filePath, config: await readConfig(filePath, options.name) };
  } catch (err) {
    throw new Error(
      `Failed to load config file "${filePath}": ${(err as Error).message}`,
    );
  }
}

async function readConfig(filePath: string, name: string): Promise<unknown> {
  const base = basename(filePath);
  if (base === 'package.json') {
    const parsed = await readJsonFile(filePath);
    if (!hasOwnField(parsed, name)) {
      throw new Error(`no "${name}" field`);
    }
    return parsed[name];
  }
  if (base.endsWith('.json')) {
    return readJsonFile(filePath);
  }
  const mod = (await import(pathToFileURL(filePath).href)) as { default?: unknown };
  return mod.default;
}
