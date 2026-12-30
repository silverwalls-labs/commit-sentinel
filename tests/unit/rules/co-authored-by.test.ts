import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseCommit } from '../../../src/parser.ts';
import { coAuthoredByRule } from '../../../src/rules/co-authored-by.ts';
import { signedOffByRule } from '../../../src/rules/signed-off-by.ts';

function run(message: string) {
  return coAuthoredByRule.validate({
    commit: parseCommit(message),
    git: null,
    options: {},
  });
}

describe('co-authored-by rule', () => {
  describe('accepts', () => {
    it('a message without any Co-authored-by line', () => {
      assert.equal(run('feat: x').length, 0);
      assert.equal(run('feat: x\n\nBody text.').length, 0);
    });

    it('one and several good lines', () => {
      assert.equal(run('feat: x\n\nCo-authored-by: Jane Doe <jane@example.com>').length, 0);
      const several =
        'feat: x\n\nCo-authored-by: Jane Doe <jane@example.com>\nCo-authored-by: Bob <bob@example.com>';
      assert.equal(run(several).length, 0);
    });

    it('any letter case of the token', () => {
      assert.equal(run('feat: x\n\nCO-AUTHORED-BY: Jane Doe <jane@example.com>').length, 0);
      assert.equal(run('feat: x\n\nco-authored-by: Jane Doe <jane@example.com>').length, 0);
    });

    it('no space after the colon', () => {
      assert.equal(run('feat: x\n\nCo-authored-by:Jane Doe <jane@example.com>').length, 0);
    });

    it('a blank before the colon', () => {
      assert.equal(run('feat: x\n\nCo-authored-by : Jane Doe <jane@example.com>').length, 0);
    });

    it('an address with two @', () => {
      assert.equal(run('feat: x\n\nCo-authored-by: Jane Doe <jane@doe@example.com>').length, 0);
    });

    it('CRLF line endings', () => {
      assert.equal(run('feat: x\r\n\r\nCo-authored-by: Jane Doe <jane@example.com>\r\n').length, 0);
    });

    it('names with accents, brackets and commas', () => {
      assert.equal(run('feat: x\n\nCo-authored-by: Renée Fritze <renee@example.com>').length, 0);
      assert.equal(run('feat: x\n\nCo-authored-by: renovate[bot] <renovate@example.com>').length, 0);
      assert.equal(run('feat: x\n\nCo-authored-by: Doe, Jane <jane@example.com>').length, 0);
    });

    it('good lines followed by more text, as in a GitHub squash message', () => {
      // The parser would glue the trailing text onto the last footer's value
      // and reject a good line; the rule reads the raw lines instead.
      const message =
        'feat: x\n\nCo-authored-by: Jane Doe <jane@example.com>\n' +
        'Co-authored-by: Bob <bob@example.com>\nTrailing text';
      assert.equal(run(message).length, 0);
    });
  });

  describe('rejects', () => {
    const bad: [name: string, line: string, value: string][] = [
      ['no email', 'Co-authored-by: Jane Doe', 'Jane Doe'],
      ['an email only', 'Co-authored-by: jane@example.com', 'jane@example.com'],
      ['an email in brackets only', 'Co-authored-by: <jane@example.com>', '<jane@example.com>'],
      ['a bare @handle', 'Co-authored-by: @jane', '@jane'],
      [
        'an email without brackets',
        'Co-authored-by: Jane Doe jane@example.com',
        'Jane Doe jane@example.com',
      ],
      [
        'an address without an @',
        'Co-authored-by: Jane Doe <no-at-sign>',
        'Jane Doe <no-at-sign>',
      ],
      ['an address ending at the @', 'Co-authored-by: Jane Doe <a@>', 'Jane Doe <a@>'],
      ['an address starting at the @', 'Co-authored-by: Jane Doe <@b>', 'Jane Doe <@b>'],
      [
        'no space before the bracket',
        'Co-authored-by: Jane Doe<jane@example.com>',
        'Jane Doe<jane@example.com>',
      ],
      [
        'text after the closing bracket',
        'Co-authored-by: Jane Doe <jane@example.com> extra',
        'Jane Doe <jane@example.com> extra',
      ],
      [
        'two people on one line',
        'Co-authored-by: Jane Doe <jane@example.com>, Bob <bob@example.com>',
        'Jane Doe <jane@example.com>, Bob <bob@example.com>',
      ],
    ];
    for (const [name, line, value] of bad) {
      it(name, () => {
        const problems = run(`feat: x\n\n${line}`);
        assert.equal(problems.length, 1);
        assert.equal(
          problems[0]!.message,
          `Co-authored-by "${value}" must have the form "Name <email>".`,
        );
        assert.equal(
          problems[0]!.suggestion,
          'Example: Co-authored-by: Ada Lovelace <ada@example.com>',
        );
      });
    }

    it('an empty value', () => {
      const problems = run('feat: x\n\nCo-authored-by:');
      assert.equal(problems.length, 1);
      assert.equal(
        problems[0]!.message,
        'Co-authored-by is empty: it must have the form "Name <email>".',
      );
      assert.equal(run('feat: x\n\nCo-authored-by:   ').length, 1);
    });

    it('a bad line glued to the body', () => {
      // No blank line before the trailer: the parser absorbs it into the body.
      const problems = run('feat: x\n\nBody text.\nCo-authored-by: Jane Doe');
      assert.equal(problems.length, 1);
      assert.equal(
        problems[0]!.message,
        'Co-authored-by "Jane Doe" must have the form "Name <email>".',
      );
    });

    it('a bad line in the middle of a squash message', () => {
      const message =
        'feat: x\n\nCo-authored-by: Jane Doe <jane@example.com>\n' +
        'Co-authored-by: Bob\nTrailing text';
      const problems = run(message);
      assert.equal(problems.length, 1);
      assert.equal(
        problems[0]!.message,
        'Co-authored-by "Bob" must have the form "Name <email>".',
      );
    });
  });

  describe('problem count', () => {
    it('reports one problem per distinct bad value, compared after trimming', () => {
      const message = 'feat: x\n\nCo-authored-by: Jane Doe\nCo-authored-by:   Jane Doe  ';
      assert.equal(run(message).length, 1);
    });

    it('reports two different bad values as two problems', () => {
      const message = 'feat: x\n\nCo-authored-by: Jane Doe\nCo-authored-by: Bob';
      assert.equal(run(message).length, 2);
    });
  });

  describe('ignores', () => {
    it('an indented line, which is not a trailer', () => {
      assert.equal(run('feat: x\n\n  Co-authored-by: Jane Doe').length, 0);
    });

    it('the header line', () => {
      assert.equal(run('Co-authored-by: Jane Doe').length, 0);
    });
  });

  describe('line terminators', () => {
    it('splits on a lone \\r, so the bad line before it is reported', () => {
      const problems = run('feat: x\n\nCo-authored-by: Jane\rDoe');
      assert.equal(problems.length, 1);
      assert.equal(
        problems[0]!.message,
        'Co-authored-by "Jane" must have the form "Name <email>".',
      );
    });

    it('splits on U+2028 and U+2029', () => {
      for (const separator of ['\u2028', '\u2029']) {
        const problems = run(`feat: x\n\nCo-authored-by: Jane${separator}Doe`);
        assert.equal(problems.length, 1);
        assert.equal(
          problems[0]!.message,
          'Co-authored-by "Jane" must have the form "Name <email>".',
        );
      }
    });

    it('a good line followed by a lone \\r and more text passes', () => {
      assert.equal(run('feat: x\n\nCo-authored-by: Jane <jane@example.com>\rmore text').length, 0);
    });
  });

  describe('hostile input stays fast', () => {
    // The former single-expression check backtracked quadratically here. The
    // size makes it fail after a few seconds; a larger one would hang the run.
    const hostile = 'Name <' + 'a@'.repeat(50_000) + ' b>';

    it('co-authored-by rejects it in under a second', () => {
      const start = performance.now();
      const problems = run(`feat: x\n\nCo-authored-by: ${hostile}`);
      const elapsed = performance.now() - start;
      assert.equal(problems.length, 1);
      assert.ok(elapsed < 1000, `took ${elapsed}ms`);
    });

    it('signed-off-by rejects it in under a second', () => {
      const start = performance.now();
      const problems = signedOffByRule.validate({
        commit: parseCommit(`feat: x\n\nSigned-off-by: ${hostile}`),
        git: null,
        options: {},
      });
      const elapsed = performance.now() - start;
      assert.equal(problems.length, 1);
      assert.ok(elapsed < 1000, `took ${elapsed}ms`);
    });
  });
});
