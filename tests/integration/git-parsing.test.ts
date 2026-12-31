import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  joinCommitRecords,
  parseCommitHeaders,
  signatureStatus,
} from '../../src/git.ts';
import type { CommitState, SignatureStatus } from '../../src/git.ts';

describe('signatureStatus', () => {
  it('is none when no signature is present, whatever the verifier says', () => {
    assert.equal(signatureStatus(false, 'G', 'ABCD1234', 'Good signature'), 'none');
    assert.equal(signatureStatus(false, 'N', '', ''), 'none');
  });

  const codes: [code: string, expected: SignatureStatus][] = [
    ['G', 'good'],
    ['U', 'untrusted'],
    ['X', 'expired'],
    ['Y', 'expired'],
    ['R', 'revoked'],
    ['E', 'unchecked'],
    ['N', 'unchecked'],
    ['Z', 'unchecked'], // unknown code
  ];
  for (const [code, expected] of codes) {
    it(`maps code ${code} to ${expected} when a signature is present`, () => {
      assert.equal(signatureStatus(true, code, 'ABCD1234', 'output'), expected);
    });
  }

  it('maps B with a signer key to bad', () => {
    assert.equal(signatureStatus(true, 'B', 'ABCD1234', ''), 'bad');
  });

  it('maps B with an incorrect-signature verifier output to bad', () => {
    assert.equal(signatureStatus(true, 'B', '', 'error: incorrect signature'), 'bad');
  });

  it('maps B with neither key nor output to unchecked', () => {
    assert.equal(signatureStatus(true, 'B', '', ''), 'unchecked');
  });
});

describe('parseCommitHeaders', () => {
  const SHA_A = 'a'.repeat(40);
  const SHA_B = 'b'.repeat(40);
  const TREE = 'c'.repeat(40);

  // One `git rev-list --header` record: bare sha, raw commit, NUL terminator.
  const record = (sha: string, headers: string, message = 'feat: x') =>
    `${sha}\ntree ${TREE}\nauthor A <a@b.c> 1 +0000\ncommitter A <a@b.c> 1 +0000\n${headers}\n    ${message}\n\u0000`;

  it('parses empty output into an empty map', () => {
    assert.deepEqual([...parseCommitHeaders('')], []);
  });

  it('detects an unsigned commit', () => {
    const headers = parseCommitHeaders(record(SHA_A, ''));
    assert.deepEqual([...headers], [[SHA_A, { signed: false, merge: false }]]);
  });

  it('detects a gpgsig header', () => {
    const headers = parseCommitHeaders(
      record(SHA_A, 'gpgsig -----BEGIN SSH SIGNATURE-----\n ABC\n -----END SSH SIGNATURE-----'),
    );
    assert.deepEqual([...headers], [[SHA_A, { signed: true, merge: false }]]);
  });

  it('detects a gpgsig-sha256 header', () => {
    const headers = parseCommitHeaders(record(SHA_A, 'gpgsig-sha256 -----BEGIN PGP SIGNATURE-----'));
    assert.deepEqual([...headers], [[SHA_A, { signed: true, merge: false }]]);
  });

  it('ignores a gpgsig line in the message part', () => {
    const headers = parseCommitHeaders(
      `${SHA_A}\ntree ${TREE}\nauthor A <a@b.c> 1 +0000\ncommitter A <a@b.c> 1 +0000\n\n` +
      `    feat: x\ngpgsig -----BEGIN SSH SIGNATURE-----\n\u0000`,
    );
    assert.deepEqual([...headers], [[SHA_A, { signed: false, merge: false }]]);
  });

  it('ignores a space-prefixed gpgsig line (mergetag payload)', () => {
    const headers = parseCommitHeaders(
      record(SHA_A, 'mergetag object ' + TREE + '\n gpgsig -----BEGIN PGP SIGNATURE-----'),
    );
    assert.deepEqual([...headers], [[SHA_A, { signed: false, merge: false }]]);
  });

  it('detects a merge by its two parents', () => {
    const headers = parseCommitHeaders(
      record(SHA_A, '').replace(`tree ${TREE}\n`, `tree ${TREE}\nparent ${SHA_A}\nparent ${SHA_B}\n`),
    );
    assert.deepEqual([...headers], [[SHA_A, { signed: false, merge: true }]]);
  });

  it('does not take a commit with one parent for a merge', () => {
    const headers = parseCommitHeaders(
      record(SHA_A, '').replace(`tree ${TREE}\n`, `tree ${TREE}\nparent ${SHA_B}\n`),
    );
    assert.deepEqual([...headers], [[SHA_A, { signed: false, merge: false }]]);
  });

  it('ignores parent lines in the message part', () => {
    const headers = parseCommitHeaders(
      `${SHA_A}\ntree ${TREE}\nauthor A <a@b.c> 1 +0000\ncommitter A <a@b.c> 1 +0000\n\n` +
      `    feat: x\nparent ${SHA_A}\nparent ${SHA_B}\n\u0000`,
    );
    assert.deepEqual([...headers], [[SHA_A, { signed: false, merge: false }]]);
  });

  it('parses multiple records', () => {
    const headers = parseCommitHeaders(
      record(SHA_A, 'gpgsig -----BEGIN SSH SIGNATURE-----') + record(SHA_B, ''),
    );
    assert.deepEqual([...headers], [[SHA_A, { signed: true, merge: false }], [SHA_B, { signed: false, merge: false }]]);
  });

  it('rejects a record that does not end with a NUL delimiter', () => {
    assert.throws(
      () => parseCommitHeaders(`${SHA_A}\ntree ${TREE}\n`),
      /must end with a NUL delimiter/,
    );
  });

  it('rejects a malformed record', () => {
    assert.throws(
      () => parseCommitHeaders('not-a-sha\n\u0000'),
      /malformed commit record/,
    );
  });

  it('accepts a 64-character sha (sha256 repository)', () => {
    const sha = 'a'.repeat(64);
    const headers = parseCommitHeaders(record(sha, 'gpgsig -----BEGIN SSH SIGNATURE-----'));
    assert.deepEqual([...headers], [[sha, { signed: true, merge: false }]]);
  });

  it('rejects a 41-character sha', () => {
    assert.throws(
      () => parseCommitHeaders(record('a'.repeat(41), '')),
      /malformed commit record/,
    );
  });

  it('rejects a 63-character sha', () => {
    assert.throws(
      () => parseCommitHeaders(record('a'.repeat(63), '')),
      /malformed commit record/,
    );
  });
});

describe('joinCommitRecords', () => {
  const SHA_A = 'a'.repeat(40);
  const SHA_B = 'b'.repeat(40);

  const state = (sha: string, over: Partial<CommitState> = {}): CommitState => ({
    sha,
    message: 'feat: x\n\n',
    authorEmail: 'a@b.c',
    authorName: 'A U Thor',
    committerEmail: 'c@b.c',
    code: 'N',
    key: '',
    output: '',
    ...over,
  });

  it('sets signed and signature from presence and state', () => {
    const records = joinCommitRecords(
      [state(SHA_A), state(SHA_B, { code: 'G', key: 'ABCD1234' })],
      new Map([[SHA_A, { signed: true, merge: false }], [SHA_B, { signed: true, merge: false }]]),
    );
    assert.equal(records[0]!.sha, SHA_A);
    assert.equal(records[0]!.message, 'feat: x\n\n');
    assert.deepEqual(records[0]!.meta, {
      authorEmail: 'a@b.c',
      signed: true,
      signature: 'unchecked',
      authorName: 'A U Thor',
      committerEmail: 'c@b.c',
      merge: false,
    });
    assert.deepEqual(records[1]!.meta, {
      authorEmail: 'a@b.c',
      signed: true,
      signature: 'good',
      authorName: 'A U Thor',
      committerEmail: 'c@b.c',
      merge: false,
    });
  });

  it('maps an absent signature to none, whatever the state', () => {
    const records = joinCommitRecords(
      [state(SHA_A, { code: 'G', key: 'ABCD1234' })],
      new Map([[SHA_A, { signed: false, merge: false }]]),
    );
    assert.deepEqual(records[0]!.meta, {
      authorEmail: 'a@b.c',
      signed: false,
      signature: 'none',
      authorName: 'A U Thor',
      committerEmail: 'c@b.c',
      merge: false,
    });
  });

  it('throws when a sha is missing from the headers', () => {
    assert.throws(
      () => joinCommitRecords([state(SHA_A)], new Map()),
      /range changed while it was read/,
    );
  });

  it('throws when a sha is missing from the records', () => {
    assert.throws(
      () => joinCommitRecords([], new Map([[SHA_A, { signed: true, merge: false }]])),
      /range changed while it was read/,
    );
  });
});
