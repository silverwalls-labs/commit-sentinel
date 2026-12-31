import type { ResolvedConfig } from '../config/loader.ts';
import { validate, type RuleResult } from '../runner.ts';

interface Prompts {
  ask(label: string): Promise<string>;
  write(text: string): void;
  signOff(): Promise<string>;
}

function describe(result: RuleResult): string {
  return result.problems.map(problem =>
    `${result.severity} (${result.ruleName}): ${problem.message}\n`,
  ).join('');
}

/** Check only the field being entered until the whole message is available. */
export async function composeMessage(config: ResolvedConfig, prompts: Prompts): Promise<string> {
  const { rules } = config;
  const types = (rules['type-enum']?.options as { allowed?: string[] } | undefined)?.allowed;
  const scopes = (rules['scope-enum']?.options as { allowed?: string[] } | undefined)?.allowed;
  // A nonempty placeholder lets the parser recognize the type and scope.
  let type = '';
  let scope = '';
  let subject = 'x';
  let body = '';
  let breaking = '';
  let signOff = '';
  let reference = '';

  function message(): string {
    const header = type + (scope ? `(${scope})` : '') + (breaking ? '!' : '') + ': ' + subject;
    const footers = [
      breaking && `BREAKING CHANGE: ${breaking}`,
      signOff && `Signed-off-by: ${signOff}`,
      reference && `Refs: ${reference}`,
    ].filter(Boolean).join('\n');
    return [header, body, footers].filter(Boolean).join('\n\n');
  }

  async function field(
    label: string,
    set: (value: string) => void | Promise<void>,
    relevant: string[],
    choices?: string[],
  ): Promise<void> {
    const menu = choices ? ' [' + choices.map((v, i) => `${i + 1}. ${v}`).join(', ') + ']' : '';
    for (;;) {
      const answer = (await prompts.ask(label + menu + ': ')).trim();
      const value = choices && /^[1-9]\d*$/.test(answer) && !choices.includes(answer)
        ? choices[Number(answer) - 1] ?? answer
        : answer;
      await set(value);
      const report = validate(message(), config);
      // Menus and mandatory fields constrain the input even at warn severity.
      const errors = report.results.filter(r => relevant.includes(r.ruleName) &&
        (r.severity === 'error' || ['type-enum', 'scope-enum', 'scope-required', 'body-required'].includes(r.ruleName)));
      if (errors.length) {
        for (const error of errors) prompts.write(describe(error));
        continue;
      }
      // Even with format disabled, avoid accepting a different field (e.g.
      // "fix(api)" as a type) or a header the parser cannot split.
      if (report.commit.type !== type || report.commit.scope !== (scope || null) ||
          report.commit.subject !== subject) {
        prompts.write('Use a type, an optional scope and a non-empty subject.\n');
        continue;
      }
      return;
    }
  }

  await field('Type', v => { type = v; }, ['format', 'type-enum'], types);
  const scopeRules = ['format', 'scope-enum', 'scope-case', 'scope-pattern', 'scope-required'];
  // A finite allow-list can be ruled out entirely by other scope constraints.
  const usable = scopes?.filter(candidate => {
    const report = validate(`${type}(${candidate}): ${subject}`, config);
    return report.commit.scope === candidate &&
      !report.results.some(r => r.severity === 'error' && scopeRules.includes(r.ruleName));
  });
  if (usable?.length === 0) {
    if (rules['scope-required']) throw new Error('No allowed scope satisfies the active rules.');
  } else {
    await field(rules['scope-required'] ? 'Scope (required)' : 'Scope (optional)',
      v => { scope = v; }, scopeRules, usable);
  }
  await field('Subject', v => { subject = v; }, [
    'format', 'subject-min-length', 'subject-max-length', 'subject-case',
    'subject-no-trailing-period', 'header-max-length',
  ]);
  const max = (rules['body-max-line-length']?.options as { max?: number } | undefined)?.max;
  const limit = max ? `, max ${max} characters per line` : '';
  await field(`Body (${rules['body-required'] ? 'required' : 'optional'}${limit}, :multi for multiple lines)`,
    async value => {
      if (value !== ':multi') {
        body = value;
        return;
      }
      prompts.write('Enter the body. End with a single dot on its own line.\n');
      const lines: string[] = [];
      body = '';
      for (;;) {
        const line = (await prompts.ask('> ')).trimEnd();
        if (line === '.') break;
        lines.push(line);
        body = lines.join('\n');
        const error = validate(message(), config).results.find(r =>
          r.ruleName === 'body-max-line-length' && r.severity === 'error');
        if (error) {
          prompts.write(describe(error));
          lines.pop();
        }
      }
      body = lines.join('\n').trim();
    }, ['body-required', 'body-min-length', 'body-max-line-length']);

  if (rules['breaking-change']) {
    await field('BREAKING CHANGE (optional)', v => { breaking = v; },
      ['breaking-change', 'header-max-length', 'footer-max-line-length']);
  }
  if (rules['signed-off-by']) {
    const identity = await prompts.signOff();
    await field(`Signed-off-by [${identity || 'Name <email>'}]`, v => { signOff = v || identity; },
      ['signed-off-by', 'footer-max-line-length']);
  }
  if (rules['references-required'] &&
      validate(message(), config).results.some(r => r.ruleName === 'references-required')) {
    await field('Issue reference (e.g. #42)', v => { reference = v; },
      ['references-required', 'footer-max-line-length']);
  }

  // A plugin or a whole-message rule can still reject the completed draft.
  const draft = message();
  const report = validate(draft, config);
  for (const result of report.results) prompts.write(describe(result));
  if (!report.valid) throw new Error('The message failed validation. No commit was made.');
  return draft;
}
