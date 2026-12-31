import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { GitMeta } from '../../src/git.ts';
import { parseCommit } from '../../src/parser.ts';
import type { Rule, RuleProblem } from '../../src/rules/types.ts';

/**
 * The problems `rule` finds in `message`, with default options and no git
 * metadata unless given.
 */
export function checkMessage<Options extends object>(
  rule: Rule<Options>,
  message: string,
  options?: Options,
  git?: GitMeta | null,
): RuleProblem[] {
  return rule.validate({
    commit: parseCommit(message),
    git: git ?? null,
    options: options ?? ({} as Options),
  });
}

/** The expected `validateOptions` problem message for a numeric limit option, by key. */
const LIMIT_OPTION_MESSAGES = {
  max: /positive integer/,
  min: /non-negative integer/,
} as const;

/**
 * The `validateOptions` tests of a rule with one numeric option: each `valid`
 * value and no option at all are accepted, each `invalid` value gives one
 * problem with the message for that option.
 */
export function describeLimitOption<Key extends 'max' | 'min'>(
  rule: Rule<{ [K in Key]?: number }>,
  key: Key,
  values: { valid: readonly number[]; invalid: readonly unknown[] },
): void {
  describe('validateOptions', () => {
    for (const value of values.valid) {
      it(`accepts ${key} ${value}`, () => {
        assert.equal(rule.validateOptions!({ [key]: value } as { [K in Key]?: number }).length, 0);
      });
    }
    it(`accepts no ${key}`, () => {
      assert.equal(rule.validateOptions!({}).length, 0);
    });
    for (const value of values.invalid) {
      it(`rejects ${key} ${JSON.stringify(value)}`, () => {
        const problems = rule.validateOptions!({ [key]: value } as { [K in Key]?: number });
        assert.equal(problems.length, 1);
        assert.match(problems[0]!.message, LIMIT_OPTION_MESSAGES[key]);
      });
    }
  });
}
