import assert from 'node:assert/strict';
import { it } from 'node:test';
import * as fc from 'fast-check';
import type { ResolvedConfig } from '../../src/config/loader.ts';
import { validate } from '../../src/runner.ts';
import { composeMessage } from '../../src/wizard/compose.ts';

it('every completed wizard draft validates under its generated configuration', async () => {
  await fc.assert(fc.asyncProperty(fc.record({
    type: fc.constantFrom('feat', 'fix', 'custom'),
    scope: fc.constantFrom('api', 'cli', ''),
    min: fc.integer({ min: 1, max: 30 }),
    uppercase: fc.boolean(),
    breaking: fc.boolean(),
    signOff: fc.boolean(),
    issue: fc.boolean(),
    body: fc.boolean(),
    candidate: fc.string({ maxLength: 40 }).filter(s => !/[\r\n]/.test(s)),
  }), async ({ type, scope, min, uppercase, breaking, signOff, issue, body, candidate }) => {
    const config: ResolvedConfig = { ignores: [], rules: {} };
    function enable(name: string, options = {}) {
      config.rules[name] = { severity: 'error', options };
    }
    enable('format');
    enable('type-enum', { allowed: [type] });
    if (scope) {
      enable('scope-required');
      enable('scope-enum', { allowed: [scope] });
    }
    enable('subject-min-length', { min });
    enable('subject-max-length', { max: min + 5 });
    enable('subject-case', { case: uppercase ? 'upper' : 'lower' });
    enable('subject-no-trailing-period');
    if (body) enable('body-required');
    if (breaking) enable('breaking-change', { requireFooter: true });
    if (signOff) enable('signed-off-by');
    if (issue) enable('references-required');

    const subjects = [candidate.trim(), (uppercase ? 'X' : 'x').repeat(min)];
    const answers = new Map([
      ['Type', type], ['Scope', scope], ['Body', body ? 'how it works' : ''],
      ['BREAKING', 'remove v1'], ['Signed-off-by', ''], ['Issue', '#123'],
    ]);
    let remaining = 10;
    const message = await composeMessage(config, {
      async ask(label) {
        assert.ok(remaining-- > 0, label);
        const key = label.split(' ')[0]!;
        const answer = key.startsWith('Subject') ? subjects.shift() : answers.get(key);
        assert.notEqual(answer, undefined, label);
        return answer!;
      },
      write() {},
      async signOff() { return 'Test <test@example.com>'; },
    });
    const report = validate(message, config);
    assert.equal(report.valid, true, JSON.stringify(report.results));
    assert.equal(report.commit.type, type);
    assert.equal(report.commit.scope, scope || null);
    assert.equal(report.commit.breaking, breaking);
  }));
});
