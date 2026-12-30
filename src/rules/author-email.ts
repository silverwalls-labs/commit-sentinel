import { defineIdentityPatternRule } from './identity-pattern.ts';

export const authorEmailRule = defineIdentityPatternRule({
  name: 'author-email',
  label: 'Author email',
  read: (git) => git.authorEmail,
  suggestion: 'Configure your git email with: git config user.email "<valid-email>".',
});
