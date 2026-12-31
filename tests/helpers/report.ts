import { parseCommit } from '../../src/parser.ts';
import type { RuleResult, ValidationReport } from '../../src/runner.ts';
import type { ActiveSeverity, RuleProblem } from '../../src/rules/types.ts';

/**
 * The result of one rule: one problem per argument; a string is a problem
 * without a suggestion.
 */
export function ruleResult(
  ruleName: string,
  severity: ActiveSeverity,
  ...problems: Array<string | RuleProblem>
): RuleResult {
  return {
    ruleName,
    severity,
    problems: problems.map((problem) => (typeof problem === 'string' ? { message: problem } : problem)),
  };
}

/**
 * A report on the commit `header`. `valid` and the two counts follow from
 * `results` (a problem counts once per entry, as in `src/runner.ts`;
 * `valid` is `errorCount === 0`); `fields` adds or overrides fields.
 */
export function makeReport(
  header: string,
  results: RuleResult[] = [],
  fields: Partial<ValidationReport> = {},
): ValidationReport {
  let errorCount = 0;
  let warningCount = 0;
  for (const result of results) {
    if (result.severity === 'error') errorCount += result.problems.length;
    else warningCount += result.problems.length;
  }
  return {
    valid: errorCount === 0,
    commit: parseCommit(header),
    results,
    errorCount,
    warningCount,
    skippedGitRules: [],
    ...fields,
  };
}
