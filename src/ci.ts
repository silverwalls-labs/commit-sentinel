/**
 * Detection of the CI environment a run executes in — pure environment
 * reading, no git and no CLI involvement.
 *
 * @module
 */

/** The pull request a CI job runs for, and how its commits are checked. */
export interface CiPullRequest {
  /** Revision the pull request is compared with: the range is `<base>..HEAD`. */
  base: string;
  /** What this platform calls it, for messages. */
  noun: 'pull request' | 'merge request';
  /** The setting that gives the job the full history, for the error message. */
  historyHint: string;
}

/** The CI environment a run executes in. */
export interface CiEnvironment {
  /** Human-readable platform name, for the note on stderr. */
  name: string;
  /** Whether the platform turns workflow commands into annotations. */
  annotations: boolean;
  /** Absent when the job does not run for a pull request. */
  pullRequest?: CiPullRequest;
}

/**
 * Detect the CI environment from its variables.
 *
 * GitHub is looked at first, so it wins when both sets of variables are
 * present. A job that does not run for a pull request (push, schedule, tag)
 * yields the platform without a `pullRequest` — the caller then checks `HEAD`
 * as usual. Returns `null` outside a supported platform.
 *
 * @param env - The environment to read, usually `process.env`.
 * @returns The detected environment, or `null` when no supported CI is present.
 */
export function detectCi(
  env: Readonly<Record<string, string | undefined>>,
): CiEnvironment | null {
  if (env.GITHUB_ACTIONS === 'true') {
    // GITHUB_BASE_REF is set only for pull_request and pull_request_target.
    const baseRef = env.GITHUB_BASE_REF;
    const pullRequest: CiPullRequest | undefined = baseRef
      ? {
          base: `origin/${baseRef}`,
          noun: 'pull request',
          historyHint: '"fetch-depth: 0" in actions/checkout',
        }
      : undefined;
    return {
      name: 'GitHub Actions',
      annotations: true,
      ...(pullRequest === undefined ? {} : { pullRequest }),
    };
  }
  if (env.GITLAB_CI === 'true') {
    // The target branch sha names the commit the result was built on (merged
    // results pipelines and merge trains); the diff base sha would add other
    // people's commits there, so it comes second.
    const base =
      env.CI_MERGE_REQUEST_TARGET_BRANCH_SHA || env.CI_MERGE_REQUEST_DIFF_BASE_SHA;
    const pullRequest: CiPullRequest | undefined = base
      ? { base, noun: 'merge request', historyHint: 'the variable "GIT_DEPTH: 0"' }
      : undefined;
    return {
      name: 'GitLab CI',
      annotations: false,
      ...(pullRequest === undefined ? {} : { pullRequest }),
    };
  }
  return null;
}
