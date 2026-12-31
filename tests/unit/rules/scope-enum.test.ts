import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { scopeEnumRule } from '../../../src/rules/scope-enum.ts';
import { checkMessage } from '../../helpers/rule.ts';

const run = (message: string, allowed: string[]) => checkMessage(scopeEnumRule, message, { allowed });

describe('scope-enum rule', () => {
  it('accepts allowed scope', () => {
    assert.equal(run('feat(api): add endpoint', ['api', 'ui']).length, 0);
  });

  it('rejects disallowed scope', () => {
    const problems = run('feat(db): add migration', ['api', 'ui']);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /Scope "db" is not allowed/);
  });

  it('passes when no scope is present', () => {
    assert.equal(run('feat: add login', ['api']).length, 0);
  });

  it('passes with empty allowed list', () => {
    assert.equal(run('feat(anything): goes', []).length, 0);
  });

  describe('validateOptions', () => {
    it('returns empty for valid options', () => {
      assert.equal(scopeEnumRule.validateOptions!({ allowed: ['api', 'ui'] }).length, 0);
    });

    it('returns empty for default options', () => {
      assert.equal(scopeEnumRule.validateOptions!({}).length, 0);
    });

    it('reports non-array allowed', () => {
      const problems = scopeEnumRule.validateOptions!({ allowed: 'api' as unknown as string[] });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /must be an array of strings/);
    });

    it('reports non-string entries in allowed', () => {
      const problems = scopeEnumRule.validateOptions!({ allowed: [123 as unknown as string] });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /must contain only strings/);
    });

    it('reports empty allowed list', () => {
      const problems = scopeEnumRule.validateOptions!({ allowed: [] });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /"allowed" must not be empty/);
    });
  });
});
