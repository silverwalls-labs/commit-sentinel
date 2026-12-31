import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseCommit } from '../../../src/parser.ts';
import { scopePatternRule } from '../../../src/rules/scope-pattern.ts';

function run(message: string, pattern?: string) {
  return scopePatternRule.validate({
    commit: parseCommit(message),
    git: null,
    options: pattern === undefined ? {} : { pattern },
  });
}

describe('scope-pattern rule', () => {
  it('accepts a scope matching the pattern', () => {
    assert.equal(run('feat(api): add endpoint', '^api$').length, 0);
  });

  it('rejects a scope not matching the pattern with the exact message', () => {
    const problems = run('feat(db): add migration', '^api$');
    assert.equal(problems.length, 1);
    assert.equal(problems[0]!.message, 'Scope "db" does not match pattern /^api$/.');
    assert.equal(problems[0]!.suggestion, undefined);
  });

  it('matches anywhere without anchors', () => {
    assert.equal(run('feat(rapid): x', 'api').length, 0);
    assert.equal(run('feat(rapid): x', '^api$').length, 1);
  });

  it('tests the whole text between the parentheses', () => {
    assert.equal(run('feat(api,web): x', '^api,web$').length, 0);
    assert.equal(run('feat(api,web): x', '^api$').length, 1);
  });

  it('passes when no scope is present', () => {
    assert.equal(run('feat: add login', '^api$').length, 0);
  });

  it('passes when the header cannot be parsed', () => {
    assert.equal(run('not a conventional header', '^api$').length, 0);
  });

  it('checks nothing without a pattern', () => {
    assert.equal(run('feat(db): x').length, 0);
  });

  it('reports an invalid pattern in validate, with and without a scope', () => {
    for (const message of ['feat(api): x', 'feat: x']) {
      const problems = run(message, '(');
      assert.equal(problems.length, 1);
      assert.equal(problems[0]!.message, 'Invalid scope-pattern pattern: "(".');
      assert.equal(problems[0]!.suggestion, 'Check the regex syntax in your config.');
    }
  });

  describe('validateOptions', () => {
    it('returns empty for default options', () => {
      assert.equal(scopePatternRule.validateOptions!({}).length, 0);
    });

    it('returns empty for a valid pattern', () => {
      assert.equal(scopePatternRule.validateOptions!({ pattern: '^api$' }).length, 0);
    });

    it('reports an invalid pattern with the exact message', () => {
      const problems = scopePatternRule.validateOptions!({ pattern: '(' });
      assert.equal(problems.length, 1);
      assert.equal(problems[0]!.message, 'Invalid scope-pattern pattern: "(".');
      assert.equal(problems[0]!.suggestion, 'Check the regex syntax in your config.');
    });

    it('reports a non-string pattern', () => {
      const problems = scopePatternRule.validateOptions!({
        pattern: 123 as unknown as string,
      });
      assert.equal(problems.length, 1);
      assert.equal(
        problems[0]!.message,
        'Invalid scope-pattern pattern: "123". "pattern" must be a string.',
      );
    });
  });
});
