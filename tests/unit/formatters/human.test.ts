import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { detectColor, formatFixes, formatTooManyWarnings, humanFormatter } from '../../../src/formatters/human.ts';
import type { Fix } from '../../../src/fix.ts';
import { COLOR_VARS, useCleanEnv } from '../../helpers/env.ts';
import { makeReport, ruleResult } from '../../helpers/report.ts';

describe('humanFormatter', () => {
  it('formats valid commit', () => {
    const output = humanFormatter.format(makeReport('feat: add login'), { color: false });
    assert.match(output, /✔/);
    assert.match(output, /Valid commit message/);
  });

  it('formats invalid commit with errors', () => {
    const output = humanFormatter.format(
      makeReport('bad message', [
        ruleResult('format', 'error', { message: 'Bad format.', suggestion: 'Fix it.' }),
      ]),
      { color: false },
    );
    assert.match(output, /✖/);
    assert.match(output, /Invalid commit message/);
    assert.match(output, /Bad format/);
    assert.match(output, /\[format\]/);
    assert.match(output, /1 error/);
  });

  it('formats warnings with valid header', () => {
    const output = humanFormatter.format(
      makeReport('feat: Add Login', [ruleResult('subject-case', 'warn', 'Must start with lowercase.')]),
      { color: false },
    );
    assert.match(output, /✔/);
    assert.match(output, /Valid commit message/);
    assert.match(output, /⚠/); // warning icon on the individual problem
    assert.match(output, /1 warning/);
  });

  it('formats an ignored commit as a single informational line', () => {
    const output = humanFormatter.format(
      makeReport('Revert "feat: add login"', [], { ignored: true, ignoredBy: 'revert' }),
      { color: false },
    );
    assert.equal(output, 'ℹ Ignored revert commit message: Revert "feat: add login"\n');
  });

  it('colors the ignored notice when color is enabled', () => {
    const output = humanFormatter.format(
      makeReport('fixup! feat: add login', [], { ignored: true, ignoredBy: 'fixup' }),
      { color: true },
    );
    assert.ok(output.includes('\u001b[34mℹ\u001b[39m'));
    assert.match(output, /Ignored fixup commit message/);
  });

  it('sanitizes control characters in an ignored header', () => {
    const output = humanFormatter.format(
      makeReport('Revert "feat: \x1b[2Jadd login"', [], { ignored: true, ignoredBy: 'revert' }),
      { color: false },
    );
    assert.ok(!output.includes('\x1b'));
    assert.match(output, /Ignored revert commit message/);
  });

  it('tolerates a hand-built ignored report without ignoredBy', () => {
    const output = humanFormatter.format(
      makeReport('Revert "feat: add login"', [], { ignored: true }),
      { color: false },
    );
    assert.equal(output, 'ℹ Ignored commit message: Revert "feat: add login"\n');
  });

  it('labels an empty ignored header as <empty>', () => {
    const output = humanFormatter.format(
      makeReport('', [], { ignored: true, ignoredBy: 'custom' }),
      { color: false },
    );
    assert.match(output, /Ignored custom commit message: <empty>/);
  });

  it('shows skipped git rules on valid path', () => {
    const output = humanFormatter.format(
      makeReport('feat: add login', [], { skippedGitRules: ['signed', 'author-email'] }),
      { color: false },
    );
    assert.match(output, /Skipped git-metadata rules/);
    assert.match(output, /signed, author-email/);
  });

  it('shows skipped git rules on error path', () => {
    const output = humanFormatter.format(
      makeReport('bad message', [ruleResult('format', 'error', 'Bad format.')], {
        skippedGitRules: ['signed'],
      }),
      { color: false },
    );
    assert.match(output, /Skipped git-metadata rules/);
    assert.match(output, /signed/);
    assert.match(output, /1 error/);
  });

  it('formats with color enabled', () => {
    const output = humanFormatter.format(
      makeReport('bad message', [
        ruleResult('format', 'error', { message: 'Bad format.', suggestion: 'Fix it.' }),
      ]),
      { color: true },
    );
    assert.match(output, /Bad format/);
    assert.match(output, /1 error/);
    // When color is enabled, ANSI escape codes should be present
    assert.ok(output.includes('\u001b[31m✖\u001b[39m Invalid commit message'));
  });

  it('formats empty header as <empty>', () => {
    const output = humanFormatter.format(
      makeReport('', [ruleResult('format', 'error', 'Bad.')]),
      { color: false },
    );
    assert.match(output, /<empty>/);
  });

  describe('color detection via environment', () => {
    useCleanEnv(COLOR_VARS);

    it('disables colors when NO_COLOR is set', () => {
      process.env.NO_COLOR = '1';
      const output = humanFormatter.format(
        makeReport('bad message', [ruleResult('format', 'error', 'Bad.')]),
      );
      assert.ok(!output.includes('\u001b['));
    });

    it('enables colors when FORCE_COLOR is set', () => {
      process.env.FORCE_COLOR = '1';
      const output = humanFormatter.format(
        makeReport('bad message', [ruleResult('format', 'error', 'Bad.')]),
      );
      assert.ok(output.includes('\u001b['));
    });

    it('uses TTY detection when no color env vars are set (F29)', () => {
      const output = humanFormatter.format(
        makeReport('bad message', [ruleResult('format', 'error', 'Bad.')]),
      );
      // On non-TTY (test runner), should have no ANSI codes
      assert.ok(!output.includes('\u001b['));
    });
  });
});

describe('humanFormatter range reports', () => {
  it('formats an invalid range report', () => {
    const output = humanFormatter.format(
      makeReport(
        '',
        [
          ruleResult('max-commits', 'error', {
            message: 'Range main..HEAD contains 12 commits, exceeds maximum of 10.',
            suggestion: 'Squash or split the branch.',
          }),
        ],
        { range: 'main..HEAD' },
      ),
      { color: false },
    );
    assert.match(output, /✖ Invalid commit range: main\.\.HEAD/);
    assert.match(output, /exceeds maximum of 10/);
    assert.match(output, /\[max-commits\]/);
    assert.doesNotMatch(output, /<empty>/);
  });

  it('formats a range report with warnings only', () => {
    const output = humanFormatter.format(
      makeReport(
        '',
        [
          ruleResult(
            'max-commits',
            'warn',
            'Range main..HEAD contains 12 commits, exceeds maximum of 10.',
          ),
        ],
        { range: 'main..HEAD' },
      ),
      { color: false },
    );
    assert.match(output, /✔ Valid commit range: main\.\.HEAD/);
    assert.match(output, /1 warning/);
  });

  it('formats a clean range report', () => {
    const output = humanFormatter.format(
      makeReport('', [], { range: 'main..HEAD' }),
      { color: false },
    );
    assert.match(output, /✔ Valid commit range: main\.\.HEAD/);
  });
});

describe('humanFormatter quiet mode', () => {
  it('renders nothing for a valid report', () => {
    const output = humanFormatter.format(makeReport('feat: add login'), { color: false, quiet: true });
    assert.equal(output, '');
  });

  it('renders nothing for a valid report with warnings', () => {
    const output = humanFormatter.format(
      makeReport('feat: Add Login', [ruleResult('subject-case', 'warn', 'Must start with lowercase.')]),
      { color: false, quiet: true },
    );
    assert.equal(output, '');
  });

  it('renders nothing for an ignored commit', () => {
    const output = humanFormatter.format(
      makeReport('Revert "feat: add login"', [], { ignored: true, ignoredBy: 'revert' }),
      { color: false, quiet: true },
    );
    assert.equal(output, '');
  });

  it('renders errors only for a mixed-severity invalid report', () => {
    const output = humanFormatter.format(
      makeReport('bad message', [
        ruleResult('format', 'error', 'Bad format.'),
        ruleResult('subject-case', 'warn', 'Must start with lowercase.'),
      ]),
      { color: false, quiet: true },
    );
    assert.match(output, /✖ Invalid commit message/);
    assert.match(output, /Bad format/);
    assert.match(output, /1 error\(s\)/);
    assert.doesNotMatch(output, /⚠/);
    assert.doesNotMatch(output, /warning/);
    assert.doesNotMatch(output, /subject-case/);
  });

  it('omits the skipped git-metadata note', () => {
    const report = makeReport('bad message', [ruleResult('format', 'error', 'Bad format.')], {
      skippedGitRules: ['author-email'],
    });
    const loud = humanFormatter.format(report, { color: false });
    assert.match(loud, /Skipped git-metadata rules/);

    const quiet = humanFormatter.format(report, { color: false, quiet: true });
    assert.doesNotMatch(quiet, /Skipped git-metadata rules/);
  });
});

describe('humanFormatter pr-body reports', () => {
  const suggestion = 'Use "Assisted-by: Claude Code" instead, or add "claude" to the allow list.';
  const finding = ruleResult('agent-attribution', 'error', {
    message: 'Found Claude Code attribution marker.',
    suggestion,
  });

  it('formats a valid description', () => {
    const output = humanFormatter.format(
      makeReport('# Add login', [], { kind: 'pr-body' }),
      { color: false },
    );
    assert.equal(output, '✔ Valid pull request description\n');
  });

  it('formats an invalid description', () => {
    const output = humanFormatter.format(
      makeReport('# Add login\n\n_Generated by [Claude Code](https://claude.ai/code/x)_', [finding], {
        kind: 'pr-body',
      }),
      { color: false },
    );
    assert.equal(
      output,
      '✖ Invalid pull request description\n' +
        '\n' +
        '  ✖ Found Claude Code attribution marker. [agent-attribution]\n' +
        `    Suggestion: ${suggestion}\n` +
        '\n' +
        '1 error(s)\n',
    );
  });

  it('marks an empty description on the valid line', () => {
    const output = humanFormatter.format(
      makeReport('', [], { kind: 'pr-body' }),
      { color: false },
    );
    assert.equal(output, '✔ Valid pull request description (empty)\n');
  });

  it('formats a valid description with a warning, without the (empty) suffix', () => {
    const output = humanFormatter.format(
      makeReport(
        '',
        [
          ruleResult('agent-attribution', 'warn', {
            message: 'Found Claude Code attribution marker.',
            suggestion,
          }),
        ],
        { kind: 'pr-body' },
      ),
      { color: false },
    );
    assert.equal(
      output,
      '✔ Valid pull request description\n' +
        '\n' +
        '  ⚠ Found Claude Code attribution marker. [agent-attribution]\n' +
        `    Suggestion: ${suggestion}\n` +
        '\n' +
        '1 warning(s)\n',
    );
  });

  it('renders nothing for a valid description in quiet mode', () => {
    const output = humanFormatter.format(
      makeReport('', [], { kind: 'pr-body' }),
      { color: false, quiet: true },
    );
    assert.equal(output, '');
  });
});

describe('formatFixes', () => {
  const fixes: Fix[] = [
    { ruleName: 'subject-case', message: 'Changed "Add" to "add" at the start of the subject.' },
    { ruleName: 'subject-no-trailing-period', message: 'Removed the period at the end of the subject.' },
  ];

  it('formats the exact text with a file', () => {
    assert.equal(
      formatFixes(fixes, 'msg.txt', false),
      '✔ Fixed 2 problem(s) in msg.txt\n' +
        '\n' +
        '  ✔ Changed "Add" to "add" at the start of the subject. [subject-case]\n' +
        '  ✔ Removed the period at the end of the subject. [subject-no-trailing-period]\n' +
        '\n',
    );
  });

  it('formats the exact text without a file', () => {
    assert.equal(
      formatFixes(fixes, undefined, false),
      '✔ Fixed 2 problem(s)\n' +
        '\n' +
        '  ✔ Changed "Add" to "add" at the start of the subject. [subject-case]\n' +
        '  ✔ Removed the period at the end of the subject. [subject-no-trailing-period]\n' +
        '\n',
    );
  });

  it('styles the ticks green and the tags dim when color is enabled', () => {
    const output = formatFixes(fixes, 'msg.txt', true);
    assert.ok(output.includes('\u001b[32m✔\u001b[39m Fixed 2 problem(s) in msg.txt'));
    assert.ok(output.includes('\u001b[2m[subject-case]\u001b[22m'));
  });

  it('sanitizes control characters in the messages and the file name', () => {
    const output = formatFixes(
      [{ ruleName: 'scope-case', message: 'Changed "\x1b[2JAPI" to "api".' }],
      'ms\x1b[2Jg.txt',
      false,
    );
    // sanitize drops the escape character itself, like everywhere else.
    assert.ok(!output.includes('\x1b'));
    assert.equal(
      output,
      '✔ Fixed 1 problem(s) in ms[2Jg.txt\n' +
        '\n' +
        '  ✔ Changed "[2JAPI" to "api". [scope-case]\n' +
        '\n',
    );
  });

  it('is empty when there is nothing fixed', () => {
    assert.equal(formatFixes([], 'msg.txt', false), '');
    assert.equal(formatFixes([], undefined, true), '');
  });
});

describe('formatTooManyWarnings', () => {
  it('formats the breach line without color', () => {
    assert.equal(
      formatTooManyWarnings(3, 2, false),
      '✖ Found 3 warning(s), exceeds --max-warnings limit of 2.\n',
    );
  });

  it('styles the icon red when color is enabled', () => {
    const output = formatTooManyWarnings(1, 0, true);
    assert.ok(output.includes('\u001b[31m✖\u001b[39m'));
    assert.match(output, /Found 1 warning\(s\), exceeds --max-warnings limit of 0\./);
  });
});

describe('detectColor', () => {
  useCleanEnv(COLOR_VARS);

  it('is false when NO_COLOR is set, even on a TTY stream', () => {
    process.env.NO_COLOR = '1';
    assert.equal(detectColor({ isTTY: true }), false);
  });

  it('is true when FORCE_COLOR is set, even on a non-TTY stream', () => {
    process.env.FORCE_COLOR = '1';
    assert.equal(detectColor({ isTTY: false }), true);
  });

  it('treats an empty NO_COLOR as unset (no-color.org: not an empty string)', () => {
    process.env.NO_COLOR = '';
    assert.equal(detectColor({ isTTY: true }), true);
    assert.equal(detectColor({ isTTY: false }), false);
  });

  it('is false when FORCE_COLOR is 0 or false, the ecosystem "off" values', () => {
    process.env.FORCE_COLOR = '0';
    assert.equal(detectColor({ isTTY: true }), false);
    process.env.FORCE_COLOR = 'false';
    assert.equal(detectColor({ isTTY: true }), false);
  });

  it('follows the stream TTY status when neither variable is set', () => {
    assert.equal(detectColor({ isTTY: true }), true);
    assert.equal(detectColor({ isTTY: false }), false);
    assert.equal(detectColor({}), false);
  });
});
