import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { bodyMaxLineLengthRule } from '../../../src/rules/body-max-line-length.ts';
import { footerMaxLineLengthRule } from '../../../src/rules/footer-max-line-length.ts';
import { headerMaxLengthRule } from '../../../src/rules/header-max-length.ts';
import { subjectMaxLengthRule } from '../../../src/rules/subject-max-length.ts';
import { maxCommitsRule } from '../../../src/rules/max-commits.ts';
import { bodyMinLengthRule } from '../../../src/rules/body-min-length.ts';
import { subjectMinLengthRule } from '../../../src/rules/subject-min-length.ts';
import { typeEnumRule } from '../../../src/rules/type-enum.ts';
import { scopeEnumRule } from '../../../src/rules/scope-enum.ts';
import { scopeCaseRule } from '../../../src/rules/scope-case.ts';
import { subjectCaseRule } from '../../../src/rules/subject-case.ts';

describe('shared option checks', () => {
  describe('max rules', () => {
    const rules = [
      ['body-max-line-length', bodyMaxLineLengthRule],
      ['footer-max-line-length', footerMaxLineLengthRule],
      ['header-max-length', headerMaxLengthRule],
      ['subject-max-length', subjectMaxLengthRule],
      ['max-commits', maxCommitsRule],
    ] as const;

    for (const [name, rule] of rules) {
      describe(name, () => {
        it('accepts an absent max and a positive integer', () => {
          assert.deepEqual(rule.validateOptions!({}), []);
          assert.deepEqual(rule.validateOptions!({ max: 1 }), []);
        });

        it('rejects invalid max values with the full message', () => {
          for (const value of [0, -1, 1.5, '5', null, NaN]) {
            const problems = rule.validateOptions!({ max: value as number });
            assert.equal(problems.length, 1, `max: ${String(value)}`);
            assert.equal(
              problems[0]!.message,
              `"max" must be a positive integer, got: ${JSON.stringify(value)}.`,
            );
          }
        });
      });
    }
  });

  describe('min rules', () => {
    const rules = [
      ['body-min-length', bodyMinLengthRule],
      ['subject-min-length', subjectMinLengthRule],
    ] as const;

    for (const [name, rule] of rules) {
      describe(name, () => {
        it('accepts an absent min, zero, and a positive integer', () => {
          assert.deepEqual(rule.validateOptions!({}), []);
          assert.deepEqual(rule.validateOptions!({ min: 0 }), []);
          assert.deepEqual(rule.validateOptions!({ min: 1 }), []);
        });

        it('rejects invalid min values with the full message', () => {
          for (const value of [-1, 1.5, '5', null, NaN]) {
            const problems = rule.validateOptions!({ min: value as number });
            assert.equal(problems.length, 1, `min: ${String(value)}`);
            assert.equal(
              problems[0]!.message,
              `"min" must be a non-negative integer, got: ${JSON.stringify(value)}.`,
            );
          }
        });
      });
    }
  });

  describe('allowed rules', () => {
    const rules = [
      ['type-enum', typeEnumRule],
      ['scope-enum', scopeEnumRule],
    ] as const;

    for (const [name, rule] of rules) {
      describe(name, () => {
        it('accepts an absent allowed and a non-empty string array', () => {
          assert.deepEqual(rule.validateOptions!({}), []);
          assert.deepEqual(rule.validateOptions!({ allowed: ['feat'] }), []);
        });

        it('reports a non-array allowed with the full message', () => {
          const problems = rule.validateOptions!({ allowed: 'feat' as unknown as string[] });
          assert.equal(problems.length, 1);
          assert.equal(problems[0]!.message, '"allowed" must be an array of strings.');
        });

        it('reports non-string entries with the full message', () => {
          const problems = rule.validateOptions!({ allowed: [42, true] as unknown as string[] });
          assert.equal(problems.length, 1);
          assert.equal(
            problems[0]!.message,
            '"allowed" must contain only strings, got: number, boolean.',
          );
        });

        it('reports an empty allowed with the full message', () => {
          const problems = rule.validateOptions!({ allowed: [] });
          assert.equal(problems.length, 1);
          assert.equal(
            problems[0]!.message,
            '"allowed" must not be empty — to disable the rule, set it to \'off\' instead.',
          );
        });
      });
    }
  });

  describe('case rules', () => {
    const rules = [
      ['scope-case', scopeCaseRule, 'lower, upper'],
      ['subject-case', subjectCaseRule, 'lower, sentence, upper'],
    ] as const;

    for (const [name, rule, cases] of rules) {
      describe(name, () => {
        it('reports an unknown case with the full message', () => {
          const problems = rule.validateOptions!({ case: 'title' as 'lower' });
          assert.equal(problems.length, 1);
          assert.equal(
            problems[0]!.message,
            `Invalid case option "title". Must be one of: ${cases}.`,
          );
        });

        it('reports a non-string case with the full message', () => {
          const problems = rule.validateOptions!({ case: 42 as unknown as 'lower' });
          assert.equal(problems.length, 1);
          assert.equal(
            problems[0]!.message,
            `Invalid case option 42. Must be one of: ${cases}.`,
          );
        });
      });
    }
  });
});
