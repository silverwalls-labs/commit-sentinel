import { afterEach, beforeEach } from 'node:test';

/**
 * The variables that decide whether output is colored. Ambient values must
 * not leak into tests: they would wrap the output in ANSI color codes and
 * break the tests that compare exact output.
 */
export const COLOR_VARS = ['NO_COLOR', 'FORCE_COLOR'] as const;

/**
 * Remember the named variables. Returns a function that restores them
 * exactly, unset ones included.
 */
export function saveEnv(names: readonly string[]): () => void {
  const saved = new Map<string, string | undefined>();
  for (const name of names) saved.set(name, process.env[name]);
  return () => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
}

/**
 * Before each test of the current `describe`, remove the named variables;
 * after each test, restore them. Like `useTempDir` in temp-dir.ts, tolerates
 * that its `beforeEach` never ran (an earlier hook threw): `afterEach` then
 * does nothing.
 */
export function useCleanEnv(names: readonly string[]): void {
  let restore: (() => void) | undefined;
  beforeEach(() => {
    restore = saveEnv(names);
    for (const name of names) delete process.env[name];
  });
  afterEach(() => {
    const saved = restore;
    restore = undefined;
    saved?.();
  });
}
