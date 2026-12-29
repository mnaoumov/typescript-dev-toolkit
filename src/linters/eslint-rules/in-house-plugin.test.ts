import {
  describe,
  expect,
  it
} from 'vitest';

import {
  genericInHouseEslintRules,
  IN_HOUSE_ESLINT_PLUGIN_NAME,
  inHouseEslintPlugin
} from './in-house-plugin.ts';

describe('in-house plugin', () => {
  it('should keep the namespace existing disable comments name', () => {
    expect(IN_HOUSE_ESLINT_PLUGIN_NAME).toBe('typescript-dev-toolkit');
  });

  it('should register every generic rule', () => {
    expect(Object.keys(genericInHouseEslintRules).sort()).toEqual([
      'erasable-syntax-only',
      'no-async-callback-to-unsafe-return',
      'no-child-process-shell',
      'no-direct-dispose-call',
      'no-jsdoc-tag-in-code',
      'no-judging-words',
      'no-keyword-identifiers',
      'no-muted-prompt',
      'no-top-level-global',
      'no-undefined-return-type',
      'no-unresolved-jsdoc-link',
      'no-unsafe-class-instance-assignment',
      'no-unused-params-members',
      'no-used-underscore-variables',
      'params-options-name-match',
      'prefer-dedent',
      'prefer-default-parameters',
      'prefer-logical-operator-over-ternary',
      'prefer-node-protocol-in-member-require',
      'prefer-noop-async',
      'prefer-spread',
      'readonly-interface-members',
      'readonly-member-arrays',
      'require-interactive-commit-tool',
      'require-method-template',
      'require-super-call'
    ]);
    expect(inHouseEslintPlugin.rules).toBe(genericInHouseEslintRules);
  });
});
