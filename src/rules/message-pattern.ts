import { defineRule } from './define-rule.ts';
import { checkPatternOption, compilePattern, type PatternOptions } from './pattern.ts';

/**
 * The text `message-pattern` tests: `commit.raw` after the whitespace
 * cleanup git does by default — trailing spaces removed from every line,
 * runs of blank lines collapsed to one, blank lines at the start and end
 * removed (which also drops the spaces before the first line, as the parser
 * does for the header), and `\n` line endings. This erases the whitespace
 * differences between what a `commit-msg` hook sees and what CI sees.
 *
 * Written with `trimEnd` per line rather than a `/[ \t]+$/` replace, which
 * would take quadratic time on long runs of spaces.
 */
function cleanedMessage(raw: string): string {
  return raw
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const messagePatternRule = defineRule<PatternOptions>({
  meta: {
    name: 'message-pattern',
    description: 'Message must match the specified pattern',
    category: 'format',
    requiresGit: false,
    defaultSeverity: 'error',
  },
  validateOptions(options) {
    return checkPatternOption('message-pattern', options.pattern);
  },
  validate({ commit, options }) {
    if (options.pattern === undefined) return [];
    const compiled = compilePattern('message-pattern', options.pattern);
    if (!(compiled instanceof RegExp)) return [compiled];
    if (compiled.test(cleanedMessage(commit.raw))) return [];
    return [
      {
        message: `Commit message does not match pattern /${compiled.source}/.`,
        suggestion:
          'The pattern is tested against the whole message, from the header to the last footer.',
      },
    ];
  },
});
