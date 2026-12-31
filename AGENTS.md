# commit-sentinel

CLI tool and library to validate git commit messages against configurable rules.

## Stack

- **Runtime:** Node.js ≥ 24, zero runtime dependencies
- **Language:** TypeScript 6 with `erasableSyntaxOnly` — no enums, no namespaces, no parameter properties, no decorator metadata
- **Module system:** ESM (`"type": "module"` in package.json), `.ts` import extensions
- **Build:** `tsc` with `tsconfig.build.json` → `dist/`, in two passes: types with their comments, then code without comments. No source maps — they would point to `src/`, which is not in the package
- **Lint:** oxlint
- **Test framework:** `node:test` + `node:assert/strict` (no external test framework)

## Architecture

```
commit-sentinel.config.ts / .js / .json or the package.json field (user config)
  → config-file/ (find + read, stand-alone)
  → config/loader.ts (loadConfigFile + preset merge + plugins registry)
    → runner.ts (orchestrator)
      → parser.ts (message → ParsedCommit)
      → rules/*.ts (each implements Rule interface via defineRule())
        → formatters/*.ts (human / JSON / SARIF)
          → cli.ts (parseArgs, exit codes)
```

- **Parser is lenient, rules are strict** — parser never throws, returns `null` fields for malformed input
- **Rules are pure functions** — `defineRule<Options>()` provides type inference
- **Git-metadata rules** (`author-email`, `author-name`, `committer-email`, `signed`) declare `requiresGit: true` and are skipped when git metadata is unavailable
- **PR descriptions:** `validatePrBody` in `src/runner.ts` runs only `agent-attribution` (no ignores, no git) for `--pr-body`; `src/cli.ts` exits 1 when the rule is off
- **Fix:** `src/fix.ts` (`fixText`) applies the `--fix` corrections — internal, exported from neither index; the ordered list of corrections is private; imports no fs/git/cli
- **Config** discovered in the `commit-sentinel` field of `package.json`, then `commit-sentinel.config.ts`, `.js`, `.json` (first found in a directory wins, nearest directory wins); modules via native `import()`, JSON parsed — no config loaders
- **Config file:** `src/config-file/` finds and reads the config file and knows nothing about commits, rules, presets or the tool name (the name is a parameter). Stand-alone — imports only `node:` built-ins and its own files, enforced by `.oxlintrc.json` — because it will move out as its own npm package; the rest of the code imports only from its `index.ts`, and it is not exported from `src/index.ts` or `index.ts`
- **Custom rules:** `plugins: Rule[]` in config, merged with builtins into `ResolvedConfig.ruleRegistry`; auto-enabled at `meta.defaultSeverity`, overridable via `rules`; name collisions and unknown rule names throw at load
- **Presets:** strict (default), conventional, angular, hardened (all 27 rules at error; ignores only real merge commits — `hardenedIgnores` in `src/ignores.ts`)
- **Init:** `src/init.ts` (`createConfigFile`) writes a starter config for `commit-sentinel init`; only `src/cli.ts` imports it — not exported from any index
- **Hooks:** `src/hooks.ts` (`installHook`, `uninstallHook`) writes and removes the `commit-msg` hook for `commit-sentinel hooks install|uninstall`; only `src/cli.ts` imports it — not exported from any index
- **CI:** `src/ci.ts` (`detectCi`) reads the CI environment (GitHub Actions, GitLab CI) — pure, no git or cli imports; when no source is given and the job runs for a pull request, `src/cli.ts` checks `<base>..HEAD` after `inspectHistory` (`src/git.ts`) proves the history complete, and `src/formatters/github.ts` prints the `::error`/`::warning` annotations — all internal, exported from neither `src/index.ts` nor `index.ts`
- **Version:** single source of truth in `src/version.ts` — must match `package.json` (checked by `scripts/check-version.ts`)
- **Shared code:** option checks live in `src/rules/options.ts` and `src/rules/pattern.ts`, text shared by formatters in `src/formatters/text.ts`, and every git command goes through `runGit` in `src/git.ts`

## Test Categories

Tests live in `tests/` (plural) and are organized into 5 categories:

| Category | Directory | What belongs here |
|----------|-----------|-------------------|
| **unit** | `tests/unit/` | Pure function tests — no I/O, no child processes, no filesystem |
| **integration** | `tests/integration/` | Multi-module tests — may create temp files, use `import()` |
| **smoke** | `tests/smoke/` | CLI in-process — call `run()` directly, check exit codes and output |
| **e2e** | `tests/e2e/` | Spawn the real binary — child process, real git operations |
| **fuzz** | `tests/fuzz/` | Property-based tests — `fast-check`, structural invariants |

Shared utilities in `tests/helpers/`:

- `spawn.ts`: spawn the CLI (runCli) or a node script, capture exit code and output
- `temp-dir.ts`: a temp directory per test, cleaned up afterwards; imports only `node:` (it will move out with `src/config-file/`)
- `env.ts`: remember, clean and restore environment variables (the color variables) around each test
- `ci-env.ts`: the CI variables the detection reads, and clearing them
- `git-env.ts`: isolated git environments (hooks enabled or disabled) and per-test isolation of `process.env`
- `fixture-repo.ts`: run git in a directory; repository fixtures — init, commits, a merge history
- `index-url.ts`: the `file://` URL of the package entry point, for config files in temp directories
- `report.ts`: hand-built validation reports and rule results for the formatter tests
- `rule.ts`: check a rule against a message; the shared option tests for max/min rules

plus `tests/fixtures/messages.ts` (reusable test data)

## Scripts

```
npm test              # all tests
npm run test:unit     # unit only
npm run test:smoke    # smoke only
npm run test:e2e      # e2e only (needs git history)
npm run test:fuzz     # fuzz only
npm run test:coverage # all tests + 100% coverage enforcement
npm run lint          # oxlint
npm run typecheck     # tsc --noEmit
npm run build         # tsc → dist/
npm run docs:build    # typedoc → docs/api/
```

## Docs

- `docs/*.md` — handwritten guides (configuration, rules, cli, integrations, api, plugins), read on GitHub — not in the npm package
- `docs/api/` — generated typedoc output (gitignored); `npm run docs:build` regenerates it
- `README.md` — lean overview with install, quick start, presets, and a docs index; deep-dive content lives in `docs/`

## CI

- `quality-gates.yaml` runs on PRs to main: commit message validation (dogfooding — plain `node src/bin.ts`, which detects the pull request in CI), the published CLI through `commit-sentinel-action` with the `hardened` preset (`.github/commit-sentinel.config.json`), OSV scan, semgrep, npm audit, lint, typecheck, build + package size check, 5 test categories with coverage artifacts, merged coverage PR comment, typedoc build.
- `publish.yaml` runs on GitHub release published: re-runs the quality gate at the tag, then **stages** the package to npm via `npm stage publish` (OIDC trusted publishing in the `release` environment, `id-token: write`, no `NODE_AUTH_TOKEN`). Version is set from the release tag into `package.json` and `src/version.ts` before build. The staged package is not live until a maintainer approves it with 2FA (`npm stage approve` or the npmjs.com Staged Packages tab); the trusted publisher on npm should be configured to allow only staged publishing.
