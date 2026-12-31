import { strict as assert } from 'node:assert';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { readCommitMessage } from '../../src/git.ts';
import { gitIn, initRepo } from '../helpers/fixture-repo.ts';
import { useIsolatedGit } from '../helpers/git-env.ts';
import { useTempDir } from '../helpers/temp-dir.ts';

// A message a little over 1 MB: 13,750 lines of 79 characters, each ended by
// a newline — 1,100,000 characters, over the 1 MB Node allows by default and
// well under the 64 MB that runGit allows.
const LINE = 'a'.repeat(79);
const MESSAGE = `${LINE}\n`.repeat(13750);

describe('git output limit', () => {
  let dir: string;

  useIsolatedGit();
  useTempDir('commit-sentinel-git-limit-', async (path) => {
    dir = path;
    await initRepo(dir);
    await writeFile(join(dir, 'message.txt'), MESSAGE);
    await gitIn(dir, ['commit', '--allow-empty', '-F', 'message.txt']);
    process.chdir(dir);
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
