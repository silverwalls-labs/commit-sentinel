import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { beforeEach, describe, it } from 'node:test';
import { readCommitsInRange, readGitMetaOrNull } from '../../src/git.ts';
import type { SignatureStatus } from '../../src/git.ts';
import { gitIn, commitIn, initRepo } from '../helpers/fixture-repo.ts';
import { gitEnv, hasSshKeygen, useIsolatedGit } from '../helpers/git-env.ts';
import { useTempDir } from '../helpers/temp-dir.ts';

const execFileAsync = promisify(execFile);

const skip = (await hasSshKeygen()) ? false : 'ssh-keygen is not installed';

describe('SSH signature detection (real git repo)', { skip }, () => {
  let dir: string;
  let key: string;

  const git = (args: string[]) => gitIn(dir, args);

  const commitAll = (message: string, before: string[] = [], after: string[] = []) =>
    git([...before, 'commit', '--allow-empty', ...after, '-m', message]);

  // gitEnv forces commit.gpgsign=false, so signing needs explicit flags.
  const commitSigned = (message: string) =>
    commitAll(message, ['-c', 'gpg.format=ssh', '-c', `user.signingkey=${key}`], ['-S']);

  const head = async () => (await git(['rev-parse', 'HEAD'])).stdout.trim();

  const writeSignersFile = async (pubKeyPath: string) => {
    const file = join(dir, 'allowed_signers');
    const pub = await readFile(pubKeyPath, 'utf8');
    await writeFile(file, `test@example.com ${pub}`, 'utf8');
    await git(['config', '--local', 'gpg.ssh.allowedSignersFile', file]);
  };

  // Both readers must agree on the commit's signing status.
  const expectStatus = async (
    ref: string,
    range: string,
    signed: boolean,
    signature: SignatureStatus,
  ) => {
    const meta = await readGitMetaOrNull(ref);
    assert.ok(meta !== null, `expected git metadata for ${ref}`);
    assert.equal(meta.signed, signed);
    assert.equal(meta.signature, signature);
    const records = await readCommitsInRange(range);
    assert.equal(records.length, 1);
    assert.deepEqual(records[0]!.meta, meta);
  };

  // The library is called in-process, so its git spawns inherit
  // process.env: keep them away from the user's own git configuration and
  // repositories.
  useIsolatedGit();
  useTempDir('commit-sentinel-sig-', async (path) => {
    dir = path;
    key = join(dir, 'key');
    await execFileAsync(
      'ssh-keygen',
      ['-q', '-t', 'ed25519', '-N', '', '-f', key, '-C', 'test@example.com'],
      { cwd: dir, env: gitEnv },
    );
    await initRepo(dir);
    process.chdir(dir);
  });

  describe('signed commit without a signers file', () => {
    beforeEach(async () => {
      await commitAll('chore: root');
      await commitSigned('feat: signed commit');
    });

    it('is signed but unchecked through both readers', async () => {
      await expectStatus('HEAD', 'HEAD~1..HEAD', true, 'unchecked');
    });
  });

  describe('signed commit with a signers file', () => {
    beforeEach(async () => {
      await writeSignersFile(`${key}.pub`);
      await commitAll('chore: root');
      await commitSigned('feat: signed commit');
    });

    it('is good through both readers', async () => {
      await expectStatus('HEAD', 'HEAD~1..HEAD', true, 'good');
    });

    it('is untrusted when the signer key is not listed', async () => {
      const other = join(dir, 'other');
      await execFileAsync(
        'ssh-keygen',
        ['-q', '-t', 'ed25519', '-N', '', '-f', other, '-C', 'other@example.com'],
        { cwd: dir, env: gitEnv },
      );
      await writeSignersFile(`${other}.pub`);
      await expectStatus('HEAD', 'HEAD~1..HEAD', true, 'untrusted');
    });
  });

  describe('signed commit whose content changed afterwards', () => {
    let tampered: string;

    beforeEach(async () => {
      await writeSignersFile(`${key}.pub`);
      await commitAll('chore: root');
      await commitSigned('feat: signed commit');
      // Rewrite the raw commit with a different message, keeping the gpgsig
      // header: the signature no longer matches the content. The result is
      // on no branch, so it is read through the range <sha>^..<sha>.
      const raw = (await git(['cat-file', 'commit', await head()])).stdout;
      const file = join(dir, 'tampered-commit.txt');
      await writeFile(file, raw.replace('feat: signed commit', 'feat: tampered commit'), 'utf8');
      tampered = (await git(['hash-object', '-t', 'commit', '-w', file])).stdout.trim();
    });

    it('is bad through both readers', async () => {
      await expectStatus(tampered, `${tampered}^..${tampered}`, true, 'bad');
    });

    it('stays good for a genuine signature on top of the tampered commit', async () => {
      const tree = (await git(['rev-parse', `${tampered}^{tree}`])).stdout.trim();
      const good = (await git([
        '-c', 'gpg.format=ssh', '-c', `user.signingkey=${key}`,
        'commit-tree', tree, '-p', tampered, '-S', '-m', 'feat: good on top',
      ])).stdout.trim();
      await expectStatus(good, `${tampered}..${good}`, true, 'good');
      // A range holding both keeps their states separate.
      const records = await readCommitsInRange(`${tampered}^..${good}`);
      assert.deepEqual(records.map((record) => record.meta.signature), ['bad', 'good']);
    });
  });

  describe('signed commit with a missing signing program', () => {
    beforeEach(async () => {
      await writeSignersFile(`${key}.pub`);
      await commitAll('chore: root');
      await commitSigned('feat: signed commit');
      // Set after committing: the commit itself needs a working program.
      await git(['config', '--local', 'gpg.ssh.program', join(dir, 'no-such-ssh-keygen')]);
    });

    it('is unchecked, not bad, through both readers', async () => {
      await expectStatus('HEAD', 'HEAD~1..HEAD', true, 'unchecked');
    });
  });

  describe('unsigned commit with a gpgsig line in its message', () => {
    beforeEach(async () => {
      await commitAll('chore: root');
      await commitAll('feat: tricky\n\ngpgsig -----BEGIN SSH SIGNATURE-----\nnot a real signature');
    });

    it('is not signed through both readers', async () => {
      await expectStatus('HEAD', 'HEAD~1..HEAD', false, 'none');
    });
  });

  describe('signed annotated tag on an unsigned commit', () => {
    beforeEach(async () => {
      await commitAll('chore: root');
      await commitAll('feat: unsigned');
      await git([
        '-c', 'gpg.format=ssh', '-c', `user.signingkey=${key}`,
        'tag', '-s', '-m', 'release tag', 'v1',
      ]);
    });

    it('reads the unsigned commit through both readers', async () => {
      await expectStatus('v1', 'v1~1..v1', false, 'none');
    });
  });
});

describe('sha256 repository (64-character shas)', () => {
  let dir: string;

  // Same isolation as the SSH tests: the library is called in-process, so
  // its git spawns inherit process.env.
  useIsolatedGit();
  useTempDir('commit-sentinel-sha256-', async (path) => {
    dir = path;
    await gitIn(dir, ['init', '-q', '-b', 'main', '--object-format=sha256']);
    await commitIn(dir, 'chore: root');
    await commitIn(dir, 'feat: unsigned');
    process.chdir(dir);
  });

  it('reads an unsigned commit through both readers', async () => {
    const meta = await readGitMetaOrNull('HEAD');
    assert.ok(meta !== null);
    assert.equal(meta.signed, false);
    assert.equal(meta.signature, 'none');
    const records = await readCommitsInRange('HEAD~1..HEAD');
    assert.equal(records.length, 1);
    assert.match(records[0]!.sha, /^[0-9a-f]{64}$/);
    assert.deepEqual(records[0]!.meta, meta);
  });
});
