import { defineRule } from './define-rule.ts';
import { checkAllowedOption, type AllowedOptions } from './options.ts';

export const typeEnumRule = defineRule<AllowedOptions>({
  meta: {
    name: 'type-enum',
    description: 'Type must be one of the allowed values',
    category: 'format',
    requiresGit: false,
    defaultSeverity: 'error',
  },
  validateOptions: checkAllowedOption,
  validate({ commit, options }) {
    if (commit.type === null) return [];
    const allowed = options.allowed ?? [];
    if (allowed.length === 0 || allowed.includes(commit.type)) return [];
    return [
      {
        message: `Unsupported commit type "${commit.type}".`,
        suggestion: `Use one of: ${allowed.join(', ')}.`,
      },
    ];
  },
});
