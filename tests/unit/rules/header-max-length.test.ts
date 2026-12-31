import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { headerMaxLengthRule } from '../../../src/rules/header-max-length.ts';
import { checkMessage, describeLimitOption } from '../../helpers/rule.ts';

const run = (message: string, max: number) => checkMessage(headerMaxLengthRule, message, { max });

describe('header-max-length rule', () => {
  it('accepts header within limit', () => {
    assert.equal(run('feat: add login', 100).length, 0);
  });

  it('rejects header exceeding limit', () => {
    const long = `feat: ${'a'.repeat(100)}`;
    const problems = run(long, 100);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /exceeds maximum of 100/);
  });

  it('accepts header at exact limit', () => {
    // 'feat: ' is 6 chars, so subject needs to be 94
    const msg = `feat: ${'a'.repeat(94)}`;
    assert.equal(run(msg, 100).length, 0);
  });

  describeLimitOption(headerMaxLengthRule, 'max', { valid: [100], invalid: [3.5, -1, 0, 'big'] });
});
