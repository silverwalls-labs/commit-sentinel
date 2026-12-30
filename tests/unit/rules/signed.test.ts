import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { parseCommit } from '../../../src/parser.ts';
import { signedRule } from '../../../src/rules/signed.ts';
import type { SignatureStatus } from '../../../src/git.ts';

const commit = parseCommit('feat: add login');

interface Row {
  status: SignatureStatus;
  present: boolean;
  valid: boolean;
  message?: string;
  suggestion?: string;
}

const ROWS: Row[] = [
  {
    status: 'none',
    present: false,
    valid: false,
    message: 'Commit is not signed.',
    suggestion: 'Sign your commits with GPG or SSH: git commit -S.',
  },
  {
    status: 'bad',
    present: false,
    valid: false,
    message: 'Commit signature is invalid: it does not match the commit content.',
    suggestion: 'Sign the commit again: git commit --amend -S.',
  },
  {
    status: 'untrusted',
    present: true,
    valid: false,
    message: 'Commit signature is from an untrusted key.',
    suggestion:
      'Mark the key as trusted in GPG, or list a current key for the signer in gpg.ssh.allowedSignersFile.',
  },
  {
    status: 'expired',
    present: true,
    valid: false,
    message: 'Commit signature or its key has expired.',
    suggestion: 'Renew the key, or sign the commit again with a current one.',
  },
  {
    status: 'revoked',
    present: true,
    valid: false,
    message: 'Commit is signed with a revoked key.',
    suggestion: 'Sign the commit again with a current key.',
  },
  {
    status: 'unchecked',
    present: true,
    valid: false,
    message: "Commit signature could not be checked: the signer's key or the signing tool is missing.",
    suggestion: "Import the signer's GPG key, or set gpg.ssh.allowedSignersFile for SSH signatures.",
  },
  { status: 'good', present: true, valid: true },
];

describe('signed rule', () => {
  it('returns empty when git is null', () => {
    const problems = signedRule.validate({ commit, git: null, options: {} });
    assert.equal(problems.length, 0);
  });

  for (const row of ROWS) {
    describe(`status ${row.status}`, () => {
      for (const mode of ['present', 'valid'] as const) {
        it(`${mode} mode ${row[mode] ? 'passes' : 'fails with its message'}`, () => {
          const problems = signedRule.validate({
            commit,
            git: { authorEmail: 'a@b.com', signed: row.status !== 'none', signature: row.status },
            options: { require: mode },
          });
          if (row[mode]) {
            assert.deepEqual(problems, []);
          } else {
            assert.equal(problems.length, 1);
            assert.equal(problems[0]!.message, row.message);
            assert.equal(problems[0]!.suggestion, row.suggestion);
          }
        });
      }
    });
  }

  it('defaults to present mode', () => {
    const problems = signedRule.validate({
      commit,
      git: { authorEmail: 'a@b.com', signed: true, signature: 'unchecked' },
      options: {},
    });
    assert.deepEqual(problems, []);
  });

  it('treats hand-built signed metadata without signature as unchecked', () => {
    const problems = signedRule.validate({
      commit,
      git: { authorEmail: 'a@b.com', signed: true },
      options: { require: 'valid' },
    });
    assert.equal(problems.length, 1);
    assert.equal(
      problems[0]!.message,
      "Commit signature could not be checked: the signer's key or the signing tool is missing.",
    );
  });

  it('treats hand-built unsigned metadata without signature as none', () => {
    const problems = signedRule.validate({
      commit,
      git: { authorEmail: 'a@b.com', signed: false },
      options: {},
    });
    assert.equal(problems.length, 1);
    assert.equal(problems[0]!.message, 'Commit is not signed.');
  });

  describe('validateOptions', () => {
    it('accepts the default and both allowed values', () => {
      assert.deepEqual(signedRule.validateOptions!({}), []);
      assert.deepEqual(signedRule.validateOptions!({ require: 'present' }), []);
      assert.deepEqual(signedRule.validateOptions!({ require: 'valid' }), []);
    });

    it('rejects an unknown string, naming the allowed values', () => {
      const problems = signedRule.validateOptions!({ require: 'strict' as unknown as 'present' });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /'present' or 'valid'/);
    });

    it('rejects a non-string value', () => {
      const problems = signedRule.validateOptions!({ require: 42 as unknown as 'present' });
      assert.equal(problems.length, 1);
      assert.match(problems[0]!.message, /'present' or 'valid'/);
    });
  });
});
