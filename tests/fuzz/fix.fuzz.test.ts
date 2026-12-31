import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import * as fc from 'fast-check';
import { resolveConfig } from '../../src/config/resolve.ts';
import type { ResolvedConfig } from '../../src/config/resolve.ts';
import { conventional } from '../../src/config/presets.ts';
import { fixText } from '../../src/fix.ts';

// A config with every fixable rule enabled, so arbitrary texts exercise all
// seven corrections and the guard.
const config: ResolvedConfig = resolveConfig(
  {
    rules: {
      'scope-enum': ['warn', { allowed: ['api', 'ui'] }],
      'scope-case': 'warn',
      'footer-leading-blank': 'warn',
      'subject-min-length': ['error', { min: 2 }],
    },
  },
  conventional,
);

// Arbitrary message texts: lines drawn from a pool that hits every correction
// (spacing, type/scope case, trailing stops, first-word case, glued footers),
// plus comment lines and a scissors line for the editor-text mode.
const LINE_POOL = [
  'feat:add x',
  'feat : add x',
  'Feat: Add login.',
  'feat(API): x',
  'feat(api): wait...',
  'yolo: Add login.',
  'feat: add login',
  'feat: x',
  'Body text.',
  'Signed-off-by: A <a@b.c>',
  'Refs #1',
  '# comment',
  '# ------------------------ >8 ------------------------',
  'diff --git a/a.ts b/a.ts',
  '',
  '   ',
  'http://x.y',
  'Note:x',
];

const textArb = fc
  .array(fc.constantFrom(...LINE_POOL), { maxLength: 6 })
  .map((lines) => lines.join('\n'));

/** The same with CRLF endings mixed in. */
const crlfTextArb = fc
  .tuple(fc.array(fc.constantFrom(...LINE_POOL), { maxLength: 6 }), fc.boolean())
  .map(([lines, crlf]) => lines.join(crlf ? '\r\n' : '\n'));

/**
 * Whether `after` is `before` with only its first line changed and at most
 * one empty line inserted — the only edits the corrections make. Compared on
 * `\n`-joined texts (CRLF endings are covered by the unit tests).
 */
function onlyHeaderAndOneEmptyLineChanged(before: string, after: string): boolean {
  const restBefore = before.split('\n').slice(1);
  const restAfter = after.split('\n').slice(1);
  if (restBefore.length === restAfter.length) {
    return restBefore.every((line, index) => line === restAfter[index]);
  }
  if (restAfter.length !== restBefore.length + 1) return false;
  for (let index = 0; index < restAfter.length; index++) {
    if (restAfter[index] !== '') continue;
    const removed = [...restAfter.slice(0, index), ...restAfter.slice(index + 1)];
    if (removed.every((line, i) => line === restBefore[i])) return true;
  }
  return false;
}

describe('fixText fuzz', () => {
  it('never throws, in message mode and in editor mode', async () => {
    await fc.assert(
      fc.property(crlfTextArb, fc.boolean(), (text, editorText) => {
        const result = fixText(text, config, editorText);
        assert.equal(typeof result.text, 'string');
        assert.ok(Array.isArray(result.fixes));
        assert.equal(typeof result.report.valid, 'boolean');
      }),
      { numRuns: 1000 },
    );
  });

  it('a second run changes nothing', async () => {
    await fc.assert(
      fc.property(textArb, fc.boolean(), (text, editorText) => {
        const first = fixText(text, config, editorText);
        const second = fixText(first.text, config, editorText);
        assert.equal(second.text, first.text);
        assert.deepEqual(second.fixes, []);
      }),
      { numRuns: 1000 },
    );
  });

  it('fixes is empty exactly when the text is unchanged', async () => {
    await fc.assert(
      fc.property(textArb, fc.boolean(), (text, editorText) => {
        const result = fixText(text, config, editorText);
        assert.equal(result.fixes.length === 0, result.text === text);
      }),
      { numRuns: 1000 },
    );
  });

  it('changes only the header line and inserts at most one empty line', async () => {
    // Message mode: the header is line 0 of the text, so removing it from
    // both texts leaves the same rest, modulo one inserted empty line.
    await fc.assert(
      fc.property(textArb, (text) => {
        const result = fixText(text, config, false);
        assert.ok(
          onlyHeaderAndOneEmptyLineChanged(text, result.text),
          `before: ${JSON.stringify(text)}\nafter:  ${JSON.stringify(result.text)}`,
        );
      }),
      { numRuns: 1000 },
    );
  });
});
