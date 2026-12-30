import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseCommit } from '../../../src/parser.ts';
import { scopeCaseRule } from '../../../src/rules/scope-case.ts';

function run(message: string, caseOption?: 'lower' | 'upper') {
  return scopeCaseRule.validate({
    commit: parseCommit(message),
    git: null,
    options: caseOption === undefined ? {} : { case: caseOption },
  });
}

describe('scope-case rule', () => {
  it('accepts a lowercase scope with lower case', () => {
    assert.equal(run('feat(api): add endpoint', 'lower').length, 0);
  });

  it('rejects an uppercase scope with lower case', () => {
    const problems = run('feat(API): add endpoint', 'lower');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /must be entirely lowercase/);
    assert.equal(problems[0]!.suggestion, 'Change "API" to "api".');
  });

  it('rejects a mixed-case scope with lower case', () => {
    const problems = run('feat(api/UI): add endpoint', 'lower');
    assert.equal(problems.length, 1);
    assert.equal(problems[0]!.suggestion, 'Change "api/UI" to "api/ui".');
  });

  it('accepts an uppercase scope with upper case', () => {
    assert.equal(run('feat(API): add endpoint', 'upper').length, 0);
  });

  it('rejects a lowercase scope with upper case', () => {
    const problems = run('feat(api): add endpoint', 'upper');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /must be entirely uppercase/);
    assert.equal(problems[0]!.suggestion, 'Change "api" to "API".');
  });

  it('accepts a digits-only scope with either case', () => {
    assert.equal(run('feat(123): add endpoint', 'lower').length, 0);
    assert.equal(run('feat(123): add endpoint', 'upper').length, 0);
  });

  it('rejects a scope mixing letters and digits with lower case', () => {
    const problems = run('feat(API2): add endpoint', 'lower');
    assert.equal(problems.length, 1);
    assert.equal(problems[0]!.suggestion, 'Change "API2" to "api2".');
  });

  it('uses lower as default when no case option provided', () => {
    const problems = run('feat(API): add endpoint');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /must be entirely lowercase/);
  });

  it('passes when no scope is present', () => {
    assert.equal(run('feat: add login', 'lower').length, 0);
    assert.equal(run('feat: add login', 'upper').length, 0);
  });

  it('passes when the header is malformed', () => {
    assert.equal(run('bad message', 'lower').length, 0);
  });

  describe('validateOptions', () => {
    it('returns empty for valid case options', () => {
      assert.equal(scopeCaseRule.validateOptions!({ case: 'lower' }).length, 0);
      assert.equal(scopeCaseRule.validateOptions!({ case: 'upper' }).length, 0);
    });

    it('returns empty for a missing case option', () => {
      assert.equal(scopeCaseRule.validateOptions!({}).length, 0);
    });

    it('reports an unknown case value', () => {
      const problems = scopeCaseRule.validateOptions!({ case: 'sentence' as 'lower' });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /"sentence"/);
      assert.match(problems[0]!.message, /Must be one of: lower, upper/);
    });

    it('reports a non-string case value', () => {
      const problems = scopeCaseRule.validateOptions!({ case: 42 as unknown as 'lower' });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /42/);
      assert.match(problems[0]!.message, /Must be one of/);
    });
  });
});
