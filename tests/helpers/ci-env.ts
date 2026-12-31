/**
 * Variables that `detectCi` (src/ci.ts) reads. Ambient CI variables must never
 * leak into tests: on a CI runner they would change what a plain run checks
 * and add annotations to output that tests compare exactly.
 */
export const CI_VARS = [
  'GITHUB_ACTIONS',
  'GITHUB_BASE_REF',
  'GITLAB_CI',
  'CI_MERGE_REQUEST_TARGET_BRANCH_SHA',
  'CI_MERGE_REQUEST_DIFF_BASE_SHA',
] as const;

/** Delete every CI variable from `process.env`. Call at the top of a test file. */
export function clearCiEnv(): void {
  for (const name of CI_VARS) delete process.env[name];
}
