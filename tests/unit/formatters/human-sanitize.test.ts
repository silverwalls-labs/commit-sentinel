import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { humanFormatter } from '../../../src/formatters/human.ts';
import { makeReport, ruleResult } from '../../helpers/report.ts';

describe('humanFormatter sanitizing', () => {
  it('strips control characters from the header of an invalid commit', () => {
    const report = makeReport('bad\x1b[31m\x07header', [ruleResult('format', 'error', 'Bad format.')]);

    const output = humanFormatter.format(report, { color: false });

    // The escape sequence and the bell are stripped, the rest stays.
    assert.ok(output.includes('Invalid commit message: bad[31mheader'));
    assert.ok(!output.includes('\x1b'));
    assert.ok(!output.includes('\x07'));
  });
});
