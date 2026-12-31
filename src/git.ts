import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Header and state outputs carry full raw commits and verifier output, which
 * is far larger than the messages alone (about 1 KB per signature).
 */
const MAX_BUFFER = 64 * 1024 * 1024;

/**
 * Run a git command and return its stdout. Every command gets the same
 * {@link MAX_BUFFER}. Git's error is let through unchanged — callers read
 * `stderr` or `code` off it.
 */
export async function runGit(args: readonly string[], cwd?: string): Promise<string> {
  const { stdout } = await execFileAsync('git', [...args], { maxBuffer: MAX_BUFFER, cwd });
  return stdout;
}

/**
 * Hex sha source shared by the record parsers so they cannot drift apart:
 * 40 characters in a sha1 repository, 64 in a sha256 one.
 */
const SHA_SOURCE = '[0-9a-f]{40}|[0-9a-f]{64}';

// One `git rev-list --header` record: the bare sha, then the raw commit.
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
const HEADER_RECORD = new RegExp(`^(${SHA_SOURCE})\\n([\\s\\S]*)$`);

/**
 * Reject option-shaped refs to prevent Git argument injection (F10).
 * Refs starting with `-` could be interpreted as Git options.
 */
function assertSafeRef(ref: string): void {
  if (ref.startsWith('-')) {
    throw new Error(`Invalid git ref: "${ref}". Refs must not start with "-".`);
  }
}

/**
 * Verification state of a commit signature.
 *
 * - `'none'` — the commit carries no signature.
 * - `'good'` — the signature was checked and is valid (`%G?` = `G`).
 * - `'bad'` — the signature was checked and does not match the commit.
 * - `'untrusted'` — the signature is genuine but the key is not trusted.
 * - `'expired'` — the signature or its key has expired.
 * - `'revoked'` — the key has been revoked.
 * - `'unchecked'` — a signature is present but could not be checked (missing
 *   key or tool, or no verification attempted).
 */
export type SignatureStatus =
  | 'none'
  | 'good'
  | 'bad'
  | 'untrusted'
  | 'expired'
  | 'revoked'
  | 'unchecked';

/** Metadata about a git commit that is not part of the commit message itself. */
export interface GitMeta {
  /** The author email address (`git log --format=%ae`). */
  authorEmail: string;
  /** `true` when the commit's own header carries a signature (GPG or SSH). */
  signed: boolean;
  /**
   * Verification state of the signature. Optional because plugin authors
   * build `{ authorEmail, signed }` literals by hand; rules then fall back
   * to `signed`.
   */
  signature?: SignatureStatus;
  /**
   * The author name (`git log --format=%an`). Optional for the same reason
   * as `signature`: hand-built metadata may omit it, and rules then have
   * nothing to check.
   */
  authorName?: string;
  /**
   * The committer email address (`git log --format=%ce`). Optional for the
   * same reason as `signature`.
   */
  committerEmail?: string;
  /**
   * `true` when the commit has two or more parents, read from its own header.
   * Optional for the same reason as `signature`: when absent, an ignore
   * pattern for merges goes by the message alone.
   */
  merge?: boolean;
}

/** What {@link parseCommitHeaders} reads from a commit's own header. */
export interface CommitHeader {
  /** `true` when the header carries a signature (GPG or SSH). */
  signed: boolean;
  /** `true` when the header names two or more parents. */
  merge: boolean;
}

/**
 * Map a signature's presence and verifier state to a {@link SignatureStatus}.
 *
 * `B` (bad) is only really bad when the verifier could name the problem: GPG
 * fills in the signer key (`%GK`), ssh-keygen reports `incorrect signature`
 * in its output (`%GG`). A bare `B` with neither means the verifier itself
 * could not run (e.g. a missing `ssh-keygen`), so the signature is unchecked.
 *
 * @param present - Whether the commit's own header carries a signature.
 * @param code - The `%G?` verifier code (`G`, `B`, `U`, `X`, `Y`, `R`, `E`, `N`).
 * @param key - The `%GK` signer key ID.
 * @param output - The `%GG` verifier output.
 * @returns The mapped {@link SignatureStatus}.
 */
export function signatureStatus(
  present: boolean,
  code: string,
  key: string,
  output: string,
): SignatureStatus {
  if (!present) return 'none';
  switch (code) {
    case 'G':
      return 'good';
    case 'U':
      return 'untrusted';
    case 'X':
    case 'Y':
      return 'expired';
    case 'R':
      return 'revoked';
    case 'B':
      return key.length > 0 || output.includes('incorrect signature') ? 'bad' : 'unchecked';
    default:
      // `E` (cannot check), `N` (not verified) and unknown codes.
      return 'unchecked';
  }
}

/**
 * Parse `git rev-list --header` output into a map of commit sha → signature
 * presence and merge status.
 *
 * Each record is the bare sha on the first line, then the raw commit, ended
 * by a NUL byte. Only the part before the first blank line is searched for a
 * `gpgsig`/`gpgsig-sha256` header line: message lines are indented there, and
 * a merged tag's signature sits in space-prefixed `mergetag` lines, so
 * neither can be mistaken for the commit's own header. Presence read this way
 * is independent of the tools or keys installed where git runs.
 *
 * Parents are counted in the same part. Unlike `git log --format=%P`, the raw
 * header still names them where a shallow clone cut the history.
 *
 * @param stdout - The raw `git rev-list --header` output (may be empty).
 * @returns A map from full sha to the commit's {@link CommitHeader}.
 * @throws When a record is malformed.
 */
export function parseCommitHeaders(stdout: string): Map<string, CommitHeader> {
  const headers = new Map<string, CommitHeader>();
  const records = stdout.split('\u0000');
  // Every record ends with a NUL, so the split leaves a trailing empty item.
  if (records.pop() !== '') {
    throw new Error('Unexpected git rev-list output: records must end with a NUL delimiter.');
  }
  for (const record of records) {
    const match = HEADER_RECORD.exec(record);
    if (match === null) {
      throw new Error('Unexpected git rev-list output: malformed commit record.');
    }
    const headerPart = match[2]!.split('\n\n')[0]!;
    headers.set(match[1]!, {
      signed: /^gpgsig(?:-sha256)? /m.test(headerPart),
      // Git writes the parent lines next to each other.
      merge: /^parent .+\nparent /m.test(headerPart),
    });
  }
  return headers;
}

/**
 * Read the full commit message for a given git ref.
 *
 * Uses `git log -1` which naturally dereferences annotated tags to their
 * target commit, avoiding the `git show` pitfall of including tag metadata.
 *
 * @param ref - A git ref (SHA, branch, tag, or `HEAD`). Defaults to `"HEAD"`.
 * @returns The raw commit message including body and footers.
 * @throws When the ref does not exist or `git` is not available.
 */
export async function readCommitMessage(ref = 'HEAD'): Promise<string> {
  assertSafeRef(ref);
  // --no-show-signature: a user-level `log.showsignature=true` would prepend
  // signature-verification text to stdout, corrupting the parsed output.
  return runGit(['log', '-1', '--no-show-signature', '--format=%B', ref, '--']);
}

// State format for one commit: sha, author email, author name, committer
// email, %G? code, %GK signer key and the %GG verifier output — %GG last
// because it spans several lines.
const SINGLE_FORMAT = '%H%n%ae%n%an%n%ce%n%G?%n%GK%n%GG';

// State format for a range: the same fields between two NUL delimiters, then
// the raw message. NUL-split output alternates head and message.
const RANGE_FORMAT = `%x00${SINGLE_FORMAT}%x00%B`;

/**
 * Parse the state output of one commit
 * (`git log -1 --format=%H%n%ae%n%an%n%ce%n%G?%n%GK%n%GG`)
 * into a {@link GitMeta}, given whether its header carries a signature.
 *
 * Lenient like the message parser: missing lines read as empty strings, so a
 * present signature with no verifier code is `unchecked`.
 *
 * @param present - Whether the commit's own header carries a signature.
 * @param stdout - The raw `git log` output (sha, author email, author name,
 *   committer email, code, key, verifier output).
 * @returns The parsed {@link GitMeta}.
 */
export function parseGitMeta(present: boolean, stdout: string): GitMeta {
  const lines = stdout.split('\n');
  const authorEmail = lines[1] ?? '';
  const authorName = lines[2] ?? '';
  const committerEmail = lines[3] ?? '';
  const code = (lines[4] ?? '').trim();
  const key = (lines[5] ?? '').trim();
  const output = lines.slice(6).join('\n');
  return {
    authorEmail,
    signed: present,
    signature: signatureStatus(present, code, key, output),
    authorName,
    committerEmail,
  };
}

/**
 * Read git metadata (author name and email, committer email, signing status,
 * merge status) for a commit.
 *
 * Signature **presence** and merge status come from the commit's own header
 * (`git rev-list --header`), so a signature is detected whatever tools or
 * keys are installed; the verification **state** comes from `git log`
 * (`%G?`, `%GK`, `%GG`). The sha is taken from the header output and passed
 * to `git log`, so a branch that moves in between cannot mix two commits.
 *
 * Uses `git log -1` which naturally dereferences annotated tags to their
 * target commit, avoiding the `git show` pitfall of including tag metadata.
 *
 * @param ref - A git ref. Defaults to `"HEAD"`.
 * @returns The commit's {@link GitMeta}.
 * @throws When the ref does not exist or `git` is not available.
 */
export async function readGitMeta(ref = 'HEAD'): Promise<GitMeta> {
  assertSafeRef(ref);
  const headerOutput = await runGit(['rev-list', '--header', '--max-count=1', ref, '--']);
  const [sha, header] = parseCommitHeaders(headerOutput).entries().next().value!;
  // -1: without it, %GG would also hold the verifier output of every
  // ancestor. --no-show-signature: a user-level `log.showsignature=true`
  // would prepend signature-verification text to stdout, shifting the fields.
  const stdout = await runGit(['log', '-1', '--no-show-signature', `--format=${SINGLE_FORMAT}`, sha, '--']);
  return { ...parseGitMeta(header.signed, stdout), merge: header.merge };
}

/**
 * Read git metadata, returning `null` when it is unavailable (bad ref, not a
 * git repository, or `git` is missing) instead of throwing.
 *
 * Callers use this so that git-metadata rules can be skipped gracefully.
 *
 * @param ref - A git ref. Defaults to `"HEAD"`.
 */
export async function readGitMetaOrNull(ref = 'HEAD'): Promise<GitMeta | null> {
  try {
    return await readGitMeta(ref);
  } catch {
    return null;
  }
}

/**
 * List commit SHAs in a git range, oldest first.
 *
 * @param range - A git revision range (e.g. `"main..HEAD"`).
 * @returns An array of full commit SHA strings (40 hex characters for sha1, 64 for sha256).
 * @throws When the range is invalid or `git` is not available.
 */
export async function listCommitsInRange(range: string): Promise<string[]> {
  assertSafeRef(range);
  const stdout = await runGit(['rev-list', '--reverse', '--no-merges', range, '--']);
  return stdout.trim().split('\n').filter((line) => line.length > 0);
}

/** One commit read from a range: identity, raw message, and git metadata. */
export interface CommitRecord {
  /** Full commit SHA — 40 hex characters (sha1) or 64 (sha256). */
  sha: string;
  /** The raw commit message — byte-identical to {@link readCommitMessage} output. */
  message: string;
  /** The commit's {@link GitMeta}. */
  meta: GitMeta;
}

/** One commit's state output from a range, before its header is joined in. */
export interface CommitState {
  /** Full commit SHA — 40 hex characters (sha1) or 64 (sha256). */
  sha: string;
  /** The raw commit message — byte-identical to {@link readCommitMessage} output. */
  message: string;
  /** The author email address (`%ae`). */
  authorEmail: string;
  /** The author name (`%an`). */
  authorName: string;
  /** The committer email address (`%ce`). */
  committerEmail: string;
  /** The `%G?` verifier code. */
  code: string;
  /** The `%GK` signer key ID. */
  key: string;
  /** The `%GG` verifier output. */
  output: string;
}

// Each head is sha, author email, author name, committer email, %G? code,
// %GK key and the %GG verifier output on their own lines — %GG last because
// it spans several lines.
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
const RECORD_HEAD = new RegExp(
  `^(${SHA_SOURCE})\\n([^\\n]*)\\n([^\\n]*)\\n([^\\n]*)\\n([^\\n]*)\\n([^\\n]*)\\n([\\s\\S]*)$`,
);

/**
 * Parse raw `git log --format=%x00%H%n%ae%n%an%n%ce%n%G?%n%GK%n%GG%x00%B` output into
 * per-commit state — it knows nothing about signature presence or parents
 * (see {@link joinCommitRecords}).
 *
 * Git refuses NUL bytes in commit messages, so `\0` is a safe record
 * delimiter; hand-crafted objects that violate that invariant fail loudly
 * here instead of being misparsed. After the leading empty item, the
 * NUL-split output alternates head and message.
 *
 * @param stdout - The raw `git log` output for a range (may be empty).
 * @returns The parsed state items, in the order git emitted them.
 * @throws When the output does not match the expected record format.
 */
export function parseCommitRecords(stdout: string): CommitState[] {
  if (stdout === '') return [];
  const parts = stdout.split('\u0000');
  if (parts.shift() !== '') {
    throw new Error('Unexpected git log output: records must start with a NUL delimiter.');
  }
  if (parts.length % 2 !== 0) {
    throw new Error('Unexpected git log output: malformed commit record.');
  }
  const records: CommitState[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const head = RECORD_HEAD.exec(parts[i]!);
    if (head === null) {
      throw new Error('Unexpected git log output: malformed commit record.');
    }
    records.push({
      sha: head[1]!,
      authorEmail: head[2]!,
      authorName: head[3]!,
      committerEmail: head[4]!,
      code: head[5]!.trim(),
      key: head[6]!.trim(),
      output: head[7]!,
      message: parts[i + 1]!,
    });
  }
  return records;
}

/**
 * Join per-commit state with the commit headers by sha, producing
 * {@link CommitRecord}s with `signed`, `signature` and `merge` set.
 *
 * @param records - The state items from {@link parseCommitRecords}.
 * @param headers - The header map from {@link parseCommitHeaders}.
 * @returns One {@link CommitRecord} per state item, in order.
 * @throws When a sha appears in only one of the two outputs — the range
 *   changed while it was read, and no commit may be treated as unsigned.
 */
export function joinCommitRecords(
  records: CommitState[],
  headers: Map<string, CommitHeader>,
): CommitRecord[] {
  const shas = new Set(records.map((record) => record.sha));
  for (const sha of headers.keys()) {
    if (!shas.has(sha)) {
      throw new Error(
        `Git range changed while it was read: commit ${sha} has a header record but no state record.`,
      );
    }
  }
  return records.map((record) => {
    const header = headers.get(record.sha);
    if (header === undefined) {
      throw new Error(
        `Git range changed while it was read: commit ${record.sha} has a state record but no header record.`,
      );
    }
    return {
      sha: record.sha,
      message: record.message,
      meta: {
        authorEmail: record.authorEmail,
        signed: header.signed,
        signature: signatureStatus(header.signed, record.code, record.key, record.output),
        authorName: record.authorName,
        committerEmail: record.committerEmail,
        merge: header.merge,
      },
    };
  });
}

/**
 * Read every commit in a git range (oldest first, merges excluded) — sha, raw
 * message, and metadata per commit.
 *
 * Two commands run in parallel and are joined by sha: `git rev-list --header`
 * for signature presence and parents (from each commit's own header) and `git log` for
 * the message and verification state. A sha present in only one output means
 * the range changed while it was read and throws.
 *
 * Equivalent to {@link listCommitsInRange} plus per-sha
 * {@link readCommitMessage} / {@link readGitMetaOrNull}, without the 2N
 * extra subprocess spawns.
 *
 * @param range - A git revision range (e.g. `"main..HEAD"`).
 * @returns One {@link CommitRecord} per non-merge commit; `[]` for an empty range.
 * @throws When the range is invalid, `git` is not available, or the range
 *   changed while it was read.
 */
export async function readCommitsInRange(range: string): Promise<CommitRecord[]> {
  assertSafeRef(range);
  const [headerOutput, stateOutput] = await Promise.all([
    runGit(['rev-list', '--header', '--reverse', '--no-merges', range, '--']),
    runGit(['log', '--reverse', '--no-merges', '--no-show-signature', `--format=${RANGE_FORMAT}`, range, '--']),
  ]);
  return joinCommitRecords(
    parseCommitRecords(stateOutput),
    parseCommitHeaders(headerOutput),
  );
}

/**
 * Check whether the history between `base` and `HEAD` can be read completely
 * in this clone, before a detected pull request range is validated. An
 * incomplete check is an error, never a pass: git silently lists only part of
 * a range whose history a shallow clone cut.
 *
 * 1. The base must resolve to a commit — otherwise the clone does not have it.
 * 2. The range must contain at least one commit (merge commits count) —
 *    otherwise nothing of the pull request would be checked.
 * 3. In a shallow clone, no commit inside the range may be cut off: git treats
 *    a commit whose parents were cut as parentless, so `--max-parents=0`
 *    finds it.
 *
 * @param base - The revision the range starts from (e.g. `origin/main`).
 * @returns `'complete'` when the whole range is present, `'incomplete'` when
 *   the base is missing or the history is cut inside the range, `'empty'`
 *   when `HEAD` has no commit the base lacks.
 * @throws When git itself fails (outside a repository git exits 128, git
 *   missing) or the base is option-shaped.
 */
export async function inspectHistory(
  base: string,
): Promise<'complete' | 'incomplete' | 'empty'> {
  assertSafeRef(base);
  try {
    await runGit(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
  } catch (err) {
    // --verify --quiet exits 1 when the ref does not resolve; any other
    // failure (outside a repository, git missing) is thrown.
    if ((err as { code?: number }).code === 1) return 'incomplete';
    throw err;
  }
  const first = await runGit(['rev-list', '--max-count=1', `${base}..HEAD`, '--']);
  if (first.trim() === '') return 'empty';
  const shallow = await runGit(['rev-parse', '--is-shallow-repository']);
  if (shallow.trim() === 'true') {
    // A commit cut by a shallow clone has no parent for git.
    const cut = await runGit(['rev-list', '--max-count=1', '--max-parents=0', `${base}..HEAD`, '--']);
    if (cut.trim() !== '') return 'incomplete';
  }
  return 'complete';
}
