import { strict as assert } from 'node:assert';
import { access, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createConfigFile } from '../../src/init.ts';
import { loadConfig } from '../../src/config/loader.ts';

const CONFIG_FILE = 'commit-sentinel.config.ts';

/**
 * The exact content `init` writes, mirrored here to pin it byte-for-byte.
 * `form` selects the last statement: `export default {` or `module.exports = {`.
 */
function expectedContent(preset: string, form: 'module' | 'commonjs'): string {
  const statement = form === 'module' ? 'export default {' : 'module.exports = {';
  return `import type { UserConfig } from '@silverwalls-labs/commit-sentinel';

// Presets: strict, conventional, angular, hardened
// Rules: https://github.com/silverwalls-labs/commit-sentinel/blob/main/docs/rules.md
${statement}
  extends: '${preset}',
  rules: {
    // 'subject-max-length': ['warn', { max: 72 }],
  },
} satisfies UserConfig;
`;
}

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
 * Whether any directory at or above `startDir` contains an entry named
 * `name`. Independent oracle for fixtures under the host's tmpdir: what lies
 * above them depends on the machine.
 */
async function hasAbove(startDir: string, name: string): Promise<boolean> {
  for (let dir = startDir; ; ) {
    if (await entryExists(join(dir, name))) return true;
    const parent = dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

describe('createConfigFile', () => {
  let root: string;
  let cwd: string;
  let previousCwd: string;

  beforeEach(async () => {
    previousCwd = process.cwd();
    root = await mkdtemp(join(tmpdir(), 'commit-sentinel-init-'));
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(root, { recursive: true, force: true });
  });

  /**
   * Pin the fixture against the host: an own `package.json` (when given)
   * decides the written form, an own `.git` stops the config walk at `dir`.
   * Then work from `dir` and remember the resolved cwd — the mkdtemp value
   * may be a symlink (e.g. on macOS), so expectations derive from cwd.
   */
  async function enter(dir: string, packageJson?: string): Promise<void> {
    if (packageJson !== undefined) {
      await writeFile(join(dir, 'package.json'), packageJson);
    }
    await mkdir(join(dir, '.git'), { recursive: true });
    process.chdir(dir);
    cwd = process.cwd();
  }

  /** The written config must resolve to the same rules as the preset fallback. */
  async function assertLoadsAsFallback(preset: string): Promise<void> {
    const fromFile = await loadConfig(cwd);
    assert.equal(fromFile.configPath, join(cwd, CONFIG_FILE));
    // An empty directory with its own .git: the walk stops there, no config
    // applies, and the fallback preset decides.
    const empty = join(root, 'empty');
    await mkdir(join(empty, '.git'), { recursive: true });
    const fromFallback = await loadConfig(empty, undefined, preset);
    assert.deepEqual(fromFile.rules, fromFallback.rules);
  }

  describe('package.json with "type": "module"', () => {
    beforeEach(async () => {
      await enter(root, JSON.stringify({ type: 'module' }));
    });

    for (const preset of ['strict', 'conventional', 'angular', 'hardened']) {
      it(`writes the export default form for the ${preset} preset and loads it`, async () => {
        const path = await createConfigFile(cwd, preset);
        assert.equal(path, join(cwd, CONFIG_FILE));
        assert.equal(await readFile(path, 'utf8'), expectedContent(preset, 'module'));
        await assertLoadsAsFallback(preset);
      });
    }
  });

  describe('package.json with "type": "commonjs"', () => {
    beforeEach(async () => {
      await enter(root, JSON.stringify({ type: 'commonjs' }));
    });

    it('writes the module.exports form and loads it', async () => {
      const path = await createConfigFile(cwd);
      assert.equal(path, join(cwd, CONFIG_FILE));
      assert.equal(await readFile(path, 'utf8'), expectedContent('strict', 'commonjs'));
      await assertLoadsAsFallback('strict');
    });
  });

  describe('package.json without a type', () => {
    beforeEach(async () => {
      await enter(root, '{}');
    });

    it('writes the module.exports form and loads it', async () => {
      const path = await createConfigFile(cwd);
      assert.equal(await readFile(path, 'utf8'), expectedContent('strict', 'commonjs'));
      await assertLoadsAsFallback('strict');
    });
  });

  describe('no package.json', () => {
    beforeEach(async () => {
      await enter(root);
    });

    it('writes the export default form and loads it', async (t) => {
      if (await hasAbove(root, 'package.json')) {
        t.skip('host has a package.json above tmpdir; the written form would depend on it');
        return;
      }
      const path = await createConfigFile(cwd);
      assert.equal(await readFile(path, 'utf8'), expectedContent('strict', 'module'));
      await assertLoadsAsFallback('strict');
    });
  });

  describe('package.json only in a parent directory', () => {
    beforeEach(async () => {
      // The parent's "commonjs" type must decide the form written in the child.
      await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'commonjs' }));
      await enter(join(root, 'child'));
    });

    it('writes the module.exports form in the child and loads it', async () => {
      const path = await createConfigFile(cwd);
      assert.equal(path, join(cwd, CONFIG_FILE));
      assert.equal(await readFile(path, 'utf8'), expectedContent('strict', 'commonjs'));
      await assertLoadsAsFallback('strict');
    });
  });

  describe('a config file that already applies', () => {
    describe('in the same directory', () => {
      let content: string;

      beforeEach(async () => {
        await enter(root, JSON.stringify({ type: 'module' }));
        content = `export default { extends: 'conventional' };\n`;
        await writeFile(join(cwd, CONFIG_FILE), content);
      });

      it('refuses, leaving the existing file byte-identical', async () => {
        const existing = join(cwd, CONFIG_FILE);
        await assert.rejects(
          () => createConfigFile(cwd),
          (err: Error) => {
            assert.equal(err.message, `A config file already applies here: ${existing}`);
            return true;
          },
        );
        assert.equal(await readFile(existing, 'utf8'), content);
      });
    });

    describe('in a parent inside a git repository', () => {
      let content: string;

      beforeEach(async () => {
        // Repo root is `root` (config + .git); the working directory is root/child.
        content = `export default { extends: 'conventional' };\n`;
        await writeFile(join(root, CONFIG_FILE), content);
        await mkdir(join(root, '.git'));
        const child = join(root, 'child');
        await mkdir(child);
        await writeFile(join(child, 'package.json'), JSON.stringify({ type: 'module' }));
        process.chdir(child);
        cwd = process.cwd();
      });

      it('refuses, leaving the parent config byte-identical and the child clean', async () => {
        await assert.rejects(
          () => createConfigFile(cwd),
          (err: Error) => {
            // The walked path derives from the resolved cwd, not the mkdtemp value.
            assert.equal(
              err.message,
              `A config file already applies here: ${join(dirname(cwd), CONFIG_FILE)}`,
            );
            return true;
          },
        );
        assert.equal(await entryExists(join(cwd, CONFIG_FILE)), false);
        assert.equal(await readFile(join(root, CONFIG_FILE), 'utf8'), content);
      });
    });

    describe('in a parent directory with no git repository', () => {
      let parentContent: string;

      beforeEach(async () => {
        // No .git anywhere from the child up: the ancestor config is ignored.
        parentContent = `export default { extends: 'conventional' };\n`;
        await writeFile(join(root, CONFIG_FILE), parentContent);
        const child = join(root, 'child');
        await mkdir(child);
        await writeFile(join(child, 'package.json'), JSON.stringify({ type: 'module' }));
        process.chdir(child);
        cwd = process.cwd();
      });

      it('allows writing', async (t) => {
        if (await hasAbove(root, '.git')) {
          t.skip('host has a .git above tmpdir; the ancestor config would apply');
          return;
        }
        const path = await createConfigFile(cwd);
        assert.equal(path, join(cwd, CONFIG_FILE));
        assert.equal(await readFile(path, 'utf8'), expectedContent('strict', 'module'));
        assert.equal(await readFile(join(root, CONFIG_FILE), 'utf8'), parentContent);
      });
    });
  });

  describe('a config in another format that already applies', () => {
    it('refuses a .js config, naming it and writing nothing', async () => {
      await enter(root, JSON.stringify({ type: 'module' }));
      const existing = join(cwd, 'commit-sentinel.config.js');
      await writeFile(existing, `export default { extends: 'conventional' };\n`);

      await assert.rejects(
        () => createConfigFile(cwd),
        (err: Error) => {
          assert.equal(err.message, `A config file already applies here: ${existing}`);
          return true;
        },
      );
      assert.equal(await entryExists(join(cwd, CONFIG_FILE)), false);
      assert.equal(await readFile(existing, 'utf8'), `export default { extends: 'conventional' };\n`);
    });

    it('refuses a package.json field, naming the file and writing nothing', async () => {
      await enter(
        root,
        JSON.stringify({ type: 'module', 'commit-sentinel': { extends: 'conventional' } }),
      );
      const pkgPath = join(cwd, 'package.json');

      await assert.rejects(
        () => createConfigFile(cwd),
        (err: Error) => {
          assert.equal(err.message, `A config file already applies here: ${pkgPath}`);
          return true;
        },
      );
      assert.equal(await entryExists(join(cwd, CONFIG_FILE)), false);
    });
  });

  describe('a broken package.json in a parent inside the repository', () => {
    beforeEach(async () => {
      // Repo root is `root` (broken package.json + .git); the working
      // directory is root/child, whose own package.json is valid — the config
      // search still reads the parent's broken one.
      await writeFile(join(root, 'package.json'), '{ not json');
      await mkdir(join(root, '.git'));
      const child = join(root, 'child');
      await mkdir(child);
      await writeFile(join(child, 'package.json'), JSON.stringify({ type: 'module' }));
      process.chdir(child);
      cwd = process.cwd();
    });

    it('fails with Cannot read and writes nothing', async () => {
      // The walked path derives from the resolved cwd, not the mkdtemp value.
      const pkgPath = join(dirname(cwd), 'package.json');
      await assert.rejects(
        () => createConfigFile(cwd),
        (err: Error) => {
          assert.ok(err.message.startsWith(`Cannot read ${pkgPath}: `), err.message);
          return true;
        },
      );
      assert.equal(await entryExists(join(cwd, CONFIG_FILE)), false);
    });
  });

  describe('an entry already at the config path', () => {
    beforeEach(async () => {
      await enter(root, JSON.stringify({ type: 'module' }));
    });

    it('refuses a directory named commit-sentinel.config.ts', async () => {
      await mkdir(join(cwd, CONFIG_FILE));

      await assert.rejects(
        () => createConfigFile(cwd),
        (err: Error) => {
          assert.equal(
            err.message,
            `Cannot create ${join(cwd, CONFIG_FILE)}: something with that name already exists.`,
          );
          return true;
        },
      );
    });

    it('refuses a dangling symlink named commit-sentinel.config.ts without writing through it', async () => {
      const target = join(cwd, 'nonexistent-target');
      await symlink(target, join(cwd, CONFIG_FILE));

      await assert.rejects(
        () => createConfigFile(cwd),
        (err: Error) => {
          assert.equal(
            err.message,
            `Cannot create ${join(cwd, CONFIG_FILE)}: something with that name already exists.`,
          );
          return true;
        },
      );
      // Nothing was written through the link: it is still a dangling symlink.
      assert.equal((await lstat(join(cwd, CONFIG_FILE))).isSymbolicLink(), true);
      assert.equal(await entryExists(target), false);
    });
  });

  describe('unusual package.json contents', () => {
    // Node rejects every config below these with "Invalid package config",
    // so init must fail there too and write nothing.
    for (const [name, content] of [
      ['null', 'null'],
      ['a number', '42'],
      ['an array', '[]'],
      ['a numeric type', '{"type":1}'],
      ['a null type', '{"type":null}'],
    ] as const) {
      describe(`package.json holding ${name}`, () => {
        beforeEach(async () => {
          await enter(root, content);
        });

        it('is rejected and nothing is written', async () => {
          await assert.rejects(
            () => createConfigFile(cwd),
            (err: Error) => {
              assert.equal(
                err.message,
                `Cannot read ${join(cwd, 'package.json')}: expected an object with an optional string "type"`,
              );
              return true;
            },
          );
          assert.equal(await entryExists(join(cwd, CONFIG_FILE)), false);
        });
      });
    }

    for (const [type, form, statement] of [
      ['module', 'module', 'export default'],
      ['commonjs', 'commonjs', 'module.exports'],
    ] as const) {
      describe(`a byte order mark with "type": "${type}"`, () => {
        beforeEach(async () => {
          // Node's own package.json reader accepts one leading BOM.
          await enter(root, `\uFEFF${JSON.stringify({ type })}`);
        });

        it(`writes the ${statement} form and loads it`, async () => {
          const path = await createConfigFile(cwd);
          assert.equal(await readFile(path, 'utf8'), expectedContent('strict', form));
          await assertLoadsAsFallback('strict');
        });
      });
    }

    describe('package.json with "type": "Module"', () => {
      beforeEach(async () => {
        await enter(root, '{"type":"Module"}');
      });

      it('counts as not a module and writes the module.exports form', async () => {
        const path = await createConfigFile(cwd);
        assert.equal(await readFile(path, 'utf8'), expectedContent('strict', 'commonjs'));
      });
    });

    describe('a directory named package.json', () => {
      beforeEach(async () => {
        // The directory is skipped; the parent's file decides the form.
        await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
        const child = join(root, 'child');
        await mkdir(join(child, 'package.json'), { recursive: true });
        await mkdir(join(child, '.git'));
        process.chdir(child);
        cwd = process.cwd();
      });

      it('is skipped and the parent file decides', async () => {
        const path = await createConfigFile(cwd);
        assert.equal(await readFile(path, 'utf8'), expectedContent('strict', 'module'));
      });
    });
  });

  describe('errors', () => {
    describe('with a valid fixture', () => {
      beforeEach(async () => {
        await enter(root, JSON.stringify({ type: 'module' }));
      });

      it('rejects an unknown preset and writes nothing', async () => {
        await assert.rejects(
          () => createConfigFile(cwd, 'bogus'),
          (err: Error) => {
            assert.equal(
              err.message,
              'Unknown preset "bogus". Available presets: strict, conventional, angular, hardened.',
            );
            return true;
          },
        );
        assert.equal(await entryExists(join(cwd, CONFIG_FILE)), false);
      });

      it('passes through ENOENT for a directory that does not exist', async () => {
        const missing = join(cwd, 'nope');
        await assert.rejects(
          () => createConfigFile(missing),
          (err: NodeJS.ErrnoException) => {
            assert.equal(err.code, 'ENOENT');
            return true;
          },
        );
        assert.equal(await entryExists(missing), false);
      });
    });

    describe('with an invalid package.json', () => {
      beforeEach(async () => {
        await enter(root, '{ not json');
      });

      it('rejects naming the package.json and writes nothing', async () => {
        await assert.rejects(
          () => createConfigFile(cwd),
          (err: Error) => {
            assert.ok(
              err.message.startsWith(`Cannot read ${join(cwd, 'package.json')}: `),
              err.message,
            );
            return true;
          },
        );
        assert.equal(await entryExists(join(cwd, CONFIG_FILE)), false);
      });
    });
  });
});
