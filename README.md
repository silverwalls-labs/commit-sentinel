# commit-sentinel

A CLI tool and library to validate and enforce git commit message standards. Supports [Conventional Commits](https://www.conventionalcommits.org), configurable rules, presets, and multiple output formats.

Zero runtime dependencies — runs on Node.js ≥ 24 built-ins only.

## Installation

```bash
npm install -g @silverwalls-labs/commit-sentinel
```

Or as a dev dependency:

```bash
npm install --save-dev @silverwalls-labs/commit-sentinel
```

## Quick Start

```bash
# Validate the last commit (uses strict preset by default)
commit-sentinel

# Validate a commit message string
commit-sentinel --message "feat: add login"

# Validate a file (e.g., from a git hook)
commit-sentinel --file .git/COMMIT_EDITMSG

# Correct simple mistakes in a file (e.g., from your own commit-msg hook)
commit-sentinel --fix --file .git/COMMIT_EDITMSG

# Validate all commits in a PR
commit-sentinel --base main

# Check every commit with a git commit-msg hook (run once per clone)
npx @silverwalls-labs/commit-sentinel hooks install
```

## Configuration

Create a starter `commit-sentinel.config.ts` in your project root:

```bash
npx @silverwalls-labs/commit-sentinel init
```

Or write the config yourself. The `defineConfig` form below is for projects that have the package installed as a dev dependency and use `"type": "module"` — see [Which form to use](./docs/configuration.md#which-form-to-use) for the other forms:

```typescript
import { defineConfig } from '@silverwalls-labs/commit-sentinel';

export default defineConfig({
  extends: 'conventional',
  rules: {
    'subject-max-length': ['warn', { max: 72 }],
    'author-email': ['error', { pattern: '^.+@company\\.com$' }],
    'signed': 'off',
  },
});
```

The config can also live in the `commit-sentinel` field of `package.json`, or in a `commit-sentinel.config.js` or `.json` file — see [Where the config can live](./docs/configuration.md#where-the-config-can-live).

See [docs/configuration.md](./docs/configuration.md) for config resolution, severity levels, and custom rules.

## Presets

| Preset | Types | Notable defaults |
|--------|-------|-----------------|
| **strict** (default) | `feat`, `fix`, `chore`, `revert` | header-max-length: warn@100, max-commits: error@10 |
| **conventional** | `feat`, `fix`, `build`, `ci`, `docs`, `perf`, `refactor`, `style`, `test`, `chore`, `revert` | subject-case: warn@lower, subject-no-trailing-period: error, header-max-length: warn@100, max-commits: error@10 |
| **angular** | `build`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `test` | scope-case: error@lower, subject-case: error@lower, subject-no-trailing-period: error, breaking-change: error (footer required with `!`), header-max-length: error@100, body/footer-max-line-length: error@100, max-commits: error@10 |
| **hardened** | same as conventional | **all 27 rules at error** — subject-max: 72, no trailing period, max 5 commits per range, header/body/footer lines: 100, lowercase scope + body required, body min 20 chars, breaking-change footer required, blank line before footers, DCO sign-off + issue reference required, co-author lines checked, signed commits, agent attribution blocked; only real merge commits are ignored |

```bash
# Use hardened when no repository config applies
commit-sentinel --preset hardened --base main
```

> **Note:** Git's own auto-generated messages — `Merge branch '…'`, `Revert "…"`/`Reapply "…"`, and the `fixup!`/`squash!`/`amend!` autosquash family — are **ignored by default**: validation short-circuits to valid and the commit is reported as ignored. The hardened preset ignores only merges, and only commits that really have two or more parents. Explicit `revert: …` / `revert(scope): …` messages are still validated normally. Opt out with `defaultIgnores: false`, or add custom patterns via `ignores` — see [docs/configuration.md](./docs/configuration.md#ignoring-auto-generated-commits). When reading a message from `--file` or `--stdin`, `#` comment lines and scissors sections are stripped first, like git's own cleanup.

> **Note:** Every preset enables `max-commits` at error — 10 commits per validated range (`--range`/`--base`), tightened to 5 in hardened. Tune it via `'max-commits': ['error', { max: 20 }]` or disable with `'off'`.

> **Note:** In the hardened preset, `scope-enum`, `scope-pattern`, `message-pattern`, `author-email`, `author-name` and `committer-email` are enabled but pass-through with their defaults (any scope, any message, any email, any name) — override their options to lock them down, e.g. `'author-email': ['error', { pattern: '^.+@company\\.com$' }]`.

## Documentation

| Guide | Contents |
|-------|----------|
| [Configuration](./docs/configuration.md) | Config resolution, severity levels, custom rules |
| [Rules](./docs/rules.md) | All 27 built-in rules, options, and defaults |
| [CLI reference](./docs/cli.md) | Options, examples, exit codes, output formats |
| [Integrations](./docs/integrations.md) | Husky, lefthook, CI/CD pipelines |
| [API](./docs/api.md) | Programmatic usage — `parseCommit`, `validate`, `loadConfig` |
| [Plugins](./docs/plugins.md) | Writing custom rules — full guide |

## License

MIT
