import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import type { GitMeta } from '../../../src/git.ts';
import { authorEmailRule } from '../../../src/rules/author-email.ts';
import type { PatternOptions } from '../../../src/rules/pattern.ts';
import { checkMessage } from '../../helpers/rule.ts';

const run = (git: GitMeta | null, options: PatternOptions) =>
  checkMessage(authorEmailRule, 'feat: add login', options, git);

describe('author-email rule', () => {
  it('returns empty when git is null', () => {
    const problems = run(null, { pattern: '^.+@company\\.com$' });
    assert.equal(problems.length, 0);
  });

  it('accepts email matching pattern', () => {
    const problems = run(
      { authorEmail: 'user@company.com', signed: false },
      { pattern: '^.+@company\\.com$' },
    );
    assert.equal(problems.length, 0);
  });

  it('rejects email not matching pattern', () => {
    const problems = run(
      { authorEmail: 'user@gmail.com', signed: false },
      { pattern: '^.+@company\\.com$' },
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /does not match pattern/);
  });

  it('reports an invalid regex as a problem instead of throwing', () => {
    const problems = run({ authorEmail: 'user@company.com', signed: false }, { pattern: '(' });
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /Invalid author-email pattern/);
  });

  describe('validateOptions', () => {
    it('returns empty for valid pattern', () => {
      assert.equal(authorEmailRule.validateOptions!({ pattern: '^.+@company\\.com$' }).length, 0);
    });

    it('returns empty for default options', () => {
      assert.equal(authorEmailRule.validateOptions!({}).length, 0);
    });

    it('reports invalid regex', () => {
      const problems = authorEmailRule.validateOptions!({ pattern: '[invalid' });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /Invalid author-email pattern/);
    });

    it('reports non-string pattern', () => {
      const problems = authorEmailRule.validateOptions!({ pattern: 42 as unknown as string });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /Invalid author-email pattern/);
    });
  });
});
