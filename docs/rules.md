# Rules

| Rule | Category | Options | Default |
|------|----------|---------|---------|
| `format` | format | — | Commit must match `type: subject` or `type(scope): subject` |
| `type-enum` | format | `{ allowed?: string[] }` | Types from the active preset |
| `scope-enum` | format | `{ allowed?: string[] }` | No restriction (empty list) |
| `scope-pattern` | format | `{ pattern?: string }` | No restriction (no pattern) |
| `scope-required` | format | — | Scope is optional |
| `scope-case` | content | `{ case?: 'lower' \| 'upper' }` | `'lower'` |
| `subject-max-length` | content | `{ max?: number }` | 72 characters |
| `subject-min-length` | content | `{ min?: number }` | 1 character |
| `subject-case` | content | `{ case?: 'lower' \| 'sentence' \| 'upper' }` | `'lower'` |
| `subject-no-trailing-period` | content | — | Trailing period not allowed |
| `header-max-length` | content | `{ max?: number }` | 100 characters |
| `message-pattern` | format | `{ pattern?: string }` | No restriction (no pattern) |
| `body-required` | content | — | Body is optional |
| `body-min-length` | content | `{ min?: number }` | 20 characters |
| `body-max-line-length` | content | `{ max?: number }` | 100 characters |
| `footer-leading-blank` | format | `{ extraTokens?: string[] }` | Blank line required before the footer block |
| `footer-max-line-length` | content | `{ max?: number }` | 100 characters |
| `breaking-change` | content | `{ requireFooter?: boolean }` | Footer not required |
| `references-required` | content | `{ pattern?: string }` | `#123`-style reference in header or footers |
| `signed-off-by` | content | — | `Signed-off-by: Name <email>` footer required |
| `co-authored-by` | content | — | Every `Co-authored-by` line must have the form `Name <email>` |
| `author-email` | git | `{ pattern?: string }` | Match any (`.+`) |
| `author-name` | git | `{ pattern?: string }` | Match any (`.+`) |
| `committer-email` | git | `{ pattern?: string }` | Match any (`.+`) |
| `signed` | git | `{ require?: 'present' \| 'valid' }` | Signature must be present |
| `agent-attribution` | content | `{ allow?: string[], patterns?: string[] }` | Block known AI-agent markers except `Assisted-by` |
| `max-commits` | git | `{ max?: number }` | 10 commits per range |

> **`scope-case` checks every letter, unlike `subject-case`:** `subject-case: lower` only inspects the first letter of the subject, while `scope-case` compares the whole scope against `toLowerCase()` / `toUpperCase()` — `feat(api/UI): x` fails `scope-case: lower` even though its first letter is lowercase. Non-letters (digits, separators) never violate either case.

> **`scope-case` can conflict with `scope-enum`:** the `angular` and `hardened` presets enable `scope-case: lower` at error, so an uppercase `scope-enum` allow-list (e.g. `['API']`) makes every scoped commit fail one rule or the other. Override one side to match, e.g. `'scope-case': ['error', { case: 'upper' }]`, or disable it with `'scope-case': 'off'`.

> **`scope-pattern` tests the whole text between the parentheses:** `'scope-pattern': ['error', { pattern: '^(api|web|cli)$' }]` accepts `feat(api): x` and rejects `feat(db): x`. Without `^` and `$` a match anywhere in the scope is enough, so the pattern `api` also accepts `rapid`. Combined with `scope-enum`, both must pass. A commit without a scope passes this rule — use `scope-required` to require one.

> **`agent-attribution` accepts only `Assisted-by`:** AI help may be credited solely via an `Assisted-by` trailer — `Assisted-by: Claude Code` is accepted (and never required), while `Co-authored-by: Claude Code <noreply@anthropic.com>` and `Generated with Claude Code` are rejected. Authorship trailers (`Co-authored-by`, `Generated-by`, `Made-with`, …) and "generated with …" phrases naming a known agent or LLM are problems. `Signed-off-by` is checked by account only, so `Signed-off-by: Claude Dupont <claude.dupont@company.com>` passes. `Reviewed-by`, `Reported-by` and other non-authorship trailers stay out of scope, and human co-authors and non-AI bots (dependabot, renovate, github-actions) pass. Undisclosed AI help cannot be detected.

> **`agent-attribution` known agents:** `claude`, `copilot`, `cursor`, `gemini`, `codex`, `vibe` (Mistral), `aider`, `opencode`, `windsurf` (Cascade), `openhands`, `antigravity`, `kiro`, `devin`, `jules`, `junie`, `cline`, `roo`, `goose`, `amp`, `open-swe`, `amazon-q`, `coderabbit`, `chatgpt`, `deepseek`, `qwen`, `grok`, `kimi`, `glm`, `llama`, `llm`. Names that are also a person's name or a common word (`openhands`, `kiro`, `devin`, `jules`, `junie`, `cline`, `roo`, `goose`, `amp`, `kimi`) are matched strictly: `Devin AI <…>`, a known account, or a bare `Devin` with no email is rejected, but `Devin <devin@example.com>` is taken for a person and passes. When no known agent matches, a co-author name that is exactly `AI` or ends in the word "agent" (e.g. `multica-agent`) counts as `llm`.

> **`agent-attribution` options:** `allow` exempts agents by id — a line naming several agents is accepted when any of them is allowed, and each agent is reported at most once per commit; unknown ids fail at validation time. `patterns` adds extra deny regexes for agents that are not in the built-in set — entries are plain regex sources (the `i` and `m` flags are applied automatically) and may match any line, `Assisted-by` included. When checking pull request descriptions with `--pr-body` (see [cli.md](./cli.md#pull-request-descriptions---pr-body-text)), keep the limits in mind: text in code blocks is checked too (inline code at the start of a line is not matched), and buttons or hidden comments that some agents add (Cursor, Devin) are not credit lines — add a `patterns` entry to reject them.

> **`body-min-length` only measures an existing body:** commits without a body pass the rule — pair it with `body-required` to also enforce that a body exists (the hardened preset enables both).

> **URL exemption in `body-max-line-length` and `footer-max-line-length`:** a line over the limit passes when it contains an `http(s)://` URL and the line without its URLs fits within the limit — unbreakable URLs never force a violation, but prose overflow is never masked.

> **`footer-leading-blank` detects glued trailers heuristically:** the parser only extracts footers preceded by a blank line, so trailer lines glued to the body are absorbed into it. The rule flags trailing body lines whose token is a well-known git trailer (`Signed-off-by`, `Co-authored-by`, `Reviewed-by`, `Refs`, `Fixes`, `BREAKING CHANGE`, …) or that use the `Token #value` form with a bare numeric reference (`GH #42` counts, prose like `Bug #123 was the root cause` does not). Extend the recognized tokens with `extraTokens` (matched case-insensitively).

> **`references-required` looks in the header and footers only** — references buried in the body do not count. Footers are matched as written, so both separator forms work: `Refs: #42` and `Fixes #42` (but a hashless `Refs: 42` does not count). Use `pattern` for other trackers, e.g. `'[A-Z]+-\\d+'` for JIRA keys.

> **`message-pattern` tests the whole message after git's default whitespace cleanup:** trailing spaces are removed from every line, runs of blank lines collapse to one, blank lines at the start and end are removed, and line endings become `\n` — so extra blank lines and trailing spaces never matter. `--file` and `--stdin`, and so the `commit-msg` hook, first remove git's comments, which can differ from what git stores — see [Comment stripping](./cli.md#comment-stripping---file----stdin). A complete example for a team's own format, which needs `format` off: `rules: { 'format': 'off', 'message-pattern': ['error', { pattern: '^[A-Z]+-\\d+ .+' }] }` accepts `ABC-123 Fix the login`. `$` is the end of the whole message, so a final `$` in this example would reject every commit with a body, because `.` does not match a line break.

> **`pattern` options are strings, so a backslash is written twice:** `'\\d'` matches a digit, while `'\d'` is read as the letter `d`. Flags go inside the pattern, for example `(?i:api)` to ignore case — there is no separate `flags` option.

> **`signed-off-by` is the DCO trailer, not a cryptographic signature:** it requires a `Signed-off-by: Name <email>` footer (`git commit --signoff`) and validates purely from the message text. The sign-off ends at the first blank line, so the message of a squash merge, with a sign-off after each commit, passes; every sign-off in it is checked. For GPG/SSH signature enforcement use the `signed` rule.

> **`co-authored-by` reads the raw message lines, not the parsed footers:** every line after the header that starts with `Co-authored-by` — any letter case, blanks before the colon accepted, as `git interpret-trailers` does — must have the form `Name <email>`. Reading the raw lines catches bad lines the parser would miss: a line without a space after the colon, or a trailer glued to the body. It also keeps good lines valid that the parsed footers would reject — in a GitHub squash message, the text following the last trailer becomes part of its value. Indented lines are not trailers and are ignored. The rule checks the form only — it does not check that the person exists. A malformed line that names an AI is also reported by `agent-attribution`.

> **`committer-email` sees github.com merges as `noreply@github.com`:** merging, editing or updating a branch on github.com records `noreply@github.com` as the committer, so check the branch before the merge or allow that address, e.g. `'committer-email': ['error', { pattern: '@company\\.com$|^noreply@github\\.com$' }]`.

> **Names and emails can be set to anything:** `author-name`, `author-email` and `committer-email` compare the values recorded in the commit (`%an`, `%ae`, `%ce`, without mailmap) against your pattern — they catch mistakes such as a machine configured as `root` or a rebase by someone with the wrong email, not impersonation. Only `signed` with `require: 'valid'` checks a signature.

> **`signed` has two levels:** `require: 'present'` (default) rejects unsigned commits and signatures that were really checked and are wrong — everything else passes, including signatures that could not be checked. `require: 'valid'` accepts only a signature that was checked and is good; every other state (untrusted, expired, revoked, unchecked) is rejected with its own message. `'valid'` needs the signers' keys where the tool runs, including CI: set `gpg.ssh.allowedSignersFile` for SSH signatures, and for GPG import the key **and** trust it — an imported key alone counts as "untrusted". Commits created on github.com are signed with GitHub's own key, which must be provided too. Note that `'valid'` does not check that the signer is the author, and `'present'` proves nothing about who made the commit — anyone can add a signature header — so use `'valid'` when it matters.

> **`max-commits` is range-scoped:** it is only evaluated when validating a range (`--range`, `--base`) and counts the commits in the range, not any single message. In single-message modes (`--message`, `--file`, `--commit`, `--stdin`) it is silently inapplicable (no skip notice). Merge commits never count toward the limit — ranges are enumerated with `git rev-list --no-merges` by design.

**Git-metadata rules** (`author-email`, `author-name`, `committer-email`, `signed`) require an actual git commit ref. They are automatically skipped (with a notice) when validating message text directly (`--message`, `--stdin`, `--file`).

> **Note:** Ignore matching runs before any rule — git-generated messages (merge, revert/reapply, `fixup!`/`squash!`/`amend!`) skip all rules, including `format`, by default; on `hardened` only real merge commits do. See [configuration.md](./configuration.md#ignoring-auto-generated-commits). Explicit `revert: …` / `revert(scope): …` messages are validated normally — every preset allows the `revert` type via `type-enum`.

> **Note:** Rules execute in the order they appear in the resolved config (preset order, then user overrides). This order is deterministic but implicit — if rule ordering matters for your use case, define them explicitly in your config.

> **Note:** `commit-sentinel --fix` corrects simple mistakes some rules report — see [Fixing messages](./cli.md#fixing-messages---fix).
