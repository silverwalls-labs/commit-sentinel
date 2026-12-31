import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { detectColor, formatTooManyWarnings, humanFormatter } from '../../../src/formatters/human.ts';
import { parseCommit } from '../../../src/parser.ts';

describe('humanFormatter', () => {
  it('formats valid commit', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('feat: add login'),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
      },
      { color: false },
    );
    assert.match(output, /✔/);
    assert.match(output, /Valid commit message/);
  });

  it('formats invalid commit with errors', () => {
    const output = humanFormatter.format(
      {
        valid: false,
        commit: parseCommit('bad message'),
        results: [
          {
            ruleName: 'format',
            severity: 'error',
            problems: [
              { message: 'Bad format.', suggestion: 'Fix it.' },
            ],
          },
        ],
        errorCount: 1,
        warningCount: 0,
        skippedGitRules: [],
      },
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
      {
        valid: true,
        commit: parseCommit('feat: Add Login'),
        results: [
          {
            ruleName: 'subject-case',
            severity: 'warn',
            problems: [
              { message: 'Must start with lowercase.' },
            ],
          },
        ],
        errorCount: 0,
        warningCount: 1,
        skippedGitRules: [],
      },
      { color: false },
    );
    assert.match(output, /✔/);
    assert.match(output, /Valid commit message/);
    assert.match(output, /⚠/); // warning icon on the individual problem
    assert.match(output, /1 warning/);
  });

  it('formats an ignored commit as a single informational line', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('Revert "feat: add login"'),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
        ignored: true,
        ignoredBy: 'revert',
      },
      { color: false },
    );
    assert.equal(output, 'ℹ Ignored revert commit message: Revert "feat: add login"\n');
  });

  it('colors the ignored notice when color is enabled', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('fixup! feat: add login'),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
        ignored: true,
        ignoredBy: 'fixup',
      },
      { color: true },
    );
    assert.ok(output.includes('\u001b[34mℹ\u001b[39m'));
    assert.match(output, /Ignored fixup commit message/);
  });

  it('sanitizes control characters in an ignored header', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('Revert "feat: \x1b[2Jadd login"'),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
        ignored: true,
        ignoredBy: 'revert',
      },
      { color: false },
    );
    assert.ok(!output.includes('\x1b'));
    assert.match(output, /Ignored revert commit message/);
  });

  it('tolerates a hand-built ignored report without ignoredBy', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('Revert "feat: add login"'),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
        ignored: true,
      },
      { color: false },
    );
    assert.equal(output, 'ℹ Ignored commit message: Revert "feat: add login"\n');
  });

  it('labels an empty ignored header as <empty>', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit(''),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
        ignored: true,
        ignoredBy: 'custom',
      },
      { color: false },
    );
    assert.match(output, /Ignored custom commit message: <empty>/);
  });

  it('shows skipped git rules on valid path', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('feat: add login'),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: ['signed', 'author-email'],
      },
      { color: false },
    );
    assert.match(output, /Skipped git-metadata rules/);
    assert.match(output, /signed, author-email/);
  });

  it('shows skipped git rules on error path', () => {
    const output = humanFormatter.format(
      {
        valid: false,
        commit: parseCommit('bad message'),
        results: [
          {
            ruleName: 'format',
            severity: 'error',
            problems: [{ message: 'Bad format.' }],
          },
        ],
        errorCount: 1,
        warningCount: 0,
        skippedGitRules: ['signed'],
      },
      { color: false },
    );
    assert.match(output, /Skipped git-metadata rules/);
    assert.match(output, /signed/);
    assert.match(output, /1 error/);
  });

  it('formats with color enabled', () => {
    const output = humanFormatter.format(
      {
        valid: false,
        commit: parseCommit('bad message'),
        results: [
          {
            ruleName: 'format',
            severity: 'error',
            problems: [{ message: 'Bad format.', suggestion: 'Fix it.' }],
          },
        ],
        errorCount: 1,
        warningCount: 0,
        skippedGitRules: [],
      },
      { color: true },
    );
    // When color is enabled, ANSI escape codes should be present
    assert.match(output, /Bad format/);
    assert.match(output, /1 error/);
  });

  it('formats empty header as <empty>', () => {
    const output = humanFormatter.format(
      {
        valid: false,
        commit: parseCommit(''),
        results: [
          {
            ruleName: 'format',
            severity: 'error',
            problems: [{ message: 'Bad.' }],
          },
        ],
        errorCount: 1,
        warningCount: 0,
        skippedGitRules: [],
      },
      { color: false },
    );
    assert.match(output, /<empty>/);
  });

  describe('color detection via environment', () => {
    const savedNoColor = process.env.NO_COLOR;
    const savedForceColor = process.env.FORCE_COLOR;

    function restoreEnv(): void {
      if (savedNoColor === undefined) {
        delete process.env.NO_COLOR;
      } else {
        process.env.NO_COLOR = savedNoColor;
      }
      if (savedForceColor === undefined) {
        delete process.env.FORCE_COLOR;
      } else {
        process.env.FORCE_COLOR = savedForceColor;
      }
    }

    it('disables colors when NO_COLOR is set', () => {
      delete process.env.FORCE_COLOR;
      process.env.NO_COLOR = '1';
      try {
        const output = humanFormatter.format(
          {
            valid: false,
            commit: parseCommit('bad message'),
            results: [
              {
                ruleName: 'format',
                severity: 'error',
                problems: [{ message: 'Bad.' }],
              },
            ],
            errorCount: 1,
            warningCount: 0,
            skippedGitRules: [],
          },
        );
        assert.ok(!output.includes('\u001b['));
      } finally {
        restoreEnv();
      }
    });

    it('enables colors when FORCE_COLOR is set', () => {
      delete process.env.NO_COLOR;
      process.env.FORCE_COLOR = '1';
      try {
        const output = humanFormatter.format(
          {
            valid: false,
            commit: parseCommit('bad message'),
            results: [
              {
                ruleName: 'format',
                severity: 'error',
                problems: [{ message: 'Bad.' }],
              },
            ],
            errorCount: 1,
            warningCount: 0,
            skippedGitRules: [],
          },
        );
        assert.ok(output.includes('\u001b['));
      } finally {
        restoreEnv();
      }
    });

    it('uses TTY detection when no color env vars are set (F29)', () => {
      delete process.env.NO_COLOR;
      delete process.env.FORCE_COLOR;
      try {
        const output = humanFormatter.format(
          {
            valid: false,
            commit: parseCommit('bad message'),
            results: [
              {
                ruleName: 'format',
                severity: 'error',
                problems: [{ message: 'Bad.' }],
              },
            ],
            errorCount: 1,
            warningCount: 0,
            skippedGitRules: [],
          },
        );
        // On non-TTY (test runner), should have no ANSI codes
        assert.ok(!output.includes('\u001b['));
      } finally {
        restoreEnv();
      }
    });
  });
});

describe('humanFormatter range reports', () => {
  it('formats an invalid range report', () => {
    const output = humanFormatter.format(
      {
        valid: false,
        commit: parseCommit(''),
        range: 'main..HEAD',
        results: [
          {
            ruleName: 'max-commits',
            severity: 'error',
            problems: [
              {
                message: 'Range main..HEAD contains 12 commits, exceeds maximum of 10.',
                suggestion: 'Squash or split the branch.',
              },
            ],
          },
        ],
        errorCount: 1,
        warningCount: 0,
        skippedGitRules: [],
      },
      { color: false },
    );
    assert.match(output, /✖ Invalid commit range: main\.\.HEAD/);
    assert.match(output, /exceeds maximum of 10/);
    assert.match(output, /\[max-commits\]/);
    assert.doesNotMatch(output, /<empty>/);
  });

  it('formats a range report with warnings only', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit(''),
        range: 'main..HEAD',
        results: [
          {
            ruleName: 'max-commits',
            severity: 'warn',
            problems: [
              { message: 'Range main..HEAD contains 12 commits, exceeds maximum of 10.' },
            ],
          },
        ],
        errorCount: 0,
        warningCount: 1,
        skippedGitRules: [],
      },
      { color: false },
    );
    assert.match(output, /✔ Valid commit range: main\.\.HEAD/);
    assert.match(output, /1 warning/);
  });

  it('formats a clean range report', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit(''),
        range: 'main..HEAD',
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
      },
      { color: false },
    );
    assert.match(output, /✔ Valid commit range: main\.\.HEAD/);
  });
});

describe('humanFormatter quiet mode', () => {
  it('renders nothing for a valid report', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('feat: add login'),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
      },
      { color: false, quiet: true },
    );
    assert.equal(output, '');
  });

  it('renders nothing for a valid report with warnings', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('feat: Add Login'),
        results: [
          {
            ruleName: 'subject-case',
            severity: 'warn',
            problems: [{ message: 'Must start with lowercase.' }],
          },
        ],
        errorCount: 0,
        warningCount: 1,
        skippedGitRules: [],
      },
      { color: false, quiet: true },
    );
    assert.equal(output, '');
  });

  it('renders nothing for an ignored commit', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('Revert "feat: add login"'),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
        ignored: true,
        ignoredBy: 'revert',
      },
      { color: false, quiet: true },
    );
    assert.equal(output, '');
  });

  it('renders errors only for a mixed-severity invalid report', () => {
    const output = humanFormatter.format(
      {
        valid: false,
        commit: parseCommit('bad message'),
        results: [
          {
            ruleName: 'format',
            severity: 'error',
            problems: [{ message: 'Bad format.' }],
          },
          {
            ruleName: 'subject-case',
            severity: 'warn',
            problems: [{ message: 'Must start with lowercase.' }],
          },
        ],
        errorCount: 1,
        warningCount: 1,
        skippedGitRules: [],
      },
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
    const report = {
      valid: false,
      commit: parseCommit('bad message'),
      results: [
        {
          ruleName: 'format',
          severity: 'error' as const,
          problems: [{ message: 'Bad format.' }],
        },
      ],
      errorCount: 1,
      warningCount: 0,
      skippedGitRules: ['author-email'],
    };
    const loud = humanFormatter.format(report, { color: false });
    assert.match(loud, /Skipped git-metadata rules/);

    const quiet = humanFormatter.format(report, { color: false, quiet: true });
    assert.doesNotMatch(quiet, /Skipped git-metadata rules/);
  });
});

describe('humanFormatter pr-body reports', () => {
  const suggestion = 'Use "Assisted-by: Claude Code" instead, or add "claude" to the allow list.';
  const finding = {
    ruleName: 'agent-attribution',
    severity: 'error' as const,
    problems: [{ message: 'Found Claude Code attribution marker.', suggestion }],
  };

  it('formats a valid description', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit('# Add login'),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
        kind: 'pr-body',
      },
      { color: false },
    );
    assert.equal(output, '✔ Valid pull request description\n');
  });

  it('formats an invalid description', () => {
    const output = humanFormatter.format(
      {
        valid: false,
        commit: parseCommit('# Add login\n\n_Generated by [Claude Code](https://claude.ai/code/x)_'),
        results: [finding],
        errorCount: 1,
        warningCount: 0,
        skippedGitRules: [],
        kind: 'pr-body',
      },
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
      {
        valid: true,
        commit: parseCommit(''),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
        kind: 'pr-body',
      },
      { color: false },
    );
    assert.equal(output, '✔ Valid pull request description (empty)\n');
  });

  it('formats a valid description with a warning, without the (empty) suffix', () => {
    const output = humanFormatter.format(
      {
        valid: true,
        commit: parseCommit(''),
        results: [{ ...finding, severity: 'warn' as const }],
        errorCount: 0,
        warningCount: 1,
        skippedGitRules: [],
        kind: 'pr-body',
      },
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
      {
        valid: true,
        commit: parseCommit(''),
        results: [],
        errorCount: 0,
        warningCount: 0,
        skippedGitRules: [],
        kind: 'pr-body',
      },
      { color: false, quiet: true },
    );
    assert.equal(output, '');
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
  const savedNoColor = process.env.NO_COLOR;
  const savedForceColor = process.env.FORCE_COLOR;

  function restoreEnv(): void {
    if (savedNoColor === undefined) {
      delete process.env.NO_COLOR;
    } else {
      process.env.NO_COLOR = savedNoColor;
    }
    if (savedForceColor === undefined) {
      delete process.env.FORCE_COLOR;
    } else {
      process.env.FORCE_COLOR = savedForceColor;
    }
  }

  it('is false when NO_COLOR is set, even on a TTY stream', () => {
    delete process.env.FORCE_COLOR;
    process.env.NO_COLOR = '1';
    try {
      assert.equal(detectColor({ isTTY: true }), false);
    } finally {
      restoreEnv();
    }
  });

  it('is true when FORCE_COLOR is set, even on a non-TTY stream', () => {
    delete process.env.NO_COLOR;
    process.env.FORCE_COLOR = '1';
    try {
      assert.equal(detectColor({ isTTY: false }), true);
    } finally {
      restoreEnv();
    }
  });

  it('treats an empty NO_COLOR as unset (no-color.org: not an empty string)', () => {
    delete process.env.FORCE_COLOR;
    process.env.NO_COLOR = '';
    try {
      assert.equal(detectColor({ isTTY: true }), true);
      assert.equal(detectColor({ isTTY: false }), false);
    } finally {
      restoreEnv();
    }
  });

  it('is false when FORCE_COLOR is 0 or false, the ecosystem "off" values', () => {
    delete process.env.NO_COLOR;
    try {
      process.env.FORCE_COLOR = '0';
      assert.equal(detectColor({ isTTY: true }), false);
      process.env.FORCE_COLOR = 'false';
      assert.equal(detectColor({ isTTY: true }), false);
    } finally {
      restoreEnv();
    }
  });

  it('follows the stream TTY status when neither variable is set', () => {
    delete process.env.NO_COLOR;
    delete process.env.FORCE_COLOR;
    try {
      assert.equal(detectColor({ isTTY: true }), true);
      assert.equal(detectColor({ isTTY: false }), false);
      assert.equal(detectColor({}), false);
    } finally {
      restoreEnv();
    }
  });
});
