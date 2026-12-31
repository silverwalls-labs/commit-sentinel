import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { detectCi } from '../../src/ci.ts';
import type { CiEnvironment } from '../../src/ci.ts';

const SHA = 'a'.repeat(40);
const TARGET_SHA = 'b'.repeat(40);

function gitHubPr(baseRef: string): CiEnvironment {
  return {
    name: 'GitHub Actions',
    annotations: true,
    pullRequest: {
      base: `origin/${baseRef}`,
      noun: 'pull request',
      historyHint: '"fetch-depth: 0" in actions/checkout',
    },
  };
}

function gitLabPr(base: string): CiEnvironment {
  return {
    name: 'GitLab CI',
    annotations: false,
    pullRequest: { base, noun: 'merge request', historyHint: 'the variable "GIT_DEPTH: 0"' },
  };
}

describe('detectCi', () => {
  const cases: Array<[string, Record<string, string>, CiEnvironment | null]> = [
    ['no CI', {}, null],
    ['unrelated variables', { CI: 'true', TF_BUILD: 'True' }, null],
    ['GitHub without a pull request', { GITHUB_ACTIONS: 'true' }, { name: 'GitHub Actions', annotations: true }],
    [
      'GitHub with an empty base ref',
      { GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: '' },
      { name: 'GitHub Actions', annotations: true },
    ],
    ['GitHub pull request', { GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'main' }, gitHubPr('main')],
    [
      'GitHub pull request with a slash in the base',
      { GITHUB_ACTIONS: 'true', GITHUB_BASE_REF: 'release/1.x' },
      gitHubPr('release/1.x'),
    ],
    ['GitHub disabled', { GITHUB_ACTIONS: 'false', GITHUB_BASE_REF: 'main' }, null],
    ['GitHub empty string', { GITHUB_ACTIONS: '', GITHUB_BASE_REF: 'main' }, null],
    ['GitLab without a merge request', { GITLAB_CI: 'true' }, { name: 'GitLab CI', annotations: false }],
    [
      'GitLab with both shas empty',
      { GITLAB_CI: 'true', CI_MERGE_REQUEST_TARGET_BRANCH_SHA: '', CI_MERGE_REQUEST_DIFF_BASE_SHA: '' },
      { name: 'GitLab CI', annotations: false },
    ],
    [
      'GitLab merge request from the diff base sha',
      { GITLAB_CI: 'true', CI_MERGE_REQUEST_DIFF_BASE_SHA: SHA },
      gitLabPr(SHA),
    ],
    [
      'GitLab merge request from the target branch sha only',
      { GITLAB_CI: 'true', CI_MERGE_REQUEST_TARGET_BRANCH_SHA: TARGET_SHA },
      gitLabPr(TARGET_SHA),
    ],
    [
      'GitLab target sha empty, diff base sha set',
      { GITLAB_CI: 'true', CI_MERGE_REQUEST_TARGET_BRANCH_SHA: '', CI_MERGE_REQUEST_DIFF_BASE_SHA: SHA },
      gitLabPr(SHA),
    ],
    [
      'GitLab target sha wins over the diff base sha',
      {
        GITLAB_CI: 'true',
        CI_MERGE_REQUEST_TARGET_BRANCH_SHA: TARGET_SHA,
        CI_MERGE_REQUEST_DIFF_BASE_SHA: SHA,
      },
      gitLabPr(TARGET_SHA),
    ],
    ['GitLab disabled', { GITLAB_CI: 'false', CI_MERGE_REQUEST_DIFF_BASE_SHA: SHA }, null],
    [
      'both platforms at once, GitHub wins',
      {
        GITHUB_ACTIONS: 'true',
        GITHUB_BASE_REF: 'main',
        GITLAB_CI: 'true',
        CI_MERGE_REQUEST_DIFF_BASE_SHA: SHA,
      },
      gitHubPr('main'),
    ],
  ];

  for (const [name, env, expected] of cases) {
    it(name, () => {
      assert.deepEqual(detectCi(env), expected);
    });
  }
});
