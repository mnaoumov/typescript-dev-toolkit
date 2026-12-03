/**
 * @file
 *
 * ESLint rule: no-muted-prompt
 *
 * Reports a terminal prompt built on a muted `readline` output: an interface whose `output` is a hand-made `Writable`,
 * or an override of the private `_writeToOutput()` method. Such a prompt shows nothing while a secret is typed, so a
 * paste or a keystroke that never arrived looks the same as one that did. A secret prompt shows one `*` per character.
 *
 * Code that writes a string containing `*` is taken to mask its input and is left alone, and so is an interface
 * created with `terminal: false`, which reads piped input.
 */

import type { TSESTree } from '@typescript-eslint/utils';
import type { Rule } from 'eslint';

import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import { toTSESTreeNode } from './ts-estree-node.ts';

/**
 * Message ID reported for a prompt that shows nothing while it reads.
 */
export const MUTED_PROMPT_MESSAGE_ID = 'mutedPrompt';

const OUTPUT_ARGUMENT_INDEX = 1;
const TERMINAL_ARGUMENT_INDEX = 3;

/**
 * ESLint rule reporting a `readline` prompt whose output is muted instead of masked.
 */
export const noMutedPrompt: Rule.RuleModule = {
  create(context) {
    return {
      'AssignmentExpression[left.property.name=\'_writeToOutput\']'(node: Rule.Node): void {
        reportUnlessMasked(node, toTSESTreeNode(node));
      },
      'CallExpression'(node: Rule.Node): void {
        const callNode = toTSESTreeNode(node) as TSESTree.CallExpression;
        if (getCalledName(callNode.callee) !== 'createInterface') {
          return;
        }
        const terminal = getInterfaceArgument(callNode, 'terminal', TERMINAL_ARGUMENT_INDEX);
        if (terminal?.type === AST_NODE_TYPES.Literal && terminal.value === false) {
          return;
        }
        const output = resolveInitializer(node, getInterfaceArgument(callNode, 'output', OUTPUT_ARGUMENT_INDEX));
        if (output?.type === AST_NODE_TYPES.NewExpression && getCalledName(output.callee) === 'Writable') {
          reportUnlessMasked(node, output);
        }
      }
    };

    function reportUnlessMasked(node: Rule.Node, maskingNode: TSESTree.Node): void {
      const [start, end] = maskingNode.range;
      const isMasked = context.sourceCode.ast.tokens.some((token) => token.range[0] >= start && token.range[1] <= end && (token.type === 'String' || token.type === 'Template') && token.value.includes('*'));
      if (!isMasked) {
        context.report({ messageId: MUTED_PROMPT_MESSAGE_ID, node });
      }
    }

    function resolveInitializer(callNode: Rule.Node, node: null | TSESTree.Node): null | TSESTree.Node {
      if (node?.type !== AST_NODE_TYPES.Identifier) {
        return node;
      }
      const reference = context.sourceCode.getScope(callNode).references.find((candidate) => candidate.identifier.range?.[0] === node.range[0]);
      const definitionNode = reference?.resolved?.defs[0]?.node as TSESTree.Node | undefined;
      return definitionNode?.type === AST_NODE_TYPES.VariableDeclarator ? definitionNode.init : null;
    }
  },
  meta: {
    docs: {
      description: 'Disallow a `readline` prompt with a muted output, which shows nothing while a secret is typed'
    },
    messages: {
      [MUTED_PROMPT_MESSAGE_ID]: 'A muted prompt shows nothing while a secret is typed. Read the keys in raw mode and write one `*` per character instead.'
    },
    schema: [],
    type: 'problem'
  }
};

function getCalledName(callee: TSESTree.Expression): null | string {
  const name = callee.type === AST_NODE_TYPES.MemberExpression ? callee.property : callee;
  return name.type === AST_NODE_TYPES.Identifier ? name.name : null;
}

function getInterfaceArgument(callNode: TSESTree.CallExpression, name: string, index: number): null | TSESTree.Node {
  const firstArgument = callNode.arguments[0];
  if (firstArgument?.type !== AST_NODE_TYPES.ObjectExpression) {
    return callNode.arguments[index] ?? null;
  }
  for (const property of firstArgument.properties) {
    if (property.type === AST_NODE_TYPES.Property && property.key.type === AST_NODE_TYPES.Identifier && property.key.name === name) {
      return property.value;
    }
  }
  return null;
}
