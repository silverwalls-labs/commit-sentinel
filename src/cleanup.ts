/**
 * Commit-message cleanup mirroring git's own behavior for editor input.
 *
 * `--file .git/COMMIT_EDITMSG` and `--stdin` carry the raw, pre-cleanup
 * message that git's editor flow would still clean before committing —
 * including `#` template comments and, in `cleanup=scissors` mode, the full
 * diff below the scissors line. Stored commits (`--commit`) and `--message`
 * are post-cleanup sources and are never stripped. (Note: `git commit -F`
 * keeps `#` lines by default — the `whitespace` cleanup — so `--file` follows
 * the editor flow, not `-F`.)
 *
 * A scissors line does not always mean `cleanup=scissors`: `git commit -v` (or
 * `commit.verbose=true`) writes one in the default mode too, directly below
 * git's own comment block, and git removes the `#` lines above it there. That block always contains an empty comment line (exactly `#`) — in
 * every language, since it has no text to translate — so when the unbroken
 * run of `#` lines ending directly above the scissors line contains one, the
 * run is git's block and every `#` line above is removed. Without that signal
 * (real `cleanup=scissors`), the text above the scissors line is kept
 * verbatim.
 *
 * Only the default comment character `#` is supported; a custom
 * `core.commentChar` is a documented limitation.
 *
 * @module
 */

// Git's exact scissors cut line (git never varies the dash count).
const SCISSORS_RE = /^# -{24} >8 -{24}$/;

/**
 * Whether the unbroken run of `#` lines at the end of `lines` contains an
 * empty comment line (exactly `#`) — the signal that the run is git's own
 * comment block, written above the scissors line by `git commit -v`.
 */
function endsWithGitComments(lines: string[]): boolean {
  const lastTextLine = lines.findLastIndex((line) => !line.startsWith('#'));
  return lines.slice(lastTextLine + 1).includes('#');
}

/** The indexes of the lines git's cleanup keeps — all comment/scissors logic lives here, once. */
export function keptLines(lines: string[]): number[] {
  const cut = lines.findIndex((line) => SCISSORS_RE.test(line));
  const text = cut === -1 ? lines : lines.slice(0, cut);
  if (cut !== -1 && !endsWithGitComments(text)) return text.map((_, index) => index);
  const kept: number[] = [];
  for (let index = 0; index < text.length; index++) {
    if (!text[index]!.startsWith('#')) kept.push(index);
  }
  return kept;
}

/**
 * Clean a raw editor commit message the way git's own cleanup would:
 *
 * - No scissors line (default cleanup): drop lines whose first character is
 *   `#` (column 0 only, like git — indented `#` lines are kept).
 * - Scissors line with git's comment block directly above it (e.g.
 *   `git commit -v`): drop the scissors line and everything below, and remove
 *   all lines above that start with `#` — git does the same there.
 * - Scissors line without that block (`cleanup=scissors`): drop it and
 *   everything after (the verbatim diff) and keep the text above **verbatim** —
 *   git does not strip `#` lines in scissors mode.
 *
 * Whitespace is left untouched; the parser already tolerates blank lines.
 *
 * @param message - The raw message as read from a file or stdin.
 * @returns The cleaned message (may be empty when every line was a comment).
 */
export function cleanCommitMessage(message: string): string {
  const lines = message.split(/\r?\n/);
  return keptLines(lines).map((index) => lines[index]!).join('\n');
}
