# Configuration

Create a starter `commit-sentinel.config.ts` in your project root:

```bash
npx @silverwalls-labs/commit-sentinel init
```

Or write the config yourself — the example below needs the package installed as a dev dependency and `"type": "module"` (see [Which form to use](#which-form-to-use) for the other forms):

```typescript
import { defineConfig } from '@silverwalls-labs/commit-sentinel';

export default defineConfig({
  extends: 'conventional',
  rules: {
    'subject-max-length': ['warn', { max: 72 }],
    'author-email': ['error', { pattern: '^.+@company\\.com$' }],
    'signed': 'off',
    'max-commits': ['error', { max: 20 }],
  },
});
```

## Where the config can live

In one directory, commit-sentinel looks for a config in this order and uses the first one found:

1. The `commit-sentinel` field of `package.json`
2. `commit-sentinel.config.ts`
3. `commit-sentinel.config.js`
4. `commit-sentinel.config.json`

Only the first one in a directory is used — the others are ignored. The nearest directory wins, whatever the format.

In `package.json`:

```json
{
  "commit-sentinel": {
    "extends": "conventional",
    "rules": {
      "subject-max-length": ["warn", { "max": 72 }]
    }
  }
}
```

In `commit-sentinel.config.json`:

```json
{
  "extends": "conventional",
  "rules": {
    "subject-max-length": ["warn", { "max": 72 }]
  }
}
```

JSON configs are strict JSON: no comments, one leading byte order mark accepted. They cannot hold `plugins` or `ignores` functions (`defaultIgnores` works), regular expressions are strings with doubled backslashes (`"^.+@company\\.com$"`), and the editor does not type-check them.

## Which form to use

Node loads the config with its native TypeScript support, so the file's module form must match the project. Three forms work:

**`defineConfig`** — when the package is installed in the project (as a dev dependency) and the nearest `package.json` has `"type": "module"` (without a `type` field it still loads, but Node prints a `MODULE_TYPELESS_PACKAGE_JSON` warning on every run):

```typescript
import { defineConfig } from '@silverwalls-labs/commit-sentinel';

export default defineConfig({ extends: 'conventional' });
```

**`export default … satisfies UserConfig`** — when the nearest `package.json` has `"type": "module"`, or there is no `package.json` at all:

```typescript
import type { UserConfig } from '@silverwalls-labs/commit-sentinel';

export default { extends: 'conventional' } satisfies UserConfig;
```

**`module.exports = … satisfies UserConfig`** — for any other `package.json`: `"type": "commonjs"`, which is what `npm init` writes now, or no `type` field:

```typescript
import type { UserConfig } from '@silverwalls-labs/commit-sentinel';

module.exports = { extends: 'conventional' } satisfies UserConfig;
```

`commit-sentinel init` picks between the last two by walking up to the nearest `package.json`. Both work without the package installed — type stripping erases `import type` and `satisfies`, so the package is never imported at run time, while editors still type-check the file when the package is installed. In the third form, editors need `@types/node` to know the `module` global. A `commit-sentinel.config.js` follows the same rules without the TypeScript parts — no `import type`, no `satisfies`.

## How config resolution works

1. With `--config <path>`, uses that file directly (resolved against the current working directory) — no searching. `package.json` means its `commit-sentinel` field, any other `.json` file is parsed as JSON, everything else is imported
2. Otherwise, walks from the current working directory upward looking for a config — in each directory the `commit-sentinel` field of `package.json` first, then `commit-sentinel.config.ts`, `.js`, `.json`; the first one found in a directory wins, and the nearest directory wins. The walk stops after checking the first directory that contains a `.git` entry (the repo root — a directory, or a file for worktrees/submodules). A config in the current working directory always applies; configs in parent directories apply only inside a git repository. A `package.json` in a searched directory that cannot be read or parsed is an error, even when a valid config file sits next to it
3. If found, loads it by file name: `package.json` contributes its `commit-sentinel` field, another `.json` file is parsed as JSON, anything else is loaded via native `import()` and its default export read
4. Merges custom `plugins` rules into the rule registry
5. Resolves the `extends` preset, then applies user `rules` on top
6. If no config applies (including a module with no default export), falls back to the `--preset` value, or `strict` by default. A config that is present but is not an object is an error

In a monorepo, this means you can keep a single config at the repo root — a `commit-sentinel.config.ts`, or the `commit-sentinel` field of the root `package.json` — and run commit-sentinel from any package directory (e.g. `packages/app`) — the root config is found automatically. Configs **above** the repo root are never picked up, and outside a git repository parent directories are not searched either.

This is a best-effort guard against accidentally loading an unrelated config — **not a security boundary**. The `.git` marker is detected by a plain existence check and is trivial to forge. A `.ts` or `.js` config is executable code, so anyone with write access to a parent directory can make planted code run. A JSON config is only data, but a planted one can still change or switch off the rules. Only run commit-sentinel in directories you trust.

> **Upgrading:** before config walking was introduced, the config was looked up in the current working directory only. If you previously ran commit-sentinel from a subdirectory and relied on getting the built-in `strict` preset, an ancestor config now takes effect. Pass `--config ./my-config.ts` or place a `commit-sentinel.config.ts` in the working directory to pin the behavior explicitly. Likewise, a `commit-sentinel.config.js` or `commit-sentinel.config.json` that was silently ignored before now applies.

> **Note:** Node.js caches ESM `import()` by URL. If you change a `.ts` or `.js` config file, restart the process to pick up the new values.

## Ignoring auto-generated commits

Git writes its own messages for merges, reverts, and autosquash commits. Those never follow the conventional format, so by default commit-sentinel **ignores** them on every preset but [`hardened`](#the-hardened-preset-ignores-only-real-merges): validation short-circuits to valid without running any rule, and the commit is reported as ignored (never silently dropped — see [cli.md](./cli.md) for how ignored commits appear in human/JSON/SARIF output).

The built-in patterns are conservative — only git's exact productions match, case-sensitively, anchored at the start of the first line:

| Name | Pattern | Covers |
|------|---------|--------|
| `merge` | `/^Merge (?:(?:remote-tracking )?branch(?:es)? '\|tag '\|commit '\|pull request #\d+ from )/` | `Merge branch '…'`, `Merge branches '…' and '…'`, `Merge remote-tracking branch '…'`, `Merge tag '…'`, `Merge commit '…'`, GitHub's `Merge pull request #N from …` |
| `revert` | `/^(?:Revert\|Reapply) ".*"$/` | `git revert`'s default message, including `Reapply "…"` (revert of a revert) |
| `fixup` | `/^fixup! /` | `git commit --fixup` |
| `squash` | `/^squash! /` | `git commit --squash` |
| `amend` | `/^amend! /` | `git commit --fixup=amend:…` (git ≥ 2.32) |

A hand-written header that merely resembles these (`Merge branch protection rules`, `Revert "flag" rollout for beta users`, `revert "x"`) does not match and is validated normally — the merge patterns require git's quoted ref name (or GitHub's `from`), and the revert pattern is anchored to the end of the header. Explicit `revert: …` messages go through the rules as usual.

Two config fields control the behavior:

```typescript
export default defineConfig({
  extends: 'conventional',
  // false disables all built-in patterns, true keeps all of them.
  // Without it the preset decides: hardened keeps only merges.
  defaultIgnores: false,
  // Custom predicates, additive to the defaults. The function name is
  // reported as ValidationReport.ignoredBy ('custom' when anonymous).
  ignores: [function wip(message) { return message.startsWith('WIP'); }],
});
```

A custom predicate whose name collides with a built-in pattern name (`merge`, `revert`, `fixup`, `squash`, `amend`) — or with another custom predicate's name — fails at config load, same convention as plugin rule names, so `ignoredBy` always identifies exactly one entry.

### The hardened preset ignores only real merges

An ignored commit skips every rule, and anyone can type a message git would have written: an unsigned `fixup! x` would pass every check. The `hardened` preset therefore keeps only the `merge` pattern:

| Message | `hardened` | Other presets |
|---------|------------|---------------|
| `Merge branch '…'` on a commit with two or more parents | ignored | ignored |
| `Merge branch '…'` on a commit with one parent | checked | ignored |
| `Merge branch '…'` without a commit (`--file`, `--stdin`, `--message`) | ignored | ignored |
| `Revert "…"`, `Reapply "…"`, `fixup! …`, `squash! …`, `amend! …` | checked | ignored |

In practice, squash `fixup!` commits before the check runs (`git rebase -i --autosquash`), and give a revert a proper message, e.g. `revert(api): drop the new endpoint` with a body, a reference and a sign-off. A `commit-msg` hook also rejects `git commit --fixup`; add `--no-verify` to skip the hook. Git does not run that hook for `git revert`, so a default revert message is only caught when the commit is checked, e.g. in CI. The hook runs before the commit exists, so for merges it goes by the message.

Set `defaultIgnores: true` to ignore all the patterns on `hardened` as well.

> **Upgrading:** up to 0.6.0, `hardened` ignored the same messages as the other presets. Set `defaultIgnores: true` to keep that behavior.

**Range mode:** ignored commits in a `--range`/`--base` run still produce a (valid, ignored) report entry and still count for range-scoped rules like `max-commits` — ignoring exempts a commit from per-commit message rules, not from range accounting. Merge commits never appear in ranges at all (`git log --no-merges`).

**Library use:** `ResolvedConfig.ignores` carries the resolved list. Hand-built configs without an `ignores` key fall back to the built-in defaults (mirroring the `ruleRegistry` fallback); pass `ignores: []` to disable ignoring entirely.

> **Security note:** an ignored commit skips *all* rules, `signed` and `agent-attribution` included — on every preset but `hardened`, attribution footers inside a `fixup!` or `Revert "…"` commit are not scanned. Ignored commits are always visible in the output (`ignored`/`ignoredBy` in JSON, an `ℹ Ignored …` line in human output), so CI logs show them; use `hardened` or set `defaultIgnores: false` if your policy requires validating every commit. With `false`, merge commits are checked too, so a `commit-msg` hook rejects a plain `git merge`.

## Severity levels

Each rule can be set to one of three levels:

| Level | Effect |
|-------|--------|
| `'error'` | Fails validation (exit code 2) |
| `'warn'` | Prints a warning but passes (exit code 0) |
| `'off'` | Rule is disabled entirely |

Rules can be configured as a bare severity (`'error'`) or as a tuple with options (`['warn', { max: 72 }]`).

## Custom rules

Your own rules — written with `defineRule()` and registered through the config's `plugins` field — run alongside the built-ins. A plugin rule is enabled automatically at its `meta.defaultSeverity` and can be tuned or disabled through the `rules` field like any built-in. Name collisions and unknown rule names fail at config load (exit code 1).

See [plugins.md](./plugins.md) for the full guide: API reference, typed options, option validation, git-metadata rules, recipes, testing, and distribution.

