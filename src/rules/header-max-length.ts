import { defineRule } from './define-rule.ts';
import { checkMaxOption, type MaxOptions } from './options.ts';

export const headerMaxLengthRule = defineRule<MaxOptions>({
  meta: {
    name: 'header-max-length',
    description: 'Header line must not exceed the maximum length',
    category: 'content',
    requiresGit: false,
    defaultSeverity: 'warn',
  },
  validateOptions: checkMaxOption,
  validate({ commit, options }) {
    const max = options.max ?? 100;
    if (commit.header.length <= max) return [];
    return [
      {
        message: `Header is ${commit.header.length} characters, exceeds maximum of ${max}.`,
        suggestion: `Shorten the header to ${max} characters or fewer.`,
      },
    ];
  },
});
