# Integrations

## Git hooks

In a `commit-msg` hook the message file (`$1`, typically `.git/COMMIT_EDITMSG`) still contains git's `#` template comments — commit-sentinel strips them (and any scissors section) automatically when reading via `--file` or `--stdin`, so no pre-processing is needed. This also applies with `git commit -m`, where git keeps lines starting with `#` — see [Comment stripping](./cli.md#comment-stripping---file----stdin).

### Without a hook framework

```bash
npm install --save-dev @silverwalls-labs/commit-sentinel
npx @silverwalls-labs/commit-sentinel hooks install
```

Without a local or global install the hook checks nothing, so install the package first — as a dev dependency, as above, or globally. `hooks install` writes a `commit-msg` hook into the repository's own hooks directory and makes it executable. Git does not share hooks, so each developer runs it once per clone — or the project adds it to its scripts:

```json
{
  "scripts": {
    "prepare": "commit-sentinel hooks install || exit 0"
  }
}
```

Run `npm run prepare` once after adding the script — a plain `npm install` or `npm ci` runs `prepare`, but `npm install <package>` does not. `|| exit 0` keeps `npm install` working without a repository or with another hook in place, and works in both `sh` and `cmd`. Running `install` again is safe — it reports the hook as already installed and exits `0`. It never overwrites a hook it did not write: with your own `commit-msg` hook or a `core.hooksPath` (Husky, a directory shared by all repositories), it stops with exit `1` and shows the line to add instead.

The hook runs `commit-sentinel --file "$1"` from the repository's `node_modules/.bin` when present, falling back to a global install. When `node` or commit-sentinel is missing, it prints a warning and lets the commit through — a missing tool never blocks a commit, but any failure of commit-sentinel itself (broken configuration included) does. `git commit --no-verify` skips the hook entirely. Remove the hook with `npx @silverwalls-labs/commit-sentinel hooks uninstall`; it is removed only while its content is exactly what `install` wrote.

To correct messages in your own `commit-msg` hook, call `commit-sentinel --fix --file "$1"` — git reads the file again after the hook, so the stored commit carries the corrected message (see [Fixing messages](./cli.md#fixing-messages---fix)). The hook from `hooks install` only checks.

### Using with Husky

```bash
npm install --save-dev husky
npx husky init
echo "commit-sentinel --file \$1" > .husky/commit-msg
```

### Using with lefthook

```yaml
# lefthook.yml
commit-msg:
  commands:
    validate:
      run: commit-sentinel --file {1}
```

## CI/CD

On GitHub Actions, a pull request job checks the pull request's commits with a plain `commit-sentinel` — no `--base` needed. Keep `fetch-depth: 0`: without the full history the run cannot tell which commits the pull request adds, and it fails with an error instead of checking nothing.

```yaml
name: Validate Commits
on: [pull_request]

jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: '24'
      - run: npm install -g @silverwalls-labs/commit-sentinel
      - run: commit-sentinel
```

On GitLab CI, a merge request pipeline works the same way — set `GIT_DEPTH: 0` so the full history is present:

```yaml
validate-commits:
  image: node:24
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
  variables:
    GIT_DEPTH: 0
  script:
    - npx --yes @silverwalls-labs/commit-sentinel
```

On other CI systems, pass the target branch explicitly: `commit-sentinel --base origin/main`.

See [cli.md](./cli.md#in-ci) for what is detected, the two history errors, and the annotations GitHub Actions shows.

> **Note:** every preset enables the range-scoped `max-commits` rule at `error` (10 commits per validated range, 5 in hardened). Large PRs will fail the step above until you raise or disable it — e.g. `'max-commits': ['error', { max: 20 }]` or `'off'` in `commit-sentinel.config.ts`. See [rules.md](./rules.md).

## Pull request descriptions

`commit-sentinel --pr-body <text>` checks a pull request description for AI credit lines (the `agent-attribution` rule only — see [cli.md](./cli.md#pull-request-descriptions---pr-body-text)). **Prerequisite:** `agent-attribution` must be enabled; only the `hardened` preset enables it, and `--preset hardened` helps only without a config file, so enable it explicitly (module form: [Which form to use](./configuration.md#which-form-to-use)):

```typescript
// commit-sentinel.config.ts
export default {
  extends: 'strict',
  rules: { 'agent-attribution': 'error' },
};
```

`edited` runs the check again when the description is corrected; re-running the job would use the old text. Always pass the text through `env`, never directly in `run:`, where the PR author could use it to run commands.

```yaml
name: Check PR description
on:
  pull_request:
    types: [opened, edited, synchronize, reopened]

jobs:
  pr-body:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: '24'
      - run: npm install -g @silverwalls-labs/commit-sentinel
      - env:
          PR_BODY: ${{ github.event.pull_request.body }}
        run: commit-sentinel --pr-body="$PR_BODY"
```

Local use: `commit-sentinel --pr-body="$(gh pr view 42 --json body --jq .body)"`.
