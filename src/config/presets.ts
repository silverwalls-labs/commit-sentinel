import type { RuleConfig } from '../rules/types.ts';
import { defaultIgnores, hardenedIgnores, type ResolvedIgnore } from '../ignores.ts';

/** A preset is a named collection of default rule configurations. */
export type Preset = Record<string, RuleConfig>;

/**
 * The Conventional Commits types shared by the `conventional` and `hardened`
 * presets. Spread into a new array in each preset: presets are returned to
 * users, who could change them.
 */
const CONVENTIONAL_TYPES = [
  'feat', 'fix', 'build', 'ci', 'docs',
  'perf', 'refactor', 'style', 'test', 'chore', 'revert',
];

/** Minimal preset: only `feat`, `fix`, `chore`, and `revert` types allowed. */
export const strict: Preset = {
  'format': 'error',
  'type-enum': ['error', { allowed: ['feat', 'fix', 'chore', 'revert'] }],
  'header-max-length': ['warn', { max: 100 }],
  'subject-min-length': ['error', { min: 1 }],
  'max-commits': ['error', { max: 10 }],
};

/** Conventional Commits preset: all standard types, sensible defaults. */
export const conventional: Preset = {
  'format': 'error',
  'type-enum': ['error', { allowed: [...CONVENTIONAL_TYPES] }],
  'header-max-length': ['warn', { max: 100 }],
  'subject-min-length': ['error', { min: 1 }],
  'subject-case': ['warn', { case: 'lower' }],
  'subject-no-trailing-period': 'error',
  'max-commits': ['error', { max: 10 }],
};

/** Angular commit guidelines preset: stricter casing and 100-char limit on every line. */
export const angular: Preset = {
  'format': 'error',
  'type-enum': [
    'error',
    {
      allowed: ['build', 'ci', 'docs', 'feat', 'fix', 'perf', 'refactor', 'revert', 'test'],
    },
  ],
  'header-max-length': ['error', { max: 100 }],
  'subject-min-length': ['error', { min: 1 }],
  'scope-case': ['error', { case: 'lower' }],
  'subject-case': ['error', { case: 'lower' }],
  'subject-no-trailing-period': 'error',
  'body-max-line-length': ['error', { max: 100 }],
  'footer-max-line-length': ['error', { max: 100 }],
  'breaking-change': ['error', { requireFooter: true }],
  'max-commits': ['error', { max: 10 }],
};

/**
 * Hardened preset: every built-in rule enabled at `error` severity.
 *
 * Rules whose defaults are pass-through stay configurable: `scope-enum`
 * and `scope-pattern` allow any scope, `message-pattern` accepts any
 * message, and `author-email`, `author-name` and `committer-email` match
 * any value until their options are overridden.
 *
 * It also ignores fewer commits than the other presets — see
 * {@link getPresetIgnores}.
 */
export const hardened: Preset = {
  'format': 'error',
  'type-enum': ['error', { allowed: [...CONVENTIONAL_TYPES] }],
  'scope-enum': 'error',
  'scope-pattern': 'error',
  'scope-required': 'error',
  'scope-case': ['error', { case: 'lower' }],
  'subject-max-length': ['error', { max: 72 }],
  'subject-min-length': ['error', { min: 1 }],
  'subject-case': ['error', { case: 'lower' }],
  'subject-no-trailing-period': 'error',
  'header-max-length': ['error', { max: 100 }],
  'message-pattern': 'error',
  'body-required': 'error',
  'body-min-length': ['error', { min: 20 }],
  'body-max-line-length': ['error', { max: 100 }],
  'footer-leading-blank': 'error',
  'footer-max-line-length': ['error', { max: 100 }],
  'breaking-change': ['error', { requireFooter: true }],
  'references-required': 'error',
  'author-email': 'error',
  'author-name': 'error',
  'committer-email': 'error',
  'signed': 'error',
  'signed-off-by': 'error',
  'co-authored-by': 'error',
  'agent-attribution': 'error',
  'max-commits': ['error', { max: 5 }],
};

const presets: Record<string, Preset> = { strict, conventional, angular, hardened };

/** Names of the built-in presets, in declaration order. */
export const PRESET_NAMES: string[] = Object.keys(presets);

/**
 * Look up a built-in preset by name.
 *
 * @param name - One of `"strict"`, `"conventional"`, `"angular"`, or `"hardened"`.
 * @returns The preset's rule configuration map.
 * @throws When the name does not match any built-in preset.
 */
export function getPreset(name: string): Preset {
  if (!Object.hasOwn(presets, name)) {
    throw new Error(
      `Unknown preset "${name}". Available presets: ${PRESET_NAMES.join(', ')}.`,
    );
  }
  return presets[name]!;
}

/**
 * The built-in ignore patterns a preset keeps when the config does not set
 * `defaultIgnores`. Separate from {@link Preset}, which holds only rules.
 *
 * @param name - The name of a built-in preset.
 * @returns All default patterns, or only real merges for `"hardened"`.
 */
export function getPresetIgnores(name: string): ReadonlyArray<ResolvedIgnore> {
  return name === 'hardened' ? hardenedIgnores : defaultIgnores;
}
