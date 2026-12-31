import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { scopeRequiredRule } from '../../../src/rules/scope-required.ts';
import { checkMessage } from '../../helpers/rule.ts';

const run = (message: string) => checkMessage(scopeRequiredRule, message);

describe('scope-required rule', () => {
  it('accepts commit with scope', () => {
    assert.equal(run('feat(api): add endpoint').length, 0);
  });

  it('rejects commit without scope', () => {
    const problems = run('feat: add login');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /must include a scope/);
  });

  it('skips when type is null (malformed)', () => {
    assert.equal(run('bad message').length, 0);
  });
});
