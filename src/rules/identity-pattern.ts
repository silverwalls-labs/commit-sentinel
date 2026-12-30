import type { GitMeta } from '../git.ts';
import { defineRule } from './define-rule.ts';
import type { Rule } from './types.ts';

export interface IdentityPatternOptions {
  pattern?: string;
}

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
): Rule<IdentityPatternOptions> {
  const { name, label, read, suggestion } = spec;
  return defineRule<IdentityPatternOptions>({
    meta: {
      name,
      description: `${label} must match the specified pattern`,
      category: 'git',
      requiresGit: true,
      defaultSeverity: 'error',
    },
    validateOptions(options) {
      if (options.pattern !== undefined && typeof options.pattern !== 'string') {
        return [
          {
            message: `Invalid ${name} pattern: "${String(options.pattern)}". "pattern" must be a string.`,
            suggestion: 'Check the regex syntax in your config.',
          },
        ];
      }
      const pattern = options.pattern ?? '.+';
      try {
        // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
        new RegExp(pattern);
        return [];
      } catch {
        return [
          {
            message: `Invalid ${name} pattern: "${pattern}".`,
            suggestion: 'Check the regex syntax in your config.',
          },
        ];
      }
    },
    validate({ git, options }) {
      if (git === null) return [];
      const pattern = options.pattern ?? '.+';
      let re: RegExp;
      try {
        // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
        re = new RegExp(pattern);
      } catch {
        return [
          {
            message: `Invalid ${name} pattern: "${pattern}".`,
            suggestion: 'Check the regex syntax in your config.',
          },
        ];
      }
      const value = read(git);
      if (value === undefined) return [];
      if (re.test(value)) return [];
      return [
        {
          message: `${label} "${value}" does not match pattern /${pattern}/.`,
          suggestion,
        },
      ];
    },
  });
}
