/**
 * Ignore patterns for git-generated commit messages.
 *
 * Git writes its own messages for merges, reverts, and autosquash commits
 * (`fixup!`/`squash!`/`amend!`). Those never follow the conventional format,
 * so validating them is pure noise — the runner short-circuits to a valid,
 * self-describing "ignored" report when a message matches one of these
 * patterns (see {@link ../runner.ts | validate}).
 *
 * Matching is intentionally conservative: only git's exact productions are
 * recognized (case-sensitive, anchored at column 0, first line only), so a
 * hand-written header like `Merge the two config loaders` is still validated.
 *
 * @module
 */

import type { GitMeta } from './git.ts';

/** A user-supplied ignore predicate — receives the full raw commit message. */
export type IgnorePredicate = (message: string) => boolean;

/** A named ignore entry; the name feeds `ValidationReport.ignoredBy`. */
export interface ResolvedIgnore {
  /** Pattern name reported when it matches (e.g. `"revert"`, `"merge"`). */
  name: string;
  /** Returns `true` when the message should skip validation entirely. */
  test: IgnorePredicate;
  /**
   * `true` when a matching message is not enough: the commit must also have
   * two or more parents. Without git metadata — e.g. in a `commit-msg` hook,
   * where the commit does not exist yet — the message decides alone.
   */
  mergesOnly?: boolean;
}

/** Extract the first line of a message (git never generates multi-line headers). */
function firstLine(message: string): string {
  return message.split(/\r?\n/, 1)[0]!;
}

/** Build a {@link ResolvedIgnore} that tests a regex against the first line. */
function headerIgnore(name: string, re: RegExp): ResolvedIgnore {
  return { name, test: (message) => re.test(firstLine(message)) };
}

/** Matches the messages git and GitHub write for merge commits. */
const mergeIgnore = headerIgnore(
  'merge',
  /^Merge (?:(?:remote-tracking )?branch(?:es)? '|tag '|commit '|pull request #\d+ from )/,
);

/**
 * Built-in ignore patterns for git-generated commit messages.
 *
 * | Name | Matches |
 * |---|---|
 * | `merge` | `Merge branch '…'`, `Merge branches '…' and '…'`, `Merge remote-tracking branch '…'`, `Merge tag '…'`, `Merge commit '…'`, `Merge pull request #N from …` |
 * | `revert` | `Revert "…"` and `Reapply "…"` (git's revert-of-a-revert) |
 * | `fixup` | `fixup! …` (autosquash) |
 * | `squash` | `squash! …` (autosquash) |
 * | `amend` | `amend! …` (autosquash, git ≥ 2.32) |
 *
 * The merge patterns require git's quoted ref name (and GitHub's `from`), and
 * the revert pattern is anchored to the end of the header, so hand-written
 * prose like `Merge branch protection rules` or `Revert "flag" rollout` is
 * still validated.
 *
 * On by default on every preset but `hardened`, which keeps only `merge`, and
 * only for commits with two or more parents. Disable via
 * `defaultIgnores: false` in the config; add custom predicates via `ignores`.
 */
export const defaultIgnores: ReadonlyArray<ResolvedIgnore> = [
  mergeIgnore,
  headerIgnore('revert', /^(?:Revert|Reapply) ".*"$/),
  headerIgnore('fixup', /^fixup! /),
  headerIgnore('squash', /^squash! /),
  headerIgnore('amend', /^amend! /),
];

/**
 * The ignores of the `hardened` preset: merge commits only, and only real ones.
 *
 * An ignored commit skips every rule, and anyone can type a message git would
 * have written. With the full {@link defaultIgnores} an unsigned `fixup! x`
 * would pass the strictest preset.
 */
export const hardenedIgnores: ReadonlyArray<ResolvedIgnore> = [
  { ...mergeIgnore, mergesOnly: true },
];

const builtinIgnoreNames = new Set(defaultIgnores.map((ignore) => ignore.name));

/**
 * Combine the built-in ignores with user-supplied predicates.
 *
 * @param defaultIgnoresEnabled - `false` drops the built-in patterns, `true`
 * keeps all of them, and `undefined` leaves the choice to the preset.
 * @param custom - Custom predicates, appended after the defaults. Each is
 * named after its function name, falling back to `"custom"` for anonymous
 * functions.
 * @param presetIgnores - The built-in patterns the preset keeps.
 * @returns The resolved ignore list (empty when defaults are disabled and no
 * custom predicates are given).
 * @throws When a custom predicate's name collides with a built-in pattern
 * name or with another custom predicate.
 */
export function resolveIgnores(
  defaultIgnoresEnabled: boolean | undefined,
  custom: ReadonlyArray<IgnorePredicate> | undefined,
  presetIgnores: ReadonlyArray<ResolvedIgnore> = defaultIgnores,
): ReadonlyArray<ResolvedIgnore> {
  const resolved: ResolvedIgnore[] = [];
  if (defaultIgnoresEnabled === undefined) resolved.push(...presetIgnores);
  if (defaultIgnoresEnabled === true) resolved.push(...defaultIgnores);
  const customNames = new Set<string>();
  for (const predicate of custom ?? []) {
    const name = predicate.name !== '' ? predicate.name : 'custom';
    if (builtinIgnoreNames.has(name)) {
      throw new Error(
        `Custom ignore "${name}" conflicts with a built-in ignore pattern of the same name.`,
      );
    }
    if (customNames.has(name)) {
      throw new Error(
        `Duplicate custom ignore "${name}": predicate names must be unique.`,
      );
    }
    customNames.add(name);
    resolved.push({ name, test: predicate });
  }
  return resolved;
}

/**
 * Find the first ignore entry matching a commit message.
 *
 * @param message - The raw commit message.
 * @param ignores - The resolved ignore list to test against, in order.
 * @param git - Git metadata for the commit, or `null` for message-only validation.
 * @returns The name of the first matching entry, or `null` when none match.
 */
export function findIgnoreMatch(
  message: string,
  ignores: ReadonlyArray<ResolvedIgnore>,
  git: GitMeta | null = null,
): string | null {
  for (const ignore of ignores) {
    if (ignore.mergesOnly && git?.merge === false) continue;
    if (ignore.test(message)) return ignore.name;
  }
  return null;
}
