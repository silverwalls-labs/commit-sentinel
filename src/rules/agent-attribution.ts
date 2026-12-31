import { defineRule } from './define-rule.ts';

interface AgentAttributionOptions {
  allow?: string[];
  patterns?: string[];
}

interface AgentEntry {
  label: string;
  /** Regex source for the agent name, embedded as `(?:${name})` before use. */
  name: string;
  /** Lowercase substrings searched in the lowercased trailer value. */
  accounts: string[];
  /** Marks names that are also a common word or a person's name. */
  commonWord?: boolean;
}

const KNOWN_AGENTS: ReadonlyMap<string, AgentEntry> = new Map([
  ['claude', { label: 'Claude Code', name: 'claude', accounts: ['noreply@anthropic.com'] }],
  ['copilot', {
    label: 'GitHub Copilot',
    name: 'copilot',
    accounts: ['copilot@github.com', '+copilot@users.noreply.github.com'],
  }],
  ['cursor', {
    label: 'Cursor',
    name: 'cursor',
    accounts: ['cursoragent@cursor.com', 'noreply@cursor.com'],
  }],
  ['gemini', {
    label: 'Gemini',
    name: 'gemini',
    accounts: ['gemini@google.com', 'gemini-code-assist[bot]@'],
  }],
  ['codex', {
    label: 'Codex',
    name: 'codex',
    accounts: ['noreply@openai.com', 'codex@openai.com'],
  }],
  ['vibe', {
    label: 'Mistral Vibe',
    name: 'vibe|mistral|devstral|codestral',
    accounts: ['vibe@mistral.ai'],
  }],
  ['aider', { label: 'Aider', name: 'aider', accounts: ['noreply@aider.chat'] }],
  ['opencode', {
    label: 'OpenCode',
    name: 'opencode',
    accounts: ['noreply@opencode.ai', 'opencode@sst.dev'],
  }],
  ['windsurf', {
    label: 'Windsurf',
    name: 'windsurf|cascade',
    accounts: ['cascade@windsurf.com'],
  }],
  ['openhands', {
    label: 'OpenHands',
    name: 'openhands',
    accounts: [
      'openhands@all-hands.dev',
      'contact@all-hands.dev',
      'openhands-agent@users.noreply.github.com',
    ],
    commonWord: true,
  }],
  ['antigravity', { label: 'Antigravity', name: 'antigravity', accounts: [] }],
  ['kiro', { label: 'Kiro', name: 'kiro', accounts: [], commonWord: true }],
  ['devin', {
    label: 'Devin',
    name: 'devin',
    accounts: ['devin-ai-integration[bot]', 'noreply@cognition.ai'],
    commonWord: true,
  }],
  ['jules', {
    label: 'Jules',
    name: 'jules',
    accounts: ['google-labs-jules[bot]'],
    commonWord: true,
  }],
  ['junie', {
    label: 'Junie',
    name: 'junie',
    accounts: ['junie@jetbrains.com'],
    commonWord: true,
  }],
  ['cline', {
    label: 'Cline',
    name: 'cline',
    accounts: ['noreply@cline.bot', 'bot@cline.bot', 'cline@users.noreply.github.com'],
    commonWord: true,
  }],
  ['roo', {
    label: 'Roo Code',
    name: 'roo',
    accounts: ['roomote@roocode.com'],
    commonWord: true,
  }],
  ['goose', {
    label: 'Goose',
    name: 'goose',
    accounts: ['opensource@block.xyz', 'goose@aaif.dev'],
    commonWord: true,
  }],
  ['amp', { label: 'Amp', name: 'amp', accounts: ['amp@ampcode.com'], commonWord: true }],
  ['open-swe', {
    label: 'Open SWE',
    name: 'open[ -]swe',
    accounts: ['open-swe@users.noreply.github.com', 'open-swe[bot]@'],
  }],
  ['amazon-q', { label: 'Amazon Q', name: 'amazon[ -]q', accounts: [] }],
  ['coderabbit', {
    label: 'CodeRabbit',
    name: 'coderabbit(?:ai)?',
    accounts: ['noreply@coderabbit.ai', 'coderabbitai[bot]@'],
  }],
  ['chatgpt', {
    label: 'ChatGPT',
    name: 'chatgpt|gpt-\\d[\\w.]*',
    accounts: ['chatgpt@openai.com'],
  }],
  ['deepseek', { label: 'DeepSeek', name: 'deepseek', accounts: [] }],
  ['qwen', { label: 'Qwen', name: 'qwen[\\w.]*', accounts: [] }],
  ['grok', { label: 'Grok', name: 'grok', accounts: ['noreply@x.ai'] }],
  ['kimi', { label: 'Kimi', name: 'kimi', accounts: [], commonWord: true }],
  ['glm', { label: 'GLM', name: 'glm', accounts: [] }],
  ['llama', { label: 'Llama', name: 'llama', accounts: [] }],
  ['llm', {
    label: 'LLM',
    name: 'llms?|(?:ai|coding)[ -](?:coding[ -])?(?:agent|assistant|model|tool)',
    accounts: [],
  }],
]);

export const KNOWN_AGENT_IDS: ReadonlySet<string> = new Set(KNOWN_AGENTS.keys());

function compileRegExp(source: string, flags: string): RegExp {
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
  return new RegExp(source, flags);
}

const VERB_SOURCE = 'authored|developed|generated|created|written|drafted|implemented|made|built';

/**
 * Authorship trailer tokens: an optional `ai-`/`agent-`/`co-` prefix, a VERB,
 * then `-by`/`-with`/`-using`, plus the literal AI tokens. `Assisted-by`
 * matches none of these forms (`assisted` is not a VERB), so it stays accepted.
 */
const TRAILER_TOKEN_SOURCE =
  `(?:(?:ai|agent|co)-)?(?:${VERB_SOURCE})-(?:by|with|using)` +
  '|ai-assistant|ai-agent|ai-model|ai-tool|ai-assisted-by';

/**
 * (A) Authorship trailer line: optional leading blanks, token, optional blanks
 * around `:`, then the value. No end anchor: `.` stops at the first line
 * terminator (`\r`, U+2028, U+2029), so CRLF input still matches.
 */
const TRAILER_LINE_RE = compileRegExp(
  `^[ \\t]*(?:${TRAILER_TOKEN_SOURCE})[ \\t]*:[ \\t]*(.*)`,
  'i',
);

/** (C) `Signed-off-by` line — checked by account only; value ends at the first line terminator. */
const SIGNOFF_LINE_RE = /^[ \t]*signed-off-by[ \t]*:[ \t]*(.*)/i;

/**
 * (B) Phrase line start: non-word characters and underscores (Markdown
 * emphasis, e.g. `_Generated by …_`), optional `co-`, VERB, preposition.
 */
const PHRASE_PREFIX_SOURCE =
  `^[\\W_]*(?:co-)?(?:${VERB_SOURCE})[ \\t]+(?:with|by|using|via)[ \\t]+`;

const VENDOR_SOURCE = '(?:github|openai|google|mistral)';

/**
 * Words that may follow the agent name in a phrase, plus a version. The version
 * is one token: the trailing lookahead keeps it from being re-split mid-token,
 * so each word can be read in one way only and hostile input fails fast.
 */
const PHRASE_FOLLOWER_SOURCE =
  '(?:code|cli|agent|app|ai|opus|sonnet|haiku|fable|v?\\d[\\w.-]*(?![\\w.-]))';

/** (B) Phrase end: any number of follower words, optional blanks, then a terminator. */
const PHRASE_SUFFIX_SOURCE =
  `(?:[ \\t]+${PHRASE_FOLLOWER_SOURCE})*[ \\t]*(?:\\r?$|[\\]().,*_]|on behalf of|assistance)`;

/** (A) fallbacks: display name is exactly `AI`, or ends with the word `agent`. */
const LLM_EXACT_AI_RE = /^ai$/i;
const LLM_AGENT_SUFFIX_RE = /[ -]agent(?:\[bot\])?$/i;

interface CompiledAgent {
  accounts: string[];
  /** (A) whole-word name search in the display name (non-commonWord agents). */
  displayNameRe: RegExp | null;
  /** (A) whole display name is `<name>` + space/hyphen + `ai|agent|bot|code|cli` (+ optional `[bot]`). */
  commonWordNameRe: RegExp | null;
  /** (A) value starts with the name as a whole word (commonWord agents, no `<` in value). */
  commonWordStartRe: RegExp | null;
  /** (B) phrase line matcher. */
  phraseRe: RegExp;
}

function agentSpecSource(agent: AgentEntry): string {
  if (agent.commonWord === true) {
    // `[` directly followed by the name (a link), or the name followed by a suffix word.
    return `(?:\\[(?:${agent.name})|(?:${agent.name})[ \\t]+(?:ai|agent|bot|code|cli))`;
  }
  // Optional `[` (touching the next word), optional vendor word, then the name.
  return `\\[?(?:${VENDOR_SOURCE}[ \\t]+)?(?:${agent.name})`;
}

const COMPILED_AGENTS: ReadonlyMap<string, CompiledAgent> = new Map(
  [...KNOWN_AGENTS].map(([id, agent]): [string, CompiledAgent] => {
    const commonWord = agent.commonWord === true;
    return [
      id,
      {
        accounts: agent.accounts,
        displayNameRe: commonWord
          ? null
          : compileRegExp(`(?<![\\w-])(?:${agent.name})\\b`, 'i'),
        commonWordNameRe: commonWord
          ? compileRegExp(`^(?:${agent.name})[ -](?:ai|agent|bot|code|cli)(?:\\[bot\\])?$`, 'i')
          : null,
        commonWordStartRe: commonWord
          ? compileRegExp(`^(?:${agent.name})\\b`, 'i')
          : null,
        phraseRe: compileRegExp(
          PHRASE_PREFIX_SOURCE + agentSpecSource(agent) + PHRASE_SUFFIX_SOURCE,
          'i',
        ),
      },
    ];
  }),
);

/**
 * Collect every agent that matches one line, in table order. Authorship
 * trailers (A) match by account or display name, `Signed-off-by` (C) by
 * account only, and phrase lines (B) by name. When no agent matches an
 * authorship trailer, the generic `llm` entry catches display names that are
 * exactly `AI` or end with the word `agent`.
 */
function matchLineAgents(line: string): string[] {
  const matched = new Set<string>();

  const trailer = TRAILER_LINE_RE.exec(line);
  const signoff = trailer === null ? SIGNOFF_LINE_RE.exec(line) : null;
  if (trailer !== null || signoff !== null) {
    const value = (trailer ?? signoff)![1]!;
    const lowerValue = value.toLowerCase();
    const angle = value.indexOf('<');
    const displayName = (angle === -1 ? value : value.slice(0, angle)).trim();
    for (const [id, agent] of KNOWN_AGENTS) {
      const compiled = COMPILED_AGENTS.get(id)!;
      if (compiled.accounts.some((account) => lowerValue.includes(account))) {
        matched.add(id);
        continue;
      }
      if (signoff !== null) continue;
      if (agent.commonWord === true) {
        if (compiled.commonWordNameRe!.test(displayName)) {
          matched.add(id);
        } else if (angle === -1 && compiled.commonWordStartRe!.test(value)) {
          matched.add(id);
        }
      } else if (compiled.displayNameRe!.test(displayName)) {
        matched.add(id);
      }
    }
    if (
      trailer !== null &&
      matched.size === 0 &&
      (LLM_EXACT_AI_RE.test(displayName) || LLM_AGENT_SUFFIX_RE.test(displayName))
    ) {
      matched.add('llm');
    }
  }

  for (const [id, compiled] of COMPILED_AGENTS) {
    if (compiled.phraseRe.test(line)) matched.add(id);
  }

  return [...KNOWN_AGENTS.keys()].filter((id) => matched.has(id));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export const agentAttributionRule = defineRule<AgentAttributionOptions>({
  meta: {
    name: 'agent-attribution',
    description: 'AI help may only be credited with an Assisted-by trailer',
    category: 'content',
    requiresGit: false,
    defaultSeverity: 'error',
  },
  validateOptions(options) {
    const problems: { message: string; suggestion?: string }[] = [];

    const allowValid = options.allow === undefined || isStringArray(options.allow);
    if (!allowValid) {
      problems.push({
        message: '"allow" must be an array of agent ID strings.',
        suggestion: 'Check the agent-attribution allow option in your config.',
      });
    }

    const patternsValid = options.patterns === undefined || isStringArray(options.patterns);
    if (!patternsValid) {
      problems.push({
        message: '"patterns" must be an array of regex strings.',
        suggestion: 'Check the agent-attribution patterns option in your config.',
      });
    }

    if (allowValid && options.allow !== undefined) {
      const allowSet = new Set(options.allow);
      const unknownIds = [...allowSet].filter((id) => !KNOWN_AGENTS.has(id));
      if (unknownIds.length > 0) {
        const label = unknownIds.length === 1 ? 'Unknown agent ID' : 'Unknown agent IDs';
        const quoted = unknownIds.map((id) => `"${id}"`).join(', ');
        problems.push({
          message: `${label} ${quoted} in allow list. Known agents: ${[...KNOWN_AGENTS.keys()].join(', ')}.`,
          suggestion: 'Check the agent-attribution allow option in your config.',
        });
      }
    }

    if (patternsValid && options.patterns !== undefined) {
      for (const patternStr of options.patterns) {
        try {
          // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
          new RegExp(patternStr, 'im');
        } catch {
          problems.push({
            message: `Invalid agent-attribution pattern: "${patternStr}".`,
            suggestion: 'Check the regex syntax in your config.',
          });
        }
      }
    }

    return problems;
  },
  validate({ commit, options }) {
    const problems: { message: string; suggestion?: string }[] = [];
    const allowSet = new Set(options.allow ?? []);
    const reported = new Set<string>();

    for (const line of commit.raw.split('\n')) {
      const matched = matchLineAgents(line);
      if (matched.length === 0) continue;
      // A line naming several agents is accepted when any of them is allowed.
      if (matched.some((id) => allowSet.has(id))) continue;
      const first = matched[0]!;
      if (reported.has(first)) continue;
      reported.add(first);
      const label = KNOWN_AGENTS.get(first)!.label;
      problems.push({
        message: `Found ${label} attribution marker.`,
        suggestion: `Use "Assisted-by: ${label}" instead, or add "${first}" to the allow list.`,
      });
    }

    for (const patternStr of options.patterns ?? []) {
      let re: RegExp;
      try {
        // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
        re = new RegExp(patternStr, 'im');
      } catch {
        problems.push({
          message: `Invalid agent-attribution pattern: "${patternStr}".`,
          suggestion: 'Check the regex syntax in your config.',
        });
        continue;
      }

      if (re.test(commit.raw)) {
        problems.push({
          message: `Found a match for the custom agent-attribution pattern /${patternStr}/.`,
          suggestion: 'Remove the matching attribution marker.',
        });
      }
    }

    return problems;
  },
});
