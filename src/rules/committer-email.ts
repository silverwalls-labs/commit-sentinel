import { defineIdentityPatternRule } from './identity-pattern.ts';

export const committerEmailRule = defineIdentityPatternRule({
  name: 'committer-email',
  label: 'Committer email',
  read: (git) => git.committerEmail,
  suggestion:
    'Configure your git email with: git config user.email "<valid-email>". ' +
    'Commits made or merged on github.com have noreply@github.com as committer.',
});
