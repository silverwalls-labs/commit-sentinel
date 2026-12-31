import { defineRule } from './define-rule.ts';
import { checkMaxOption, type MaxOptions } from './options.ts';

export const subjectMaxLengthRule = defineRule<MaxOptions>({
  meta: {
    name: 'subject-max-length',
    description: 'Subject must not exceed the maximum length',
    category: 'content',
    requiresGit: false,
    defaultSeverity: 'warn',
  },
  validateOptions: checkMaxOption,
  validate({ commit, options }) {
    if (commit.subject === null) return [];
    const max = options.max ?? 72;
    if (commit.subject.length <= max) return [];
    return [
      {
        message: `Subject is ${commit.subject.length} characters, exceeds maximum of ${max}.`,
        suggestion: `Shorten the subject to ${max} characters or fewer.`,
      },
    ];
  },
});
