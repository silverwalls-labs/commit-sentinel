import { strict as assert } from 'node:assert';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { run } from '../../src/cli.ts';
import { loadConfig } from '../../src/config/loader.ts';
import { sarifFormatter } from '../../src/formatters/sarif.ts';
import { readCommitsInRange } from '../../src/git.ts';
import { validate } from '../../src/runner.ts';
import { VERSION } from '../../src/version.ts';
import { clearCiEnv } from '../helpers/ci-env.ts';
import { createFixtureRepo } from '../helpers/fixture-repo.ts';
import { isolateGit } from '../helpers/git-env.ts';

// Ambient CI variables would change what a plain run() checks.
clearCiEnv();

describe('CLI range documents', () => {
  let dir: string;
  let previousCwd: string;
  let restoreGit: () => void;

  beforeEach(async () => {
    previousCwd = process.cwd();
    restoreGit = isolateGit();
    dir = await createFixtureRepo('commit-sentinel-range-doc-', [
      'chore: bootstrap fixture',
      'feat: first change',
      'feat: second change',
    ]);
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    restoreGit();
    await rm(dir, { recursive: true, force: true });
  });

  it('prints exactly an empty JSON array for an empty range', async () => {
    const result = await run(['--range', 'HEAD..HEAD', '--json']);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, '[]\n');
  });

  it('prints exactly an empty SARIF log for an empty range', async () => {
    const result = await run(['--range', 'HEAD..HEAD', '--sarif']);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stderr, '');
    // One run, no rules, no results — byte for byte.
    const expected = JSON.stringify({
      version: '2.1.0',
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      runs: [{
        tool: { driver: { name: 'commit-sentinel', version: VERSION, rules: [] } },
        results: [],
      }],
    }, null, 2) + '\n';
    assert.equal(result.stdout, expected);
  });

  it('keeps the report key order in a JSON range document', async () => {
    // max-commits at max 1 fires on the two-commit range, so the document
    // carries a range report next to the per-commit reports.
    await writeFile(
      join(dir, 'commit-sentinel.config.ts'),
      `export default { rules: { 'max-commits': ['error', { max: 1 }] } };\n`,
    );
    const result = await run(['--range', 'HEAD~2..HEAD', '--json']);
    assert.equal(result.exitCode, 2);
    assert.equal(result.stderr, '');
    const reports = JSON.parse(result.stdout) as Record<string, unknown>[];
    assert.equal(reports.length, 3);
    assert.deepEqual(
      Object.keys(reports[0]!),
      ['valid', 'commit', 'results', 'errorCount', 'warningCount', 'skippedGitRules', 'sha'],
    );
    assert.deepEqual(
      Object.keys(reports[2]!),
      ['valid', 'commit', 'results', 'errorCount', 'warningCount', 'skippedGitRules', 'range', 'kind'],
    );
  });

  it('prints one SARIF run per commit, each equal to the single-report run', async () => {
    const range = 'HEAD~2..HEAD';
    const result = await run(['--range', range, '--sarif']);
    assert.equal(result.exitCode, 0);
    assert.equal(result.stderr, '');
    const log = JSON.parse(result.stdout) as { runs: unknown[] };
    assert.equal(log.runs.length, 2);

    // Rebuild each commit's report the way the range path does, and compare
    // against the run sarifFormatter prints for it alone.
    const config = await loadConfig();
    const commits = await readCommitsInRange(range);
    const expectedRuns = commits.map(({ sha, message, meta }) => {
      const report = validate(message, config, meta);
      report.sha = sha;
      return (JSON.parse(sarifFormatter.format(report)) as { runs: unknown[] }).runs[0];
    });
    assert.deepEqual(log.runs, expectedRuns);
  });
});
