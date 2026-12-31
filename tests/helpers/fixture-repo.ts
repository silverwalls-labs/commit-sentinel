import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gitEnv } from './git-env.ts';

const execFileAsync = promisify(execFile);

/**
 * Run git in `dir`, isolated from the user's configuration and hooks unless
 * `env` says otherwise.
 *
 * The buffer is 64 MB, not Node's default 1 MB: git prints the committed
 * message back in its summary, so a commit of a large message needs the same
 * large buffer the tool gives its own git commands.
 */
export function gitIn(
  dir: string,
  args: string[],
  env: Record<string, string> = gitEnv,
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('git', args, { cwd: dir, env, maxBuffer: 64 * 1024 * 1024 });
}

/** Create an empty commit in `dir` with the fixed test identity `gitEnv` carries. */
export function commitIn(
  dir: string,
  message: string,
): Promise<{ stdout: string; stderr: string }> {
  return gitIn(dir, ['commit', '--allow-empty', '-m', message]);
}

/**
 * Write `content` to `file` and commit it in `dir` with the fixed test
 * identity. Unlike {@link commitIn}, the commit carries a real change — so it
 * can be meaningfully reverted with `git revert`.
 */
export async function commitFileIn(
  dir: string,
  file: string,
  content: string,
  message: string,
): Promise<void> {
  await writeFile(join(dir, file), content, 'utf8');
  await gitIn(dir, ['add', file]);
  await gitIn(dir, ['commit', '-m', message]);
}

/**
 * Create a repository on branch `main` in the existing directory `dir`, with
 * one empty commit per message (oldest first).
 */
export async function initRepo(dir: string, messages: readonly string[] = []): Promise<void> {
  await gitIn(dir, ['init', '-q', '-b', 'main']);
  for (const message of messages) {
    await commitIn(dir, message);
  }
}

/**
 * Two commits on `main` and one on `side`, merged into `main`. The repository
 * must exist and be empty.
 *
 * ```
 * main: A -- C -- M (merge of side)
 * side:     \-- B --/
 * ```
 */
export async function commitMergeHistory(dir: string): Promise<void> {
  await commitIn(dir, 'feat: first feature');
  await gitIn(dir, ['checkout', '-q', '-b', 'side']);
  await commitIn(dir, 'feat: side feature');
  await gitIn(dir, ['checkout', '-q', 'main']);
  await commitIn(dir, 'feat: second feature');
  await gitIn(dir, ['merge', '--no-edit', 'side']);
}
