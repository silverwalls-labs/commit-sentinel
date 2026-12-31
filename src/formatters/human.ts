/**
 * Human-readable terminal formatter with optional ANSI color output.
 *
 * Respects `NO_COLOR` / `FORCE_COLOR` environment variables and accepts an
 * explicit `color` option that always takes effect regardless of TTY status.
 *
 * @module
 */
import type { ValidationReport } from '../runner.ts';
import type { Fix } from '../fix.ts';
import type { Formatter, FormatOptions } from './types.ts';
import { headerText, sanitize } from './text.ts';

/**
 * Detect whether ANSI colors should be used for output written to `stream`.
 *
 * `NO_COLOR` / `FORCE_COLOR` take precedence; otherwise colors are enabled
 * only when the destination stream is a TTY.
 *
 * Environment semantics: `NO_COLOR` disables colors when set to any non-empty
 * value (per no-color.org, an empty string does not count); `FORCE_COLOR`
 * forces colors on when set to any value except `0`/`false`, the ecosystem
 * convention for "off" (e.g. chalk's `FORCE_COLOR=0/1/2`).
 */
export function detectColor(stream: { isTTY?: boolean }): boolean {
  if (process.env.NO_COLOR) return false;
  const forceColor = process.env.FORCE_COLOR;
  if (forceColor === '0' || forceColor === 'false') return false;
  if (forceColor !== undefined) return true;
  return stream.isTTY === true;
}

// ANSI SGR open/close pairs used by the formatter.
const ANSI: Record<string, [string, string]> = {
  red: ['\x1b[31m', '\x1b[39m'],
  green: ['\x1b[32m', '\x1b[39m'],
  yellow: ['\x1b[33m', '\x1b[39m'],
  blue: ['\x1b[34m', '\x1b[39m'],
  dim: ['\x1b[2m', '\x1b[22m'],
};

/**
 * Apply ANSI styling when {@link color} is `true`.
 *
 * Uses manual ANSI codes rather than `styleText()` so that an explicit
 * `color: true` option is honoured even on non-TTY streams (F21).
 */
function style(text: string, format: string, color: boolean): string {
  if (!color) return text;
  const pair = ANSI[format]!;
  return `${pair[0]}${text}${pair[1]}`;
}

/**
 * The informational line listing the rules skipped for missing git metadata.
 */
function skippedGitRulesLine(report: ValidationReport, color: boolean): string {
  return style('ℹ', 'blue', color) +
    ` Skipped git-metadata rules (not available): ${report.skippedGitRules.join(', ')}`;
}

/** Default terminal formatter with colored icons and suggestions. */
export const humanFormatter: Formatter = {
  format(report: ValidationReport, options?: FormatOptions): string {
    const color = options?.color ?? detectColor(process.stdout);
    const quiet = options?.quiet ?? false;

    // Quiet renders errors only: anything valid — including ignored commits —
    // produces no output at all.
    if (quiet && report.valid) return '';

    if (report.ignored) {
      const header = sanitize(headerText(report.commit));
      // Tolerate hand-built reports without ignoredBy, like the header fallback.
      const label = report.ignoredBy ? `${sanitize(report.ignoredBy)} ` : '';
      return (
        style('ℹ', 'blue', color) +
        ` Ignored ${label}commit message: ${header}\n`
      );
    }

    const lines: string[] = [];
    // Synthetic range-level reports identify themselves by range, not header.
    const rangeLabel = report.range === undefined ? null : `commit range: ${sanitize(report.range)}`;
    // PR-description reports name the description, not a commit header.
    const prBody = report.kind === 'pr-body';

    if (report.valid && report.warningCount === 0) {
      // Defensive: the runner never produces a clean range report (it returns
      // null when no range rule fires), so the rangeLabel path below is
      // reachable only via direct formatter use with a hand-built report.
      let validTarget = rangeLabel ?? `commit message: ${sanitize(report.commit.header)}`;
      if (prBody) {
        // An empty description is called out so a wrong CI variable name is visible.
        validTarget = report.commit.raw.length === 0
          ? 'pull request description (empty)'
          : 'pull request description';
      }
      lines.push(style('✔', 'green', color) + ` Valid ${validTarget}`);
      if (report.skippedGitRules.length > 0) {
        lines.push(skippedGitRulesLine(report, color));
      }
      return lines.join('\n') + '\n';
    }

    const header = sanitize(headerText(report.commit));
    const target = prBody ? 'pull request description' : (rangeLabel ?? `commit message: ${header}`);
    if (report.valid) {
      lines.push(style('✔', 'green', color) + ` Valid ${target}`);
    } else {
      lines.push(style('✖', 'red', color) + ` Invalid ${target}`);
    }

    lines.push('');

    for (const result of report.results) {
      // Quiet renders errors only (warn-severity findings are omitted).
      if (quiet && result.severity !== 'error') continue;
      const icon = result.severity === 'error'
        ? style('✖', 'red', color)
        : style('⚠', 'yellow', color);
      const ruleTag = style(`[${result.ruleName}]`, 'dim', color);

      for (const problem of result.problems) {
        lines.push(`  ${icon} ${sanitize(problem.message)} ${ruleTag}`);
        if (problem.suggestion) {
          lines.push(`    ${style('Suggestion:', 'dim', color)} ${sanitize(problem.suggestion)}`);
        }
      }
    }

    // The skipped-rules note is informational, so quiet drops it too.
    if (!quiet && report.skippedGitRules.length > 0) {
      lines.push('');
      lines.push(skippedGitRulesLine(report, color));
    }

    lines.push('');
    const parts: string[] = [];
    if (report.errorCount > 0) {
      parts.push(style(`${report.errorCount} error(s)`, 'red', color));
    }
    if (report.warningCount > 0 && !quiet) {
      parts.push(style(`${report.warningCount} warning(s)`, 'yellow', color));
    }
    lines.push(parts.join(', '));

    return lines.join('\n') + '\n';
  },
};

/**
 * Human-format line explaining a `--max-warnings` breach. Lives here so its
 * icon and styling stay consistent with the rest of the human output.
 */
export function formatTooManyWarnings(count: number, max: number, color: boolean): string {
  return style('✖', 'red', color) +
    ` Found ${count} warning(s), exceeds --max-warnings limit of ${max}.\n`;
}

/** The fix list of a `--fix` run, in front of the report; `''` when nothing was fixed. */
export function formatFixes(fixes: readonly Fix[], file: string | undefined, color: boolean): string {
  if (fixes.length === 0) return '';
  const lines: string[] = [
    style('✔', 'green', color) +
      ` Fixed ${fixes.length} problem(s)${file === undefined ? '' : ` in ${sanitize(file)}`}`,
    '',
  ];
  for (const fix of fixes) {
    lines.push(
      `  ${style('✔', 'green', color)} ${sanitize(fix.message)} ${style(`[${fix.ruleName}]`, 'dim', color)}`,
    );
  }
  lines.push('');
  return lines.join('\n') + '\n';
}
