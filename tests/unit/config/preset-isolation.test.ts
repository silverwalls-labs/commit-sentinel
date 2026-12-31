import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { conventional, hardened } from '../../../src/config/presets.ts';

describe('preset isolation', () => {
  it('conventional and hardened list equal types in separate arrays', () => {
    const conventionalTypes = (conventional['type-enum'] as [string, { allowed: string[] }])[1]
      .allowed;
    const hardenedTypes = (hardened['type-enum'] as [string, { allowed: string[] }])[1].allowed;
    assert.deepEqual(conventionalTypes, hardenedTypes);
    assert.notEqual(conventionalTypes, hardenedTypes);
  });
});
