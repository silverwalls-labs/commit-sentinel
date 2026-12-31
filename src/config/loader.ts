import type { UserConfig } from './define-config.ts';
import { loadConfigFile } from '../config-file/index.ts';
import { getPreset, getPresetIgnores } from './presets.ts';
import { type ResolvedConfig, resolveConfig } from './resolve.ts';

/** The tool name: the `package.json` field and the `commit-sentinel.config.*` prefix. */
export const CONFIG_NAME = 'commit-sentinel';

/**
 * Discover, load, and resolve a commit-sentinel configuration.
 *
 * Resolution order:
 * 1. When `configPath` is given, resolve it against `cwd` and use it directly
 *    (no walking); throw if it does not exist.
 * 2. Otherwise walk from `cwd` upward looking for a config: the
 *    `commit-sentinel` field of `package.json`, then
 *    `commit-sentinel.config.ts`, `.js`, `.json` — the first one found in a
 *    directory wins, and the nearest directory wins. The walk stops after
 *    checking the first directory that contains a `.git` entry (the repo
 *    root — `.git` may be a directory, or a file for worktrees/submodules).
 *    A config in `cwd` itself always applies; configs in ancestor directories
 *    apply only inside a git repository — when no `.git` entry exists up to
 *    the filesystem root, they are ignored. A `package.json` in a searched
 *    directory that cannot be read or parsed is an error, even when a valid
 *    config file sits next to it.
 * 3. If found, load it by file name: `package.json` contributes its
 *    `commit-sentinel` field, any other `.json` file is parsed as JSON,
 *    everything else is `import()`ed and its default export read.
 * 4. Merge `plugins` into the rule registry and auto-enable each plugin rule
 *    at its `meta.defaultSeverity`.
 * 5. Resolve the `extends` preset, then merge user overrides on top.
 * 6. If no config file is found, or a module has no default export, fall back
 *    to `fallbackPreset` (`strict` by default). A config that is present but
 *    is not an object is an error.
 *
 * @param cwd - Directory where the config search starts. Defaults to `process.cwd()`.
 * @param configPath - Explicit path to a config file (relative to `cwd`).
 * @param fallbackPreset - Preset to use when no config file applies. Defaults to `strict`.
 * @returns A fully resolved config with only active rules.
 * @throws When a preset name is unknown, an explicit `configPath` does not exist,
 * a `package.json` in a searched directory cannot be read or parsed, the config
 * file fails to load, the config is present but not an object, a plugin rule is
 * malformed or its name collides with a built-in rule or another plugin, a
 * `rules` entry references an unknown rule, or a rule entry has an unknown
 * severity or malformed configuration shape.
 */
export async function loadConfig(
  cwd?: string,
  configPath?: string,
  fallbackPreset = 'strict',
): Promise<ResolvedConfig> {
  const fallback = getPreset(fallbackPreset);
  const dir = cwd ?? process.cwd();
  const loaded = await loadConfigFile({ name: CONFIG_NAME, cwd: dir, path: configPath });

  if (loaded === null || loaded.config === undefined) {
    // No config file, or a module without a default export: the fallback
    // preset applies and no configPath is recorded.
    return resolveConfig(
      { extends: undefined, rules: undefined },
      fallback,
      getPresetIgnores(fallbackPreset),
    );
  }

  const config: unknown = loaded.config;
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    const kind = config === null ? 'null' : Array.isArray(config) ? 'array' : typeof config;
    throw new Error(`Invalid config in "${loaded.path}": expected an object, got: ${kind}.`);
  }

  const userConfig = config as UserConfig;
  const presetName = userConfig.extends || 'strict';
  const resolved = resolveConfig(userConfig, getPreset(presetName), getPresetIgnores(presetName));
  return { ...resolved, configPath: loaded.path };
}
