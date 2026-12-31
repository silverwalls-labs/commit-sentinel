import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { bodyMinLengthRule } from '../../../src/rules/body-min-length.ts';
import { checkMessage, describeLimitOption } from '../../helpers/rule.ts';

const run = (message: string, min: number) => checkMessage(bodyMinLengthRule, message, { min });

describe('body-min-length rule', () => {
  it('accepts body meeting the minimum', () => {
    assert.equal(run('feat: add login\n\nAdd the login flow with session handling.', 20).length, 0);
  });

  it('rejects body below the minimum', () => {
    const problems = run('feat: add login\n\nTiny body.', 20);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /at least 20/);
  });

  it('accepts body at the exact minimum', () => {
    const body = 'a'.repeat(20);
    assert.equal(run(`feat: add login\n\n${body}`, 20).length, 0);
  });

  it('skips when body is null', () => {
    assert.equal(run('feat: add login', 20).length, 0);
  });

  describeLimitOption(bodyMinLengthRule, 'min', { valid: [20], invalid: [3.5, -1, 'ten'] });
});
