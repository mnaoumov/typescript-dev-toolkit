/**
 * @file
 *
 * ESLint rule: prefer-node-protocol-in-member-require
 *
 * Reports a built-in Node.js module that a member call of `require` names without its `node:` prefix:
 * `window.require('fs')`, `electron.remote.require('vm')`. It is the half `unicorn/prefer-node-protocol` leaves out: that
 * rule reads `import`, `export` and a plain `require(...)`, and never a `require` reached through an object, which is how
 * an Electron renderer reaches Node.
 *
 * The check is syntactic: whatever the object is, its `require` is taken for Node's. Code held in a string is never read,
 * so a test may feed the text of a bundle that names `fs` to a checker. A `require` that is not Node's, and code that has
 * to run on a Node older than 16, which does not know the prefix, take an explained disable comment.
 */

import type { TSESTree } from '@typescript-eslint/utils';
import type { Rule } from 'eslint';

import { AST_NODE_TYPES } from '@typescript-eslint/utils';
import { isBuiltin } from 'node:module';

import { toTSESTreeNode } from './ts-estree-node.ts';

/**
 * Message ID reported for a built-in module named without the prefix.
 */
export const BARE_BUILTIN_IN_MEMBER_REQUIRE_MESSAGE_ID = 'bareBuiltinInMemberRequire';

/**
 * The prefix the rule asks for.
 */
const NODE_PROTOCOL = 'node:';

/**
 * ESLint rule requiring the `node:` prefix on a built-in module passed to a member call of `require`.
 */
export const preferNodeProtocolInMemberRequire: Rule.RuleModule = {
  create(context) {
    return {
      CallExpression(node: Rule.Node): void {
        const { arguments: [moduleArgument], callee } = toTSESTreeNode(node) as TSESTree.CallExpression;
        if (moduleArgument === undefined || !isRequireMember(callee)) {
          return;
        }
        const moduleName = getStaticString(moduleArgument);
        if (moduleName === null || moduleName.startsWith(NODE_PROTOCOL) || !isBuiltin(moduleName)) {
          return;
        }
        const nameStart = moduleArgument.range[0] + 1;
        context.report({
          data: { moduleName },
          fix: (fixer) => fixer.insertTextAfterRange([nameStart, nameStart], NODE_PROTOCOL),
          loc: moduleArgument.loc,
          messageId: BARE_BUILTIN_IN_MEMBER_REQUIRE_MESSAGE_ID
        });
      }
    };
  },
  meta: {
    docs: {
      description: 'Require the `node:` prefix on a built-in Node.js module passed to a member call of `require`'
    },
    fixable: 'code',
    messages: {
      [BARE_BUILTIN_IN_MEMBER_REQUIRE_MESSAGE_ID]: 'Prefer `node:{{moduleName}}` over `{{moduleName}}`.'
    },
    schema: [],
    type: 'suggestion'
  }
};

function getStaticString(node: TSESTree.Node): null | string {
  if (node.type === AST_NODE_TYPES.Literal) {
    return typeof node.value === 'string' ? node.value : null;
  }
  return node.type === AST_NODE_TYPES.TemplateLiteral && node.expressions.length === 0
    ? node.quasis.map((quasi) => quasi.value.cooked).join('')
    : null;
}

function isRequireMember(calleeNode: TSESTree.Expression): boolean {
  const callee = calleeNode.type === AST_NODE_TYPES.TSNonNullExpression ? calleeNode.expression : calleeNode;
  if (callee.type !== AST_NODE_TYPES.MemberExpression) {
    return false;
  }
  return callee.computed
    ? getStaticString(callee.property) === 'require'
    : callee.property.type === AST_NODE_TYPES.Identifier && callee.property.name === 'require';
}
