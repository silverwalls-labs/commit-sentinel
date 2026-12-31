import { strict as assert } from 'node:assert';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  type LoadConfigFileOptions,
  findConfigFile,
  loadConfigFile,
  usesEsModuleSyntax,
} from '../../src/config-file/index.ts';

/** Another tool name, to prove nothing in the folder is tied to commit-sentinel. */
const NAME = 'my-tool';

/** Whether any entry exists at `path` (plain existence, any kind). */
async function entryExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether any directory at or above `startDir` contains a `.git` entry.
 * Independent oracle for tests whose fixture lives under the host's
 * tmpdir: whether a stray `.git` exists above it depends on the machine.
 */
async function hasGitAbove(startDir: string): Promise<boolean> {
  for (let d = startDir; ; ) {
    if (await entryExists(join(d, '.git'))) return true;
    const parent = dirname(d);
    if (parent === d) return false;
    d = parent;
  }
}

/**
 * Asserts that loading with `options` rejects with a message starting with
 * `start`. Only the start is pinned: the rest is Node's own error text
 * (JSON.parse, import()), which varies between Node versions.
 */
async function rejectsWithMessageStart(
  options: LoadConfigFileOptions,
  start: string,
): Promise<void> {
  await assert.rejects(
    () => loadConfigFile(options),
    (err: Error) => {
      assert.ok(err.message.startsWith(start), err.message);
      return true;
    },
  );
}

describe('config-file', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'config-file-'));
    // Pin the walk boundary so tests never escape the fixture into the host filesystem.
    await mkdir(join(dir, '.git'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  describe('the four places', () => {
    for (const [file, content, config] of [
      ['package.json', JSON.stringify({ [NAME]: { marker: 'pkg' } }), { marker: 'pkg' }],
      [`${NAME}.config.ts`, `export default { marker: 'ts' };\n`, { marker: 'ts' }],
      [`${NAME}.config.js`, `export default { marker: 'js' };\n`, { marker: 'js' }],
      [`${NAME}.config.json`, JSON.stringify({ marker: 'json' }), { marker: 'json' }],
    ] as const) {
      it(`finds and loads ${file}`, async () => {
        // A module package gives the .ts/.js rows their module context;
        // without the field it is not a config and never wins.
        if (file.endsWith('.ts') || file.endsWith('.js')) {
          await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
        }
        const path = join(dir, file);
        await writeFile(path, content);

        assert.equal(await findConfigFile({ name: NAME, cwd: dir }), path);
        const loaded = await loadConfigFile({ name: NAME, cwd: dir });
        assert.equal(loaded?.path, path);
        assert.deepEqual(loaded?.config, config);
      });
    }
  });

  describe('order within one directory', () => {
    it('uses the first found and falls through as each winner is removed', async () => {
      const pkgPath = join(dir, 'package.json');
      const tsPath = join(dir, `${NAME}.config.ts`);
      const jsPath = join(dir, `${NAME}.config.js`);
      const jsonPath = join(dir, `${NAME}.config.json`);
      await writeFile(pkgPath, JSON.stringify({ type: 'module', [NAME]: { marker: 'pkg' } }));
      await writeFile(tsPath, `export default { marker: 'ts' };\n`);
      await writeFile(jsPath, `export default { marker: 'js' };\n`);
      await writeFile(jsonPath, JSON.stringify({ marker: 'json' }));

      const steps: Array<[string, unknown]> = [
        [pkgPath, { marker: 'pkg' }],
        [tsPath, { marker: 'ts' }],
        [jsPath, { marker: 'js' }],
        [jsonPath, { marker: 'json' }],
      ];
      for (const [index, [path, config]] of steps.entries()) {
        const loaded = await loadConfigFile({ name: NAME, cwd: dir });
        assert.equal(loaded?.path, path, `step ${index}`);
        assert.deepEqual(loaded?.config, config, `step ${index}`);
        // Remove the winner: the field first, then the files one by one.
        if (index === 0) {
          await writeFile(pkgPath, JSON.stringify({ type: 'module' }));
        } else {
          await rm(path);
        }
      }
      assert.equal(await loadConfigFile({ name: NAME, cwd: dir }), null);
    });
  });

  it('the nearest directory wins over the order within a directory', async () => {
    // The parent has the package.json field (first in the order), the child
    // only a .json config (last) — the child still wins.
    await writeFile(join(dir, 'package.json'), JSON.stringify({ [NAME]: { marker: 'parent' } }));
    const child = join(dir, 'child');
    await mkdir(child);
    const jsonPath = join(child, `${NAME}.config.json`);
    await writeFile(jsonPath, JSON.stringify({ marker: 'child' }));

    const loaded = await loadConfigFile({ name: NAME, cwd: child });
    assert.equal(loaded?.path, jsonPath);
    assert.deepEqual(loaded?.config, { marker: 'child' });
  });

  describe('a package.json without the field', () => {
    for (const [name, content] of [
      ['no field at all', '{}'],
      ['an array', '[]'],
      ['null', 'null'],
      ['a string', '"text"'],
    ] as const) {
      it(`holding ${name} is skipped and the parent's config applies`, async () => {
        const parentPath = join(dir, `${NAME}.config.json`);
        await writeFile(parentPath, JSON.stringify({ marker: 'parent' }));
        const child = join(dir, 'child');
        await mkdir(child);
        await writeFile(join(child, 'package.json'), content);

        const loaded = await loadConfigFile({ name: NAME, cwd: child });
        assert.equal(loaded?.path, parentPath);
        assert.deepEqual(loaded?.config, { marker: 'parent' });
      });
    }

    it('an inherited name does not count as a field', async () => {
      // `toString` exists on every object through the prototype chain — only
      // an own property counts.
      const parentPath = join(dir, 'toString.config.json');
      await writeFile(parentPath, JSON.stringify({ marker: 'parent' }));
      const child = join(dir, 'child');
      await mkdir(child);
      await writeFile(join(child, 'package.json'), '{}');

      const loaded = await loadConfigFile({ name: 'toString', cwd: child });
      assert.equal(loaded?.path, parentPath);
      assert.deepEqual(loaded?.config, { marker: 'parent' });
    });
  });

  it('finds a null field value and loads config null', async () => {
    const pkgPath = join(dir, 'package.json');
    await writeFile(pkgPath, JSON.stringify({ [NAME]: null }));

    assert.equal(await findConfigFile({ name: NAME, cwd: dir }), pkgPath);
    const loaded = await loadConfigFile({ name: NAME, cwd: dir });
    assert.equal(loaded?.path, pkgPath);
    assert.equal(loaded?.config, null);
  });

  describe('a broken package.json', () => {
    it('in the start directory rejects with Cannot read', async () => {
      const pkgPath = join(dir, 'package.json');
      await writeFile(pkgPath, '{ not json');

      await rejectsWithMessageStart({ name: NAME, cwd: dir }, `Cannot read ${pkgPath}: `);
    });

    it('in the start directory next to a valid config rejects all the same', async () => {
      const pkgPath = join(dir, 'package.json');
      await writeFile(pkgPath, '{ not json');
      await writeFile(join(dir, `${NAME}.config.ts`), `export default { marker: 'ts' };\n`);

      await rejectsWithMessageStart({ name: NAME, cwd: dir }, `Cannot read ${pkgPath}: `);
    });

    it('in a parent inside the repository rejects with Cannot read', async () => {
      const pkgPath = join(dir, 'package.json');
      await writeFile(pkgPath, '{ not json');
      const child = join(dir, 'child');
      await mkdir(child);

      await rejectsWithMessageStart({ name: NAME, cwd: child }, `Cannot read ${pkgPath}: `);
    });

    it('above the repository root is never read', async () => {
      const outer = join(dir, 'outer');
      await mkdir(outer);
      await writeFile(join(outer, 'package.json'), '{ not json');
      const repo = join(outer, 'repo');
      const sub = join(repo, 'sub');
      await mkdir(sub, { recursive: true });
      await mkdir(join(repo, '.git'));

      // The walk stops at the repo root: the broken package.json above it is
      // never read, so the search comes back empty instead of failing.
      assert.equal(await loadConfigFile({ name: NAME, cwd: sub }), null);
    });

    it('beyond a nearer config is never read', async () => {
      await writeFile(join(dir, 'package.json'), '{ not json');
      const child = join(dir, 'child');
      await mkdir(child);
      const jsonPath = join(child, `${NAME}.config.json`);
      await writeFile(jsonPath, JSON.stringify({ marker: 'child' }));

      const loaded = await loadConfigFile({ name: NAME, cwd: child });
      assert.equal(loaded?.path, jsonPath);
      assert.deepEqual(loaded?.config, { marker: 'child' });
    });

    it('above the start directory outside any repository is never read', async () => {
      // No .git marker in the fixture. Whether a stray .git exists above the
      // tmpdir depends on the host, so compute the expected outcome with an
      // independent existence walk instead of assuming a clean host.
      const outside = await mkdtemp(join(tmpdir(), 'config-file-no-repo-'));
      try {
        const pkgPath = join(outside, 'package.json');
        await writeFile(pkgPath, '{ not json');
        const child = join(outside, 'child');
        await mkdir(child);

        if (await hasGitAbove(outside)) {
          // Host .git above the fixture: the parent directories count, so the
          // broken package.json is really searched and fails.
          await rejectsWithMessageStart({ name: NAME, cwd: child }, `Cannot read ${pkgPath}: `);
        } else {
          // Clean host: no repository, so parents are never searched at all.
          assert.equal(await loadConfigFile({ name: NAME, cwd: child }), null);
        }
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });

  it('skips a directory named package.json or like a config file', async () => {
    const parentPath = join(dir, `${NAME}.config.json`);
    await writeFile(parentPath, JSON.stringify({ marker: 'parent' }));
    const child = join(dir, 'child');
    await mkdir(join(child, 'package.json'), { recursive: true });
    await mkdir(join(child, `${NAME}.config.js`));

    const loaded = await loadConfigFile({ name: NAME, cwd: child });
    assert.equal(loaded?.path, parentPath);
    assert.deepEqual(loaded?.config, { marker: 'parent' });
  });

  describe('JSON reading', () => {
    it('accepts one leading byte order mark in a .json config', async () => {
      const jsonPath = join(dir, `${NAME}.config.json`);
      await writeFile(jsonPath, '\uFEFF{"marker":"bom"}');
      const loaded = await loadConfigFile({ name: NAME, cwd: dir });
      assert.equal(loaded?.path, jsonPath);
      assert.deepEqual(loaded?.config, { marker: 'bom' });
    });

    it('accepts one leading byte order mark in package.json', async () => {
      const pkgPath = join(dir, 'package.json');
      await writeFile(pkgPath, `\uFEFF${JSON.stringify({ [NAME]: { marker: 'bom-pkg' } })}`);

      const loaded = await loadConfigFile({ name: NAME, cwd: dir });
      assert.equal(loaded?.path, pkgPath);
      assert.deepEqual(loaded?.config, { marker: 'bom-pkg' });
    });

    it('a broken .json config fails with Failed to load config file', async () => {
      const jsonPath = join(dir, `${NAME}.config.json`);
      await writeFile(jsonPath, '{ not json');

      await rejectsWithMessageStart(
        { name: NAME, cwd: dir },
        `Failed to load config file "${jsonPath}": `,
      );
    });
  });

  describe('an explicit path', () => {
    it('is resolved against cwd', async () => {
      const sub = join(dir, 'sub');
      await mkdir(sub);
      await writeFile(join(sub, 'conf.json'), JSON.stringify({ marker: 'explicit' }));

      const loaded = await loadConfigFile({ name: NAME, cwd: dir, path: 'sub/conf.json' });
      assert.equal(loaded?.path, resolve(dir, 'sub/conf.json'));
      assert.deepEqual(loaded?.config, { marker: 'explicit' });
    });

    it('package.json means its field', async () => {
      const pkgPath = join(dir, 'package.json');
      await writeFile(pkgPath, JSON.stringify({ [NAME]: { marker: 'pkg' } }));

      const loaded = await loadConfigFile({ name: NAME, cwd: dir, path: 'package.json' });
      assert.equal(loaded?.path, pkgPath);
      assert.deepEqual(loaded?.config, { marker: 'pkg' });
    });

    it('package.json without the field gives the exact message', async () => {
      const pkgPath = join(dir, 'package.json');
      await writeFile(pkgPath, '{}');

      await assert.rejects(
        () => loadConfigFile({ name: NAME, cwd: dir, path: 'package.json' }),
        (err: Error) => {
          assert.equal(
            err.message,
            `Failed to load config file "${pkgPath}": no "${NAME}" field`,
          );
          return true;
        },
      );
    });

    it('package.json holding broken JSON fails with Failed to load config file', async () => {
      const pkgPath = join(dir, 'package.json');
      await writeFile(pkgPath, '{ not json');

      await rejectsWithMessageStart(
        { name: NAME, cwd: dir, path: 'package.json' },
        `Failed to load config file "${pkgPath}": `,
      );
    });

    it('a JSON file with another name is parsed whole', async () => {
      const otherPath = join(dir, 'other.json');
      await writeFile(otherPath, JSON.stringify({ marker: 'other' }));

      const loaded = await loadConfigFile({ name: NAME, cwd: dir, path: 'other.json' });
      assert.equal(loaded?.path, otherPath);
      assert.deepEqual(loaded?.config, { marker: 'other' });
    });

    it('an .mjs module is imported', async () => {
      const mjsPath = join(dir, 'conf.mjs');
      await writeFile(mjsPath, `export default { marker: 'mjs' };\n`);

      const loaded = await loadConfigFile({ name: NAME, cwd: dir, path: 'conf.mjs' });
      assert.equal(loaded?.path, mjsPath);
      assert.deepEqual(loaded?.config, { marker: 'mjs' });
    });

    it('a missing file gives Config file not found', async () => {
      const missing = resolve(dir, 'nope.json');
      await assert.rejects(
        () => loadConfigFile({ name: NAME, cwd: dir, path: 'nope.json' }),
        (err: Error) => {
          assert.equal(err.message, `Config file not found: ${missing}`);
          return true;
        },
      );
    });
  });

  describe('a .js config in a CommonJS package', () => {
    it('module.exports loads', async () => {
      const sub = join(dir, 'cjs');
      await mkdir(sub);
      await writeFile(join(sub, 'package.json'), JSON.stringify({ type: 'commonjs' }));
      const jsPath = join(sub, `${NAME}.config.js`);
      await writeFile(jsPath, `module.exports = { marker: 'cjs-js' };\n`);

      const loaded = await loadConfigFile({ name: NAME, cwd: sub });
      assert.equal(loaded?.path, jsPath);
      assert.deepEqual(loaded?.config, { marker: 'cjs-js' });
    });

    it('export default fails to load', async () => {
      const sub = join(dir, 'cjs-esm');
      await mkdir(sub);
      await writeFile(join(sub, 'package.json'), JSON.stringify({ type: 'commonjs' }));
      const jsPath = join(sub, `${NAME}.config.js`);
      await writeFile(jsPath, `export default { marker: 'nope' };\n`);

      await rejectsWithMessageStart(
        { name: NAME, cwd: sub },
        `Failed to load config file "${jsPath}": `,
      );
    });
  });

  it('a module without a default export loads config undefined with the path set', async () => {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    const tsPath = join(dir, `${NAME}.config.ts`);
    await writeFile(tsPath, 'export const foo = 42;\n');

    const loaded = await loadConfigFile({ name: NAME, cwd: dir });
    assert.equal(loaded?.path, tsPath);
    assert.equal(loaded?.config, undefined);
  });

  describe('usesEsModuleSyntax', () => {
    for (const [name, packageJson, expected] of [
      ['a module package', { type: 'module' }, true],
      ['a CommonJS package', { type: 'commonjs' }, false],
      ['no type field', {}, false],
    ] as const) {
      it(`is ${expected} for ${name}`, async () => {
        const sub = join(dir, 'pkg');
        await mkdir(sub);
        await writeFile(join(sub, 'package.json'), JSON.stringify(packageJson));
        assert.equal(await usesEsModuleSyntax(sub), expected);
      });
    }
  });
});
