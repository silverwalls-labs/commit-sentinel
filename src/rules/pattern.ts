import type { RuleProblem } from './types.ts';

/** Options shared by every rule that tests a value against a regex `pattern`. */
export interface PatternOptions {
  pattern?: string;
}

/**
 * Compile a user-supplied `pattern`. Returns the RegExp, or the problem to
 * report when the pattern does not compile. The type is not checked here —
 * that is {@link checkPatternOption}'s job, and configs that bypass the
 * loader are expected to pass a string.
 *
 * @param ruleName - The rule identifier used in the problem message.
 * @param pattern - The regex source from the config.
 * @param flags - Optional regex flags (e.g. `"im"`).
 * @returns The compiled RegExp, or the problem describing the failure.
 */
export function compilePattern(ruleName: string, pattern: string, flags?: string): RegExp | RuleProblem {
  try {
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
    return new RegExp(pattern, flags);
  } catch {
    return {
      message: `Invalid ${ruleName} pattern: "${pattern}".`,
      suggestion: 'Check the regex syntax in your config.',
    };
  }
}

/**
 * Validate a `pattern` option for a rule's `validateOptions`: an absent
 * pattern is valid — each rule decides what it means (check nothing, or
 * fall back to its own default) — a non-string is reported, and a string
 * must compile.
 *
 * @param ruleName - The rule identifier used in the problem messages.
 * @param pattern - The `pattern` option value, if any.
 * @returns The problems found — empty when the option is usable.
 */
export function checkPatternOption(
  ruleName: string,
  pattern: string | undefined,
): RuleProblem[] {
  if (pattern === undefined) return [];
  if (typeof pattern !== 'string') {
    return [
      {
        message: `Invalid ${ruleName} pattern: "${String(pattern)}". "pattern" must be a string.`,
        suggestion: 'Check the regex syntax in your config.',
      },
    ];
  }
  const compiled = compilePattern(ruleName, pattern);
  return compiled instanceof RegExp ? [] : [compiled];
}
