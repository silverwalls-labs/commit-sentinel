import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  parseGitMeta,
  parseCommitRecords,
  readCommitMessage,
  readCommitsInRange,
  readGitMeta,
  readGitMetaOrNull,
  listCommitsInRange,
  inspectHistory,
} from '../../src/git.ts';
import { gitEnv } from '../helpers/git-env.ts';
import { commitIn, createFixtureRepo } from '../helpers/fixture-repo.ts';

const execFileAsync = promisify(execFile);

describe('parseGitMeta', () => {
  const SHA = 'a'.repeat(40);

  it('parses an unsigned commit', () => {
    assert.deepEqual(parseGitMeta(false, `${SHA}\ndev@example.com\nDev\ndev@example.com\nN\n\n`), {
      authorEmail: 'dev@example.com',
      signed: false,
      signature: 'none',
      authorName: 'Dev',
      committerEmail: 'dev@example.com',
    });
  });

  it('treats a present signature with an empty key as signed but unchecked', () => {
    assert.deepEqual(parseGitMeta(true, `${SHA}\ndev@example.com\nDev\ndev@example.com\nN\n\n`), {
      authorEmail: 'dev@example.com',
      signed: true,
      signature: 'unchecked',
      authorName: 'Dev',
      committerEmail: 'dev@example.com',
    });
  });

  it('maps a good verifier code with a key to good', () => {
    assert.deepEqual(
      parseGitMeta(true, `${SHA}\ndev@example.com\nDev\ndev@example.com\nG\nSHA256:abc123\nGood signature\n`),
      {
        authorEmail: 'dev@example.com',
        signed: true,
        signature: 'good',
        authorName: 'Dev',
        committerEmail: 'dev@example.com',
      },
    );
  });

  it('ignores the verifier state when no signature is present', () => {
    assert.deepEqual(
      parseGitMeta(false, `${SHA}\ndev@example.com\nDev\ndev@example.com\nG\nABCD1234\nGood signature\n`),
      {
        authorEmail: 'dev@example.com',
        signed: false,
        signature: 'none',
        authorName: 'Dev',
        committerEmail: 'dev@example.com',
      },
    );
  });

  it('reads missing lines as empty strings', () => {
    assert.deepEqual(parseGitMeta(true, SHA), {
      authorEmail: '',
      signed: true,
      signature: 'unchecked',
      authorName: '',
      committerEmail: '',
    });
  });

  it('parses empty output', () => {
    assert.deepEqual(parseGitMeta(false, ''), {
      authorEmail: '',
      signed: false,
      signature: 'none',
      authorName: '',
      committerEmail: '',
    });
  });

  it('preserves empty author email (F26)', () => {
    assert.deepEqual(parseGitMeta(false, `${SHA}\n\n\n\nN\n\n`), {
      authorEmail: '',
      signed: false,
      signature: 'none',
      authorName: '',
      committerEmail: '',
    });
  });

  it('preserves empty author email with a present signature (F26)', () => {
    assert.deepEqual(parseGitMeta(true, `${SHA}\n\n\n\nN\n\n`), {
      authorEmail: '',
      signed: true,
      signature: 'unchecked',
      authorName: '',
      committerEmail: '',
    });
  });
});

describe('parseCommitRecords', () => {
  const SHA_A = 'a'.repeat(40);
  const SHA_B = 'b'.repeat(40);

  it('parses empty output into an empty array', () => {
    assert.deepEqual(parseCommitRecords(''), []);
  });

  it('parses an unsigned record', () => {
    const records = parseCommitRecords(
      `\u0000${SHA_A}\ndev@example.com\nDev\ndev@example.com\nN\n\n\u0000feat: add login\n\n`,
    );
    assert.deepEqual(records, [{
      sha: SHA_A,
      message: 'feat: add login\n\n',
      authorEmail: 'dev@example.com',
      authorName: 'Dev',
      committerEmail: 'dev@example.com',
      code: 'N',
      key: '',
      output: '',
    }]);
  });

  it('parses the verifier state fields, including multiline output', () => {
    const records = parseCommitRecords(
      `\u0000${SHA_A}\ndev@example.com\nDev\ndev@example.com\nG\nSHA256:abc123\nGood signature line one\nline two\n\u0000feat: add login\n\n`,
    );
    assert.equal(records[0]!.authorName, 'Dev');
    assert.equal(records[0]!.committerEmail, 'dev@example.com');
    assert.equal(records[0]!.code, 'G');
    assert.equal(records[0]!.key, 'SHA256:abc123');
    assert.equal(records[0]!.output, 'Good signature line one\nline two\n');
  });

  it('preserves an empty author email', () => {
    const records = parseCommitRecords(`\u0000${SHA_A}\n\n\n\nN\n\n\u0000feat: add login\n\n`);
    assert.equal(records[0]!.authorEmail, '');
  });

  it('parses multiple records with multiline bodies and blank lines', () => {
    const records = parseCommitRecords(
      `\u0000${SHA_A}\na@example.com\nA\na@example.com\nN\n\n\u0000feat: one\n\nbody line\n\nmore body\n\n` +
      `\u0000${SHA_B}\nb@example.com\nB\nb@example.com\nG\nABCD1234\nGood\n\u0000fix: two\n\n`,
    );
    assert.equal(records.length, 2);
    assert.equal(records[0]!.message, 'feat: one\n\nbody line\n\nmore body\n\n');
    assert.equal(records[1]!.sha, SHA_B);
    assert.equal(records[1]!.authorEmail, 'b@example.com');
    assert.equal(records[1]!.authorName, 'B');
    assert.equal(records[1]!.committerEmail, 'b@example.com');
    assert.equal(records[1]!.code, 'G');
    assert.equal(records[1]!.key, 'ABCD1234');
  });

  it('parses an empty commit message as a bare newline', () => {
    const records = parseCommitRecords(
      `\u0000${SHA_A}\ndev@example.com\nDev\ndev@example.com\nN\n\n\u0000\n`,
    );
    assert.equal(records[0]!.message, '\n');
  });

  it('rejects output that does not start with a NUL delimiter', () => {
    assert.throws(
      () => parseCommitRecords(`${SHA_A}\ndev@example.com\n\nfeat: x\n\n`),
      /must start with a NUL delimiter/,
    );
  });

  it('rejects a record with an odd number of NUL-separated parts', () => {
    assert.throws(
      () => parseCommitRecords(`\u0000${SHA_A}\ndev@example.com\nN\n\n`),
      /malformed commit record/,
    );
  });

  it('rejects a malformed record head', () => {
    assert.throws(
      () => parseCommitRecords('\u0000not-a-sha\n\u0000feat: x\n\n'),
      /malformed commit record/,
    );
  });

  it('accepts a 64-character sha (sha256 repository)', () => {
    const sha = 'a'.repeat(64);
    const records = parseCommitRecords(
      `\u0000${sha}\ndev@example.com\nDev\ndev@example.com\nN\n\n\u0000feat: add login\n\n`,
    );
    assert.equal(records[0]!.sha, sha);
    assert.equal(records[0]!.message, 'feat: add login\n\n');
  });

  it('rejects a 41-character sha', () => {
    assert.throws(
      () => parseCommitRecords(
        `\u0000${'a'.repeat(41)}\ndev@example.com\nDev\ndev@example.com\nN\n\n\u0000feat: x\n\n`,
      ),
      /malformed commit record/,
    );
  });

  it('rejects a 63-character sha', () => {
    assert.throws(
      () => parseCommitRecords(
        `\u0000${'a'.repeat(63)}\ndev@example.com\nDev\ndev@example.com\nN\n\n\u0000feat: x\n\n`,
      ),
      /malformed commit record/,
    );
  });
});

describe('git operations', () => {
  it('readCommitMessage reads HEAD commit', async () => {
    const message = await readCommitMessage('HEAD');
    assert.equal(typeof message, 'string');
    assert.ok(message.length > 0);
  });

  it('readGitMeta reads author email from HEAD', async () => {
    const meta = await readGitMeta('HEAD');
    assert.equal(typeof meta.authorEmail, 'string');
    assert.ok(meta.authorEmail.includes('@'));
    assert.equal(typeof meta.signed, 'boolean');
    assert.equal(typeof meta.signature, 'string');
    assert.ok(typeof meta.authorName === 'string' && meta.authorName.length > 0);
    assert.ok(typeof meta.committerEmail === 'string' && meta.committerEmail.includes('@'));
  });

  it('readGitMetaOrNull returns metadata for a valid ref', async () => {
    const meta = await readGitMetaOrNull('HEAD');
    assert.ok(meta !== null);
    assert.ok(meta!.authorEmail.includes('@'));
  });

  it('readGitMetaOrNull returns null for an invalid ref', async () => {
    assert.equal(await readGitMetaOrNull('nonexistent-ref-abc123'), null);
  });

  it('listCommitsInRange returns commit SHAs', async () => {
    const shas = await listCommitsInRange('HEAD~1..HEAD');
    assert.ok(Array.isArray(shas));
    assert.ok(shas.length >= 1, `Expected at least 1 commit, got ${shas.length}`);
    for (const sha of shas) {
      assert.match(sha, /^[0-9a-f]{40}$/);
    }
  });

  it('listCommitsInRange returns an empty array for an empty range', async () => {
    const shas = await listCommitsInRange('HEAD..HEAD');
    assert.deepEqual(shas, []);
  });

  it('readCommitMessage rejects invalid ref', async () => {
    await assert.rejects(
      () => readCommitMessage('nonexistent-ref-abc123'),
    );
  });

  it('readCommitMessage rejects option-shaped refs (F10)', async () => {
    await assert.rejects(
      () => readCommitMessage('--exec=evil'),
      /Refs must not start with "-"/,
    );
  });

  it('listCommitsInRange rejects option-shaped ranges (F10)', async () => {
    await assert.rejects(
      () => listCommitsInRange('--exec=evil..HEAD'),
      /Refs must not start with "-"/,
    );
  });

  it('readCommitsInRange rejects option-shaped ranges (F10)', async () => {
    await assert.rejects(
      () => readCommitsInRange('--exec=evil..HEAD'),
      /Refs must not start with "-"/,
    );
  });

  it('readCommitsInRange rejects an invalid range', async () => {
    await assert.rejects(() => readCommitsInRange('nonexistent-ref-abc123..HEAD'));
  });
});

describe('readCommitsInRange (fixture git repo)', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-readrange-', [
      'chore: bootstrap fixture',
      'feat: multiline change\n\nBody line one.\n\nBody line two.',
      'fix: final change',
    ]);
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('matches the per-sha readers exactly, oldest first', async () => {
    const records = await readCommitsInRange('HEAD~2..HEAD');
    const shas = await listCommitsInRange('HEAD~2..HEAD');
    assert.deepEqual(records.map((r) => r.sha), shas);

    for (const record of records) {
      // Byte-identical message and equal metadata to the single-spawn readers.
      assert.equal(record.message, await readCommitMessage(record.sha));
      assert.deepEqual(record.meta, await readGitMetaOrNull(record.sha));
    }
    assert.match(records[0]!.message, /Body line one\.\n\nBody line two\./);
    assert.equal(records[0]!.meta.authorEmail, 'test@example.com');
    assert.equal(records[0]!.meta.authorName, 'Test');
    assert.equal(records[0]!.meta.committerEmail, 'test@example.com');
    assert.equal(records[0]!.meta.signed, false);
  });

  it('returns an empty array for an empty range', async () => {
    assert.deepEqual(await readCommitsInRange('HEAD..HEAD'), []);
  });
});

describe('identity metadata (author vs committer)', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await createFixtureRepo('commit-sentinel-identity-', ['chore: bootstrap fixture']);
    // A commit whose author and committer differ in name and email. The
    // environment variables take precedence over the `-c user.name=…`
    // identity the fixture helpers pass.
    await execFileAsync('git', ['commit', '--allow-empty', '-m', 'feat: distinct identities'], {
      cwd: dir,
      env: {
        ...gitEnv,
        GIT_AUTHOR_NAME: 'Ada Lovelace',
        GIT_AUTHOR_EMAIL: 'ada@example.com',
        GIT_COMMITTER_NAME: 'Bob Builder',
        GIT_COMMITTER_EMAIL: 'bob@example.com',
      },
    });
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('readGitMeta records the author name and the committer email', async () => {
    const meta = await readGitMeta('HEAD');
    assert.equal(meta.authorName, 'Ada Lovelace');
    assert.equal(meta.authorEmail, 'ada@example.com');
    assert.equal(meta.committerEmail, 'bob@example.com');
  });

  it('readCommitsInRange gives the same metadata as the single-commit reader', async () => {
    const records = await readCommitsInRange('HEAD~1..HEAD');
    assert.equal(records.length, 1);
    assert.deepEqual(records[0]!.meta, await readGitMeta('HEAD'));
    assert.equal(records[0]!.meta.authorName, 'Ada Lovelace');
    assert.equal(records[0]!.meta.committerEmail, 'bob@example.com');
  });

  it('a .mailmap does not change the recorded values', async () => {
    // %an/%ae/%ce are the recorded identities; only the uppercase %aN/%aE
    // forms respect the mailmap.
    await writeFile(
      join(dir, '.mailmap'),
      'Mapped Name <mapped@example.com> Ada Lovelace <ada@example.com>\n',
    );
    const meta = await readGitMeta('HEAD');
    assert.equal(meta.authorName, 'Ada Lovelace');
    assert.equal(meta.authorEmail, 'ada@example.com');
    assert.equal(meta.committerEmail, 'bob@example.com');
    const records = await readCommitsInRange('HEAD~1..HEAD');
    assert.deepEqual(records[0]!.meta, meta);
  });
});

describe('merge commits in ranges', () => {
  let dir: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-merge-'));

    const git = (args: string[]) => execFileAsync('git', args, { cwd: dir, env: gitEnv });
    const commit = (message: string) =>
      git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '--allow-empty', '-m', message]);

    // main: A -- C -- M (merge of side)
    // side:     \-- B --/
    await git(['init', '-q', '-b', 'main']);
    await commit('feat: first feature');
    await git(['checkout', '-q', '-b', 'side']);
    await commit('feat: side feature');
    await git(['checkout', '-q', 'main']);
    await commit('feat: second feature');
    await git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
      'merge', '--no-edit', 'side']);
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('listCommitsInRange excludes merge commits', async () => {
    const shas = await listCommitsInRange('HEAD~2..HEAD');
    assert.equal(shas.length, 2);

    const { stdout: mergeSha } = await execFileAsync('git', ['rev-parse', 'HEAD']);
    assert.ok(!shas.includes(mergeSha.trim()), 'merge commit must not appear in the range');

    const headers = await Promise.all(
      shas.map(async (sha) => (await readCommitMessage(sha)).split('\n')[0]!),
    );
    assert.deepEqual([...headers].sort(), ['feat: second feature', 'feat: side feature']);
  });

  it('readCommitsInRange excludes merge commits', async () => {
    const records = await readCommitsInRange('HEAD~2..HEAD');
    assert.deepEqual(records.map((r) => r.sha), await listCommitsInRange('HEAD~2..HEAD'));
    assert.ok(records.every((r) => !r.message.includes('Merge branch')));
  });
});

describe('inspectHistory', () => {
  describe('with a full clone', () => {
    let dir: string;
    let previousCwd: string;

    beforeEach(async () => {
      previousCwd = process.cwd();
      dir = await createFixtureRepo('commit-sentinel-inspect-', [
        'chore: bootstrap fixture',
        'feat: second change',
        'fix: third change',
      ]);
      process.chdir(dir);
    });

    afterEach(async () => {
      process.chdir(previousCwd);
      await rm(dir, { recursive: true, force: true });
    });

    it('returns complete when the whole range is present', async () => {
      assert.equal(await inspectHistory('HEAD~2'), 'complete');
    });

    it('returns complete when the range contains a real root commit', async () => {
      const git = (args: string[]) => execFileAsync('git', args, { cwd: dir, env: gitEnv });
      // An orphan branch carries a real root commit — parentless by nature,
      // not because a shallow clone cut its history.
      await git(['checkout', '-q', '--orphan', 'unrelated']);
      await commitIn(dir, 'feat: unrelated history');
      await git(['checkout', '-q', 'main']);
      await git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'merge', '--no-ff', '--no-edit', '--allow-unrelated-histories', 'unrelated']);
      // The range holds the merge and the orphan root commit; only a shallow
      // clone may read a parentless commit in the range as cut history.
      assert.equal(await inspectHistory('HEAD^1'), 'complete');
    });

    it('returns empty when HEAD has no commit the base lacks', async () => {
      assert.equal(await inspectHistory('HEAD'), 'empty');
    });

    it('returns incomplete for a base the clone does not have', async () => {
      assert.equal(await inspectHistory('nonexistent-ref-abc123'), 'incomplete');
    });

    it('rejects an option-shaped base', async () => {
      await assert.rejects(() => inspectHistory('--exec=evil'), /Refs must not start with "-"/);
    });
  });

  describe('with a range of only a merge commit', () => {
    let dir: string;
    let previousCwd: string;

    beforeEach(async () => {
      previousCwd = process.cwd();
      dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-inspect-merge-'));
      const git = (args: string[]) => execFileAsync('git', args, { cwd: dir, env: gitEnv });
      // main: A; side: A -- B; merged back while main is still at A, so the
      // range side..HEAD contains the merge commit M and nothing else.
      await git(['init', '-q', '-b', 'main']);
      await commitIn(dir, 'chore: base');
      await git(['checkout', '-q', '-b', 'side']);
      await commitIn(dir, 'feat: side work');
      await git(['checkout', '-q', 'main']);
      await git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'merge', '--no-ff', '--no-edit', 'side']);
      process.chdir(dir);
    });

    afterEach(async () => {
      process.chdir(previousCwd);
      await rm(dir, { recursive: true, force: true });
    });

    it('returns complete — merge commits count as commits of the range', async () => {
      assert.equal(await inspectHistory('side'), 'complete');
    });
  });

  describe('outside a repository', () => {
    it('throws', async () => {
      const previousCwd = process.cwd();
      const dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-inspect-norepo-'));
      try {
        process.chdir(dir);
        await assert.rejects(() => inspectHistory('HEAD'));
      } finally {
        process.chdir(previousCwd);
        await rm(dir, { recursive: true, force: true });
      }
    });
  });

  describe('with a shallow clone', () => {
    let root: string;
    let previousCwd: string;

    const git = (args: string[], cwd: string) => execFileAsync('git', args, { cwd, env: gitEnv });

    beforeEach(async () => {
      previousCwd = process.cwd();
      root = await mkdtemp(join(tmpdir(), 'commit-sentinel-inspect-shallow-'));
    });

    afterEach(async () => {
      process.chdir(previousCwd);
      await rm(root, { recursive: true, force: true });
    });

    /** Clone only `main` of `origin`, with the history cut to `depth` commits. */
    async function shallowClone(origin: string, depth: number): Promise<string> {
      const clone = join(root, `clone-${depth}`);
      await git(
        ['clone', '-q', '--depth', String(depth), '--single-branch', `file://${origin}`, clone],
        root,
      );
      return clone;
    }

    async function linearOrigin(): Promise<string> {
      const origin = join(root, 'origin');
      await git(['init', '-q', '-b', 'main', origin], root);
      for (const message of ['chore: one', 'feat: two', 'fix: three', 'chore: four', 'feat: five']) {
        await commitIn(origin, message);
      }
      return origin;
    }

    it('returns incomplete when the base is missing from the clone', async () => {
      const clone = await shallowClone(await linearOrigin(), 3);
      process.chdir(clone);
      // HEAD~4 is older than the depth-3 history the clone kept.
      assert.equal(await inspectHistory('HEAD~4'), 'incomplete');
    });

    it('returns complete when the shallow clone still covers the whole range', async () => {
      const clone = await shallowClone(await linearOrigin(), 3);
      process.chdir(clone);
      // HEAD~2 is the oldest commit kept, and the range up to HEAD is fully present.
      assert.equal(await inspectHistory('HEAD~2'), 'complete');
    });

    it('returns incomplete when the history is cut inside the range', async () => {
      const origin = join(root, 'origin');
      await git(['init', '-q', '-b', 'main', origin], root);
      await commitIn(origin, 'chore: base');
      await git(['checkout', '-q', '-b', 'side'], origin);
      for (const message of ['feat: p1', 'feat: p2', 'feat: p3', 'feat: p4']) {
        await commitIn(origin, message);
      }
      await git(['checkout', '-q', 'main'], origin);
      await git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'merge', '--no-ff', '--no-edit', 'side'], origin);
      // Depth 3 from the merge keeps the merge, its two parents and one more
      // generation: the base (the first parent) is present, but the side
      // branch is cut inside the range — git lists only part of it silently.
      const clone = await shallowClone(origin, 3);
      process.chdir(clone);
      assert.equal(await inspectHistory('HEAD^1'), 'incomplete');
    });
  });
});
