import { strict as assert } from 'node:assert';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { run } from '../../src/cli.ts';
import { clearCiEnv } from '../helpers/ci-env.ts';
import { isolateGit } from '../helpers/git-env.ts';

// Ambient CI variables would change what a plain run() checks.
clearCiEnv();

describe('CLI error output', () => {
  let dir: string;
  let previousCwd: string;
  let restoreGit: () => void;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'commit-sentinel-errors-'));
    previousCwd = process.cwd();
    restoreGit = isolateGit();
    process.chdir(dir);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    restoreGit();
    await rm(dir, { recursive: true, force: true });
  });

  describe('an unknown option', () => {
    for (const argv of [['--bad-flag'], ['init', '--bad-flag'], ['hooks', '--bad-flag']]) {
      it(`exits 1 with the help text after the error: ${argv.join(' ')}`, async () => {
        const help = await run(['--help']);
        const result = await run(argv);
        assert.equal(result.exitCode, 1);
        assert.equal(result.stdout, '');
        assert.ok(result.stderr.startsWith("Unknown option '--bad-flag'"));
        assert.ok(result.stderr.endsWith(help.stdout));
      });
    }
  });

  describe('an error that is not about options', () => {
    it('exits 1 without the help text for a missing --config file', async () => {
      const result = await run([
        '--message', 'feat: add login',
        '--config', join(dir, 'missing.config.ts'),
      ]);
      assert.equal(result.exitCode, 1);
      assert.equal(result.stdout, '');
      assert.ok(result.stderr.startsWith('Config file not found: '));
      assert.doesNotMatch(result.stderr, /Usage:/);
    });

    it('exits 1 without the help text when init finds an existing config', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.ts'), 'export default {};\n');
      const result = await run(['init']);
      assert.equal(result.exitCode, 1);
      assert.equal(result.stdout, '');
      assert.ok(result.stderr.startsWith('A config file already applies here: '));
      assert.doesNotMatch(result.stderr, /Usage:/);
    });

    it('exits 1 without the help text for hooks install outside a repository', async () => {
      const result = await run(['hooks', 'install']);
      assert.equal(result.exitCode, 1);
      assert.equal(result.stdout, '');
      assert.ok(result.stderr.startsWith('Cannot find a git working tree in '));
      assert.doesNotMatch(result.stderr, /Usage:/);
    });
  });
});
