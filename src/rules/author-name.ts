import { defineIdentityPatternRule } from './identity-pattern.ts';

export const authorNameRule = defineIdentityPatternRule({
  name: 'author-name',
  label: 'Author name',
  read: (git) => git.authorName,
  suggestion: 'Configure your git name with: git config user.name "<Your Name>".',
});
