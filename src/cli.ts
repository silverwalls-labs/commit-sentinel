import { readFile, stat, writeFile } from 'node:fs/promises';
import { isUtf8 } from 'node:buffer';
import { parseArgs } from 'node:util';
import { cleanCommitMessage } from './cleanup.ts';
import { detectCi } from './ci.ts';
import { fixText } from './fix.ts';
import { readCommitMessage, readGitMetaOrNull, readCommitsInRange, inspectHistory } from './git.ts';
import { loadConfig } from './config/loader.ts';
import type { ResolvedConfig } from './config/resolve.ts';
import { validate, validateRangeRules, validatePrBody } from './runner.ts';
import type { ValidationReport } from './runner.ts';
import type { RangeCommit } from './rules/types.ts';
import { detectColor, formatFixes, formatTooManyWarnings, humanFormatter } from './formatters/human.ts';
import { formatGitHubAnnotations } from './formatters/github.ts';
import { jsonFormatter, formatJsonReports } from './formatters/json.ts';
import { sarifFormatter, formatSarifReports } from './formatters/sarif.ts';
import type { Formatter, FormatOptions } from './formatters/types.ts';
import { createConfigFile } from './init.ts';
import { installHook, uninstallHook } from './hooks.ts';
import { VERSION } from './version.ts';

const HELP = `Usage: commit-sentinel [options]
       commit-sentinel init [--preset <name>]
       commit-sentinel hooks <install|uninstall>

Validate git commit messages.

Commands:
  init                       Create a commit-sentinel.config.ts in the current directory
  hooks install              Check commit messages with a git commit-msg hook
  hooks uninstall            Remove that hook

Options:
  -m, --message <message>    Validate a commit message string
  -F, --file <path>          Validate a commit message from a file
  -c, --commit <ref>         Validate a git commit message (default: HEAD, or the pull request in CI)
      --stdin                Read the commit message from stdin
      --range <range>        Validate all commits in a git range (e.g., main..HEAD)
      --base <ref>           Validate all commits from <ref>..HEAD (PR shorthand)
      --pr-body <text>       Check a pull request description for AI credits (agent-attribution only)
      --fix                  Correct simple mistakes in --file, or print the corrected --message or --stdin
      --config <path>        Path to config file (default: nearest config, searching upward)
      --preset <name>        Preset for init, or when no config file is found: strict (default), conventional, angular, hardened
      --json                 Output results as JSON
      --sarif                Output results as SARIF 2.1.0
      --max-warnings <n>     Fail with exit 2 when more than <n> warnings are found
      --quiet                Suppress all non-error output (human format only)
  -h, --help                 Show help
  -v, --version              Show version number

Examples:
  commit-sentinel --message "feat: add login"
  commit-sentinel --file .git/COMMIT_EDITMSG
  commit-sentinel --fix --file .git/COMMIT_EDITMSG
  commit-sentinel --commit HEAD
  commit-sentinel --range main..HEAD
  commit-sentinel --base main
  commit-sentinel --pr-body="$PR_BODY"
  commit-sentinel --preset hardened --base main
  commit-sentinel init --preset conventional
  commit-sentinel hooks install
`;


export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** A successful run: exit 0, the output on stdout, nothing on stderr. */
function ok(stdout: string): RunResult {
  return { exitCode: 0, stdout, stderr: '' };
}

/** A failed run: exit 1, nothing on stdout, the message on stderr. */
function fail(message: string): RunResult {
  return { exitCode: 1, stdout: '', stderr: `${message}\n` };
}

export async function run(argv: ReadonlyArray<string>): Promise<RunResult> {
  try {
    if (argv[0] === 'init') return await runInit(argv.slice(1));
    if (argv[0] === 'hooks') return await runHooks(argv.slice(1));
    return await runCheck(argv);
  } catch (err) {
    const message = (err as Error).message;
    const code = (err as { code?: unknown }).code;
    // Only parseArgs errors carry the help text; every other error prints bare.
    if (typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS_')) {
      return { exitCode: 1, stdout: '', stderr: `${message}\n${HELP}` };
    }
    return fail(message);
  }
}

/**
 * Validate commits — the body of `run` for every invocation that is not
 * `init` or `hooks`. Errors propagate to `run`, which prints them.
 */
async function runCheck(argv: ReadonlyArray<string>): Promise<RunResult> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      message: { type: 'string', short: 'm' },
      file: { type: 'string', short: 'F' },
      commit: { type: 'string', short: 'c' },
      stdin: { type: 'boolean', default: false },
      range: { type: 'string' },
      base: { type: 'string' },
      'pr-body': { type: 'string' },
      fix: { type: 'boolean', default: false },
      config: { type: 'string' },
      preset: { type: 'string' },
      json: { type: 'boolean', default: false },
      sarif: { type: 'boolean', default: false },
      'max-warnings': { type: 'string' },
      quiet: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) return ok(HELP);
  if (values.version) return ok(`${VERSION}\n`);

  if (values.json && values.sarif) {
    return fail('Cannot use both --json and --sarif.');
  }

  const sourceCount = [
    values.message,
    values.file,
    values.commit,
    values.stdin ? 'stdin' : undefined,
    values.range,
    values.base,
    values['pr-body'],
  ].filter((value) => value !== undefined).length;

  if (sourceCount > 1) {
    return fail('Choose only one commit message source: --message, --file, --commit, --stdin, --range, --base, or --pr-body.');
  }

  if (values.fix && (values.json || values.sarif)) {
    return fail('Cannot use --fix with --json or --sarif.');
  }
  if (values.fix && values.message === undefined && values.file === undefined && !values.stdin) {
    return fail('Option --fix needs --message, --file or --stdin. Existing commits are never rewritten.');
  }

  // An empty --range/--base is almost always an unset CI variable. Fail fast:
  // an empty string is falsy, and `..HEAD` is an empty range, so without these
  // guards the run would silently validate nothing and exit 0. Same
  // unset-CI-variable hazard for --config: an empty value is falsy and would
  // silently fall through to the config walk instead of the explicit path.
  for (const name of ['range', 'base', 'config', 'preset'] as const) {
    if (values[name] === '') {
      return fail(`Option --${name} requires a non-empty value.`);
    }
  }
  if (values.preset !== undefined && values.config !== undefined) {
    return fail('Cannot use both --preset and --config.');
  }

  // No threshold means no limit: warningCount > Infinity is never true, so the
  // unset case needs no separate code path.
  let maxWarnings = Number.POSITIVE_INFINITY;
  if (values['max-warnings'] !== undefined) {
    const raw = values['max-warnings'];
    // The safe-integer check rejects digit strings Number() cannot represent
    // exactly (they would silently enforce a different limit than typed).
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
      return fail(`Option --max-warnings requires a non-negative integer, got: "${raw}".`);
    }
    maxWarnings = Number(raw);
  }

  // No source given + a CI job that runs for a pull request → the pull
  // request's commits are checked.
  const ci = detectCi(process.env);

  const config = await loadConfig(undefined, values.config, values.preset);
  const notice = values.preset !== undefined && config.configPath !== undefined && !values.quiet
    ? `ℹ Ignored --preset ${values.preset}: using the config file ${config.configPath}.\n`
    : '';
  const formatter = values.sarif
    ? sarifFormatter
    : values.json
      ? jsonFormatter
      : humanFormatter;
  const annotations = ci?.annotations ?? false;

  if (values.fix) {
    return runFix(values, config, { maxWarnings, quiet: values.quiet, annotations, notice });
  }

  // Range-based validation (--range or --base), or the pull request a CI job
  // runs for when no source option is given.
  let range: string | undefined;
  let ciLine = '';
  if (values.range !== undefined || values.base !== undefined) {
    range = values.range ?? `${values.base}..HEAD`;
  } else if (sourceCount === 0 && ci !== null && ci.pullRequest !== undefined) {
    const pr = ci.pullRequest;
    // An incomplete check is an error, never a pass — before reading the range.
    const history = await inspectHistory(pr.base);
    if (history !== 'complete') {
      const reason = history === 'incomplete'
        ? `the history between ${pr.base} and HEAD is not complete in this clone. Set ${pr.historyHint}`
        : `HEAD has no commit that is not already in ${pr.base}. Check out the code of the ${pr.noun}`;
      return fail(`Cannot check the ${pr.noun}: ${reason}, or choose what to check with --base, --range or --commit.`);
    }
    range = `${pr.base}..HEAD`;
    if (!values.quiet) {
      ciLine = `ℹ ${ci.name}: checking the commits of the ${pr.noun} (${range}).\n`;
    }
  }
  if (range !== undefined) {
    const result = await validateRange(range, config, formatter, {
      maxWarnings,
      quiet: values.quiet,
      annotations,
    });
    return { ...result, stderr: notice + ciLine + result.stderr };
  }

  let report: ValidationReport;
  if (values['pr-body'] !== undefined) {
    // A check that silently checks nothing is worse than an error.
    if (!Object.hasOwn(config.rules, 'agent-attribution')) {
      return fail('Option --pr-body needs the agent-attribution rule, which is off. Enable it in your config, or use --preset hardened when there is no config file.');
    }
    report = validatePrBody(values['pr-body'], config);
  } else {
    // Single commit validation
    const message = await resolveMessage(values);
    const hasGitSource = values.commit !== undefined || sourceCount === 0;
    const ref = values.commit ?? 'HEAD';
    const git = hasGitSource ? await readGitMetaOrNull(ref) : null;

    report = validate(message, config, git);
  }
  const result = finishRun(
    [report],
    formatter,
    (options) => formatter.format(report, options),
    { maxWarnings, quiet: values.quiet, annotations },
  );
  return { ...result, stderr: notice + result.stderr };
}

/** `--fix` — correct one message source, then report the corrected message. */
async function runFix(
  values: { message?: string; file?: string; stdin: boolean },
  config: ResolvedConfig,
  opts: { maxWarnings: number; quiet: boolean; annotations: boolean; notice: string },
): Promise<RunResult> {
  let text = values.message;
  if (text === undefined) {
    // Read bytes: a non-UTF-8 source is rejected rather than rewritten in a wrong decoding.
    const label = values.file ?? 'the standard input';
    let bytes: Buffer;
    if (values.file !== undefined) {
      // A pipe such as <(…) would swallow the rewritten result silently.
      const info = await stat(values.file);
      if (!info.isFile()) {
        return fail(`Cannot fix ${label}: it is not a regular file. Use --stdin instead.`);
      }
      bytes = await readFile(values.file);
    } else {
      bytes = await readStdin();
    }
    if (!isUtf8(bytes)) {
      return fail(`Cannot fix ${label}: it is not valid UTF-8 text.`);
    }
    text = bytes.toString('utf8');
  }

  const result = fixText(text, config, values.message === undefined);

  if (values.file !== undefined && result.fixes.length > 0) {
    // Overwrite in place, like an editor or sed in a hook would: a temporary
    // file plus rename would lose the mode and replace a symlink.
    await writeFile(values.file, result.text);
  }

  let payload: string | undefined;
  if (values.file === undefined) {
    payload = result.text.endsWith('\n') ? result.text : `${result.text}\n`;
  }

  const run = finishRun(
    [result.report],
    humanFormatter,
    (options = {}) =>
      (options.quiet ? '' : formatFixes(result.fixes, values.file, options.color === true)) +
      humanFormatter.format(result.report, options),
    { ...opts, payload },
  );
  return { ...run, stderr: opts.notice + run.stderr };
}

/**
 * `commit-sentinel init [--preset <name>]` — write a starter config in the
 * current directory. Reached only when `init` is the first argument; `hooks`
 * is dispatched the same way, and every other invocation validates commits
 * exactly as before.
 */
async function runInit(argv: ReadonlyArray<string>): Promise<RunResult> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      preset: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) return ok(HELP);
  if (values.preset === '') {
    return fail('Option --preset requires a non-empty value.');
  }

  const path = await createConfigFile(process.cwd(), values.preset);
  return ok(`✔ Created ${path} using the ${values.preset ?? 'strict'} preset.\n`);
}

/**
 * `commit-sentinel hooks <install|uninstall>` — write or remove the git
 * `commit-msg` hook of the current repository. Reached only when `hooks` is
 * the first argument; output is always plain text without color.
 */
async function runHooks(argv: ReadonlyArray<string>): Promise<RunResult> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: {
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
    allowPositionals: true,
  });

  if (values.help) return ok(HELP);

  const [command, ...rest] = positionals;
  if ((command !== 'install' && command !== 'uninstall') || rest.length > 0) {
    return fail('Use "commit-sentinel hooks install" or "commit-sentinel hooks uninstall".');
  }

  if (command === 'install') {
    const result = await installHook(process.cwd());
    const message = result.created
      ? `✔ Installed the commit-msg hook: ${result.path}\n`
      : `✔ The commit-msg hook is already installed: ${result.path}\n`;
    // The hook falls back to a global install; say so when there is no local one.
    const note = result.toolMissingIn === null
      ? ''
      : `ℹ commit-sentinel is not installed in ${result.toolMissingIn}. The hook uses a global install if there is one; otherwise commits are not checked.\n`;
    return { exitCode: 0, stdout: message, stderr: note };
  }
  const result = await uninstallHook(process.cwd());
  return ok(
    result.removed
      ? `✔ Removed the commit-msg hook: ${result.path}\n`
      : '✔ No commit-msg hook is installed.\n',
  );
}

async function validateRange(
  range: string,
  config: ResolvedConfig,
  formatter: Formatter,
  opts: { maxWarnings: number; quiet: boolean; annotations: boolean },
): Promise<RunResult> {
  // `readCommitsInRange` yields sha, message, and metadata for every commit.
  const commits = await readCommitsInRange(range);

  const reports: ValidationReport[] = [];
  const rangeCommits: RangeCommit[] = [];

  for (const { sha, message, meta } of commits) {
    const report = validate(message, config, meta);
    // Attach SHA for structured formatters that need commit identity (F13).
    report.sha = sha;
    reports.push(report);
    // Reuse the already-parsed commit for range-scoped rules.
    rangeCommits.push({ sha, commit: report.commit, git: meta });
  }

  // Range-scoped rules (e.g. max-commits) run once against the whole range —
  // after every commit has been validated individually, and including empty
  // ranges, so plugin rules can observe a commitCount of 0.
  const rangeReport = validateRangeRules(range, rangeCommits, config);

  // Range-scoped rule findings ride along after the per-commit reports; on an
  // empty range this is the only report.
  if (rangeReport) {
    reports.push(rangeReport);
  }

  // No reports at all — only the human format keeps a special case for an
  // empty range (F11); the structured formats print an empty document like
  // any other range.
  if (reports.length === 0 && formatter === humanFormatter) {
    return ok(opts.quiet ? '' : `No commits found in range "${range}".\n`);
  }

  return finishRun(reports, formatter, (options) => {
    // For structured formats, wrap multiple reports in a single valid document.
    if (formatter === jsonFormatter) {
      return formatJsonReports(reports);
    }
    if (formatter === sarifFormatter) {
      // One run per report so that each commit's findings are identifiable (F13).
      return formatSarifReports(reports);
    }
    return reports.map((r) => formatter.format(r, options)).join('');
  }, opts);
}

/**
 * Turn validated reports into the final {@link RunResult} — shared by the
 * single-commit and range paths so the exit-code, `--quiet`, `--max-warnings`,
 * and stream-routing semantics cannot drift between them.
 */
function finishRun(
  reports: ValidationReport[],
  formatter: Formatter,
  composeOutput: (options?: FormatOptions) => string,
  opts: { maxWarnings: number; quiet: boolean; annotations: boolean; payload?: string },
): RunResult {
  // The warning budget applies to the whole run: every per-commit report plus
  // any synthetic range-level report.
  const totalWarnings = reports.reduce((sum, report) => sum + report.warningCount, 0);
  const warningsExceeded = totalWarnings > opts.maxWarnings;
  const failed = reports.some((report) => !report.valid) || warningsExceeded;

  // Structured formats always go to stdout (F12); their payload is unchanged
  // by --quiet/--max-warnings — the exit code alone signals a warning breach.
  if (formatter !== humanFormatter) {
    return { exitCode: failed ? 2 : 0, stdout: composeOutput(), stderr: '' };
  }

  // Human output goes to stderr on failure, stdout on success — detect color from
  // the stream it is written to; with a payload everything but the payload goes to stderr.
  const color = detectColor(opts.payload !== undefined || failed ? process.stderr : process.stdout);
  let output = composeOutput({ color, quiet: opts.quiet });
  if (warningsExceeded) {
    output += formatTooManyWarnings(totalWarnings, opts.maxWarnings, color);
  }
  // Annotations lead stderr so that a commit message cannot switch them off,
  // and never touch stdout.
  const annotationLines = opts.annotations
    ? formatGitHubAnnotations(reports, { quiet: opts.quiet })
    : '';

  if (opts.payload !== undefined) {
    return { exitCode: failed ? 2 : 0, stdout: opts.payload, stderr: annotationLines + output };
  }
  if (failed) {
    return { exitCode: 2, stdout: '', stderr: annotationLines + output };
  }
  return { exitCode: 0, stdout: output, stderr: annotationLines };
}

async function resolveMessage(values: {
  message?: string;
  file?: string;
  commit?: string;
  stdin: boolean;
}): Promise<string> {
  if (values.message !== undefined) return values.message;
  // File and stdin carry raw, pre-cleanup editor messages (e.g.
  // .git/COMMIT_EDITMSG in a commit-msg hook) — strip comments the way git
  // would. Stored commits and --message are post-cleanup and left as-is.
  if (values.file !== undefined) return cleanCommitMessage(await readFile(values.file, 'utf8'));
  if (values.stdin) return cleanCommitMessage((await readStdin()).toString('utf8'));
  return readCommitMessage(values.commit ?? 'HEAD');
}

/** Read stdin as bytes — the callers decode, so a `--fix` run can check the encoding first. */
function readStdin(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on('data', (chunk: Buffer) => chunks.push(chunk));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks)));
    process.stdin.on('error', reject);
  });
}
