/**
 * @file
 *
 * ESLint rule: no-child-process-shell
 *
 * Reports a `node:child_process` call (`spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync`, `fork`)
 * whose options object sets `shell` to anything but `false`. A shell command line has to be quoted for the shell that
 * runs it, and `cmd.exe` quotes unlike every other shell, so each hand-rolled shell spawn is one more place to get that
 * wrong. Commands go through the shared `exec` of `@mnaoumov/typescript-dev-toolkit/exec`, which does the quoting once;
 * the one module that has to spawn a shell itself says why in an explained disable.
 *
 * The check is syntactic: the callee's name, and an options object written inline or held by a `const` initialized
 * with an object literal. A spread is not followed.
 */

import type { TSESTree } from '@typescript-eslint/utils';
import type { Rule } from 'eslint';

import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import { toTSESTreeNode } from './ts-estree-node.ts';

/**
 * Message ID reported for a `child_process` call that runs its command through a shell.
 */
export const CHILD_PROCESS_SHELL_MESSAGE_ID = 'childProcessShell';

const CHILD_PROCESS_FUNCTION_NAMES = new Set(['exec', 'execFile', 'execFileSync', 'execSync', 'fork', 'spawn', 'spawnSync']);

/**
 * ESLint rule reporting a `child_process` call with a `shell` option.
 */
export const noChildProcessShell: Rule.RuleModule = {
  create(context) {
    return {
      CallExpression(node: Rule.Node): void {
        const callNode = toTSESTreeNode(node) as TSESTree.CallExpression;
        const name = getCalledName(callNode.callee);
        if (name === null || !CHILD_PROCESS_FUNCTION_NAMES.has(name)) {
          return;
        }
        for (const argument of callNode.arguments) {
          const shell = findShellProperty(resolveInitializer(node, argument));
          if (shell && !isDisabledShellValue(shell.value)) {
            context.report({ data: { name }, loc: shell.loc, messageId: CHILD_PROCESS_SHELL_MESSAGE_ID });
          }
        }
      }
    };

    function resolveInitializer(callNode: Rule.Node, node: TSESTree.Node): null | TSESTree.Node {
      if (node.type !== AST_NODE_TYPES.Identifier) {
        return node;
      }
      const reference = context.sourceCode.getScope(callNode).references.find((candidate) => candidate.identifier.range?.[0] === node.range[0]);
      const definitionNode = reference?.resolved?.defs[0]?.node as TSESTree.Node | undefined;
      return definitionNode?.type === AST_NODE_TYPES.VariableDeclarator ? definitionNode.init : null;
    }
  },
  meta: {
    docs: {
      description: 'Disallow a `child_process` call that runs its command through a shell, outside the shared `exec`'
    },
    messages: {
      [CHILD_PROCESS_SHELL_MESSAGE_ID]: '`{{name}}` with a `shell` option quotes the command line by hand. Run it through `exec` from `@mnaoumov/typescript-dev-toolkit/exec`, or pass the program and its arguments without a shell.'
    },
    schema: [],
    type: 'problem'
  }
};

function findShellProperty(node: null | TSESTree.Node): null | TSESTree.Property {
  if (node?.type !== AST_NODE_TYPES.ObjectExpression) {
    return null;
  }
  for (const property of node.properties) {
    if (property.type === AST_NODE_TYPES.Property && !property.computed && getKeyName(property.key) === 'shell') {
      return property;
    }
  }
  return null;
}

function getCalledName(callee: TSESTree.Expression): null | string {
  const name = callee.type === AST_NODE_TYPES.MemberExpression && !callee.computed ? callee.property : callee;
  return name.type === AST_NODE_TYPES.Identifier ? name.name : null;
}

function getKeyName(key: TSESTree.Node): null | string {
  if (key.type === AST_NODE_TYPES.Identifier) {
    return key.name;
  }
  return key.type === AST_NODE_TYPES.Literal && typeof key.value === 'string' ? key.value : null;
}

function isDisabledShellValue(value: TSESTree.Node): boolean {
  return (value.type === AST_NODE_TYPES.Literal && value.value === false) || (value.type === AST_NODE_TYPES.Identifier && value.name === 'undefined');
}
