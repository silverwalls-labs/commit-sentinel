import type { Rule, RuleConfig } from '../rules/types.ts';
import type { IgnorePredicate } from '../ignores.ts';

/**
 * User-facing configuration for commit-sentinel.
 *
 * Loaded from the `commit-sentinel` field of `package.json`, or from
 * `commit-sentinel.config.ts`, `.js`, or `.json` — the first one found in a
 * directory wins, discovered by walking up from the current working directory
 * (nearest directory wins, stopping at the git repository root). A config in
 * the current working directory itself always applies; configs in parent
 * directories apply only inside a git repository.
 *
 * @example
 * ```ts
 * // commit-sentinel.config.ts
 * import { defineConfig, defineRule } from '@silverwalls-labs/commit-sentinel';
 *
 * const noWipRule = defineRule({
 *   meta: {
 *     name: 'no-wip',
 *     description: 'Subject must not start with WIP',
 *     category: 'content',
 *     requiresGit: false,
 *     defaultSeverity: 'error',
 *   },
 *   validate({ commit }) {
 *     if (commit.subject?.toUpperCase().startsWith('WIP')) {
 *       return [{ message: 'WIP commits are not allowed.' }];
 *     }
 *     return [];
 *   },
 * });
 *
 * export default defineConfig({
 *   extends: 'conventional',
 *   plugins: [noWipRule],
 *   rules: {
 *     'subject-max-length': ['warn', { max: 72 }],
 *     'signed': 'off',
 *   },
 * });
 * ```
 */
export interface UserConfig {
  /** Name of a built-in preset to extend (`"strict"`, `"conventional"`, `"angular"`, or `"hardened"`). */
  extends?: string;
  /** Per-rule overrides applied on top of the preset. */
  rules?: Record<string, RuleConfig>;
  /**
   * Custom rules created with `defineRule()`.
   *
   * Each plugin rule is enabled automatically at its `meta.defaultSeverity`.
   * Add an entry under {@link rules} (keyed by the rule's `meta.name`) to
   * override its severity/options or turn it `'off'`. Plugin names must not
   * collide with built-in rules or with each other.
   */
  plugins?: Rule[];
  /**
   * Controls the built-in ignore patterns for git-generated commit messages
   * (merge, revert/reapply, `fixup!`/`squash!`/`amend!`): `true` keeps all of
   * them, `false` disables all of them.
   *
   * Without it the preset decides. Every preset but `hardened` keeps all of
   * them, so validation short-circuits to valid for messages git writes
   * itself. `hardened` keeps only `merge`, and only for commits with two or
   * more parents.
   */
  defaultIgnores?: boolean;
  /**
   * Custom ignore predicates, additive to the defaults.
   *
   * Each receives the full raw commit message and returns `true` to skip
   * validation entirely. Ignored commits are reported distinctly (see
   * `ValidationReport.ignored` / `ignoredBy`), never silently dropped.
   * Predicate names must be unique and must not collide with the built-in
   * pattern names.
   */
  ignores?: ReadonlyArray<IgnorePredicate>;
}

/**
 * Identity helper that provides type-safe autocompletion for config files.
 *
 * @param config - The user configuration object.
 * @returns The same config, unchanged.
 */
export function defineConfig(config: UserConfig): UserConfig {
  return config;
}
