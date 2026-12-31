# CLI reference

```
Usage: commit-sentinel [options]
       commit-sentinel init [--preset <name>]
       commit-sentinel hooks <install|uninstall>

Validate git commit messages.

Commands:
  init                       Create a commit-sentinel.config.ts in the current directory
  hooks install              Check commit messages with a git commit-msg hook
  hooks uninstall            Remove that hook

Options:
  -m, --message <message>    Validate a commit message string
  -F, --file <path>          Validate a commit message from a file
  -c, --commit <ref>         Validate a git commit message (default: HEAD, or the pull request in CI)
      --stdin                Read the commit message from stdin
      --range <range>        Validate all commits in a git range (e.g., main..HEAD)
      --base <ref>           Validate all commits from <ref>..HEAD (PR shorthand)
      --pr-body <text>       Check a pull request description for AI credits (agent-attribution only)
      --fix                  Correct simple mistakes in --file, or print the corrected --message or --stdin
      --config <path>        Path to config file (default: nearest config, searching upward)
      --preset <name>        Preset for init, or when no config file is found: strict (default), conventional, angular, hardened
      --json                 Output results as JSON
      --sarif                Output results as SARIF 2.1.0
      --max-warnings <n>     Fail with exit 2 when more than <n> warnings are found
      --quiet                Suppress all non-error output (human format only)
  -h, --help                 Show help
  -v, --version              Show version number

Examples:
  commit-sentinel --message "feat: add login"
  commit-sentinel --file .git/COMMIT_EDITMSG
  commit-sentinel --fix --file .git/COMMIT_EDITMSG
  commit-sentinel --commit HEAD
  commit-sentinel --range main..HEAD
  commit-sentinel --base main
  commit-sentinel --pr-body="$PR_BODY"
  commit-sentinel --preset hardened --base main
  commit-sentinel init --preset conventional
  commit-sentinel hooks install
```

`--config <path>` names the config file explicitly, resolved against the current working directory: `package.json` means its `commit-sentinel` field, any other `.json` file is parsed as JSON, and everything else (`.ts`, `.js`, `.mjs`, `.cjs`, …) is imported. Without `--config`, the nearest config is searched upward — see [Where the config can live](./configuration.md#where-the-config-can-live).

## Init (`commit-sentinel init`)

`commit-sentinel init [--preset <name>]` writes a starter `commit-sentinel.config.ts` in the current directory. `init` must be the first argument; every other invocation except `hooks` validates commits exactly as before.

- **Preset:** defaults to `strict` — the same preset used when no config file applies, so running `init` alone never changes which commits pass. `--preset <name>` picks another built-in preset (`strict`, `conventional`, `angular`, `hardened`); an unknown name is an error listing the known names.
- **Form:** the written file uses `export default` when the nearest `package.json` (walking upward) has `"type": "module"` or there is no `package.json` at all, and `module.exports =` otherwise — so Node can always load it. See [Which form to use](./configuration.md#which-form-to-use).
- **Never overwrites:** if a config in any format already applies to the current directory (the same upward lookup validation uses), `init` stops, names that file, and writes nothing. An entry of any kind at the target path (file, directory, dangling symlink) also fails. There is no `--force`.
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

- Without a scissors line, lines whose **first** character is `#` are removed (indented `#` lines are kept, like git).
- A scissors line (`# ------------------------ >8 ------------------------`) and everything below it — such as the diff `git commit -v` places there — are dropped.
- When git's own comment block stands directly above the scissors line, as with `git commit -v`, all lines above it that start with `#` are removed as well — git does the same there. The block is recognized by the empty `#` line it always contains, in every language.
- Otherwise, as with `--cleanup=scissors`, the text above the scissors line is kept unchanged, `#` lines included.

`--message` and `--commit` are post-cleanup sources and are never stripped — a stored commit that genuinely contains `#` lines (committed with `--cleanup=verbatim`) is validated as stored. For the same reason, validate stored commits with `--commit`/`--range` rather than piping `git log` output into `--stdin`, which would strip their `#` lines.

> **Note:** the stripping matches the *editor* flow, not `git commit -F`/`-m`. With `-F`/`-m`, git's default cleanup is `whitespace`, which keeps `#` lines — so a message file you intend to pass to `git commit -F` is stripped here but stored by git with its `#` lines intact. The same difference applies to `--cleanup=whitespace` and `--cleanup=verbatim` with `-v`: git keeps the lines starting with `#`, its own help text included if you leave it in the message, while commit-sentinel removes them. Validate the resulting commit with `--commit`/`--range` when that difference matters. A custom `core.commentChar` is not supported; only `#` is recognized.

## Fixing messages (`--fix`)

`--fix` corrects simple mistakes, then checks the corrected message as usual. It changes only what an enabled rule reports, and only when there is one obvious correction:

| Reported by | Before | After |
|-------------|--------|-------|
| `format` | `feat:add login`, `feat : add login` | `feat: add login` |
| `type-enum` | `Feat: add login` | `feat: add login` |
| `scope-enum`, `scope-case` | `feat(API): add login` | `feat(api): add login` |
| `subject-no-trailing-period` | `feat: add login.` | `feat: add login` |
| `subject-case` (`lower` and `sentence`) | `feat: Add login` | `feat: add login` |
| `footer-leading-blank` | `Refs: #12` directly below the text | an empty line above it |

- `--fix --file <path>` rewrites the file, lists what changed and prints the report. A file that is not UTF-8 text is an error and is not changed.
- `--fix --message <text>` and `--fix --stdin` print the corrected text on stdout, and the list and the report on stderr.
- The exit code is that of the corrected message. What needs a decision, such as a missing type or a long subject, is still reported. A correction that would break another rule is not made.
- A first word that looks like a name (`API`, `GitHub`, `Node.js`) keeps its case and is still reported. `Docker` looks like any other word and becomes `docker`.
- Everything else in the text stays as it is: git's comments, the diff of `git commit -v`, line endings.
- `--fix` needs `--file`, `--message` or `--stdin`, so existing commits are never rewritten. It cannot be combined with `--json` or `--sarif`. `--quiet` hides the list of changes.

## Pull request descriptions (`--pr-body <text>`)

`--pr-body <text>` checks a pull request description for AI credit lines. It is a seventh message source, exclusive with the other six, and runs **only** the `agent-attribution` rule with the severity and options of the resolved config — no other rule, no git access, no network. Ignore patterns do not apply (a description starting with `Revert "…"` is still checked), and the text is used as is, without `#` comment stripping (`#` is a Markdown heading).

When `agent-attribution` is not enabled in the resolved config — only the `hardened` preset enables it — `--pr-body` fails with exit `1`: a check that silently checks nothing is worse. An empty description is valid (exit `0`), and the human output reads `✔ Valid pull request description (empty)` so a wrong CI variable name is visible. `--json`, `--sarif`, `--quiet`, `--max-warnings`, `--config` and `--preset` work as for one commit; the JSON report carries `kind: "pr-body"`. Exit codes are the same: `0` valid, `2` invalid, `1` usage or config error.

Pass the value with `=`, as `--pr-body="$PR_BODY"`: Node rejects a separate value that starts with `-` (a Markdown list) as ambiguous. See [integrations.md](./integrations.md#pull-request-descriptions) for a complete workflow.

## In CI

When no source option is given, commit-sentinel detects a CI job that runs for a pull request and checks the pull request's commits instead of `HEAD` — exactly like `--range <base>..HEAD`, with the same rules, range rules, output, and exit codes (a JSON array with `--json`). Any explicit source (`--message`, `--file`, `--commit`, `--stdin`, `--range`, `--base`, `--pr-body`) turns the detection off; `--commit HEAD` gives the usual single-commit check.

| Platform | Detected when | Base of the range |
|----------|---------------|-------------------|
| GitHub Actions | `GITHUB_ACTIONS=true` and `GITHUB_BASE_REF` is not empty (set only for `pull_request` and `pull_request_target` jobs) | `origin/$GITHUB_BASE_REF` |
| GitLab CI | `GITLAB_CI=true` and `CI_MERGE_REQUEST_TARGET_BRANCH_SHA` or `CI_MERGE_REQUEST_DIFF_BASE_SHA` is not empty | `CI_MERGE_REQUEST_TARGET_BRANCH_SHA` when set (merged results pipelines and merge trains), otherwise `CI_MERGE_REQUEST_DIFF_BASE_SHA` |

GitHub is looked at first, so it wins if both sets of variables are present. Other platforms, and jobs that are not for a pull request (push, schedule, tag), are unchanged: `HEAD` is checked.

An incomplete check is an error, never a pass. Before reading the range, the run exits `1` when the base is not in the clone or a shallow clone cut the history inside the range — git would otherwise list only part of the range without any error — and names the setting that gives the full history. It also exits `1` when `HEAD` has no commit that the base lacks (the base branch itself is checked out, as under `pull_request_target`), because nothing of the pull request would be checked. Merge commits count as commits here, so a pull request made only of merge commits is not an error — it reports `No commits found`, like `--base` does. These checks apply only to the detected range; `--range` and `--base` are not inspected.

One line on stderr says what is checked:

```text
ℹ GitHub Actions: checking the commits of the pull request (origin/main..HEAD).
ℹ GitLab CI: checking the commits of the merge request (<sha>..HEAD).
```

It goes to stderr only, `--quiet` hides it, and exit-`1` errors do not carry it. When several notes apply, the order on stderr is: the ignored-preset line, the CI line, the annotations, the report.

### Annotations on GitHub Actions

Every run with human output on GitHub Actions — whatever the source — also prints one workflow command per report that has something to show, on stderr before the human report, so stdout stays as it is: `::error` for an invalid report, `::warning` for a valid one with warnings. `--json` and `--sarif` print none. With `--quiet`, a valid report gives no annotation at all, and an invalid one lists only its errors, exactly like the human output.

GitHub shows the annotations on the run's summary page and in the Checks tab of the pull request. GitHub limits how many it shows; the log has all of them.

## Ignored commits

Git-generated messages (merge, revert/reapply, `fixup!`/`squash!`/`amend!`) are ignored by default — validation short-circuits to valid without running any rule. The `hardened` preset ignores only commits that really are merges. See [configuration.md](./configuration.md#ignoring-auto-generated-commits) for the pattern list and the `defaultIgnores`/`ignores` config fields. Ignored commits exit `0` and are visible in the output — except under [`--quiet`](#quiet-mode---quiet), which suppresses the human notice:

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

| Code | Meaning |
|------|---------|
| `0` | Commit message or pull request description is valid (warnings may be present, within any `--max-warnings` limit) |
| `1` | CLI usage error or runtime error (including an invalid `--max-warnings` value, or an incomplete pull request history in CI) |
| `2` | Validation failed — rule errors in the message or description, or total warnings exceed `--max-warnings` |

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
