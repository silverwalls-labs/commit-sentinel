import { defineRule } from './define-rule.ts';

type CaseOption = 'lower' | 'upper';

interface ScopeCaseOptions {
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
    if (options.case === undefined) return [];
    if (!VALID_CASES.includes(options.case as string)) {
      return [
        { message: `Invalid case option ${JSON.stringify(options.case)}. Must be one of: ${VALID_CASES.join(', ')}.` },
      ];
    }
    return [];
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
