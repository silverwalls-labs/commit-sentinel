import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { defineRule } from '../../src/rules/define-rule.ts';
import type { Rule } from '../../src/rules/types.ts';
import { validate, validateRangeRules } from '../../src/runner.ts';
import type { ResolvedConfig } from '../../src/config/resolve.ts';

/** A rule reporting `count` problems, from `validate` and from `checkRange`. */
function countRule(name: string, count: number, defaultSeverity: 'error' | 'warn'): Rule {
  const problems = () =>
    Array.from({ length: count }, (_, i) => ({ message: `problem ${i + 1}` }));
  return defineRule({
    meta: {
      name,
      description: `Reports ${count} problems`,
      category: 'content',
      requiresGit: false,
      defaultSeverity,
    },
    validate: problems,
    checkRange: problems,
  });
}

// Hand-built config: no loader, no preset — just a custom registry and the
// rules, with ignores disabled so nothing short-circuits the run.
const config: ResolvedConfig = {
  rules: {
    'two-errors': { severity: 'error', options: {} },
    'three-warnings': { severity: 'warn', options: {} },
  },
  ruleRegistry: new Map<string, Rule>([
    ['two-errors', countRule('two-errors', 2, 'error')],
    ['three-warnings', countRule('three-warnings', 3, 'warn')],
  ]),
  ignores: [],
};

describe('problem counts by severity', () => {
  it('validate counts every problem, not every result', () => {
    const report = validate('feat: add login', config);
    assert.equal(report.errorCount, 2);
    assert.equal(report.warningCount, 3);
    assert.equal(report.valid, false);
  });

  it('validateRangeRules counts every problem, not every result', () => {
    const report = validateRangeRules('main..HEAD', [], config);
    assert.notEqual(report, null);
    assert.equal(report!.errorCount, 2);
    assert.equal(report!.warningCount, 3);
    assert.equal(report!.valid, false);
  });
});
