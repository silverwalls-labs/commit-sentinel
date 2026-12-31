import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseCommit } from '../../../src/parser.ts';
import { messagePatternRule } from '../../../src/rules/message-pattern.ts';

function run(message: string, pattern?: string) {
  return messagePatternRule.validate({
    commit: parseCommit(message),
    git: null,
    options: pattern === undefined ? {} : { pattern },
  });
}

const FULL_MESSAGE_PATTERN = String.raw`^feat: add x\n\nbecause\n\nRefs #1$`;

describe('message-pattern rule', () => {
  it('accepts a message matching the pattern', () => {
    assert.equal(run('ABC-123 Fix the login', String.raw`^[A-Z]+-\d+ .+`).length, 0);
  });

  it('rejects a mismatch with the exact message and suggestion', () => {
    const problems = run('feat: add x', '^ABC');
    assert.equal(problems.length, 1);
    assert.equal(problems[0]!.message, 'Commit message does not match pattern /^ABC/.');
    assert.equal(
      problems[0]!.suggestion,
      'The pattern is tested against the whole message, from the header to the last footer.',
    );
  });

  it('tests a pattern on the body', () => {
    const pattern = String.raw`(?m:^because$)`;
    assert.equal(run('feat: x\n\nbecause', pattern).length, 0);
    assert.equal(run('feat: x\n\nwhy', pattern).length, 1);
  });

  it('tests a pattern on a footer', () => {
    assert.equal(run('feat: x\n\nRefs #1', String.raw`(?m:^Refs #\d+$)`).length, 0);
    assert.equal(run('feat: x\n\nRefs #1', String.raw`(?m:^Fixes #\d+$)`).length, 1);
  });

  it('supports inline flags', () => {
    assert.equal(run('feat: add x', '(?i:^FEAT: ADD X$)').length, 0);
  });

  it('compiles the pattern without flags', () => {
    assert.equal(run('feat: x', '^FEAT').length, 1);
    assert.equal(run('feat: x\n\nbecause', '^because$').length, 1);
  });

  it('escapes real line breaks in the problem message', () => {
    const problems = run('feat: x', '^.+\n\nRefs');
    assert.equal(problems.length, 1);
    assert.equal(
      problems[0]!.message,
      'Commit message does not match pattern /^.+\\n\\nRefs/.',
    );
  });

  it('tests the same text for hook and CI whitespace variants', () => {
    const messages = [
      'feat: add x\n\nbecause\n\nRefs #1',
      'feat: add x\n\nbecause\n\nRefs #1\n',
      'feat: add x\r\n\r\nbecause\r\n\r\nRefs #1\r\n',
      'feat: add x\n\n\n\nbecause\n\nRefs #1',
      'feat: add x  \n\nbecause\n\nRefs #1',
      '\n\nfeat: add x\n\nbecause\n\nRefs #1',
      '  feat: add x\n\nbecause\n\nRefs #1',
      'feat: add x\n\n\nbecause  \n\n\n\nRefs #1\n',
    ];
    for (const message of messages) {
      assert.equal(run(message, FULL_MESSAGE_PATTERN).length, 0, JSON.stringify(message));
    }
  });

  it('tests an empty message like any other', () => {
    assert.equal(run('', '^$').length, 0);
    assert.equal(run('', '.').length, 1);
  });

  it('keeps spaces inside a line and indentation', () => {
    const pattern = String.raw`^feat: a  b\n\n  - item$`;
    assert.equal(run('feat: a  b\n\n  - item', pattern).length, 0);
    assert.equal(run('feat: a b\n\n  - item', pattern).length, 1);
  });

  it('does not modify commit.raw', () => {
    const commit = parseCommit('feat: add x  \n\n\nbecause\n');
    const raw = commit.raw;
    messagePatternRule.validate({ commit, git: null, options: { pattern: '.' } });
    assert.equal(commit.raw, raw);
  });

  it('cleans a message with a hundred thousand spaces in linear time', () => {
    const message = `feat: x${' '.repeat(100_000)}y`;
    const start = performance.now();
    const problems = run(message, 'y$');
    const elapsed = performance.now() - start;
    assert.equal(problems.length, 0);
    assert.ok(elapsed < 1000, `cleanup took ${elapsed}ms`);
  });

  it('checks nothing without a pattern', () => {
    assert.equal(run('feat: x').length, 0);
  });

  it('reports an invalid pattern in validate', () => {
    const problems = run('feat: x', '(');
    assert.equal(problems.length, 1);
    assert.equal(problems[0]!.message, 'Invalid message-pattern pattern: "(".');
    assert.equal(problems[0]!.suggestion, 'Check the regex syntax in your config.');
  });

  describe('validateOptions', () => {
    it('returns empty for default options', () => {
      assert.equal(messagePatternRule.validateOptions!({}).length, 0);
    });

    it('returns empty for a valid pattern', () => {
      assert.equal(messagePatternRule.validateOptions!({ pattern: '^feat' }).length, 0);
    });

    it('reports an invalid pattern with the exact message', () => {
      const problems = messagePatternRule.validateOptions!({ pattern: '(' });
      assert.equal(problems.length, 1);
      assert.equal(problems[0]!.message, 'Invalid message-pattern pattern: "(".');
      assert.equal(problems[0]!.suggestion, 'Check the regex syntax in your config.');
    });

    it('reports a non-string pattern', () => {
      const problems = messagePatternRule.validateOptions!({
        pattern: 123 as unknown as string,
      });
      assert.equal(problems.length, 1);
      assert.equal(
        problems[0]!.message,
        'Invalid message-pattern pattern: "123". "pattern" must be a string.',
      );
    });
  });
});
