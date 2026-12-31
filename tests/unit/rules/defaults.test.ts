import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { builtinRules, getRule } from '../../../src/rules/registry.ts';
import { subjectMaxLengthRule } from '../../../src/rules/subject-max-length.ts';
import { headerMaxLengthRule } from '../../../src/rules/header-max-length.ts';
import { bodyMinLengthRule } from '../../../src/rules/body-min-length.ts';
import { bodyMaxLineLengthRule } from '../../../src/rules/body-max-line-length.ts';
import { footerMaxLineLengthRule } from '../../../src/rules/footer-max-line-length.ts';
import { footerLeadingBlankRule } from '../../../src/rules/footer-leading-blank.ts';
import { referencesRequiredRule } from '../../../src/rules/references-required.ts';
import { authorEmailRule } from '../../../src/rules/author-email.ts';
import { breakingChangeRule } from '../../../src/rules/breaking-change.ts';
import { typeEnumRule } from '../../../src/rules/type-enum.ts';
import { scopeEnumRule } from '../../../src/rules/scope-enum.ts';
import { agentAttributionRule } from '../../../src/rules/agent-attribution.ts';
import { maxCommitsRule } from '../../../src/rules/max-commits.ts';
import { fakeCommits } from '../../fixtures/range-rules.ts';
import { checkMessage } from '../../helpers/rule.ts';

describe('rule option defaults', () => {
  it('subject-max-length defaults to 72', () => {
    const long = `feat: ${'a'.repeat(80)}`;
    const problems = checkMessage(subjectMaxLengthRule, long);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /72/);
  });

  it('header-max-length defaults to 100', () => {
    const long = `feat: ${'a'.repeat(100)}`;
    const problems = checkMessage(headerMaxLengthRule, long);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /100/);
  });

  it('body-min-length defaults to 20', () => {
    const problems = checkMessage(bodyMinLengthRule, 'feat: add\n\nTiny body.');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /at least 20/);
  });

  it('body-max-line-length defaults to 100', () => {
    const long = `feat: add\n\n${'a'.repeat(101)}`;
    const problems = checkMessage(bodyMaxLineLengthRule, long);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /100/);
  });

  it('footer-max-line-length defaults to 100', () => {
    const problems = checkMessage(footerMaxLineLengthRule, `feat: add\n\nReviewed-by: ${'a'.repeat(101)}`);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /100/);
  });

  it('footer-leading-blank defaults to the known trailer tokens', () => {
    const glued = checkMessage(
      footerLeadingBlankRule,
      'feat: add\n\nBody text.\nSigned-off-by: Ada <ada@example.com>',
    );
    assert.equal(glued.length, 1);
    const unknown = checkMessage(footerLeadingBlankRule, 'feat: add\n\nBody text.\nNote: be careful');
    assert.equal(unknown.length, 0);
  });

  it('references-required defaults to GitHub-style references', () => {
    const missing = checkMessage(referencesRequiredRule, 'feat: add');
    assert.equal(missing.length, 1);
    assert.equal(checkMessage(referencesRequiredRule, 'feat: add\n\nFixes #42').length, 0);
  });

  it('author-email defaults to match-all pattern', () => {
    const problems = checkMessage(
      authorEmailRule,
      'feat: add',
      {},
      { authorEmail: 'anything@anywhere.com', signed: false },
    );
    assert.equal(problems.length, 0);
  });

  it('breaking-change defaults requireFooter to false', () => {
    const problems = checkMessage(breakingChangeRule, 'feat!: drop API');
    assert.equal(problems.length, 0);
  });

  it('type-enum with no allowed list passes any type', () => {
    const problems = checkMessage(typeEnumRule, 'anything: goes');
    assert.equal(problems.length, 0);
  });

  it('scope-enum with no allowed list passes any scope', () => {
    const problems = checkMessage(scopeEnumRule, 'feat(anything): goes');
    assert.equal(problems.length, 0);
  });

  it('agent-attribution defaults block all known agents', () => {
    const problems = checkMessage(
      agentAttributionRule,
      'feat: add login\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /Claude Code/);
  });

  it('max-commits defaults to 10', () => {
    const problems = maxCommitsRule.checkRange!({
      range: 'main..HEAD',
      commits: fakeCommits(11),
      commitCount: 11,
      options: {},
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /maximum of 10/);
    assert.equal(maxCommitsRule.checkRange!({
      range: 'main..HEAD',
      commits: fakeCommits(10),
      commitCount: 10,
      options: {},
    }).length, 0);
  });
});

describe('getRule', () => {
  it('returns a known rule', () => {
    const rule = getRule('format');
    assert.ok(rule);
    assert.equal(rule.meta.name, 'format');
  });

  it('returns undefined for unknown rule', () => {
    assert.equal(getRule('nonexistent'), undefined);
  });
});

describe('builtinRules', () => {
  it('keys every rule by its meta.name', () => {
    for (const [name, rule] of builtinRules) {
      assert.equal(rule.meta.name, name);
    }
  });
});
