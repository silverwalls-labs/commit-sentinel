/**
 * The `--fix` corrections: edit the message when an enabled rule reports one
 * obvious mistake. Internal, not exported from either index.
 *
 * @module
 */
import { cleanCommitMessage, keptLines } from './cleanup.ts';
import type { ResolvedConfig } from './config/resolve.ts';
import type { ParsedCommit } from './parser.ts';
import { validate, type ValidationReport } from './runner.ts';
import { countGluedFooters, type FooterLeadingBlankOptions } from './rules/footer-leading-blank.ts';
import type { AllowedOptions } from './rules/options.ts';
import type { ScopeCaseOptions } from './rules/scope-case.ts';
import type { SubjectCaseOptions } from './rules/subject-case.ts';
import { TRAILING_STOP_RE } from './rules/subject-no-trailing-period.ts';

/** One applied correction. */
export interface Fix {
  ruleName: string;
  message: string;
}

/** The result of {@link fixText}. */
export interface FixResult {
  text: string;
  report: ValidationReport;
  fixes: Fix[];
}

type Edit = { header: string; message: string } | { blankBefore: number; message: string };

// Options are validated when the config is loaded; a rule set to 'off' has no
// entry, and a correction runs only when its own rule reported, so its entry exists.
function ruleOptions<O>(config: ResolvedConfig, ruleName: string): O | undefined {
  return config.rules[ruleName]?.options as O | undefined;
}

function allowedList(config: ResolvedConfig, ruleName: string): string[] {
  return ruleOptions<AllowedOptions>(config, ruleName)?.allowed ?? [];
}

/** The header with its scope replaced (the scope starts right after `type(`). */
function withScope(commit: ParsedCommit, scope: string): string {
  const at = commit.type!.length + 1;
  return commit.header.slice(0, at) + scope + commit.header.slice(at + commit.scope!.length);
}

/** The header with its subject replaced (the subject is the end of the header). */
function withSubject(commit: ParsedCommit, subject: string): string {
  return commit.header.slice(0, commit.header.length - commit.subject!.length) + subject;
}

// The lookahead keeps `http://x`, `C:\x`, `a::b` safe (no space, `:`, `/`, `\` after the colon).
const COLON_SPACING_RE = /^(([a-zA-Z]+)(?:\([^()\r\n]+\))?!?)\s*:\s*(?=[^\s:/\\])/;

// The first word when it is a normal word — the only word subject-case rewrites;
// `API`, `GitHub`, `I`, `iOS` do not match and stay reported.
const LOWER_FIRST_WORD_RE = /^(?:A|[A-Z]\p{Ll}+(?:['’-]\p{Ll}+)*)(?=[,;:!?.…]*(?:\s|$))/u;
const SENTENCE_FIRST_WORD_RE = /^[a-z]\p{Ll}*(?:['’-]\p{Ll}+)*(?=[,;:!?.…]*(?:\s|$))/u;

function fixSpacing(commit: ParsedCommit, config: ResolvedConfig): Edit | null {
  const header = commit.header;
  const match = COLON_SPACING_RE.exec(header);
  if (match === null) return null;
  // With a type list, only a type in it may be re-spaced — the type comes from
  // this regex because `commit.type` is null when the spacing broke the header.
  const allowed = allowedList(config, 'type-enum');
  if (allowed.length > 0 && !allowed.some((entry) => entry.toLowerCase() === match[2]!.toLowerCase())) {
    return null;
  }
  const fixed = `${match[1]}: ${header.slice(match[0].length)}`;
  // `format` can report other things; an already correct header changes nothing.
  if (fixed === header) return null;
  return { header: fixed, message: 'Changed the spacing around the colon.' };
}

function fixEnum(
  commit: ParsedCommit,
  config: ResolvedConfig,
  ruleName: 'type-enum' | 'scope-enum',
): Edit | null {
  const isType = ruleName === 'type-enum';
  const value = isType ? commit.type! : commit.scope!;
  const matches = allowedList(config, ruleName).filter((entry) => entry.toLowerCase() === value.toLowerCase());
  // Zero or several matches — no obvious correction.
  if (matches.length !== 1) return null;
  const header = isType ? matches[0]! + commit.header.slice(value.length) : withScope(commit, matches[0]!);
  return { header, message: `Changed the ${isType ? 'type' : 'scope'} "${value}" to "${matches[0]}".` };
}

function fixScopeCase(commit: ParsedCommit, config: ResolvedConfig): Edit | null {
  const scope = commit.scope!;
  const options = ruleOptions<ScopeCaseOptions>(config, 'scope-case')!;
  const fixed = (options.case ?? 'lower') === 'upper' ? scope.toUpperCase() : scope.toLowerCase();
  return { header: withScope(commit, fixed), message: `Changed the scope "${scope}" to "${fixed}".` };
}

function fixPeriod(commit: ParsedCommit): Edit | null {
  const subject = commit.subject!;
  let end = subject.length;
  while (end > 0 && (TRAILING_STOP_RE.test(subject[end - 1]!) || /\s/.test(subject[end - 1]!))) {
    end--;
  }
  // Nothing left (the subject was only stops and spaces) — no correction.
  if (end === 0) return null;
  return {
    header: withSubject(commit, subject.slice(0, end)),
    message: 'Removed the period at the end of the subject.',
  };
}

function fixSubjectCase(commit: ParsedCommit, config: ResolvedConfig): Edit | null {
  const subject = commit.subject!;
  const options = ruleOptions<SubjectCaseOptions>(config, 'subject-case')!;
  const caseOption = options.case ?? 'lower';
  // `upper` would rewrite code names in the subject — never fixed.
  if (caseOption === 'upper') return null;
  const sentence = caseOption === 'sentence';
  const match = (sentence ? SENTENCE_FIRST_WORD_RE : LOWER_FIRST_WORD_RE).exec(subject);
  if (match === null) return null;
  const word = match[0];
  const fixed = (sentence ? word[0]!.toUpperCase() : word[0]!.toLowerCase()) + word.slice(1);
  return {
    header: withSubject(commit, fixed + subject.slice(word.length)),
    message: `Changed "${word}" to "${fixed}" at the start of the subject.`,
  };
}

const FOOTER_MESSAGE = 'Added a blank line before the footers.';

function fixFooterBlank(commit: ParsedCommit, config: ResolvedConfig): Edit | null {
  if (commit.body === null) {
    // The rule reports only when line 1 has text, so the footers start at line 1.
    return { blankBefore: 1, message: FOOTER_MESSAGE };
  }
  const options = ruleOptions<FooterLeadingBlankOptions>(config, 'footer-leading-blank')!;
  // The rule reports only when trailers are glued to the body; the body starts at the
  // first non-blank line after the header, the glued block is its last `count` lines.
  const count = countGluedFooters(commit.body, options);
  const lines = commit.raw.split(/\r?\n/);
  const bodyStart = lines.findIndex((line, index) => index > 0 && line.trim() !== '');
  return { blankBefore: bodyStart + commit.body.split('\n').length - count, message: FOOTER_MESSAGE };
}

interface Correction {
  ruleName: string;
  guarded: boolean;
  fix(commit: ParsedCommit, config: ResolvedConfig): Edit | null;
}

// In the order tried; each fix runs only when its rule reported, so the fields it
// reads are set. First and last are unguarded: they let the parser see the subject
// or footers, so hidden problems may appear.
const CORRECTIONS: readonly Correction[] = [
  { ruleName: 'format', guarded: false, fix: fixSpacing },
  { ruleName: 'type-enum', guarded: true, fix: (commit, config) => fixEnum(commit, config, 'type-enum') },
  { ruleName: 'scope-enum', guarded: true, fix: (commit, config) => fixEnum(commit, config, 'scope-enum') },
  { ruleName: 'scope-case', guarded: true, fix: fixScopeCase },
  { ruleName: 'subject-no-trailing-period', guarded: true, fix: fixPeriod },
  { ruleName: 'subject-case', guarded: true, fix: fixSubjectCase },
  { ruleName: 'footer-leading-blank', guarded: false, fix: fixFooterBlank },
];

// Whether any single rule reports more problems after than before — per rule,
// not in total; a rule without problems counts as 0.
function worsens(before: ValidationReport, after: ValidationReport): boolean {
  const counts = new Map<string, number>();
  for (const result of before.results) counts.set(result.ruleName, result.problems.length);
  return after.results.some((result) => result.problems.length > (counts.get(result.ruleName) ?? 0));
}

// Apply one edit to the text: split keeping the endings (even entries are lines,
// odd ones their endings), map the message line through the lines the cleanup
// keeps, edit that one line, and join — everything else stays byte for byte.
function applyEdit(text: string, commit: ParsedCommit, edit: Edit, editorText: boolean): string {
  const parts = text.split(/(\r?\n)/);
  const lines = parts.filter((_, index) => index % 2 === 0);
  const kept = editorText ? keptLines(lines) : null;
  const messageLine = 'header' in edit ? 0 : edit.blankBefore;
  const partIndex = 2 * (kept === null ? messageLine : kept[messageLine]!);
  if ('header' in edit) {
    // Not `String.replace`: a `$&` in the subject would be read as a replacement pattern.
    const line = parts[partIndex]!;
    const at = line.indexOf(commit.header);
    parts[partIndex] = line.slice(0, at) + edit.header + line.slice(at + commit.header.length);
  } else {
    // The new empty line gets the ending of the line before it (never the first line).
    parts.splice(partIndex, 0, '', parts[partIndex - 1]!);
  }
  return parts.join('');
}

/**
 * Correct the mistakes an enabled rule reports, then validate the result.
 * @param editorText - Whether `text` is raw editor input with git's comments.
 */
export function fixText(text: string, config: ResolvedConfig, editorText: boolean): FixResult {
  const check = (value: string) => validate(editorText ? cleanCommitMessage(value) : value, config);
  const fixes: Fix[] = [];
  let report = check(text);
  for (const correction of CORRECTIONS) {
    if (!report.results.some((result) => result.ruleName === correction.ruleName)) continue;
    const edit = correction.fix(report.commit, config);
    if (edit === null) continue;
    const next = applyEdit(text, report.commit, edit, editorText);
    const nextReport = check(next);
    if (correction.guarded && worsens(report, nextReport)) continue;
    text = next;
    report = nextReport;
    fixes.push({ ruleName: correction.ruleName, message: edit.message });
  }
  return { text, report, fixes };
}
