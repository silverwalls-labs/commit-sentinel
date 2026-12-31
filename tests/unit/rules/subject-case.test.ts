import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { subjectCaseRule } from '../../../src/rules/subject-case.ts';
import { checkMessage } from '../../helpers/rule.ts';

const run = (message: string, caseOption: 'lower' | 'sentence' | 'upper') =>
  checkMessage(subjectCaseRule, message, { case: caseOption });

describe('subject-case rule', () => {
  it('accepts lowercase start with lower case', () => {
    assert.equal(run('feat: add login', 'lower').length, 0);
  });

  it('rejects uppercase start with lower case', () => {
    const problems = run('feat: Add login', 'lower');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /must start with a lowercase/);
  });

  it('accepts uppercase start with sentence case', () => {
    assert.equal(run('feat: Add login', 'sentence').length, 0);
  });

  it('rejects lowercase start with sentence case', () => {
    const problems = run('feat: add login', 'sentence');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /must start with an uppercase/);
  });

  it('accepts fully uppercase with upper case', () => {
    assert.equal(run('feat: ADD LOGIN', 'upper').length, 0);
  });

  it('rejects mixed case with upper case', () => {
    const problems = run('feat: Add Login', 'upper');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /must be entirely uppercase/);
  });

  it('accepts non-alphabetic first character regardless of case', () => {
    assert.equal(run('feat: 123 numbers', 'lower').length, 0);
    assert.equal(run('feat: 123 numbers', 'sentence').length, 0);
  });

  it('skips when subject is null', () => {
    assert.equal(run('bad message', 'lower').length, 0);
  });

  it('returns empty for unknown case option', () => {
    const problems = checkMessage(subjectCaseRule, 'feat: add login', { case: 'unknown' as 'lower' });
    assert.equal(problems.length, 0);
  });

  it('uses lower as default when no case option provided', () => {
    const problems = checkMessage(subjectCaseRule, 'feat: Add login');
    assert.equal(problems.length, 1);
  });

  describe('validateOptions', () => {
    it('returns empty for valid case option', () => {
      assert.equal(subjectCaseRule.validateOptions!({ case: 'lower' }).length, 0);
      assert.equal(subjectCaseRule.validateOptions!({ case: 'sentence' }).length, 0);
      assert.equal(subjectCaseRule.validateOptions!({ case: 'upper' }).length, 0);
    });

    it('returns empty for default options', () => {
      assert.equal(subjectCaseRule.validateOptions!({}).length, 0);
    });

    it('reports invalid case value', () => {
      const problems = subjectCaseRule.validateOptions!({ case: 'lowr' as 'lower' });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /Must be one of: lower, sentence, upper/);
    });

    it('reports non-string case value', () => {
      const problems = subjectCaseRule.validateOptions!({ case: 42 as unknown as 'lower' });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /Must be one of/);
    });
  });
});
