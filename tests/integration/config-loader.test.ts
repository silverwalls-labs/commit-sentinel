import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../src/config/loader.ts';
import { defaultIgnores, hardenedIgnores } from '../../src/ignores.ts';
import { validate } from '../../src/runner.ts';
import { INDEX_URL } from '../helpers/index-url.ts';
import { hasAbove, useTempDir } from '../helpers/temp-dir.ts';

/** A minimal plugin rule as inline config-file source. */
function pluginSource(name: string, defaultSeverity = 'error'): string {
  return `{
    meta: {
      name: '${name}',
      description: 'Subject must not contain ${name}',
      category: 'content',
      requiresGit: false,
      defaultSeverity: '${defaultSeverity}',
    },
    validate({ commit }) {
      if (commit.subject?.includes('${name}')) {
        return [{ message: 'Found forbidden token "${name}".' }];
      }
      return [];
    },
  }`;
}

describe('loadConfig', () => {
  let dir: string;

  useTempDir('commit-sentinel-config-', async (path) => {
    dir = path;
    // Pin the walk boundary so tests never escape the fixture into the host filesystem.
    await mkdir(join(dir, '.git'));
  });

  it('falls back to strict preset when no config file', async () => {
    const config = await loadConfig(dir);
    assert.ok(config.rules['format']);
    assert.ok(config.rules['type-enum']);
    assert.equal(config.rules['type-enum']!.severity, 'error');
    assert.equal(config.rules['subject-case'], undefined);
    assert.equal(config.configPath, undefined);
  });

  it('loads config file from directory', async () => {
    const configContent = `
      export default {
        extends: 'conventional',
        rules: {
          'subject-max-length': ['warn', { max: 50 }],
        },
      };
    `;
    await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

    const config = await loadConfig(dir);
    assert.ok(config.rules['subject-max-length']);
    assert.equal(config.rules['subject-max-length']!.severity, 'warn');
    assert.deepEqual(config.rules['subject-max-length']!.options, { max: 50 });
  });

  it('merges user rules on top of preset', async () => {
    const configContent = `
      export default {
        extends: 'strict',
        rules: {
          'type-enum': ['error', { allowed: ['feat', 'fix'] }],
        },
      };
    `;
    await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

    const config = await loadConfig(dir);
    const typeEnum = config.rules['type-enum']!;
    assert.equal(typeEnum.severity, 'error');
    assert.deepEqual(typeEnum.options, { allowed: ['feat', 'fix'] });
  });

  it('defaults options to {} for a tuple without options', async () => {
    const configContent = `
      export default {
        extends: 'strict',
        rules: {
          'header-max-length': ['error'],
        },
      };
    `;
    await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

    const config = await loadConfig(dir);
    assert.equal(config.rules['header-max-length']!.severity, 'error');
    assert.deepEqual(config.rules['header-max-length']!.options, {});
  });

  it('removes rules set to off', async () => {
    const configContent = `
      export default {
        extends: 'strict',
        rules: {
          'format': 'off',
        },
      };
    `;
    await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

    const config = await loadConfig(dir);
    assert.equal(config.rules['format'], undefined);
  });

  it('throws for unknown preset', async () => {
    const configContent = `
      export default {
        extends: 'nonexistent',
      };
    `;
    await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

    await assert.rejects(
      () => loadConfig(dir),
      /Unknown preset "nonexistent"/,
    );
  });

  it('throws when explicit config path does not exist', async () => {
    await assert.rejects(
      () => loadConfig(dir, 'missing.config.ts'),
      /Config file not found/,
    );
  });

  it('throws when config file has syntax error', async () => {
    await writeFile(
      join(dir, 'commit-sentinel.config.ts'),
      'export default {{{ invalid syntax',
    );
    await assert.rejects(
      () => loadConfig(dir),
      /Failed to load config file/,
    );
  });

  it('falls back to strict when config file has no default export', async () => {
    await writeFile(
      join(dir, 'commit-sentinel.config.ts'),
      'export const foo = 42;',
    );
    const config = await loadConfig(dir);
    // No default export → null → falls back to strict
    assert.ok(config.rules['format']);
    assert.ok(config.rules['type-enum']);
  });

  describe('fallback preset', () => {
    const unknownPresetError =
      'Unknown preset "bogus". Available presets: strict, conventional, angular, hardened.';

    it('uses the fallback when no config file applies', async () => {
      const config = await loadConfig(dir, undefined, 'conventional');
      assert.equal(validate('docs: add guide', config).valid, true);
      assert.equal(config.configPath, undefined);
    });

    it('lets a config file win over the fallback and records its path', async () => {
      const configPath = join(dir, 'commit-sentinel.config.ts');
      await writeFile(configPath, `export default { extends: 'strict' };`);

      const config = await loadConfig(dir, undefined, 'conventional');
      assert.equal(validate('docs: add guide', config).valid, false);
      assert.equal(config.configPath, configPath);
    });

    it('starts a config without extends from strict, not the fallback', async () => {
      await writeFile(
        join(dir, 'commit-sentinel.config.ts'),
        `export default { rules: { format: 'off' } };`,
      );

      const config = await loadConfig(dir, undefined, 'hardened');
      assert.equal(config.rules['format'], undefined);
      assert.equal(config.rules['scope-required'], undefined);
      assert.deepEqual(config.rules['type-enum']!.options, {
        allowed: ['feat', 'fix', 'chore', 'revert'],
      });
    });

    it('uses the fallback without a configPath when the config has no default export', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.ts'), 'export const foo = 42;');

      const config = await loadConfig(dir, undefined, 'conventional');
      assert.equal(validate('docs: add guide', config).valid, true);
      assert.equal(config.configPath, undefined);
    });

    it('throws for an unknown fallback without a config file', async () => {
      await assert.rejects(
        () => loadConfig(dir, undefined, 'bogus'),
        (err: Error) => {
          assert.equal(err.message, unknownPresetError);
          return true;
        },
      );
    });

    it('throws for an unknown fallback before importing a config file', async () => {
      await writeFile(
        join(dir, 'commit-sentinel.config.ts'),
        `throw new Error('config must not be imported'); export default {};`,
      );

      await assert.rejects(
        () => loadConfig(dir, undefined, 'bogus'),
        (err: Error) => {
          assert.equal(err.message, unknownPresetError);
          return true;
        },
      );
    });
  });

  describe('plugins', () => {
    it('auto-enables a plugin rule at its default severity', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          plugins: [${pluginSource('no-wip', 'warn')}],
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

      const config = await loadConfig(dir);
      assert.ok(config.rules['no-wip']);
      assert.equal(config.rules['no-wip']!.severity, 'warn');
      assert.ok(config.ruleRegistry!.has('no-wip'));
      // Builtins remain in the registry untouched
      assert.ok(config.ruleRegistry!.has('format'));
    });

    it('runs a defineRule() plugin end-to-end through validate()', async () => {
      const configContent = `
        import { defineRule } from '${INDEX_URL}';

        const noWipRule = defineRule({
          meta: {
            name: 'no-wip',
            description: 'Subject must not start with WIP',
            category: 'content',
            requiresGit: false,
            defaultSeverity: 'error',
          },
          validate({ commit }) {
            if (commit.subject?.toUpperCase().startsWith('WIP')) {
              return [{ message: 'WIP commits are not allowed.' }];
            }
            return [];
          },
        });

        export default {
          extends: 'strict',
          plugins: [noWipRule],
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

      const config = await loadConfig(dir);
      const failing = validate('feat: WIP do not merge', config);
      assert.equal(failing.valid, false);
      assert.ok(failing.results.some((r) => r.ruleName === 'no-wip'));

      const passing = validate('feat: add login', config);
      assert.equal(passing.valid, true);
    });

    it('lets a rules entry override plugin severity and options', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          plugins: [${pluginSource('no-wip')}],
          rules: {
            'no-wip': ['warn', { strict: true }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

      const config = await loadConfig(dir);
      assert.equal(config.rules['no-wip']!.severity, 'warn');
      assert.deepEqual(config.rules['no-wip']!.options, { strict: true });
    });

    it('lets a rules entry turn a plugin off', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          plugins: [${pluginSource('no-wip')}],
          rules: {
            'no-wip': 'off',
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

      const config = await loadConfig(dir);
      assert.equal(config.rules['no-wip'], undefined);
    });

    it('throws when a plugin name collides with a builtin rule', async () => {
      const configContent = `
        export default {
          plugins: [${pluginSource('type-enum')}],
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

      await assert.rejects(
        () => loadConfig(dir),
        /Plugin rule "type-enum" conflicts with a built-in rule/,
      );
    });

    it('throws on duplicate plugin names', async () => {
      const configContent = `
        export default {
          plugins: [${pluginSource('no-wip')}, ${pluginSource('no-wip')}],
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

      await assert.rejects(
        () => loadConfig(dir),
        /Duplicate plugin rule "no-wip"/,
      );
    });

    it('throws for unknown rule names in rules', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'no-such-rule': 'error',
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

      await assert.rejects(
        () => loadConfig(dir),
        /Unknown rule "no-such-rule" in config/,
      );
    });

    it('resolves a rules entry that targets a plugin rule', async () => {
      // The unknown-rule check must accept plugin names, not just builtins
      const configContent = `
        export default {
          plugins: [${pluginSource('no-wip')}],
          rules: {
            'no-wip': 'error',
            'format': 'warn',
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);

      const config = await loadConfig(dir);
      assert.equal(config.rules['no-wip']!.severity, 'error');
      assert.equal(config.rules['format']!.severity, 'warn');
    });

    it('throws for malformed plugin entries', async () => {
      const invalidPlugins = [
        'null',
        '42',
        '{}',
        "{ meta: { name: 42 }, validate() { return []; } }",
        "{ meta: { name: 'no-validate' } }",
        "{ meta: { name: 'bad-validate-options' }, validate() { return []; }, validateOptions: 'typo' }",
        "{ meta: { name: 'bad-check-range' }, validate() { return []; }, checkRange: 'typo' }",
      ];

      for (const [index, plugin] of invalidPlugins.entries()) {
        const fileName = `invalid-${index}.config.ts`;
        await writeFile(
          join(dir, fileName),
          `export default { plugins: [${plugin}] };`,
        );
        await assert.rejects(
          () => loadConfig(dir, fileName),
          /Invalid entry in "plugins"/,
          `plugin entry: ${plugin}`,
        );
      }
    });

    it('exposes the builtin registry when config has no plugins', async () => {
      const config = await loadConfig(dir);
      assert.ok(config.ruleRegistry);
      assert.ok(config.ruleRegistry.has('format'));
      assert.equal(config.ruleRegistry.has('no-wip'), false);
    });
  });

  describe('rule option validation', () => {
    it('throws for invalid rule options at load time', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': ['warn', { max: -5 }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid options for rule "header-max-length"/,
      );
    });

    it('throws for invalid max-commits option', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'max-commits': ['error', { max: 0 }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid options for rule "max-commits"/,
      );
    });

    it('throws for invalid subject-case option', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'subject-case': ['warn', { case: 'lowr' }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid options for rule "subject-case"/,
      );
    });

    it('throws for non-array type-enum allowed', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'type-enum': ['error', { allowed: 'feat' }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid options for rule "type-enum"/,
      );
    });

    it('throws for empty type-enum allowed list', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'type-enum': ['error', { allowed: [] }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        (err: Error) => {
          assert.match(err.message, /Invalid options for rule "type-enum"/);
          assert.match(err.message, /"allowed" must not be empty/);
          return true;
        },
      );
    });

    it('throws for empty scope-enum allowed list', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'scope-enum': ['error', { allowed: [] }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        (err: Error) => {
          assert.match(err.message, /Invalid options for rule "scope-enum"/);
          assert.match(err.message, /"allowed" must not be empty/);
          return true;
        },
      );
    });

    it('throws for an invalid message-pattern pattern', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'message-pattern': ['error', { pattern: '(' }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        (err: Error) => {
          assert.equal(
            err.message,
            'Invalid options for rule "message-pattern": Invalid message-pattern pattern: "(".',
          );
          return true;
        },
      );
    });

    it('accepts valid rule options without error', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': ['warn', { max: 72 }],
            'subject-case': ['warn', { case: 'lower' }],
            'type-enum': ['error', { allowed: ['feat', 'fix'] }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      const config = await loadConfig(dir);
      assert.ok(config.rules['header-max-length']);
      assert.ok(config.rules['subject-case']);
      assert.ok(config.rules['type-enum']);
    });

    it('does not validate options for disabled rules', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': 'off',
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      const config = await loadConfig(dir);
      assert.equal(config.rules['header-max-length'], undefined);
    });

    it('validates plugin rule options via validateOptions', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          plugins: [{
            meta: {
              name: 'custom-validated',
              description: 'A plugin with option validation',
              category: 'content',
              requiresGit: false,
              defaultSeverity: 'warn',
            },
            validateOptions(options) {
              if (options.foo !== 'bar') {
                return [{ message: '"foo" must be "bar".' }];
              }
              return [];
            },
            validate() { return []; },
          }],
          rules: {
            'custom-validated': ['warn', { foo: 'baz' }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid options for rule "custom-validated"/,
      );
    });

    it('throws on the first invalid rule (fail-fast)', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': ['warn', { max: -5 }],
            'subject-case': ['warn', { case: 'lowr' }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid options for rule/,
      );
    });

    it('all built-in presets pass option validation', async () => {
      for (const preset of ['strict', 'conventional', 'angular', 'hardened']) {
        // Use a distinct directory per preset to avoid ESM module cache reuse
        const presetDir = join(dir, preset);
        await mkdir(presetDir);
        const configContent = `export default { extends: '${preset}' };`;
        await writeFile(join(presetDir, 'commit-sentinel.config.ts'), configContent);
        const config = await loadConfig(presetDir);
        assert.ok(config.rules, `preset "${preset}" should resolve without error`);
        // Verify each preset returns its expected rule count
        const ruleCount = Object.keys(config.rules).length;
        assert.ok(ruleCount > 0, `preset "${preset}" should have active rules`);
      }
    });

    it('includes the rule name in the error message', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'body-max-line-length': ['warn', { max: 'banana' }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        (err: Error) => {
          assert.match(err.message, /Invalid options for rule "body-max-line-length"/);
          assert.match(err.message, /positive integer/);
          return true;
        },
      );
    });

    it('passes when plugin validateOptions returns empty', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          plugins: [{
            meta: {
              name: 'custom-validated',
              description: 'A plugin with option validation',
              category: 'content',
              requiresGit: false,
              defaultSeverity: 'warn',
            },
            validateOptions(options) {
              return [];
            },
            validate() { return []; },
          }],
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      const config = await loadConfig(dir);
      assert.ok(config.rules['custom-validated']);
    });
  });

  describe('ignores resolution', () => {
    it('resolves the default ignores when no config file exists', async () => {
      const config = await loadConfig(dir);
      assert.deepEqual(config.ignores, defaultIgnores);
    });

    it('resolves the default ignores when the config does not mention them', async () => {
      await writeFile(
        join(dir, 'commit-sentinel.config.ts'),
        `export default { extends: 'conventional' };`,
      );
      const config = await loadConfig(dir);
      assert.deepEqual(config.ignores, defaultIgnores);
    });

    it('resolves only real merges when the config extends hardened', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.json'), '{ "extends": "hardened" }');
      const config = await loadConfig(dir);
      assert.deepEqual(config.ignores, hardenedIgnores);
    });

    it('resolves only real merges when hardened is the fallback preset', async () => {
      const config = await loadConfig(dir, undefined, 'hardened');
      assert.deepEqual(config.ignores, hardenedIgnores);
    });

    it('takes the ignores from the config file, not from the fallback preset', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.json'), '{ "extends": "strict" }');
      const config = await loadConfig(dir, undefined, 'hardened');
      assert.deepEqual(config.ignores, defaultIgnores);
    });

    it('restores all the defaults on hardened for defaultIgnores: true', async () => {
      await writeFile(
        join(dir, 'commit-sentinel.config.json'),
        '{ "extends": "hardened", "defaultIgnores": true }',
      );
      const config = await loadConfig(dir);
      assert.deepEqual(config.ignores, defaultIgnores);
    });

    it('resolves an empty list for defaultIgnores: false', async () => {
      await writeFile(
        join(dir, 'commit-sentinel.config.ts'),
        `export default { defaultIgnores: false };`,
      );
      const config = await loadConfig(dir);
      assert.deepEqual(config.ignores, []);
    });

    it('appends custom predicates after the defaults', async () => {
      const configContent = `
        export default {
          ignores: [function noWip(message) { return message.startsWith('WIP'); }],
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      const config = await loadConfig(dir);
      assert.equal(config.ignores!.length, defaultIgnores.length + 1);
      assert.equal(config.ignores![0]!.name, defaultIgnores[0]!.name);
      assert.equal(config.ignores!.at(-1)!.name, 'noWip');
    });

    it('runs a custom ignore end-to-end through validate()', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          defaultIgnores: false,
          ignores: [function wip(message) { return message.startsWith('WIP'); }],
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      const config = await loadConfig(dir);

      const ignored = validate('WIP stuff', config);
      assert.equal(ignored.ignored, true);
      assert.equal(ignored.ignoredBy, 'wip');

      // Defaults are off: a git revert message is validated (and fails format).
      const revert = validate('Revert "feat: add login"', config);
      assert.equal(revert.valid, false);
      assert.ok(!('ignored' in revert));
    });

    it('throws for a non-boolean defaultIgnores', async () => {
      await writeFile(
        join(dir, 'commit-sentinel.config.ts'),
        `export default { defaultIgnores: 'yes' };`,
      );
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid "defaultIgnores" in config: expected a boolean, got: string\./,
      );
    });

    it('throws for a non-array ignores', async () => {
      await writeFile(
        join(dir, 'commit-sentinel.config.ts'),
        `export default { ignores: 'nope' };`,
      );
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid "ignores" in config: expected an array of functions\./,
      );
    });

    it('throws for a non-function ignores entry', async () => {
      await writeFile(
        join(dir, 'commit-sentinel.config.ts'),
        `export default { ignores: [42] };`,
      );
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid entry in "ignores": expected a function/,
      );
    });

    it('throws when a custom predicate name collides with a built-in pattern', async () => {
      await writeFile(
        join(dir, 'commit-sentinel.config.ts'),
        `export default { ignores: [function merge(message) { return message.startsWith('WIP'); }] };`,
      );
      await assert.rejects(
        () => loadConfig(dir),
        /Custom ignore "merge" conflicts with a built-in ignore pattern of the same name\./,
      );
    });
  });

  describe('severity and shape validation', () => {
    it('throws for a typo\'d severity in tuple form', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': ['oops', { max: 100 }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Unknown severity "oops" for rule "header-max-length"/,
      );
    });

    it('throws for a typo\'d bare string severity', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': 'Warning',
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Unknown severity "Warning" for rule/,
      );
    });

    it('throws for a non-string severity in tuple form', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': [42, {}],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Unknown severity 42 for rule/,
      );
    });

    it('throws for a non-string, non-tuple rule config', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': 42,
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid configuration for rule/,
      );
    });

    it('throws for non-object options in tuple form', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': ['warn', 'oops'],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid options for rule.*expected an object/,
      );
    });

    it('throws for explicit null options in tuple form', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': ['warn', null],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      await assert.rejects(
        () => loadConfig(dir),
        /Invalid options for rule/,
      );
    });

    it('disables the rule for an off tuple with options', async () => {
      const configContent = `
        export default {
          extends: 'strict',
          rules: {
            'header-max-length': ['off', { max: 50 }],
          },
        };
      `;
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configContent);
      const config = await loadConfig(dir);
      assert.equal(config.rules['header-max-length'], undefined);
    });
  });

  describe('config discovery walk', () => {
    /** Config source with a distinctive subject-max-length to tell configs apart. */
    function configSource(max: number): string {
      return `
        export default {
          extends: 'strict',
          rules: {
            'subject-max-length': ['warn', { max: ${max} }],
          },
        };
      `;
    }

    it('finds config in a parent directory from a nested child', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configSource(41));
      const child = join(dir, 'packages', 'app');
      await mkdir(child, { recursive: true });

      const config = await loadConfig(child);
      assert.deepEqual(config.rules['subject-max-length']!.options, { max: 41 });
    });

    it('nearest config wins over an ancestor config', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configSource(42));
      const pkg = join(dir, 'pkg');
      const nested = join(pkg, 'nested');
      await mkdir(nested, { recursive: true });
      await writeFile(join(pkg, 'commit-sentinel.config.ts'), configSource(43));

      const config = await loadConfig(nested);
      assert.deepEqual(config.rules['subject-max-length']!.options, { max: 43 });
    });

    it('stops at a .git directory boundary without picking up configs above it', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configSource(44));
      const repo = join(dir, 'repo');
      const sub = join(repo, 'sub');
      await mkdir(sub, { recursive: true });
      await mkdir(join(repo, '.git'));

      const config = await loadConfig(sub);
      // Strict fallback: the config above the repo root must not apply.
      assert.equal(config.rules['subject-max-length'], undefined);
      assert.equal(config.rules['type-enum']!.severity, 'error');
    });

    it('stops at a .git file boundary (worktree/submodule)', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configSource(45));
      const repo = join(dir, 'repo');
      const sub = join(repo, 'sub');
      await mkdir(sub, { recursive: true });
      await writeFile(join(repo, '.git'), 'gitdir: /elsewhere\n');

      const config = await loadConfig(sub);
      assert.equal(config.rules['subject-max-length'], undefined);
    });

    it('finds a config sitting next to .git (boundary is inclusive)', async () => {
      const repo = join(dir, 'repo');
      const sub = join(repo, 'sub');
      await mkdir(sub, { recursive: true });
      await mkdir(join(repo, '.git'));
      await writeFile(join(repo, 'commit-sentinel.config.ts'), configSource(46));

      const config = await loadConfig(sub);
      assert.deepEqual(config.rules['subject-max-length']!.options, { max: 46 });
    });

    it('ignores an ancestor config when no .git exists up to the filesystem root', async () => {
      // The fixture deliberately has no .git marker. Whether a stray .git
      // exists above the tmpdir depends on the host (e.g. a dotfiles-managed
      // filesystem root), so compute the expected outcome with an independent
      // existence walk instead of assuming a clean host.
      const outside = await mkdtemp(join(tmpdir(), 'commit-sentinel-no-repo-'));
      try {
        await writeFile(join(outside, 'commit-sentinel.config.ts'), configSource(50));
        const child = join(outside, 'child');
        await mkdir(child);

        const config = await loadConfig(child);
        if (await hasAbove(outside, '.git')) {
          // Host .git above the fixture: the boundary sits above the config,
          // so the walk correctly applies it.
          assert.deepEqual(config.rules['subject-max-length']!.options, { max: 50 });
        } else {
          // Clean host: strict fallback — the ancestor config must not apply.
          assert.equal(config.rules['subject-max-length'], undefined);
          assert.equal(config.rules['type-enum']!.severity, 'error');
        }
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });

    it('applies a config in the start directory even with no git repo anywhere', async (t) => {
      // Pins the "config in the working directory always applies" safeguard:
      // with no .git marker at or above the fixture, only the start-directory
      // branch can return this config — an ancestor-only walk would fall back
      // to strict. On a host with a stray .git above tmpdir both behaviors
      // coincide, so skip the discrimination there.
      const outside = await mkdtemp(join(tmpdir(), 'commit-sentinel-start-config-'));
      try {
        if (await hasAbove(outside, '.git')) {
          t.skip('host has a .git above tmpdir; start-directory discrimination not possible');
          return;
        }
        await writeFile(join(outside, 'commit-sentinel.config.ts'), configSource(51));

        const config = await loadConfig(outside);
        assert.deepEqual(config.rules['subject-max-length']!.options, { max: 51 });
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });

    it('ignores a directory named commit-sentinel.config.ts during the walk', async () => {
      await mkdir(join(dir, 'commit-sentinel.config.ts'));
      const child = join(dir, 'child');
      await mkdir(child);

      const config = await loadConfig(child);
      // The directory entry is not a config file, and the .git boundary in
      // `dir` stops the walk: strict fallback, not an import failure.
      assert.equal(config.rules['subject-max-length'], undefined);
      assert.equal(config.rules['type-enum']!.severity, 'error');
    });

    it('treats an explicit configPath pointing at a directory as not found', async () => {
      await mkdir(join(dir, 'config-dir'));

      await assert.rejects(
        () => loadConfig(dir, 'config-dir'),
        /Config file not found/,
      );
    });

    it('explicit configPath bypasses the walk', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configSource(47));
      const child = join(dir, 'child');
      await mkdir(child);
      await writeFile(join(child, 'custom.config.ts'), configSource(48));

      const config = await loadConfig(child, 'custom.config.ts');
      assert.deepEqual(config.rules['subject-max-length']!.options, { max: 48 });
      assert.equal(config.configPath, join(child, 'custom.config.ts'));
    });

    it('missing explicit configPath still throws even when an ancestor has a config', async () => {
      await writeFile(join(dir, 'commit-sentinel.config.ts'), configSource(49));
      const child = join(dir, 'child');
      await mkdir(child);

      await assert.rejects(
        () => loadConfig(child, 'missing.config.ts'),
        /Config file not found/,
      );
    });
  });

  describe('config file formats', () => {
    // One config — extends, a rule with options, one warn, one off — written
    // in every format. All four must resolve to the same rules.
    const shared = {
      extends: 'conventional',
      rules: {
        'type-enum': ['error', { allowed: ['feat', 'fix', 'chore', 'revert', 'docs'] }],
        'subject-max-length': 'warn',
        'format': 'off',
      },
    };

    it('resolves the same rules from .ts, .js, .json and the package.json field', async () => {
      const tsDir = join(dir, 'ts');
      const jsDir = join(dir, 'js');
      const jsonDir = join(dir, 'json');
      const pkgDir = join(dir, 'pkg');
      for (const d of [tsDir, jsDir, jsonDir, pkgDir]) await mkdir(d);

      await writeFile(
        join(tsDir, 'commit-sentinel.config.ts'),
        `export default ${JSON.stringify(shared)};\n`,
      );
      await writeFile(join(jsDir, 'package.json'), JSON.stringify({ type: 'module' }));
      await writeFile(
        join(jsDir, 'commit-sentinel.config.js'),
        `export default ${JSON.stringify(shared)};\n`,
      );
      await writeFile(join(jsonDir, 'commit-sentinel.config.json'), JSON.stringify(shared));
      await writeFile(
        join(pkgDir, 'package.json'),
        JSON.stringify({ 'commit-sentinel': shared }),
      );

      const fromTs = await loadConfig(tsDir);
      assert.equal(fromTs.configPath, join(tsDir, 'commit-sentinel.config.ts'));
      // The config must differ from the strict fallback, or the comparison
      // below could pass without any config applying.
      assert.equal(fromTs.rules['format'], undefined);
      assert.equal(fromTs.rules['subject-max-length']!.severity, 'warn');
      assert.deepEqual(fromTs.rules['type-enum']!.options, {
        allowed: ['feat', 'fix', 'chore', 'revert', 'docs'],
      });
      assert.equal(validate('docs: update readme', fromTs).valid, true);

      for (const [d, file] of [
        [jsDir, 'commit-sentinel.config.js'],
        [jsonDir, 'commit-sentinel.config.json'],
        [pkgDir, 'package.json'],
      ] as const) {
        const config = await loadConfig(d);
        assert.equal(config.configPath, join(d, file), file);
        assert.deepEqual(config.rules, fromTs.rules, file);
      }
    });

    for (const [name, jsonSource, tsSource, kind] of [
      ['a string', '"conventional"', `'conventional'`, 'string'],
      ['null', 'null', 'null', 'null'],
      ['an array', '[]', '[]', 'array'],
      ['a number', '42', '42', 'number'],
    ] as const) {
      it(`rejects ${name} in a .json config with the exact message`, async () => {
        const sub = join(dir, 'json');
        await mkdir(sub);
        const path = join(sub, 'commit-sentinel.config.json');
        await writeFile(path, jsonSource);

        await assert.rejects(
          () => loadConfig(sub),
          (err: Error) => {
            assert.equal(
              err.message,
              `Invalid config in "${path}": expected an object, got: ${kind}.`,
            );
            return true;
          },
        );
      });

      it(`rejects ${name} as a .ts default export with the exact message`, async () => {
        const sub = join(dir, 'ts');
        await mkdir(sub);
        const path = join(sub, 'commit-sentinel.config.ts');
        await writeFile(path, `export default ${tsSource};\n`);

        await assert.rejects(
          () => loadConfig(sub),
          (err: Error) => {
            assert.equal(
              err.message,
              `Invalid config in "${path}": expected an object, got: ${kind}.`,
            );
            return true;
          },
        );
      });
    }

    it('rejects plugins in a JSON config with the usual message', async () => {
      const sub = join(dir, 'json');
      await mkdir(sub);
      await writeFile(
        join(sub, 'commit-sentinel.config.json'),
        JSON.stringify({ plugins: [{}] }),
      );

      await assert.rejects(
        () => loadConfig(sub),
        (err: Error) => {
          assert.equal(
            err.message,
            'Invalid entry in "plugins": expected a rule created with defineRule() (an object with meta.name and a validate function; validateOptions and checkRange, when present, must also be functions).',
          );
          return true;
        },
      );
    });
  });
});
