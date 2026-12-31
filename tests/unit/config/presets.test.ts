import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { getPreset, getPresetIgnores, strict, conventional, angular, hardened } from '../../../src/config/presets.ts';
import { defaultIgnores, hardenedIgnores } from '../../../src/ignores.ts';
import { builtinRules } from '../../../src/rules/registry.ts';

describe('presets', () => {
  it('strict preset has format and type-enum', () => {
    assert.ok(strict['format']);
    assert.ok(strict['type-enum']);
  });

  it('conventional preset includes all standard types', () => {
    const typeEnum = conventional['type-enum'];
    assert.ok(Array.isArray(typeEnum));
    const [, opts] = typeEnum as [string, { allowed: string[] }];
    assert.ok(opts.allowed.includes('feat'));
    assert.ok(opts.allowed.includes('refactor'));
    assert.ok(opts.allowed.includes('docs'));
  });

  it('angular preset includes angular types', () => {
    const typeEnum = angular['type-enum'];
    assert.ok(Array.isArray(typeEnum));
    const [, opts] = typeEnum as [string, { allowed: string[] }];
    assert.ok(opts.allowed.includes('build'));
    assert.ok(opts.allowed.includes('ci'));
    assert.ok(!opts.allowed.includes('chore'));
  });

  it('conventional and angular presets allow the revert type', () => {
    for (const preset of [conventional, angular]) {
      const typeEnum = preset['type-enum'];
      assert.ok(Array.isArray(typeEnum));
      const [, opts] = typeEnum as [string, { allowed: string[] }];
      assert.ok(opts.allowed.includes('revert'));
    }
  });

  it('strict preset allows the revert type', () => {
    const typeEnum = strict['type-enum'];
    assert.ok(Array.isArray(typeEnum));
    const [, opts] = typeEnum as [string, { allowed: string[] }];
    assert.ok(opts.allowed.includes('revert'));
  });

  it('conventional and angular presets reject trailing periods at error', () => {
    for (const preset of [conventional, angular]) {
      assert.equal(preset['subject-no-trailing-period'], 'error');
    }
  });

  it('angular preset caps body lines at 100', () => {
    assert.deepEqual(angular['body-max-line-length'], ['error', { max: 100 }]);
  });

  it('angular preset caps footer lines at 100', () => {
    assert.deepEqual(angular['footer-max-line-length'], ['error', { max: 100 }]);
  });

  it('angular preset enforces lowercase scopes at error', () => {
    assert.deepEqual(angular['scope-case'], ['error', { case: 'lower' }]);
  });

  it('hardened preset enforces lowercase scopes at error', () => {
    assert.deepEqual(hardened['scope-case'], ['error', { case: 'lower' }]);
  });

  it('angular preset requires a BREAKING CHANGE footer for the ! marker', () => {
    assert.deepEqual(angular['breaking-change'], ['error', { requireFooter: true }]);
  });

  it('every preset enables max-commits at error', () => {
    for (const [name, preset] of Object.entries({ strict, conventional, angular })) {
      assert.deepEqual(
        preset['max-commits'],
        ['error', { max: 10 }],
        `preset ${name} should enable max-commits at 10`,
      );
    }
    // Hardened tightens the limit, consistent with its stricter option values.
    assert.deepEqual(hardened['max-commits'], ['error', { max: 5 }]);
  });

  it('hardened preset enables every builtin rule', () => {
    assert.deepEqual(
      Object.keys(hardened).sort(),
      [...builtinRules.keys()].sort(),
    );
  });

  it('the other presets do not enable the identity rules', () => {
    for (const [name, preset] of Object.entries({ strict, conventional, angular })) {
      for (const rule of ['author-name', 'committer-email', 'co-authored-by']) {
        assert.ok(!(rule in preset), `preset ${name} should not enable ${rule}`);
      }
    }
  });

  it('the other presets do not enable the pattern rules', () => {
    for (const [name, preset] of Object.entries({ strict, conventional, angular })) {
      for (const rule of ['scope-pattern', 'message-pattern']) {
        assert.ok(!(rule in preset), `preset ${name} should not enable ${rule}`);
      }
    }
  });

  it('hardened preset uses error severity everywhere', () => {
    for (const [name, config] of Object.entries(hardened)) {
      const severity = Array.isArray(config) ? config[0] : config;
      assert.equal(severity, 'error', `rule ${name} should be error`);
    }
  });

  it('only the hardened preset narrows the default ignores', () => {
    for (const name of ['strict', 'conventional', 'angular']) {
      assert.equal(getPresetIgnores(name), defaultIgnores, `preset ${name}`);
    }
    assert.equal(getPresetIgnores('hardened'), hardenedIgnores);
  });

  it('getPreset returns known preset', () => {
    const preset = getPreset('conventional');
    assert.deepEqual(preset, conventional);
  });

  it('getPreset returns hardened preset', () => {
    assert.deepEqual(getPreset('hardened'), hardened);
  });

  it('getPreset throws for unknown preset', () => {
    assert.throws(() => getPreset('unknown'), /Unknown preset "unknown"/);
  });
});
