import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { readCommitMessage } from '../../src/git.ts';
import { gitEnv, isolateGit } from '../helpers/git-env.ts';

const execFileAsync = promisify(execFile);

// A message a little over 1 MB: 13,750 lines of 79 characters, each ended by
// a newline — 1,100,000 characters, over the 1 MB Node allows by default and
// well under the 64 MB that runGit allows.
const LINE = 'a'.repeat(79);
const MESSAGE = `${LINE}\n`.repeat(13750);

describe('git output limit', () => {
  let dir: string;
  let previousCwd: string;
  let restoreGit: () => void;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-git-limit-'));
    previousCwd = process.cwd();
    restoreGit = isolateGit();
    await execFileAsync('git', ['init', '-q', '-b', 'main'], { cwd: dir, env: gitEnv });
    await writeFile(join(dir, 'message.txt'), MESSAGE);
    // git prints the committed message back in its summary, so the spawn needs
    // the same large buffer the tool gives its own git commands.
    await execFileAsync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        'commit', '--allow-empty', '-F', 'message.txt'],
      { cwd: dir, env: gitEnv, maxBuffer: 64 * 1024 * 1024 },
    );
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    restoreGit();
    await rm(dir, { recursive: true, force: true });
  });

  it('readCommitMessage returns a message over 1 MB in full', async () => {
    const message = await readCommitMessage('HEAD');
    // git log terminates the %B output with a newline of its own, after the
    // message's own trailing newline. Compare the length and the last line
    // only: asserting on the whole message would print over a megabyte on
    // failure.
    assert.equal(message.length, MESSAGE.length + 1);
    assert.ok(message.endsWith(`${LINE}\n\n`));
  });
});
