import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { formatJsonReports } from '../../../src/formatters/json.ts';
import { formatSarifReports } from '../../../src/formatters/sarif.ts';
import { VERSION } from '../../../src/version.ts';
import { makeReport, ruleResult } from '../../helpers/report.ts';

describe('formatJsonReports', () => {
  it('serializes a list of reports as one JSON array', () => {
    const reports = [
      makeReport('feat: one', [ruleResult('format', 'error', 'Bad format.')]),
      makeReport('feat: two', [ruleResult('format', 'error', 'Bad format.')]),
    ];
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
