import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import type { RunResult } from '../cli.ts';
import type { ResolvedConfig } from '../config/loader.ts';
import { commitMessage, readSignOff } from '../git.ts';
import { composeMessage } from './compose.ts';

export async function runWizard(config: ResolvedConfig, dryRun: boolean): Promise<RunResult> {
  if (!process.stdin.isTTY) throw new Error('commit requires an interactive terminal (TTY) on stdin.');

  const output = process.stderr;
  const rl = createInterface({ input: process.stdin, output });
  // The iterator buffers pasted lines and resolves on EOF, even mid-prompt.
  const lines = rl[Symbol.asyncIterator]();
  rl.on('SIGINT', () => rl.close());
  async function ask(label: string): Promise<string> {
    rl.setPrompt(label);
    output.write(label);
    const line = await lines.next();
    if (line.done) throw new Error('Commit aborted.');
    return line.value;
  }

  let message: string;
  try {
    message = await composeMessage(config, { ask, write: text => output.write(text), signOff: readSignOff });
    output.write(`\n${message}\n\n`);
    if (!/^y(es)?$/i.test((await ask('Confirm [y/N]? ')).trim())) throw new Error('Commit aborted.');
  } finally {
    rl.close();
  }

  if (dryRun) return { exitCode: 0, stdout: message + '\n', stderr: '' };

  const dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-'));
  try {
    const path = join(dir, 'message');
    await writeFile(path, message + '\n', 'utf8');
    try {
      const { stdout, stderr } = await commitMessage(path);
      return { exitCode: 0, stdout, stderr };
    } catch (err) {
      const failure = err as Error & { stdout?: string; stderr?: string };
      const detail = failure.stderr || failure.stdout || failure.message;
      return { exitCode: 2, stdout: '', stderr: `git commit failed: ${detail.trim()}\n` };
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
