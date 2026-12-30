import { defineRule } from './define-rule.ts';
import { checkPatternOption, compilePattern, type PatternOptions } from './pattern.ts';

/** GitHub-style issue reference: `#42`, `(#42)` — but not `abc#42` or `#42abc`. */
const DEFAULT_PATTERN = String.raw`(?<![\w#])#\d+\b`;

export const referencesRequiredRule = defineRule<PatternOptions>({
  meta: {
    name: 'references-required',
    description: 'Commit must reference an issue in the header or a footer',
    category: 'content',
    requiresGit: false,
    defaultSeverity: 'error',
  },
  validateOptions(options) {
    return checkPatternOption('references-required', options.pattern);
  },
  validate({ commit, options }) {
    const pattern = options.pattern ?? DEFAULT_PATTERN;
    const re = compilePattern('references-required', pattern);
    if (!(re instanceof RegExp)) return [re];

    if (re.test(commit.header)) return [];

    // Reconstruct each footer line as written — `Fixes #42` parses to
    // {token: 'Fixes', separator: ' #', value: '42'}.
    for (const footer of commit.footers) {
      if (re.test(`${footer.token}${footer.separator}${footer.value}`)) {
        return [];
      }
    }

    return [
      {
        message: `Commit must reference an issue matching /${pattern}/ in the header or a footer.`,
        suggestion: 'Add an issue reference, e.g. "Refs #123" or a "(#123)" suffix in the header.',
      },
    ];
  },
});
