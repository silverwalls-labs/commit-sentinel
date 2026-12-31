import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { signedOffByRule } from '../../../src/rules/signed-off-by.ts';
import { valid } from '../../fixtures/messages.ts';
import { checkMessage } from '../../helpers/rule.ts';

const run = (message: string) => checkMessage(signedOffByRule, message);

describe('signed-off-by rule', () => {
  it('rejects a message without footers', () => {
    const problems = run('feat: x');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /Signed-off-by/);
  });

  it('rejects a message whose footers lack a sign-off', () => {
    assert.equal(run(valid.withMultipleFooters).length, 1);
  });

  it('accepts a valid sign-off', () => {
    assert.equal(run(valid.withSignOff).length, 0);
  });

  it('matches the token case-insensitively', () => {
    assert.equal(run('feat: x\n\nsigned-off-by: Ada Lovelace <ada@example.com>').length, 0);
  });

  it('accepts multiple valid sign-offs', () => {
    const message =
      'feat: x\n\nSigned-off-by: Ada Lovelace <ada@example.com>\nSigned-off-by: Bob <bob@example.com>';
    assert.equal(run(message).length, 0);
  });

  it('rejects a name-only sign-off', () => {
    const problems = run('feat: x\n\nSigned-off-by: Ada Lovelace');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /Name <email>/);
  });

  it('rejects a bare email sign-off', () => {
    assert.equal(run('feat: x\n\nSigned-off-by: ada@example.com').length, 1);
  });

  it('rejects an email without an @', () => {
    assert.equal(run('feat: x\n\nSigned-off-by: Ada <ada.example.com>').length, 1);
  });

  it('rejects trailing text after the email', () => {
    assert.equal(run('feat: x\n\nSigned-off-by: Ada <ada@example.com> extra').length, 1);
  });

  it('rejects a sign-off with a continuation line', () => {
    assert.equal(run('feat: x\n\nSigned-off-by: Ada <ada@example.com>\nnot a footer').length, 1);
  });

  it('rejects a continuation line hidden in the name', () => {
    assert.equal(run('feat: x\n\nSigned-off-by: Ada\nLovelace <ada@example.com>').length, 1);
  });

  describe('sign-offs followed by more text', () => {
    const squash = (first: string) =>
      'feat: x (#7)\n\n' +
      `* feat: x\n\nBody one.\n\nRefs: #7\nSigned-off-by: ${first}\n\n` +
      '* fix: y\n\nBody two.\n\nRefs: #7\nSigned-off-by: Bob <bob@example.com>\n\n' +
      '---------\n\nSigned-off-by: Ada <ada@example.com>\nSigned-off-by: Bob <bob@example.com>';

    it('accepts a GitHub squash message', () => {
      assert.deepEqual(run(squash('Ada <ada@example.com>')), []);
    });

    it('accepts the message of a git rebase squash', () => {
      const commit = (subject: string) =>
        `${subject}\n\nBody text.\n\nRefs: #7\nSigned-off-by: Ada <ada@example.com>\n`;
      assert.deepEqual(run(`${commit('feat: x')}\n${commit('fix: y')}`), []);
    });

    it('still rejects a malformed sign-off in the middle', () => {
      assert.equal(run(squash('Ada')).length, 1);
    });

    it('does not take an address in a later paragraph for the value', () => {
      assert.equal(run('feat: x\n\nSigned-off-by: \n\nAda <ada@example.com>').length, 1);
    });
  });

  it('reports one problem per malformed sign-off', () => {
    const message = 'feat: x\n\nSigned-off-by: Ada Lovelace <ada@example.com>\nSigned-off-by: Bob';
    const problems = run(message);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /Name <email>/);
  });

  it('rejects a hash-separated sign-off, which git does not recognize', () => {
    const problems = run('feat: x\n\nSigned-off-by #Ada Lovelace <ada@example.com>');
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /must contain a Signed-off-by/);
  });
});
