/**
 * @file
 *
 * The generic in-house ESLint rules, and the plugin that registers them.
 *
 * The generic rules are registered under {@link IN_HOUSE_ESLINT_PLUGIN_NAME}, the name of the package that defines
 * them. A package adding rules of its own registers them under its own name, as a plugin of its own beside
 * {@link inHouseEslintPlugin}.
 */

import type { ESLint } from 'eslint';

import { erasableSyntaxOnly } from './erasable-syntax-only.ts';
import { noAsyncCallbackToUnsafeReturn } from './no-async-callback-to-unsafe-return.ts';
import { noChildProcessShell } from './no-child-process-shell.ts';
import { noDirectDisposeCall } from './no-direct-dispose-call.ts';
import { noJsdocTagInCode } from './no-jsdoc-tag-in-code.ts';
import { noJudgingWords } from './no-judging-words.ts';
import { noKeywordIdentifiers } from './no-keyword-identifiers.ts';
import { noMutedPrompt } from './no-muted-prompt.ts';
import { noTopLevelGlobal } from './no-top-level-global.ts';
import { noUndefinedReturnType } from './no-undefined-return-type.ts';
import { noUnresolvedJsdocLink } from './no-unresolved-jsdoc-link.ts';
import { noUnsafeClassInstanceAssignment } from './no-unsafe-class-instance-assignment.ts';
import { noUnusedParamsMembers } from './no-unused-params-members.ts';
import { noUsedUnderscoreVariables } from './no-used-underscore-variables.ts';
import { paramsOptionsNameMatch } from './params-options-name-match.ts';
import { preferDedent } from './prefer-dedent.ts';
import { preferDefaultParameters } from './prefer-default-parameters.ts';
import { preferLogicalOperatorOverTernary } from './prefer-logical-operator-over-ternary.ts';
import { preferNodeProtocolInMemberRequire } from './prefer-node-protocol-in-member-require.ts';
import { preferNoopAsync } from './prefer-noop-async.ts';
import { preferSpread } from './prefer-spread.ts';
import { readonlyInterfaceMembers } from './readonly-interface-members.ts';
import { readonlyMemberArrays } from './readonly-member-arrays.ts';
import { requireInteractiveCommitTool } from './require-interactive-commit-tool.ts';
import { requireMethodTemplate } from './require-method-template.ts';
import { requireSuperCall } from './require-super-call.ts';

/**
 * The namespace the generic in-house rules are registered under: the name of the package that defines them.
 */
export const IN_HOUSE_ESLINT_PLUGIN_NAME = 'typescript-dev-toolkit';

/**
 * The generic in-house rules, keyed by their name inside {@link IN_HOUSE_ESLINT_PLUGIN_NAME}.
 */
export const genericInHouseEslintRules: NonNullable<ESLint.Plugin['rules']> = {
  'erasable-syntax-only': erasableSyntaxOnly,
  'no-async-callback-to-unsafe-return': noAsyncCallbackToUnsafeReturn,
  'no-child-process-shell': noChildProcessShell,
  'no-direct-dispose-call': noDirectDisposeCall,
  'no-jsdoc-tag-in-code': noJsdocTagInCode,
  'no-judging-words': noJudgingWords,
  'no-keyword-identifiers': noKeywordIdentifiers,
  'no-muted-prompt': noMutedPrompt,
  'no-top-level-global': noTopLevelGlobal,
  'no-undefined-return-type': noUndefinedReturnType,
  'no-unresolved-jsdoc-link': noUnresolvedJsdocLink,
  'no-unsafe-class-instance-assignment': noUnsafeClassInstanceAssignment,
  'no-unused-params-members': noUnusedParamsMembers,
  'no-used-underscore-variables': noUsedUnderscoreVariables,
  'params-options-name-match': paramsOptionsNameMatch,
  'prefer-dedent': preferDedent,
  'prefer-default-parameters': preferDefaultParameters,
  'prefer-logical-operator-over-ternary': preferLogicalOperatorOverTernary,
  'prefer-node-protocol-in-member-require': preferNodeProtocolInMemberRequire,
  'prefer-noop-async': preferNoopAsync,
  'prefer-spread': preferSpread,
  'readonly-interface-members': readonlyInterfaceMembers,
  'readonly-member-arrays': readonlyMemberArrays,
  'require-interactive-commit-tool': requireInteractiveCommitTool,
  'require-method-template': requireMethodTemplate,
  'require-super-call': requireSuperCall
};

/**
 * The ESLint plugin registering the generic in-house rules alone, for a project that adds none of its own.
 */
export const inHouseEslintPlugin: ESLint.Plugin = {
  rules: genericInHouseEslintRules
};
