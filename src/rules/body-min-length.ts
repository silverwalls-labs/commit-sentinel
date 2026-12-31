import { defineRule } from './define-rule.ts';
import { checkMinOption, type MinOptions } from './options.ts';

export const bodyMinLengthRule = defineRule<MinOptions>({
  meta: {
    name: 'body-min-length',
    description: 'Body must meet the minimum length',
    category: 'content',
    requiresGit: false,
    defaultSeverity: 'warn',
  },
  validateOptions: checkMinOption,
  validate({ commit, options }) {
    if (commit.body === null) return [];
    const min = options.min ?? 20;
    if (commit.body.length >= min) return [];
    return [
      {
        message: `Body is ${commit.body.length} characters, must be at least ${min}.`,
        suggestion: 'Expand the body to explain what changed and why.',
      },
    ];
  },
});
