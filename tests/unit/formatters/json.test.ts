import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { jsonFormatter } from '../../../src/formatters/json.ts';
import { makeReport, ruleResult } from '../../helpers/report.ts';

describe('jsonFormatter', () => {
  it('produces valid JSON', () => {
    const output = jsonFormatter.format(makeReport('feat: add login'));
    const parsed = JSON.parse(output);
    assert.equal(parsed.valid, true);
    assert.equal(parsed.errorCount, 0);
    assert.ok(parsed.commit);
    assert.ok(Array.isArray(parsed.results));
  });

  it('includes results in JSON output', () => {
    const output = jsonFormatter.format(
      makeReport('bad', [ruleResult('format', 'error', 'Bad format.')]),
    );
    const parsed = JSON.parse(output);
    assert.equal(parsed.results.length, 1);
    assert.equal(parsed.results[0].ruleName, 'format');
  });

  it('serializes the ignored fields on ignored reports', () => {
    const output = jsonFormatter.format(
      makeReport('Revert "feat: add login"', [], { ignored: true, ignoredBy: 'revert' }),
    );
    const parsed = JSON.parse(output);
    assert.equal(parsed.ignored, true);
    assert.equal(parsed.ignoredBy, 'revert');
  });

  it('omits the ignored fields on normal reports', () => {
    const output = jsonFormatter.format(makeReport('feat: add login'));
    const parsed = JSON.parse(output);
    assert.ok(!('ignored' in parsed));
    assert.ok(!('ignoredBy' in parsed));
  });
});
