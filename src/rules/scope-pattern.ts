import { defineRule } from './define-rule.ts';
import { checkPatternOption, compilePattern, type PatternOptions } from './pattern.ts';

export const scopePatternRule = defineRule<PatternOptions>({
  meta: {
    name: 'scope-pattern',
    description: 'Scope must match the specified pattern',
    category: 'format',
    requiresGit: false,
    defaultSeverity: 'error',
  },
  validateOptions(options) {
    return checkPatternOption('scope-pattern', options.pattern);
  },
  validate({ commit, options }) {
    if (options.pattern === undefined) return [];
    const compiled = compilePattern('scope-pattern', options.pattern);
    if (!(compiled instanceof RegExp)) return [compiled];
    if (commit.scope === null) return [];
    if (compiled.test(commit.scope)) return [];
    return [
      {
        message: `Scope "${commit.scope}" does not match pattern /${options.pattern}/.`,
      },
    ];
  },
});
