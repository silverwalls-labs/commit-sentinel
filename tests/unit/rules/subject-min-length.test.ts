import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { subjectMinLengthRule } from '../../../src/rules/subject-min-length.ts';
import { checkMessage, describeLimitOption } from '../../helpers/rule.ts';

const run = (message: string, min: number) => checkMessage(subjectMinLengthRule, message, { min });

describe('subject-min-length rule', () => {
  it('accepts subject meeting minimum', () => {
    assert.equal(run('feat: add login', 3).length, 0);
  });

  it('rejects subject below minimum', () => {
    const problems = run('feat: ab', 5);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /must be at least 5/);
  });

  it('skips when subject is null', () => {
    assert.equal(run('bad message', 1).length, 0);
  });

  it('applies the default min of 1 when no options are given', () => {
    const problems = checkMessage(subjectMinLengthRule, 'feat: a');
    assert.equal(problems.length, 0);
  });

  describeLimitOption(subjectMinLengthRule, 'min', { valid: [3, 0], invalid: [-1, 2.5, 'two'] });
});
