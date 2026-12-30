import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseCommit } from '../../../src/parser.ts';
import { authorNameRule } from '../../../src/rules/author-name.ts';

const commit = parseCommit('feat: add login');

describe('author-name rule', () => {
  it('returns empty when git is null', () => {
    const problems = authorNameRule.validate({
      commit,
      git: null,
      options: { pattern: '^\\S+ \\S+$' },
    });
    assert.equal(problems.length, 0);
  });

  it('accepts a name matching the pattern', () => {
    const problems = authorNameRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', authorName: 'Ada Lovelace', signed: false },
      options: { pattern: '^\\S+ \\S+$' },
    });
    assert.equal(problems.length, 0);
  });

  it('rejects a name not matching the pattern with the exact message', () => {
    const problems = authorNameRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', authorName: 'root', signed: false },
      options: { pattern: '^\\S+ \\S+$' },
    });
    assert.equal(problems.length, 1);
    assert.equal(problems[0]!.message, 'Author name "root" does not match pattern /^\\S+ \\S+$/.');
    assert.equal(
      problems[0]!.suggestion,
      'Configure your git name with: git config user.name "<Your Name>".',
    );
  });

  it('returns empty when the metadata has no author name', () => {
    const problems = authorNameRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', signed: false },
      options: { pattern: '^\\S+ \\S+$' },
    });
    assert.equal(problems.length, 0);
  });

  it('reports an invalid regex as a problem instead of throwing', () => {
    const problems = authorNameRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', authorName: 'Ada Lovelace', signed: false },
      options: { pattern: '(' },
    });
    assert.equal(problems.length, 1);
    assert.equal(problems[0]!.message, 'Invalid author-name pattern: "(".');
  });

  it('reports an invalid pattern even when the field is absent', () => {
    const problems = authorNameRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', signed: false },
      options: { pattern: '(' },
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /Invalid author-name pattern/);
  });

  it('defaults to matching any name', () => {
    const problems = authorNameRule.validate({
      commit,
      git: { authorEmail: 'ada@example.com', authorName: 'root', signed: false },
      options: {},
    });
    assert.equal(problems.length, 0);
  });

  describe('validateOptions', () => {
    it('returns empty for valid pattern', () => {
      assert.equal(authorNameRule.validateOptions!({ pattern: '^\\S+ \\S+$' }).length, 0);
    });

    it('returns empty for default options', () => {
      assert.equal(authorNameRule.validateOptions!({}).length, 0);
    });

    it('reports invalid regex', () => {
      const problems = authorNameRule.validateOptions!({ pattern: '[invalid' });
      assert.equal(problems.length, 1);
      assert.equal(problems[0]!.message, 'Invalid author-name pattern: "[invalid".');
    });

    it('reports non-string pattern', () => {
      const problems = authorNameRule.validateOptions!({ pattern: 42 as unknown as string });
      assert.equal(problems.length, 1);
      assert.equal(
        problems[0]!.message,
        'Invalid author-name pattern: "42". "pattern" must be a string.',
      );
    });
  });
});
