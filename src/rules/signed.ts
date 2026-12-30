import { defineRule } from './define-rule.ts';
import type { RuleProblem } from './types.ts';
import type { SignatureStatus } from '../git.ts';

interface SignedOptions {
  require?: 'present' | 'valid';
}

/** Problems per status — `'good'` never appears: it passes in both modes. */
const FAILURES: Record<Exclude<SignatureStatus, 'good'>, RuleProblem> = {
  none: {
    message: 'Commit is not signed.',
    suggestion: 'Sign your commits with GPG or SSH: git commit -S.',
  },
  bad: {
    message: 'Commit signature is invalid: it does not match the commit content.',
    suggestion: 'Sign the commit again: git commit --amend -S.',
  },
  untrusted: {
    message: 'Commit signature is from an untrusted key.',
    suggestion:
      'Mark the key as trusted in GPG, or list a current key for the signer in gpg.ssh.allowedSignersFile.',
  },
  expired: {
    message: 'Commit signature or its key has expired.',
    suggestion: 'Renew the key, or sign the commit again with a current one.',
  },
  revoked: {
    message: 'Commit is signed with a revoked key.',
    suggestion: 'Sign the commit again with a current key.',
  },
  unchecked: {
    message: "Commit signature could not be checked: the signer's key or the signing tool is missing.",
    suggestion: "Import the signer's GPG key, or set gpg.ssh.allowedSignersFile for SSH signatures.",
  },
};

export const signedRule = defineRule<SignedOptions>({
  meta: {
    name: 'signed',
    description: 'Commit must be signed',
    category: 'git',
    requiresGit: true,
    defaultSeverity: 'error',
  },
  validateOptions(options) {
    if (options.require === undefined) return [];
    if (options.require !== 'present' && options.require !== 'valid') {
      return [{
        message: `"require" must be 'present' or 'valid', got: ${JSON.stringify(options.require)}.`,
      }];
    }
    return [];
  },
  validate({ git, options }) {
    if (git === null) return [];
    // Hand-built metadata (plugin authors) has no `signature`: fall back to
    // the presence flag — a signature that exists but was never checked.
    const status = git.signature ?? (git.signed ? 'unchecked' : 'none');
    const mode = options.require ?? 'present';
    if (status === 'good') return [];
    // 'present' rejects only missing and really-bad signatures; every other
    // state (untrusted, expired, revoked, unchecked) still proves presence.
    if (mode === 'present' && status !== 'none' && status !== 'bad') return [];
    return [FAILURES[status]];
  },
});
