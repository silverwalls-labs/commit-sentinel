import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { formatGitHubAnnotations } from '../../../src/formatters/github.ts';
import { parseCommit } from '../../../src/parser.ts';
import type { RuleResult, ValidationReport } from '../../../src/runner.ts';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';

function makeReport(input: {
  header?: string;
  sha?: string;
  kind?: 'range' | 'pr-body';
  range?: string;
  valid?: boolean;
  results?: ValidationReport['results'];
  errorCount?: number;
  warningCount?: number;
  ignored?: boolean;
}): ValidationReport {
  return {
    valid: input.valid ?? false,
    commit: parseCommit(input.header ?? 'feat: add login'),
    results: input.results ?? [],
    errorCount: input.errorCount ?? 0,
    warningCount: input.warningCount ?? 0,
    skippedGitRules: [],
    ...(input.sha !== undefined ? { sha: input.sha } : {}),
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.range !== undefined ? { range: input.range } : {}),
    ...(input.ignored === true ? { ignored: true } : {}),
  };
}

const formatError: RuleResult = {
  ruleName: 'format',
  severity: 'error',
  problems: [{ message: 'Bad format.', suggestion: 'Fix it.' }],
};

const caseWarning: RuleResult = {
  ruleName: 'subject-case',
  severity: 'warn',
  problems: [{ message: 'Must start with lowercase.' }],
};

/** The runner unescapes %0D, then %0A, then %25 last. */
function runnerUnescape(text: string): string {
  return text.replace(/%0D/g, '\r').replace(/%0A/g, '\n').replace(/%25/g, '%');
}

/** Split an annotation line into its level, title, and text parts. */
function parts(line: string): { level: string; title: string; text: string } {
  const match = /^::(error|warning) title=(.*?)::(.*)$/.exec(line);
  assert.ok(match !== null, `not an annotation line: ${line}`);
  return { level: match[1]!, title: match[2]!, text: match[3]! };
}

describe('formatGitHubAnnotations', () => {
  it('returns an empty string for no reports', () => {
    assert.equal(formatGitHubAnnotations([]), '');
  });

  it('annotates an invalid commit with its sha as an error', () => {
    const output = formatGitHubAnnotations([
      makeReport({ header: 'bad message', sha: SHA, results: [formatError], errorCount: 1 }),
    ]);
    assert.equal(
      output,
      '::error title=Commit abcdef12::bad message%0ABad format. [format]%0ASuggestion: Fix it.\n',
    );
  });

  it('annotates a valid commit with warnings as a warning', () => {
    const output = formatGitHubAnnotations([
      makeReport({
        header: 'feat: Add login',
        sha: SHA,
        valid: true,
        results: [caseWarning],
        warningCount: 1,
      }),
    ]);
    assert.equal(
      output,
      '::warning title=Commit abcdef12::feat: Add login%0AMust start with lowercase. [subject-case]\n',
    );
  });

  it('uses "Commit message" as the title when there is no sha', () => {
    const output = formatGitHubAnnotations([
      makeReport({ header: 'bad message', results: [formatError], errorCount: 1 }),
    ]);
    assert.ok(output.startsWith('::error title=Commit message::'));
  });

  it('titles a range report after its range, without a header line', () => {
    const output = formatGitHubAnnotations([
      makeReport({
        kind: 'range',
        range: 'main..HEAD',
        results: [formatError],
        errorCount: 1,
      }),
    ]);
    assert.equal(output, '::error title=Commit range main..HEAD::Bad format. [format]%0ASuggestion: Fix it.\n');
  });

  it('titles a description report, without a header line', () => {
    const output = formatGitHubAnnotations([
      makeReport({ kind: 'pr-body', results: [formatError], errorCount: 1 }),
    ]);
    assert.equal(output, '::error title=Pull request description::Bad format. [format]%0ASuggestion: Fix it.\n');
  });

  it('lists several problems, with and without a suggestion', () => {
    const output = formatGitHubAnnotations([
      makeReport({
        header: 'bad message',
        results: [
          {
            ruleName: 'format',
            severity: 'error',
            problems: [
              { message: 'First problem.', suggestion: 'First suggestion.' },
              { message: 'Second problem.' },
            ],
          },
          caseWarning,
        ],
        errorCount: 2,
        warningCount: 1,
      }),
    ]);
    assert.equal(
      output,
      '::error title=Commit message::bad message%0AFirst problem. [format]%0ASuggestion: First suggestion.' +
        '%0ASecond problem. [format]%0AMust start with lowercase. [subject-case]\n',
    );
  });

  it('marks an empty header as <empty>', () => {
    const output = formatGitHubAnnotations([
      makeReport({ header: '', results: [formatError], errorCount: 1 }),
    ]);
    assert.ok(output.startsWith('::error title=Commit message::<empty>%0A'));
  });

  it('gives nothing for an ignored report', () => {
    assert.equal(formatGitHubAnnotations([makeReport({ ignored: true, valid: true })]), '');
  });

  it('gives nothing for a valid report without warnings', () => {
    assert.equal(formatGitHubAnnotations([makeReport({ valid: true })]), '');
  });

  it('gives nothing for a valid report with warnings under quiet', () => {
    const output = formatGitHubAnnotations(
      [makeReport({ valid: true, results: [caseWarning], warningCount: 1 })],
      { quiet: true },
    );
    assert.equal(output, '');
  });

  it('lists only errors of an invalid report under quiet', () => {
    const output = formatGitHubAnnotations(
      [makeReport({ header: 'bad message', results: [formatError, caseWarning], errorCount: 1, warningCount: 1 })],
      { quiet: true },
    );
    assert.equal(
      output,
      '::error title=Commit message::bad message%0ABad format. [format]%0ASuggestion: Fix it.\n',
    );
  });

  it('treats a missing options argument as not quiet', () => {
    const output = formatGitHubAnnotations([
      makeReport({ valid: true, results: [caseWarning], warningCount: 1 }),
    ]);
    assert.ok(output.startsWith('::warning '));
  });

  it('annotates several reports in order, one line each', () => {
    const output = formatGitHubAnnotations([
      makeReport({ header: 'bad message', sha: SHA, results: [formatError], errorCount: 1 }),
      makeReport({ header: 'feat: Add login', valid: true, results: [caseWarning], warningCount: 1 }),
      makeReport({ valid: true }),
    ]);
    const lines = output.split('\n');
    assert.equal(lines.length, 3); // two annotations + the trailing empty item
    assert.ok(lines[0]!.startsWith('::error title=Commit abcdef12::'));
    assert.ok(lines[1]!.startsWith('::warning title=Commit message::'));
    assert.equal(lines[2], '');
  });

  it('escapes %, CR and LF in the text, and : and , in the title', () => {
    const output = formatGitHubAnnotations([
      makeReport({
        kind: 'range',
        range: 'a:b,c',
        results: [
          {
            ruleName: 'format',
            severity: 'error',
            problems: [{ message: '100%\r\nSure: yes, :: no' }],
          },
        ],
        errorCount: 1,
      }),
    ]);
    assert.equal(
      output,
      '::error title=Commit range a%3Ab%2Cc::100%25%0D%0ASure: yes, :: no [format]\n',
    );
  });

  it('keeps :: unescaped in the text but escapes it in the title', () => {
    const output = formatGitHubAnnotations([
      makeReport({
        kind: 'range',
        range: 'a::b',
        results: [{ ruleName: 'format', severity: 'error', problems: [{ message: 'x::y' }] }],
        errorCount: 1,
      }),
    ]);
    const { title, text } = parts(output.trimEnd());
    assert.equal(title, 'Commit range a%3A%3Ab');
    assert.ok(text.startsWith('x::y [format]'));
  });

  it('removes control characters before escaping', () => {
    const output = formatGitHubAnnotations([
      makeReport({
        header: 'feat: a\x1b[31mb',
        results: [{ ruleName: 'format', severity: 'error', problems: [{ message: 'bad\x07news' }] }],
        errorCount: 1,
      }),
    ]);
    assert.equal(
      output,
      '::error title=Commit message::feat: a[31mb%0Abadnews [format]\n',
    );
  });

  it('survives a round trip through the runner unescape order', () => {
    // A header that already looks escaped must not be double-unescaped:
    // % is escaped first, so the runner reads %250A as %0A only at the end.
    const output = formatGitHubAnnotations([
      makeReport({
        header: 'fix: 100%0Aboom',
        results: [{ ruleName: 'format', severity: 'error', problems: [{ message: 'Bad format.' }] }],
        errorCount: 1,
      }),
    ]);
    const { text } = parts(output.trimEnd());
    assert.equal(runnerUnescape(text).split('\n')[0], 'fix: 100%0Aboom');
  });
});
