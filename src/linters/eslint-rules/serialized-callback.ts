/**
 * @file
 *
 * The `ignoreInsideCallsTo` option shared by the rules whose fix adds an import (`prefer-dedent`, `prefer-noop-async`).
 *
 * It names functions whose callback arguments are serialized and run elsewhere (an Obsidian test's `evalInObsidian`),
 * where the module's imports are not in scope. Code inside a function nested in the arguments of such a call is not
 * reported, because the import the fix adds would not exist where it runs.
 */
import type { TSESTree } from '@typescript-eslint/utils';

import { AST_NODE_TYPES } from '@typescript-eslint/utils';

/**
 * Options of a rule that takes `ignoreInsideCallsTo`.
 */
export interface IgnoreInsideCallsToOptions {
  /**
   * Names of functions whose callback arguments run where the module's imports are not in scope. Code inside a
   * function nested in the arguments of a call to one of them is not reported. A name matches a bare callee
   * (`evalInObsidian(...)`) and the property of a member callee (`helpers.evalInObsidian(...)`).
   */
  readonly ignoreInsideCallsTo?: readonly string[];
}

const FUNCTION_NODE_TYPES: ReadonlySet<AST_NODE_TYPES> = new Set([
  AST_NODE_TYPES.ArrowFunctionExpression,
  AST_NODE_TYPES.FunctionDeclaration,
  AST_NODE_TYPES.FunctionExpression
]);

/**
 * The rule-options schema of an object holding only `ignoreInsideCallsTo`.
 */
export const IGNORE_INSIDE_CALLS_TO_SCHEMA = {
  additionalProperties: false,
  properties: {
    ignoreInsideCallsTo: {
      items: { type: 'string' },
      type: 'array',
      uniqueItems: true
    }
  },
  type: 'object'
} as const;

/**
 * Checks whether a node is inside a function nested in the arguments of a call to one of the named functions.
 *
 * A name matches a bare callee (`evalInObsidian(...)`) and the non-computed property of a member callee
 * (`helpers.evalInObsidian(...)`). A function inside the callee itself does not count.
 *
 * @param node - The node to check.
 * @param ignoredCalleeNames - The names of the functions whose callbacks run elsewhere.
 * @returns `true` if the node runs inside such a callback.
 */
export function isInsideIgnoredCallback(node: TSESTree.Node, ignoredCalleeNames: ReadonlySet<string>): boolean {
  if (ignoredCalleeNames.size === 0) {
    return false;
  }
  let isInsideFunction = false;
  let child = node;
  for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (FUNCTION_NODE_TYPES.has(parent.type)) {
      isInsideFunction = true;
    } else if (isInsideFunction && parent.type === AST_NODE_TYPES.CallExpression && parent.callee !== child) {
      const name = getCalleeName(parent.callee);
      if (name !== null && ignoredCalleeNames.has(name)) {
        return true;
      }
    }
  }
  return false;
}

function getCalleeName(callee: TSESTree.Expression): null | string {
  if (callee.type === AST_NODE_TYPES.Identifier) {
    return callee.name;
  }
  return callee.type === AST_NODE_TYPES.MemberExpression && !callee.computed && callee.property.type === AST_NODE_TYPES.Identifier
    ? callee.property.name
    : null;
}
