import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { formatGitHubAnnotations } from '../../../src/formatters/github.ts';
import { makeReport, ruleResult } from '../../helpers/report.ts';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';

const formatError = ruleResult('format', 'error', { message: 'Bad format.', suggestion: 'Fix it.' });

const caseWarning = ruleResult('subject-case', 'warn', 'Must start with lowercase.');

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
      makeReport('bad message', [formatError], { sha: SHA }),
    ]);
    assert.equal(
      output,
      '::error title=Commit abcdef12::bad message%0ABad format. [format]%0ASuggestion: Fix it.\n',
    );
  });

  it('annotates a valid commit with warnings as a warning', () => {
    const output = formatGitHubAnnotations([
      makeReport('feat: Add login', [caseWarning], { sha: SHA }),
    ]);
    assert.equal(
      output,
      '::warning title=Commit abcdef12::feat: Add login%0AMust start with lowercase. [subject-case]\n',
    );
  });

  it('uses "Commit message" as the title when there is no sha', () => {
    const output = formatGitHubAnnotations([
      makeReport('bad message', [formatError]),
    ]);
    assert.ok(output.startsWith('::error title=Commit message::'));
  });

  it('titles a range report after its range, without a header line', () => {
    const output = formatGitHubAnnotations([
      makeReport('feat: add login', [formatError], { kind: 'range', range: 'main..HEAD' }),
    ]);
    assert.equal(output, '::error title=Commit range main..HEAD::Bad format. [format]%0ASuggestion: Fix it.\n');
  });

  it('titles a description report, without a header line', () => {
    const output = formatGitHubAnnotations([
      makeReport('feat: add login', [formatError], { kind: 'pr-body' }),
    ]);
    assert.equal(output, '::error title=Pull request description::Bad format. [format]%0ASuggestion: Fix it.\n');
  });

  it('lists several problems, with and without a suggestion', () => {
    const output = formatGitHubAnnotations([
      makeReport('bad message', [
        ruleResult(
          'format',
          'error',
          { message: 'First problem.', suggestion: 'First suggestion.' },
          'Second problem.',
        ),
        caseWarning,
      ]),
    ]);
    assert.equal(
      output,
      '::error title=Commit message::bad message%0AFirst problem. [format]%0ASuggestion: First suggestion.' +
        '%0ASecond problem. [format]%0AMust start with lowercase. [subject-case]\n',
    );
  });

  it('marks an empty header as <empty>', () => {
    const output = formatGitHubAnnotations([
      makeReport('', [formatError]),
    ]);
    assert.ok(output.startsWith('::error title=Commit message::<empty>%0A'));
  });

  it('gives nothing for an ignored report', () => {
    assert.equal(formatGitHubAnnotations([makeReport('feat: add login', [], { ignored: true })]), '');
  });

  it('gives nothing for a valid report without warnings', () => {
    assert.equal(formatGitHubAnnotations([makeReport('feat: add login')]), '');
  });

  it('gives nothing for a valid report with warnings under quiet', () => {
    const output = formatGitHubAnnotations(
      [makeReport('feat: add login', [caseWarning])],
      { quiet: true },
    );
    assert.equal(output, '');
  });

  it('lists only errors of an invalid report under quiet', () => {
    const output = formatGitHubAnnotations(
      [makeReport('bad message', [formatError, caseWarning])],
      { quiet: true },
    );
    assert.equal(
      output,
      '::error title=Commit message::bad message%0ABad format. [format]%0ASuggestion: Fix it.\n',
    );
  });

  it('treats a missing options argument as not quiet', () => {
    const output = formatGitHubAnnotations([
      makeReport('feat: add login', [caseWarning]),
    ]);
    assert.ok(output.startsWith('::warning '));
  });

  it('annotates several reports in order, one line each', () => {
    const output = formatGitHubAnnotations([
      makeReport('bad message', [formatError], { sha: SHA }),
      makeReport('feat: Add login', [caseWarning]),
      makeReport('feat: add login'),
    ]);
    const lines = output.split('\n');
    assert.equal(lines.length, 3); // two annotations + the trailing empty item
    assert.ok(lines[0]!.startsWith('::error title=Commit abcdef12::'));
    assert.ok(lines[1]!.startsWith('::warning title=Commit message::'));
    assert.equal(lines[2], '');
  });

  it('escapes %, CR and LF in the text, and : and , in the title', () => {
    const output = formatGitHubAnnotations([
      makeReport('feat: add login', [ruleResult('format', 'error', '100%\r\nSure: yes, :: no')], {
        kind: 'range',
        range: 'a:b,c',
      }),
    ]);
    assert.equal(
      output,
      '::error title=Commit range a%3Ab%2Cc::100%25%0D%0ASure: yes, :: no [format]\n',
    );
  });

  it('keeps :: unescaped in the text but escapes it in the title', () => {
    const output = formatGitHubAnnotations([
      makeReport('feat: add login', [ruleResult('format', 'error', 'x::y')], {
        kind: 'range',
        range: 'a::b',
      }),
    ]);
    const { title, text } = parts(output.trimEnd());
    assert.equal(title, 'Commit range a%3A%3Ab');
    assert.ok(text.startsWith('x::y [format]'));
  });

  it('removes control characters before escaping', () => {
    const output = formatGitHubAnnotations([
      makeReport('feat: a\x1b[31mb', [ruleResult('format', 'error', 'bad\x07news')]),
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
      makeReport('fix: 100%0Aboom', [ruleResult('format', 'error', 'Bad format.')]),
    ]);
    const { text } = parts(output.trimEnd());
    assert.equal(runnerUnescape(text).split('\n')[0], 'fix: 100%0Aboom');
  });
});
