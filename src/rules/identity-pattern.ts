import type { GitMeta } from '../git.ts';
import { defineRule } from './define-rule.ts';
import { checkPatternOption, compilePattern, type PatternOptions } from './pattern.ts';
import type { Rule } from './types.ts';

/** What defines one identity pattern rule. */
interface IdentityPatternSpec {
  /** The rule name (e.g. `"author-email"`). */
  name: string;
  /** The human-readable label used in messages (e.g. `"Author email"`). */
  label: string;
  /**
   * Reads the value to test from the git metadata. May return `undefined`
   * when the metadata was built by hand without the field — the rule then
   * has nothing to check.
   */
  read: (git: GitMeta) => string | undefined;
  /** The suggestion shown when the value does not match. */
  suggestion: string;
}

/**
 * Build a git-category rule that checks one identity field of the commit
 * (`author-email`, `author-name`, `committer-email`) against a regex
 * `pattern` option defaulting to `.+`.
 *
 * @param spec - The rule's name, message label, field reader and suggestion.
 * @returns The rule, with the shared option validation and messages.
 */
export function defineIdentityPatternRule(
  spec: IdentityPatternSpec,
): Rule<PatternOptions> {
  const { name, label, read, suggestion } = spec;
  return defineRule<PatternOptions>({
    meta: {
      name,
      description: `${label} must match the specified pattern`,
      category: 'git',
      requiresGit: true,
      defaultSeverity: 'error',
    },
    validateOptions(options) {
      return checkPatternOption(name, options.pattern);
    },
    validate({ git, options }) {
      if (git === null) return [];
      const pattern = options.pattern ?? '.+';
      const compiled = compilePattern(name, pattern);
      if (!(compiled instanceof RegExp)) return [compiled];
      const value = read(git);
      if (value === undefined) return [];
      if (compiled.test(value)) return [];
      return [
        {
          message: `${label} "${value}" does not match pattern /${pattern}/.`,
          suggestion,
        },
      ];
    },
  });
}
