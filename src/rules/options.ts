import type { RuleProblem } from './types.ts';

/** Options shared by every rule with a `max` option. */
export interface MaxOptions {
  max?: number;
}

/** Options shared by every rule with a `min` option. */
export interface MinOptions {
  min?: number;
}

/** Options shared by every rule with an `allowed` list option. */
export interface AllowedOptions {
  allowed?: string[];
}

/** Whether `value` is an array of strings. */
export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
 * Validate an integer option against a minimum. An absent option is valid;
 * `Number.isInteger` already returns false for a value that is not a number.
 */
function checkIntegerOption(
  value: unknown,
  name: string,
  minimum: number,
  requirement: string,
): RuleProblem[] {
  if (value === undefined) return [];
  if (!Number.isInteger(value) || (value as number) < minimum) {
    return [{ message: `"${name}" must be a ${requirement}, got: ${JSON.stringify(value)}.` }];
  }
  return [];
}

/**
 * Validate a `max` option for a rule's `validateOptions`: absent is valid,
 * otherwise a positive integer.
 */
export function checkMaxOption(options: MaxOptions): RuleProblem[] {
  return checkIntegerOption(options.max, 'max', 1, 'positive integer');
}

/**
 * Validate a `min` option for a rule's `validateOptions`: absent is valid,
 * otherwise a non-negative integer — zero is valid.
 */
export function checkMinOption(options: MinOptions): RuleProblem[] {
  return checkIntegerOption(options.min, 'min', 0, 'non-negative integer');
}

/**
 * Validate an `allowed` option for a rule's `validateOptions`: absent is
 * valid, otherwise a non-empty array of strings.
 */
export function checkAllowedOption(options: AllowedOptions): RuleProblem[] {
  if (options.allowed === undefined) return [];
  if (!Array.isArray(options.allowed)) {
    return [{ message: '"allowed" must be an array of strings.' }];
  }
  const invalid = options.allowed.filter((v) => typeof v !== 'string');
  if (invalid.length > 0) {
    return [{ message: `"allowed" must contain only strings, got: ${invalid.map((v) => typeof v).join(', ')}.` }];
  }
  if (options.allowed.length === 0) {
    return [{ message: '"allowed" must not be empty — to disable the rule, set it to \'off\' instead.' }];
  }
  return [];
}

/**
 * Validate a `case` option for a rule's `validateOptions`: absent is valid,
 * otherwise one of the rule's `cases`.
 */
export function checkCaseOption(value: unknown, cases: readonly string[]): RuleProblem[] {
  if (value === undefined) return [];
  if (!cases.includes(value as string)) {
    return [
      { message: `Invalid case option ${JSON.stringify(value)}. Must be one of: ${cases.join(', ')}.` },
    ];
  }
  return [];
}
