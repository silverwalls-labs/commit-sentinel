import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import * as fc from 'fast-check';
import { validate, validatePrBody } from '../../src/runner.ts';
import { cleanCommitMessage } from '../../src/cleanup.ts';
import { parseCommit } from '../../src/parser.ts';
import type { ResolvedConfig } from '../../src/config/resolve.ts';
import type { ActiveSeverity } from '../../src/rules/types.ts';
import { humanFormatter } from '../../src/formatters/human.ts';
import { jsonFormatter } from '../../src/formatters/json.ts';
import { sarifFormatter } from '../../src/formatters/sarif.ts';
import { builtinRules } from '../../src/rules/registry.ts';
import { messagePatternRule } from '../../src/rules/message-pattern.ts';
import { gitVerbose } from '../fixtures/messages.ts';

// ── shared configs ──

const emptyConfig: ResolvedConfig = { rules: {} };

// ignores: [] opts out of the default ignores so a generated string that
// happens to look git-generated (e.g. 'fixup! x') cannot skip the rules.
const strictConfig: ResolvedConfig = {
  ignores: [],
  rules: {
    'format': { severity: 'error', options: {} },
    'type-enum': { severity: 'error', options: { allowed: ['feat', 'fix', 'chore'] } },
    'header-max-length': { severity: 'warn', options: { max: 100 } },
    'subject-min-length': { severity: 'error', options: { min: 1 } },
    'subject-case': { severity: 'warn', options: { case: 'lower' } },
  },
};

const allRulesConfig: ResolvedConfig = {
  ignores: [],
  rules: {
    'format': { severity: 'error', options: {} },
    'type-enum': { severity: 'error', options: { allowed: ['feat', 'fix', 'chore'] } },
    'scope-enum': { severity: 'warn', options: { allowed: ['api', 'ui', 'core'] } },
    'scope-pattern': { severity: 'warn', options: { pattern: '^[a-z,]+$' } },
    'scope-required': { severity: 'warn', options: {} },
    'scope-case': { severity: 'warn', options: { case: 'lower' } },
    'header-max-length': { severity: 'warn', options: { max: 100 } },
    'message-pattern': { severity: 'warn', options: { pattern: '^feat' } },
    'subject-max-length': { severity: 'warn', options: { max: 72 } },
    'subject-min-length': { severity: 'error', options: { min: 1 } },
    'subject-case': { severity: 'warn', options: { case: 'lower' } },
    'subject-no-trailing-period': { severity: 'error', options: {} },
    'body-required': { severity: 'warn', options: {} },
    'body-min-length': { severity: 'warn', options: { min: 20 } },
    'body-max-line-length': { severity: 'warn', options: { max: 100 } },
    'footer-leading-blank': { severity: 'warn', options: {} },
    'footer-max-line-length': { severity: 'warn', options: { max: 100 } },
    'breaking-change': { severity: 'warn', options: { requireFooter: true } },
    'references-required': { severity: 'error', options: { pattern: '#\\d+' } },
    'signed-off-by': { severity: 'error', options: {} },
    'co-authored-by': { severity: 'error', options: {} },
    'signed': { severity: 'error', options: {} },
    'author-email': { severity: 'error', options: { pattern: '^.+@.+$' } },
    'author-name': { severity: 'error', options: { pattern: '.+' } },
    'committer-email': { severity: 'error', options: { pattern: '^.+@.+$' } },
    'agent-attribution': { severity: 'error', options: {} },
  },
};

describe('validate fuzz', () => {
  // ── structural invariants ──

  it('never throws for arbitrary message with empty config', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, emptyConfig);
        assert.equal(report.valid, true);
        assert.equal(report.errorCount, 0);
        assert.equal(report.warningCount, 0);
        assert.ok(Array.isArray(report.results));
        assert.ok(Array.isArray(report.skippedGitRules));
      }),
      { numRuns: 1000 },
    );
  });

  it('never throws for arbitrary message with strict config', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, strictConfig);
        assert.equal(typeof report.valid, 'boolean');
        assert.equal(typeof report.errorCount, 'number');
        assert.equal(typeof report.warningCount, 'number');
        assert.ok(report.errorCount >= 0);
        assert.ok(report.warningCount >= 0);
      }),
      { numRuns: 1000 },
    );
  });

  it('never throws for arbitrary message with all rules enabled', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, allRulesConfig, null);
        assert.equal(typeof report.valid, 'boolean');
        assert.ok(report.skippedGitRules.includes('signed'));
        assert.ok(report.skippedGitRules.includes('author-email'));
      }),
      { numRuns: 500 },
    );
  });

  // ── logical invariants ──

  it('valid=true implies errorCount=0', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, strictConfig);
        if (report.valid) {
          assert.equal(report.errorCount, 0);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('errorCount > 0 implies valid=false', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, strictConfig);
        if (report.errorCount > 0) {
          assert.equal(report.valid, false);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('errorCount + warningCount = sum of all problems', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, allRulesConfig, null);
        let errors = 0;
        let warnings = 0;
        for (const r of report.results) {
          const count = r.problems.length;
          if (r.severity === 'error') errors += count;
          else warnings += count;
        }
        assert.equal(report.errorCount, errors);
        assert.equal(report.warningCount, warnings);
      }),
      { numRuns: 500 },
    );
  });

  it('git-metadata rules are skipped when git is null', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, allRulesConfig, null);
        assert.equal(report.valid || report.errorCount > 0, true);
        assert.ok(report.skippedGitRules.includes('signed'));
        assert.ok(report.skippedGitRules.includes('author-email'));
      }),
      { numRuns: 200 },
    );
  });

  it('git-metadata rules run when git is provided', async () => {
    const gitArb = fc.record({
      authorEmail: fc.stringMatching(/^[a-z]+@[a-z]+\.[a-z]+$/),
      authorName: fc.string(),
      committerEmail: fc.stringMatching(/^[a-z]+@[a-z]+\.[a-z]+$/),
      signed: fc.boolean(),
    });

    await fc.assert(
      fc.property(
        fc.string(),
        gitArb,
        (
          message: string,
          git: { authorEmail: string; authorName: string; committerEmail: string; signed: boolean },
        ) => {
          const report = validate(message, allRulesConfig, git);
          assert.equal(report.skippedGitRules.length, 0);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('message-pattern ignores trailing blank lines and trailing spaces', async () => {
    // Multi-line messages: fc.string() alone never generates a newline.
    const messageArb = fc.array(fc.string(), { maxLength: 5 }).map((lines) => lines.join('\n'));
    const pattern = '[a-m]$';
    const problemsFor = (message: string) =>
      messagePatternRule.validate({
        commit: parseCommit(message),
        git: null,
        options: { pattern },
      });

    await fc.assert(
      fc.property(messageArb, (message: string) => {
        const base = problemsFor(message);
        const variants = [
          `${message}\n`,
          `${message}\n\n\n`,
          message.split('\n').map((line) => `${line}  `).join('\n'),
        ];
        for (const variant of variants) {
          assert.deepEqual(problemsFor(variant), base);
        }
      }),
      { numRuns: 500 },
    );
  });

  // ── ignore invariants ──

  it('any fixup! message is ignored under the default ignores', async () => {
    // No `ignores` key: the runner falls back to the built-in defaults.
    const config: ResolvedConfig = { rules: strictConfig.rules };
    await fc.assert(
      fc.property(fc.string(), (suffix: string) => {
        const report = validate(`fixup! ${suffix}`, config);
        assert.equal(report.valid, true);
        assert.equal(report.ignored, true);
        assert.equal(report.ignoredBy, 'fixup');
        assert.equal(report.results.length, 0);
      }),
      { numRuns: 500 },
    );
  });

  it('any single-line Revert "…" message is ignored under the default ignores', async () => {
    const config: ResolvedConfig = { rules: strictConfig.rules };
    const subjectArb = fc.string().map((s: string) => s.replace(/[\r\n]/g, ' '));
    await fc.assert(
      fc.property(subjectArb, (subject: string) => {
        const report = validate(`Revert "${subject}"`, config);
        assert.equal(report.valid, true);
        assert.equal(report.ignored, true);
        assert.equal(report.ignoredBy, 'revert');
      }),
      { numRuns: 500 },
    );
  });

  it('ignores: [] never produces an ignored report', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, strictConfig);
        assert.ok(!('ignored' in report));
        assert.ok(!('ignoredBy' in report));
      }),
      { numRuns: 500 },
    );
  });

  // ── config variation ──

  it('handles random severity assignments', async () => {
    const severityArb = fc.constantFrom('warn', 'error') as fc.Arbitrary<ActiveSeverity>;

    await fc.assert(
      fc.property(severityArb, severityArb, (fmtSev: ActiveSeverity, typeSev: ActiveSeverity) => {
        const config: ResolvedConfig = {
          rules: {
            'format': { severity: fmtSev, options: {} },
            'type-enum': { severity: typeSev, options: { allowed: ['feat'] } },
          },
        };
        const report = validate('feat: hello', config);
        assert.equal(typeof report.valid, 'boolean');
      }),
      { numRuns: 100 },
    );
  });
});

describe('validatePrBody fuzz', () => {
  // Known credit lines mixed into arbitrary text. fc.string() never contains
  // a newline, so multi-line texts are joined from lines with \n or \r\n.
  const creditLines = [
    'Co-Authored-By: Claude <noreply@anthropic.com>',
    'Generated with Claude Code',
    'Made with [Cursor](https://cursor.com)',
  ];
  const textArb = fc
    .tuple(
      fc.array(fc.oneof(fc.string(), fc.constantFrom(...creditLines)), { maxLength: 5 }),
      fc.constantFrom('\n', '\r\n'),
    )
    .map(([lines, separator]) => lines.join(separator));

  it('never throws, is never ignored, and reports only agent-attribution', async () => {
    assert.ok(Object.hasOwn(allRulesConfig.rules, 'agent-attribution'));
    await fc.assert(
      fc.property(textArb, (text: string) => {
        const report = validatePrBody(text, allRulesConfig);
        assert.equal(report.kind, 'pr-body');
        assert.equal(report.ignored, undefined);
        for (const result of report.results) {
          assert.equal(result.ruleName, 'agent-attribution');
        }
      }),
      { numRuns: 500 },
    );
  });

  it('is always invalid when an emphasized credit line is appended', async () => {
    await fc.assert(
      fc.property(textArb, (text: string) => {
        const report = validatePrBody(
          `${text}\n_Generated by [Claude Code](https://claude.ai/code/x)_`,
          allRulesConfig,
        );
        assert.equal(report.valid, false);
      }),
      { numRuns: 500 },
    );
  });
});

describe('validateOptions fuzz', () => {
  const rulesWithValidateOptions = [...builtinRules.entries()].filter(
    ([, rule]) => typeof rule.validateOptions === 'function',
  );

  it('validateOptions never throws for arbitrary option objects', async () => {
    const optionsArb = fc.oneof(
      fc.dictionary(fc.string(), fc.anything()),
      fc.constant({}),
      fc.constant({ max: undefined }),
    );

    for (const [name, rule] of rulesWithValidateOptions) {
      await fc.assert(
        fc.property(optionsArb, (options: Record<string, unknown>) => {
          const problems = rule.validateOptions!(options);
          assert.ok(Array.isArray(problems), `${name}.validateOptions must return an array`);
        }),
        { numRuns: 200 },
      );
    }
  });

  it('validateOptions returns well-formed problems', async () => {
    const optionsArb = fc.dictionary(fc.string(), fc.anything());

    for (const [name, rule] of rulesWithValidateOptions) {
      await fc.assert(
        fc.property(optionsArb, (options: Record<string, unknown>) => {
          const problems = rule.validateOptions!(options);
          for (const problem of problems) {
            assert.equal(typeof problem.message, 'string', `${name}: problem.message must be a string`);
            assert.ok(problem.message.length > 0, `${name}: problem.message must be non-empty`);
          }
        }),
        { numRuns: 200 },
      );
    }
  });

  it('validateOptions accepts default/empty options for all rules', () => {
    for (const [name, rule] of rulesWithValidateOptions) {
      const problems = rule.validateOptions!({});
      assert.equal(problems.length, 0, `${name}.validateOptions({}) should accept defaults`);
    }
  });
});

describe('formatter fuzz', () => {
  it('humanFormatter never throws for any validation report', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, strictConfig);
        const output = humanFormatter.format(report, { color: false });
        assert.equal(typeof output, 'string');
        assert.ok(output.length > 0);
      }),
      { numRuns: 500 },
    );
  });

  it('jsonFormatter always produces valid JSON', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, strictConfig);
        const output = jsonFormatter.format(report);
        assert.doesNotThrow(() => JSON.parse(output));
      }),
      { numRuns: 500 },
    );
  });

  it('sarifFormatter always produces valid SARIF', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, strictConfig);
        const output = sarifFormatter.format(report);
        const sarif = JSON.parse(output);
        assert.equal(sarif.version, '2.1.0');
        assert.ok(sarif.runs);
        assert.ok(sarif.runs[0].tool);
        assert.ok(Array.isArray(sarif.runs[0].results));
      }),
      { numRuns: 500 },
    );
  });

  it('humanFormatter with color never throws', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        const report = validate(message, strictConfig);
        const output = humanFormatter.format(report, { color: true });
        assert.equal(typeof output, 'string');
        assert.ok(output.length > 0);
      }),
      { numRuns: 200 },
    );
  });
});

describe('cleanCommitMessage fuzz', () => {
  // Above a scissors line, # lines are kept or removed depending on whether
  // git's own comment block stands directly above it, so the comment and
  // idempotence properties only hold for messages without a scissors line.
  const SCISSORS_RE = /^# -{24} >8 -{24}$/;
  const noScissorsArb = fc
    .string()
    .filter((m: string) => !m.split(/\r?\n/).some((line) => SCISSORS_RE.test(line)));

  it('never throws and always returns a string', async () => {
    await fc.assert(
      fc.property(fc.string(), (message: string) => {
        assert.equal(typeof cleanCommitMessage(message), 'string');
      }),
      { numRuns: 1000 },
    );
  });

  it('never leaves a column-0 comment line when no scissors line is present', async () => {
    await fc.assert(
      fc.property(noScissorsArb, (message: string) => {
        const cleaned = cleanCommitMessage(message);
        for (const line of cleaned.split('\n')) {
          assert.ok(!line.startsWith('#'));
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('is idempotent when no scissors line is present', async () => {
    await fc.assert(
      fc.property(noScissorsArb, (message: string) => {
        const once = cleanCommitMessage(message);
        assert.equal(cleanCommitMessage(once), once);
      }),
      { numRuns: 1000 },
    );
  });

  it('ignores what git commit -v appends below the message', async () => {
    // Appending git's own comment block (with its empty # lines and no blank
    // line in front), the scissors line, the two comment lines and the diff
    // must not change the cleaned message: the block is recognized by its
    // empty # lines, not by its text. fc.string() never contains a line
    // break, so the message is joined from an array of lines.
    const messageArb = fc
      .array(fc.string(), { maxLength: 5 })
      .map((lines) => lines.join('\n'))
      .filter((m: string) => !m.split(/\r?\n/).some((line) => SCISSORS_RE.test(line)));
    const verboseTail = [
      gitVerbose.comments,
      gitVerbose.scissors,
      gitVerbose.belowScissors,
      gitVerbose.diff,
    ].join('\n');
    await fc.assert(
      fc.property(messageArb, (message: string) => {
        assert.equal(
          cleanCommitMessage(`${message}\n${verboseTail}`),
          cleanCommitMessage(message),
        );
      }),
      { numRuns: 1000 },
    );
  });
});
