import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { bodyMaxLineLengthRule } from '../../../src/rules/body-max-line-length.ts';
import { checkMessage, describeLimitOption } from '../../helpers/rule.ts';

const run = (message: string, max: number) => checkMessage(bodyMaxLineLengthRule, message, { max });

describe('body-max-line-length rule', () => {
  it('accepts body within limit', () => {
    assert.equal(run('feat: add\n\nShort body.', 100).length, 0);
  });

  it('rejects body with long lines', () => {
    const longLine = 'a'.repeat(101);
    const problems = run(`feat: add\n\n${longLine}`, 100);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /exceed the maximum of 100/);
  });

  it('skips when no body', () => {
    assert.equal(run('feat: add', 100).length, 0);
  });

  it('counts violations across multiple lines', () => {
    const longLine = 'a'.repeat(101);
    const problems = run(`feat: add\n\n${longLine}\nok\n${longLine}`, 100);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /2 body line/);
  });

  it('reports short violating lines without truncation marker', () => {
    const problems = run('feat: add\n\nthis line is long', 10);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /exceed the maximum of 10/);
  });

  it('exempts long lines whose overflow is caused by a URL', () => {
    assert.equal(run(`feat: add\n\nSee https://example.com/${'a'.repeat(100)}`, 100).length, 0);
  });

  it('rejects long lines that remain too long without their URLs', () => {
    const problems = run(`feat: add\n\n${'a'.repeat(101)} https://example.com/x`, 100);
    assert.equal(problems.length, 1);
  });

  describeLimitOption(bodyMaxLineLengthRule, 'max', { valid: [100], invalid: [3.5, -1, 0, 'big'] });
});
