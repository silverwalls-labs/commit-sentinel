/**
 * Text shared by the formatters: sanitizing and the commit header label.
 *
 * @module
 */
import type { ParsedCommit } from '../parser.ts';

/**
 * Strip C0/C1 control characters except newline (`\n`) and carriage return
 * (`\r`) so that commit-controlled escape sequences cannot manipulate the
 * terminal display (F15).
 */
export function sanitize(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}

/**
 * The commit header as written, or `<empty>` when it is blank — the label
 * formatters use to identify a commit. Never sanitized: each caller decides
 * where escaping happens.
 */
export function headerText(commit: ParsedCommit): string {
  return commit.header.length > 0 ? commit.header : '<empty>';
}
