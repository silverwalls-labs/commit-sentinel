import { defineRule } from './define-rule.ts';
import { checkCaseOption } from './options.ts';

type CaseOption = 'lower' | 'upper';

export interface ScopeCaseOptions {
  case?: CaseOption;
}

const VALID_CASES: readonly string[] = ['lower', 'upper'];

export const scopeCaseRule = defineRule<ScopeCaseOptions>({
  meta: {
    name: 'scope-case',
    description: 'Scope must follow the specified casing convention',
    category: 'content',
    requiresGit: false,
    defaultSeverity: 'warn',
  },
  validateOptions(options) {
    return checkCaseOption(options.case, VALID_CASES);
  },
  validate({ commit, options }) {
    if (commit.scope === null) return [];

    // Unlike subject-case, the whole scope is compared — every letter counts.
    if ((options.case ?? 'lower') === 'upper') {
      if (commit.scope === commit.scope.toUpperCase()) return [];
      return [
        {
          message: 'Scope must be entirely uppercase.',
          suggestion: `Change "${commit.scope}" to "${commit.scope.toUpperCase()}".`,
        },
      ];
    }
    if (commit.scope === commit.scope.toLowerCase()) return [];
    return [
      {
        message: 'Scope must be entirely lowercase.',
        suggestion: `Change "${commit.scope}" to "${commit.scope.toLowerCase()}".`,
      },
    ];
  },
});
