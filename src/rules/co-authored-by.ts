import { defineRule } from './define-rule.ts';
import { isNameAndEmail } from './identity.ts';
import type { RuleProblem } from './types.ts';

/**
 * Every `Co-authored-by` line after the header. The raw message is read
 * rather than `commit.footers`: the parser leaves out a line without a space
 * after the colon and absorbs a trailer glued to the body, and in a GitHub
 * squash message it appends the text that follows to the last trailer's
 * value — a good line would be rejected. Indented lines are not trailers and
 * are ignored; blanks before the colon are accepted, as
 * `git interpret-trailers` does.
 */
const CO_AUTHORED_BY_RE = /^co-authored-by[ \t]*:(.*)$/i;

const SUGGESTION = 'Example: Co-authored-by: Ada Lovelace <ada@example.com>';

export const coAuthoredByRule = defineRule({
  meta: {
    name: 'co-authored-by',
    description: 'Every Co-authored-by line must have the form "Name <email>"',
    category: 'content',
    requiresGit: false,
    defaultSeverity: 'error',
  },
  validate({ commit }) {
    const problems: RuleProblem[] = [];
    // One problem per distinct bad value, compared after trimming.
    const reported = new Set<string>();
    // Split on every line terminator, not /\r?\n/ alone: `.` in the token
    // regex does not match \r, U+2028 or U+2029, so a line containing one of
    // them would fail `(.*)$` and be silently skipped. No `s` flag either —
    // the value is echoed in the problem message, where a raw \r could
    // overwrite the terminal line.
    for (const line of commit.raw.split(/\r\n|[\n\r\u2028\u2029]/).slice(1)) {
      const match = CO_AUTHORED_BY_RE.exec(line);
      if (match === null) continue;
      const value = match[1]!.trim();
      if (reported.has(value) || isNameAndEmail(value)) continue;
      reported.add(value);
      problems.push({
        message:
          value === ''
            ? 'Co-authored-by is empty: it must have the form "Name <email>".'
            : `Co-authored-by "${value}" must have the form "Name <email>".`,
        suggestion: SUGGESTION,
      });
    }
    return problems;
  },
});
