# Programmatic API

```typescript
import { parseCommit, validate, loadConfig } from '@silverwalls-labs/commit-sentinel';

// Parse a commit message
const commit = parseCommit('feat(api)!: drop v1\n\nBREAKING CHANGE: removed /v1');
console.log(commit.type);              // 'feat'
console.log(commit.scope);             // 'api'
console.log(commit.breaking);          // true  (! marker)
console.log(commit.hasBreakingChange); // true  (marker OR footer)

// Validate against a config
const config = await loadConfig();
const report = validate('feat: add login', config);

if (!report.valid) {
  for (const result of report.results) {
    for (const problem of result.problems) {
      console.error(`[${result.ruleName}] ${problem.message}`);
    }
  }
}
```

`loadConfig(cwd?, configPath?, fallbackPreset?)` accepts an optional third parameter naming the preset to use when no config applies; it defaults to `strict`. The config is discovered in the `commit-sentinel` field of `package.json`, then `commit-sentinel.config.ts`, `.js`, `.json` — the first one found in a directory wins, and the nearest directory wins (see [configuration.md](./configuration.md#where-the-config-can-live)). `ResolvedConfig.configPath` is the absolute path of the file that supplied the rules — `package.json` included — and is absent when none applied. An unknown fallback preset name throws before any config file is imported, even when a config file would apply.

For ranges, `readCommitsInRange(range)` reads every non-merge commit (sha, raw message, git metadata) with two parallel git commands — `git rev-list --header` for signature presence and parents and `git log` for the rest — and `validateRangeRules(range, commits, config)` runs the range-scoped rules (those defining `checkRange`, e.g. `max-commits`) against `RangeCommit` objects (`{ sha, commit, git }`) and returns a synthetic `ValidationReport` carrying `range` and `kind: "range"` instead of a `sha` — or `null` when nothing fired. It runs on empty ranges too, so a rule can report on zero commits. Combine it with `validate` to reproduce the CLI's `--range` mode:

```typescript
import {
  loadConfig, readCommitsInRange, validate, validateRangeRules,
} from '@silverwalls-labs/commit-sentinel';

const config = await loadConfig();
const commits = await readCommitsInRange('main..HEAD');

const reports = [];
const rangeCommits = [];
for (const { sha, message, meta } of commits) {
  const report = validate(message, config, meta);
  report.sha = sha;
  reports.push(report);
  rangeCommits.push({ sha, commit: report.commit, git: meta });
}
const rangeReport = validateRangeRules('main..HEAD', rangeCommits, config);
if (rangeReport) reports.push(rangeReport);
```

The per-sha readers (`listCommitsInRange`, `readCommitMessage`, `readGitMetaOrNull`) remain exported for single-commit workflows.

`validatePrBody(text, config)` validates a pull request description with only the `agent-attribution` rule — no ignore patterns, no git — and returns a report carrying `kind: "pr-body"`, valid with no results when the rule is off. `ValidationReport.kind` is `'range' | 'pr-body'` and stays absent on per-commit reports.

## Ignored commits

Before any rule runs, `validate()` tests the message against the config's ignore list — git-generated messages (merge, revert/reapply, `fixup!`/`squash!`/`amend!`) short-circuit to a valid report carrying `ignored: true` and `ignoredBy: '<pattern name>'` (both fields are absent on reports that went through the rules):

```typescript
const report = validate('Revert "feat: add login"', config);
console.log(report.valid);     // true
console.log(report.ignored);   // true
console.log(report.ignoredBy); // 'revert'
console.log(report.results);   // []
```

`ResolvedConfig.ignores` carries the resolved list (`loadConfig()` builds it from the config's `defaultIgnores`/`ignores` fields — see [configuration.md](./configuration.md#ignoring-auto-generated-commits)). When the key is absent — e.g. on a hand-built config — `validate()` falls back to the built-in `defaultIgnores` (exported, a `ReadonlyArray<ResolvedIgnore>` of `{ name, test }` entries), whatever preset the rules come from; pass `ignores: []` to disable ignoring entirely. An entry with `mergesOnly: true` — what `loadConfig()` returns for the `hardened` preset — applies only when `GitMeta.merge` is not `false`, so pass the metadata from `readGitMetaOrNull()` to `validate()`.

`cleanCommitMessage(message)` is also exported: it cleans a raw editor message the way the CLI does for `--file`/`--stdin` — stripping column-0 `#` comment lines, and truncating at the scissors line when one is present (keeping the text above verbatim, like git's `cleanup=scissors`, unless git's own comment block stands directly above it — as with `git commit -v` — in which case the `#` lines above are stripped too).

Also exported: `defineConfig` and `defineRule` for custom configs and rules — see [plugins.md](./plugins.md) for the custom-rule guide — as well as `getPreset`, `builtinRules`, the `IgnorePredicate`/`ResolvedIgnore` types, and the `human`, `json`, and `sarif` formatters.
