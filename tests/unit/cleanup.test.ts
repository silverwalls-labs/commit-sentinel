import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { cleanCommitMessage, keptLines } from '../../src/cleanup.ts';
import { gitVerbose } from '../fixtures/messages.ts';

const SCISSORS = '# ------------------------ >8 ------------------------';

describe('keptLines', () => {
  /** keptLines must select exactly the lines cleanCommitMessage joins. */
  function agrees(text: string): void {
    const lines = text.split(/\r?\n/);
    assert.equal(
      keptLines(lines).map((index) => lines[index]).join('\n'),
      cleanCommitMessage(text),
    );
  }

  it('agrees with cleanCommitMessage for a comment text', () => {
    agrees('# Please enter the commit message\nfeat: add login\n\n# On branch main\nBody text.\n');
  });

  it('agrees with cleanCommitMessage for a git commit -v text', () => {
    agrees(
      [
        'feat: add x',
        '',
        '# Why?',
        'because',
        '',
        gitVerbose.comments,
        gitVerbose.scissors,
        gitVerbose.belowScissors,
        gitVerbose.diff,
      ].join('\n'),
    );
  });

  it('agrees with cleanCommitMessage for a scissors text', () => {
    agrees(`feat: add\n\n#123 was the root cause\n${SCISSORS}\ndiff --git a/a.ts b/a.ts\n`);
  });
});

describe('cleanCommitMessage', () => {
  it('strips comment lines from header position', () => {
    assert.equal(
      cleanCommitMessage('# Please enter the commit message\nfeat: add login'),
      'feat: add login',
    );
  });

  it('strips comment lines between header and body', () => {
    assert.equal(
      cleanCommitMessage('feat: add login\n\n# On branch main\nBody text.'),
      'feat: add login\n\nBody text.',
    );
  });

  it('strips a trailing comment-only block', () => {
    assert.equal(
      cleanCommitMessage('feat: add login\n\n# Changes to be committed:\n#\tmodified: a.ts\n'),
      'feat: add login\n\n',
    );
  });

  it('keeps a mid-line hash', () => {
    assert.equal(cleanCommitMessage('feat: fix #123'), 'feat: fix #123');
  });

  it('keeps an indented hash line (git only strips column 0)', () => {
    assert.equal(
      cleanCommitMessage('feat: add\n\n  # indented, not a comment'),
      'feat: add\n\n  # indented, not a comment',
    );
  });

  it('drops the scissors line and everything after it', () => {
    const message = `feat: add login\n\n${SCISSORS}\ndiff --git a/a.ts b/a.ts\n+not a comment`;
    assert.equal(cleanCommitMessage(message), 'feat: add login\n');
  });

  it('keeps column-0 # lines above the scissors line (scissors cleanup mode)', () => {
    // git's cleanup=scissors only truncates — comment lines above the cut are
    // part of the message and must survive.
    const message = `feat: add\n\n#123 was the root cause\n${SCISSORS}\ndiff --git a/a.ts b/a.ts`;
    assert.equal(cleanCommitMessage(message), 'feat: add\n\n#123 was the root cause');
  });

  it('does not treat an inexact dash count as scissors', () => {
    const almost = '# ----------------------- >8 ------------------------';
    assert.equal(cleanCommitMessage(`feat: add\n${almost}\nbody`), 'feat: add\nbody');
  });

  it('returns an empty string when every line is a comment', () => {
    assert.equal(cleanCommitMessage('# one\n# two'), '');
  });

  it('returns an empty string for empty input', () => {
    assert.equal(cleanCommitMessage(''), '');
  });

  it('normalizes CRLF line endings while stripping', () => {
    assert.equal(
      cleanCommitMessage('feat: add login\r\n\r\n# comment\r\nBody.'),
      'feat: add login\n\nBody.',
    );
  });

  it('is idempotent for messages without a scissors line', () => {
    const message = 'feat: add\n\n# comment\nBody.';
    const once = cleanCommitMessage(message);
    assert.equal(cleanCommitMessage(once), once);
  });

  it('strips git\'s comment block above the scissors line (git commit -v)', () => {
    // `git commit -v` writes a scissors line in the default mode too, directly
    // below its own comment block — and git removes the # lines above it.
    // The blank line in front of the block belongs to the message.
    const message = [
      'feat: add x',
      '',
      '# Why?',
      'because',
      '',
      gitVerbose.comments,
      gitVerbose.scissors,
      gitVerbose.belowScissors,
      gitVerbose.diff,
    ].join('\n');
    assert.equal(cleanCommitMessage(message), 'feat: add x\n\nbecause\n');
  });

  it('strips git\'s comment block with -vv too', () => {
    const message = [
      'feat: add x',
      '',
      '# Why?',
      'because',
      '',
      gitVerbose.comments,
      gitVerbose.scissors,
      gitVerbose.belowScissors,
      '#',
      '# Changes to be committed:',
      gitVerbose.diff,
    ].join('\n');
    assert.equal(cleanCommitMessage(message), 'feat: add x\n\nbecause\n');
  });

  it('keeps the # lines above the scissors line in cleanup=scissors mode', () => {
    // git writes the scissors line below the message (after a blank line) and
    // its own comments below it — all of that is cut away, the rest is kept.
    const message = [
      'feat: add x',
      '',
      '# Why?',
      'because',
      '',
      gitVerbose.scissors,
      gitVerbose.belowScissors,
      gitVerbose.comments,
      gitVerbose.diff,
    ].join('\n');
    assert.equal(cleanCommitMessage(message), 'feat: add x\n\n# Why?\nbecause\n');
  });

  it('keeps an own # block with a bare # line when a blank line separates it from the scissors', () => {
    const message = [
      'feat: add x',
      '',
      '# Why?',
      '#',
      '',
      gitVerbose.scissors,
      gitVerbose.belowScissors,
      gitVerbose.diff,
    ].join('\n');
    assert.equal(cleanCommitMessage(message), 'feat: add x\n\n# Why?\n#\n');
  });

  it('cleans a message that is only git\'s comment block to an empty string', () => {
    const message = [
      gitVerbose.comments,
      gitVerbose.scissors,
      gitVerbose.belowScissors,
      gitVerbose.diff,
    ].join('\n');
    assert.equal(cleanCommitMessage(message).trim(), '');
  });

  it('strips git\'s comment block when its last line is not empty (empty commit, clean tree)', () => {
    const tail = [
      '# Please enter the commit message for your changes. Lines starting',
      "# with '#' will be ignored, and an empty message aborts the commit.",
      '#',
      '# On branch main',
      gitVerbose.scissors,
      gitVerbose.belowScissors,
    ].join('\n');
    assert.equal(cleanCommitMessage(`feat: add x\n\n${tail}`), 'feat: add x\n');
    assert.equal(cleanCommitMessage(tail), '');
  });

  it('strips git\'s comment block with CRLF line endings', () => {
    const message = [
      'feat: add x',
      '',
      '# Why?',
      'because',
      '',
      gitVerbose.comments,
      gitVerbose.scissors,
      gitVerbose.belowScissors,
      gitVerbose.diff,
    ].join('\r\n');
    assert.equal(cleanCommitMessage(message), 'feat: add x\n\nbecause\n');
  });

  it('strips git\'s comment block in another language (no English text is matched)', () => {
    const message = [
      'feat: add x',
      '',
      '# Why?',
      'because',
      '',
      '# Bitte geben Sie eine Commit-Beschreibung für Ihre Änderungen ein. Zeilen,',
      "# die mit '#' beginnen, werden ignoriert, und eine leere Beschreibung",
      '# bricht den Commit ab.',
      '#',
      '# Auf Branch main',
      '#',
      gitVerbose.scissors,
      '# Ändern oder entfernen Sie nicht die obige Zeile.',
      '# Alles unterhalb von ihr wird ignoriert.',
      gitVerbose.diff,
    ].join('\n');
    assert.equal(cleanCommitMessage(message), 'feat: add x\n\nbecause\n');
  });
});
