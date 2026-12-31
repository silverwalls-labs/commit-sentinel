import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { formatJsonReports } from '../../../src/formatters/json.ts';
import { formatSarifReports } from '../../../src/formatters/sarif.ts';
import { parseCommit } from '../../../src/parser.ts';
import type { ValidationReport } from '../../../src/runner.ts';
import { VERSION } from '../../../src/version.ts';

function report(header: string): ValidationReport {
  return {
    valid: false,
    commit: parseCommit(header),
    results: [
      {
        ruleName: 'format',
        severity: 'error',
        problems: [{ message: 'Bad format.' }],
      },
    ],
    errorCount: 1,
    warningCount: 0,
    skippedGitRules: [],
  };
}

describe('formatJsonReports', () => {
  it('serializes a list of reports as one JSON array', () => {
    const reports = [report('feat: one'), report('feat: two')];
    assert.equal(formatJsonReports(reports), `${JSON.stringify(reports, null, 2)}\n`);
  });

  it('serializes an empty list as an empty array', () => {
    assert.equal(formatJsonReports([]), '[]\n');
  });
});

describe('formatSarifReports', () => {
  it('prints one empty run for an empty list, byte for byte', () => {
    const expected = JSON.stringify({
      version: '2.1.0',
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      runs: [{
        tool: { driver: { name: 'commit-sentinel', version: VERSION, rules: [] } },
        results: [],
      }],
    }, null, 2) + '\n';
    assert.equal(formatSarifReports([]), expected);
  });
});
