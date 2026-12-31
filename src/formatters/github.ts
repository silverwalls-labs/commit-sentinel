/**
 * GitHub Actions annotations (workflow commands) for validation reports.
 *
 * The runner turns `::error` / `::warning` lines into annotations on the run's
 * summary page and the pull request's Checks tab. They are printed before the
 * human report because a commit message can contain runner commands that
 * would switch off the commands printed after it; the text inside an
 * annotation is safe — the runner reads a line that starts with `::error` as
 * that command only, and never looks for a second command in it.
 *
 * @module
 */
import type { ValidationReport } from '../runner.ts';
import { sanitize } from './human.ts';

/** Escape annotation text the way `@actions/core` does — `%` first. */
function escapeText(text: string): string {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/** Titles additionally escape `:` and `,`, which separate the command parts. */
function escapeTitle(title: string): string {
  return escapeText(title).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

function annotationTitle(report: ValidationReport): string {
  if (report.kind === 'range') return `Commit range ${report.range}`;
  if (report.kind === 'pr-body') return 'Pull request description';
  if (report.sha !== undefined) return `Commit ${report.sha.slice(0, 8)}`;
  return 'Commit message';
}

function annotationText(report: ValidationReport, quiet: boolean): string {
  const lines: string[] = [];
  // Range and description reports name their target in the title, not a header.
  if (report.kind === undefined) {
    lines.push(report.commit.header.length > 0 ? report.commit.header : '<empty>');
  }
  for (const result of report.results) {
    // Quiet lists errors only, exactly like the human output.
    if (quiet && result.severity !== 'error') continue;
    for (const problem of result.problems) {
      lines.push(`${problem.message} [${result.ruleName}]`);
      if (problem.suggestion) lines.push(`Suggestion: ${problem.suggestion}`);
    }
  }
  return lines.join('\n');
}

/**
 * Render one annotation line per report that has something to show.
 *
 * A report gives nothing when it is valid without any warning (ignored
 * commits included), and — with `quiet` — whenever it is valid. An invalid
 * report gives an `::error` line, a valid one with warnings a `::warning`
 * line; with `quiet` an invalid report lists only its error-severity problems.
 *
 * @param reports - The reports of the run, in output order.
 * @param options - `quiet` mirrors the human formatter's quiet mode.
 * @returns The annotation lines, each terminated by a newline, or `''`.
 */
export function formatGitHubAnnotations(
  reports: readonly ValidationReport[],
  options?: { quiet?: boolean },
): string {
  const quiet = options?.quiet ?? false;
  const lines: string[] = [];
  for (const report of reports) {
    if (report.valid && (quiet || report.warningCount === 0)) continue;
    const level = report.valid ? 'warning' : 'error';
    const title = escapeTitle(sanitize(annotationTitle(report)));
    const text = escapeText(sanitize(annotationText(report, quiet)));
    lines.push(`::${level} title=${title}::${text}`);
  }
  return lines.length === 0 ? '' : lines.join('\n') + '\n';
}
