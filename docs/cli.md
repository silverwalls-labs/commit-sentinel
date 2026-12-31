# CLI reference

```
Usage: commit-sentinel [options]
       commit-sentinel init [--preset <name>]
       commit-sentinel hooks <install|uninstall>
       commit-sentinel commit [--config <path>] [--dry-run] [--preset <name>]

Compose and validate git commit messages.

Commands:
  init                       Create a commit-sentinel.config.ts in the current directory
  hooks install              Check commit messages with a git commit-msg hook
  hooks uninstall            Remove that hook
  commit                     Compose a commit interactively (--dry-run prints it without committing)

Options:
  -m, --message <message>    Validate a commit message string
  -F, --file <path>          Validate a commit message from a file
  -c, --commit <ref>         Validate a git commit message (default: HEAD)
      --stdin                Read the commit message from stdin
      --range <range>        Validate all commits in a git range (e.g., main..HEAD)
      --base <ref>           Validate all commits from <ref>..HEAD (PR shorthand)
      --config <path>        Path to config file (default: nearest commit-sentinel.config.ts, searching upward)
      --preset <name>        Preset for init, or when no config file is found: strict (default), conventional, angular, hardened
      --json                 Output results as JSON
      --sarif                Output results as SARIF 2.1.0
      --max-warnings <n>     Fail with exit 2 when more than <n> warnings are found
      --quiet                Suppress all non-error output (human format only)
  -h, --help                 Show help
  -v, --version              Show version number

Examples:
  commit-sentinel commit --dry-run
  commit-sentinel --message "feat: add login"
  commit-sentinel --file .git/COMMIT_EDITMSG
  commit-sentinel --commit HEAD
  commit-sentinel --range main..HEAD
  commit-sentinel --base main
  commit-sentinel --preset hardened --base main
  commit-sentinel init --preset conventional
  commit-sentinel hooks install
```

## Interactive commit (`commit-sentinel commit`)

Stage your changes with `git add`, then run `commit-sentinel commit` in a terminal.
The wizard uses the same rules as validation. Use `--config <path>` for an explicit
config or `--preset <name>` for a [fallback preset](#preset-fallback---preset-name).

1. Enter a type and scope. A numbered list accepts a number or a name. Without a
   list, type the value directly. Press Enter to skip an optional scope. If the
   other rules exclude every listed scope, the wizard skips an optional scope
   and reports a configuration conflict for a required one.
2. Enter a subject. The wizard explains errors and asks again, including when
   the complete header exceeds its limit.
3. Enter the body on one line, leave an optional body blank, or enter `:multi`
   to write multiple lines. End multiline input with a single `.` on its own line.
   The wizard checks line lengths as you go.
4. When the corresponding rules are active, enter an optional `BREAKING CHANGE`
   description (also adds `!`), confirm or replace the `Signed-off-by` identity
   from Git's `user.name` and `user.email`, and supply a missing issue reference
   such as `#42`. The wizard checks the entire message, including plugin rules,
   before offering to commit. Git metadata and range rules apply later.
5. Review the message and enter `y` or `yes` to run `git commit --file` using a
   temporary file. Normal Git hooks still run. With `--dry-run`, confirmation
   prints the message to stdout and leaves the index and history untouched.
   Prompts, the preview and warnings go to stderr.

The wizard exits with `0` on success, `1` on cancellation (including Ctrl+C or
end of input), invalid configuration, non-interactive stdin or an invalid draft,
and `2` if Git fails to commit. To validate piped text, use `commit-sentinel --stdin`.

## Init (`commit-sentinel init`)

`commit-sentinel init [--preset <name>]` writes a starter `commit-sentinel.config.ts` in the current directory. `init` must be the first argument.

- **Preset:** defaults to `strict` — the same preset used when no config file applies, so running `init` alone never changes which commits pass. `--preset <name>` picks another built-in preset (`strict`, `conventional`, `angular`, `hardened`); an unknown name is an error listing the known names.
- **Form:** the written file uses `export default` when the nearest `package.json` (walking upward) has `"type": "module"` or there is no `package.json` at all, and `module.exports =` otherwise — so Node can always load it. See [Which form to use](./configuration.md#which-form-to-use).
- **Never overwrites:** if a config file already applies to the current directory (the same upward lookup validation uses), `init` stops, names that file, and writes nothing. An entry of any kind at the target path (file, directory, dangling symlink) also fails. There is no `--force`.
- **Not interactive:** no hook installation, no install step, and no options other than `--preset` and `--help`.

Exit codes: `0` on success — stdout carries `✔ Created <path> using the <name> preset.`, stderr is empty. `1` on any error — unknown preset, an existing config, an unreadable `package.json`, an unwritable location — with the message on stderr and stdout empty. `init --help` prints the full help and exits `0`.

## Hooks (`commit-sentinel hooks`)

`commit-sentinel hooks install` writes a `commit-msg` hook into the repository's own hooks directory — the one git uses when `core.hooksPath` is unset, shared with linked worktrees — and makes it executable. Running it again is safe: it reports the hook as already installed and exits `0`, so it can run from a `prepare` script. It never overwrites or edits a hook it did not write: when a different `commit-msg` hook exists, or git reads its hooks from another directory (`core.hooksPath` — Husky, or a directory shared by all repositories), it stops, changes nothing, and prints the line to add to the hook you use. `commit-sentinel hooks uninstall` removes the hook only while its content is exactly what `install` wrote; when nothing is installed, it exits `0`.

Exit codes: `0` on success — stdout carries one of `✔ Installed the commit-msg hook: <path>`, `✔ The commit-msg hook is already installed: <path>`, `✔ Removed the commit-msg hook: <path>`, or `✔ No commit-msg hook is installed.` — and `1` on any error (not a git working tree, a foreign hook, another hooks directory), with the message on stderr and stdout empty. When commit-sentinel is not installed in the repository, `install` additionally writes a note to stderr — still exit `0` — because the hook then relies on a global install and lets the commit through when there is none. See [integrations.md](./integrations.md#git-hooks) for the recommended setup.

## Examples

```bash
# Validate a specific commit
commit-sentinel --commit HEAD~1

# Validate all commits in a range
commit-sentinel --range main..HEAD

# Validate a PR (shorthand for --range <ref>..HEAD)
commit-sentinel --base main

# Use the hardened preset when no config file applies
commit-sentinel --preset hardened --base main

# JSON output for scripting
commit-sentinel --message "feat: add login" --json

# SARIF output for GitHub Code Scanning
commit-sentinel --range main..HEAD --sarif > results.sarif

# Read from stdin (e.g., piped from git)
echo "fix(api): handle timeout" | commit-sentinel --stdin

# Use a custom config file
commit-sentinel --message "feat: add login" --config path/to/config.ts

# Enforce a warning budget in CI (exit 2 when exceeded)
commit-sentinel --range main..HEAD --max-warnings 0

# Errors only: suppress warnings and success output
commit-sentinel --commit HEAD --quiet
```

## Preset fallback (`--preset <name>`)

`--preset` replaces the `strict` fallback only when no config file applies; a repository's own config remains authoritative. When validation runs (exit `0` or `2`) with a config file, so the preset was ignored, the CLI writes one plain-text line to stderr, without color and without affecting the exit code:

```text
ℹ Ignored --preset <name>: using the config file <absolute path>.
```

The line is never written to stdout, `--quiet` hides it, and exit-`1` errors keep their usual output without it. JSON and SARIF stdout payloads are unchanged.

Using `--preset` with `--config` is a usage error (exit `1`), reported before the preset name is checked. An unknown preset name is also an exit-`1` error listing the known names — `strict`, `conventional`, `angular`, and `hardened` — even when a config file exists, so a typo never passes silently.

## Comment stripping (`--file` / `--stdin`)

`--file` and `--stdin` are treated as raw editor input (e.g. `.git/COMMIT_EDITMSG` in a `commit-msg` hook, which git cleans only *after* the hook runs), so commit-sentinel cleans them like git's editor flow (`--cleanup=default`) before validating:

- When a scissors line (`# ------------------------ >8 ------------------------`) is present (`cleanup=scissors` mode), everything from it onward is dropped — including the verbatim diff `commit --verbose` places below it — and the text above is kept **verbatim**, `#` lines included, exactly like git.
- Otherwise (default cleanup), lines whose **first** character is `#` are removed (indented `#` lines are kept, like git).

`--message` and `--commit` are post-cleanup sources and are never stripped — a stored commit that genuinely contains `#` lines (committed with `--cleanup=verbatim`) is validated as stored. For the same reason, validate stored commits with `--commit`/`--range` rather than piping `git log` output into `--stdin`, which would strip their `#` lines.

> **Note:** the stripping matches the *editor* flow, not `git commit -F`/`-m`. With `-F`/`-m`, git's default cleanup is `whitespace`, which keeps `#` lines — so a message file you intend to pass to `git commit -F` is stripped here but stored by git with its `#` lines intact. Validate the resulting commit with `--commit`/`--range` when that difference matters. A custom `core.commentChar` is not supported; only `#` is recognized.

## Ignored commits

Git-generated messages (merge, revert/reapply, `fixup!`/`squash!`/`amend!`) are ignored by default — validation short-circuits to valid without running any rule. See [configuration.md](./configuration.md#ignoring-auto-generated-commits) for the pattern list and the `defaultIgnores`/`ignores` config fields. Ignored commits exit `0` and are visible in the output — except under [`--quiet`](#quiet-mode---quiet), which suppresses the human notice:

- **Human**: a single informational line — `ℹ Ignored revert commit message: Revert "feat: add login"`.
- **JSON**: the report carries `ignored: true` and `ignoredBy: "<pattern name>"` (both absent on normal reports).
- **SARIF**: the commit's run has zero `results` and a run-level `properties` bag — `{ "ignored": true, "ignoredBy": "<pattern name>", "commitSha": "<sha>" }` (`commitSha` in range mode only).

## Warning budget (`--max-warnings <n>`)

`--max-warnings` fails the run with exit `2` when the total warning count exceeds `<n>`, letting CI gate on warnings as well as errors. `--max-warnings 0` fails on any warning; without the flag, warnings never affect the exit code.

- `<n>` must be a non-negative integer — anything else (`-1`, `1.5`, `abc`, an empty value) is a usage error (exit `1`).
- In `--range`/`--base` mode the budget applies to the **sum** of warnings across every commit plus the range-level report.
- When the budget is exceeded, human output ends with an explanatory line — `✖ Found 3 warning(s), exceeds --max-warnings limit of 2.` — and goes to stderr, like any other failure.
- The JSON/SARIF payloads are **unchanged** by a breach (the report still says `valid: true` when there are no errors); the exit code alone signals it.
- Ignored commits carry zero warnings and never count toward the budget.

## Quiet mode (`--quiet`)

`--quiet` suppresses all non-error output for clean CI logs. It suppresses human output as described below; with `--json`/`--sarif`, the structured payloads never change, but the ignored-preset note on stderr is hidden in every format.

- Valid results print nothing, even when warnings are present — including the ignored-commit notice, the skipped-git-rules note, and the empty-range notice.
- Invalid results print only the error lines and an errors-only summary; warnings are omitted.
- In range mode, only the invalid commits are shown.
- A `--max-warnings` breach still prints its explanatory line — the failure is never silent.
- Usage and configuration errors (exit `1`) are never suppressed.

## Exit codes

These codes apply to validation. See [interactive commit](#interactive-commit-commit-sentinel-commit) for the wizard's exit codes.

| Code | Meaning |
|------|---------|
| `0` | Commit message is valid (warnings may be present, within any `--max-warnings` limit) |
| `1` | CLI usage error or runtime error (including an invalid `--max-warnings` value) |
| `2` | Validation failed — rule errors, or total warnings exceed `--max-warnings` |

## Output formats

### Human (default)

```
✔ Valid commit message: feat: add login
```

```
✖ Invalid commit message: bad message

  ✖ Commit message must match "type: subject" or "type(scope): subject". [format]
    Suggestion: Example: feat: add login, fix(api): handle timeout.

1 error(s)
```

### JSON (`--json`)

Full `ValidationReport` object with `valid`, `commit`, `results`, `errorCount`, `warningCount` (plus `ignored`/`ignoredBy` on ignored commits).

### Range output

With `--range`/`--base`, output covers every commit in the range. Range-scoped rules also run on empty ranges, so a range-level finding can be the only thing in the output. The two structured formats surface it differently:

- **JSON**: output is an **array** of reports, one per commit (each carrying its `sha`). When a range-scoped rule (e.g. `max-commits`) finds a problem, one extra report is appended: it carries a `range` field and a `kind: "range"` discriminator instead of a `sha`, and is not tied to any single commit.
- **SARIF**: output contains one run per commit. A range-scoped rule finding becomes one extra run whose results carry the range in `properties.range` and prefix the message with `[range <range>]`; there is no `kind` discriminator in SARIF.

### SARIF (`--sarif`)

[SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html) for integration with GitHub Code Scanning and other static analysis tools.
