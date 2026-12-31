import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { ResolvedConfig } from '../../src/config/loader.ts';
import { composeMessage } from '../../src/wizard/compose.ts';

const error = (options = {}) => ({ severity: 'error' as const, options });

function draft(rules: ResolvedConfig['rules'], answers: string[]) {
  return composeMessage({ rules }, {
    async ask(label) {
      assert.ok(answers.length, 'Unexpected prompt ' + label);
      return answers.shift()!;
    },
    write() {},
    async signOff() { return ''; },
  });
}

it('accepts free text with type-enum off and rejects malformed fields even without format', async () => {
  const message = await draft({}, ['fix(cli)', 'custom', 'bad)', 'ui', '', 'add feature', '']);
  assert.equal(message, 'custom(ui): add feature');
});

it('supports numeric selection, literal numeric scopes and out-of-range retries', async () => {
  const rules = {
    'type-enum': error({ allowed: ['feat', 'fix'] }),
    'scope-enum': error({ allowed: ['api', '1'] }),
  };
  assert.equal(await draft(rules, ['99', '2', '1', 'retry', '']), 'fix(1): retry');
});

it('skips the scope if none of the options can be used', async () => {
  const rules = {
    'scope-enum': error({ allowed: ['API'] }),
    'scope-case': error({ case: 'lower' }),
  };
  assert.equal(await draft(rules, ['fix', 'retry', '']), 'fix: retry');
  await assert.rejects(draft({ ...rules, 'scope-required': error() }, ['fix']), /No allowed scope/);
});

it('checks the header before adding an issue footer and skips optional breaking changes', async () => {
  const rules = {
    'references-required': error({ pattern: 'PROJ-\\d+' }),
    'breaking-change': error(),
  };
  assert.equal(await draft(rules, ['fix', '', 'close PROJ-42', '', '']), 'fix: close PROJ-42');
});

it('does not return a draft rejected by a whole-message rule', async () => {
  await assert.rejects(draft({ 'message-pattern': error({ pattern: '^feat' }) },
    ['fix', '', 'retry', '']), /failed validation/);
});

it('checks each field against the draft and validates the new header after adding !', async () => {
  const rules = {
    format: error(),
    'scope-required': error(),
    'header-max-length': error({ max: 15 }),
    'body-required': error(),
    'body-max-line-length': error({ max: 8 }),
    'breaking-change': error({ requireFooter: true }),
    'signed-off-by': error(),
    'references-required': error(),
  };
  const message = await draft(rules, [
    'fix', '', 'api', 'retry', '', ':multi', 'first', 'too long here', 'second', '.',
    'breaks the header limit', '', 'bad', 'Test <test@example.com>', 'bad', '#7',
  ]);
  assert.equal(message,
    'fix(api): retry\n\nfirst\nsecond\n\nSigned-off-by: Test <test@example.com>\nRefs: #7');
});

it('uses metadata-free validation and preserves warning-level feedback', async () => {
  const output: string[] = [];
  const answers = ['fix', '', 'retry', 'why', 'remove v1', ''];
  const message = await composeMessage({
    rules: {
      signed: error(), 'author-email': error(), 'max-commits': error(),
      'body-min-length': { severity: 'warn', options: { min: 10 } },
      'breaking-change': error(), 'signed-off-by': error(),
    },
  }, {
    async ask() { return answers.shift()!; },
    write(text) { output.push(text); },
    async signOff() { return 'Test <test@example.com>'; },
  });
  assert.equal(message, 'fix!: retry\n\nwhy\n\nBREAKING CHANGE: remove v1\nSigned-off-by: Test <test@example.com>');
  assert.equal(output.length, 1);
  assert.match(output[0]!, /warn.*body-min-length/);
});
