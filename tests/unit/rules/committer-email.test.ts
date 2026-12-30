import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseCommit } from '../../../src/parser.ts';
import { committerEmailRule } from '../../../src/rules/committer-email.ts';

const commit = parseCommit('feat: add login');

describe('committer-email rule', () => {
  it('returns empty when git is null', () => {
    const problems = committerEmailRule.validate({
      commit,
      git: null,
      options: { pattern: '@company\\.com$' },
    });
    assert.equal(problems.length, 0);
  });

  it('accepts an email matching the pattern', () => {
    const problems = committerEmailRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', committerEmail: 'bob@company.com', signed: false },
      options: { pattern: '@company\\.com$' },
    });
    assert.equal(problems.length, 0);
  });

  it('rejects an email not matching the pattern with the exact message', () => {
    const problems = committerEmailRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', committerEmail: 'root@example.com', signed: false },
      options: { pattern: '@company\\.com$' },
    });
    assert.equal(problems.length, 1);
    assert.equal(
      problems[0]!.message,
      'Committer email "root@example.com" does not match pattern /@company\\.com$/.',
    );
    assert.equal(
      problems[0]!.suggestion,
      'Configure your git email with: git config user.email "<valid-email>". ' +
        'Commits made or merged on github.com have noreply@github.com as committer.',
    );
  });

  it('returns empty when the metadata has no committer email', () => {
    const problems = committerEmailRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', signed: false },
      options: { pattern: '@company\\.com$' },
    });
    assert.equal(problems.length, 0);
  });

  it('reports an invalid regex as a problem instead of throwing', () => {
    const problems = committerEmailRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', committerEmail: 'bob@company.com', signed: false },
      options: { pattern: '(' },
    });
    assert.equal(problems.length, 1);
    assert.equal(problems[0]!.message, 'Invalid committer-email pattern: "(".');
  });

  it('defaults to matching any email', () => {
    const problems = committerEmailRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', committerEmail: 'root@example.com', signed: false },
      options: {},
    });
    assert.equal(problems.length, 0);
  });

  describe('validateOptions', () => {
    it('returns empty for valid pattern', () => {
      assert.equal(committerEmailRule.validateOptions!({ pattern: '@company\\.com$' }).length, 0);
    });

    it('returns empty for default options', () => {
      assert.equal(committerEmailRule.validateOptions!({}).length, 0);
    });

    it('reports invalid regex', () => {
      const problems = committerEmailRule.validateOptions!({ pattern: '[invalid' });
      assert.equal(problems.length, 1);
      assert.equal(problems[0]!.message, 'Invalid committer-email pattern: "[invalid".');
    });

    it('reports non-string pattern', () => {
      const problems = committerEmailRule.validateOptions!({ pattern: 42 as unknown as string });
      assert.equal(problems.length, 1);
      assert.equal(
        problems[0]!.message,
        'Invalid committer-email pattern: "42". "pattern" must be a string.',
      );
    });
  });
});
