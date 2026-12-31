import { defineRule } from './define-rule.ts';
import { footerText } from '../parser.ts';
import { lineExceedsMax } from './line-length.ts';
import { checkMaxOption, type MaxOptions } from './options.ts';

export const footerMaxLineLengthRule = defineRule<MaxOptions>({
  meta: {
    name: 'footer-max-line-length',
    description: 'Footer lines must not exceed the maximum length',
    category: 'content',
    requiresGit: false,
    defaultSeverity: 'warn',
  },
  validateOptions: checkMaxOption,
  validate({ commit, options }) {
    const max = options.max ?? 100;
    let violations = 0;

    for (const footer of commit.footers) {
      for (const line of footerText(footer).split('\n')) {
        if (lineExceedsMax(line, max)) violations++;
      }
    }

    if (violations === 0) return [];
    return [
      {
        message: `${violations} footer line(s) exceed the maximum of ${max} characters.`,
        suggestion: `Wrap footer lines to ${max} characters or fewer.`,
      },
    ];
  },
});
