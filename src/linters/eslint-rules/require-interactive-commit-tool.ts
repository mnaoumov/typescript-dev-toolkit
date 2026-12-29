/**
 * @file
 *
 * ESLint rule: require-interactive-commit-tool
 *
 * Reports a commit prompt (`czg`, `cz`, `git-cz`) run through the shared `exec` or `execFromRoot` without
 * `isInteractive: true`. By default `exec` gives its child a closed stdin, so the tool prints its first question and
 * exits with `readline was closed`: `npm run commit` can never make a commit.
 *
 * The check is syntactic. It reads the tool from a command written inline: a string, an array of strings, or
 * `resolveToolCommand({ tool })`, after a package runner such as `npx` and its flags. An options argument that is not
 * an object literal, or that spreads another object, is not followed.
 */

import type { TSESTree } from '@typescript-eslint/utils';
import type { Rule } from 'eslint';

import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import { toTSESTreeNode } from './ts-estree-node.ts';

/**
 * Message ID reported for a commit prompt that gets a closed stdin.
 */
export const COMMIT_TOOL_NOT_INTERACTIVE_MESSAGE_ID = 'commitToolNotInteractive';

const COMMIT_TOOLS = new Set(['cz', 'czg', 'git-cz']);
const EXEC_FUNCTION_NAMES = new Set(['exec', 'execFromRoot']);
const INTERACTIVE_OPTION = 'isInteractive: true';
const RUNNER_WORDS = new Set(['bun', 'bunx', 'dlx', 'exec', 'npm', 'npx', 'pnpm', 'x', 'yarn']);

/**
 * ESLint rule reporting a commit prompt run without a terminal.
 */
export const requireInteractiveCommitTool: Rule.RuleModule = {
  create(context) {
    return {
      CallExpression(node: Rule.Node): void {
        const callNode = toTSESTreeNode(node) as TSESTree.CallExpression;
        const [command, options] = callNode.arguments;
        if (!command || !EXEC_FUNCTION_NAMES.has(getCalledName(callNode.callee) ?? '')) {
          return;
        }
        const tool = getWords(command).find((word) => !word.startsWith('-') && !RUNNER_WORDS.has(word));
        if (tool === undefined || !COMMIT_TOOLS.has(tool)) {
          return;
        }
        if (!options) {
          report(node, tool, (fixer) => fixer.insertTextAfterRange(command.range, `, { ${INTERACTIVE_OPTION} }`));
          return;
        }
        if (options.type !== AST_NODE_TYPES.ObjectExpression || options.properties.some((property) => property.type === AST_NODE_TYPES.SpreadElement)) {
          return;
        }
        const interactive = findProperty(options, 'isInteractive');
        if (!interactive) {
          const [firstProperty] = options.properties;
          report(node, tool, (fixer) =>
            firstProperty
              ? fixer.insertTextBeforeRange(firstProperty.range, `${INTERACTIVE_OPTION}, `)
              : fixer.replaceTextRange(options.range, `{ ${INTERACTIVE_OPTION} }`));
          return;
        }
        if (interactive.value.type === AST_NODE_TYPES.Literal && interactive.value.value === false) {
          report(node, tool, (fixer) => fixer.replaceTextRange(interactive.range, INTERACTIVE_OPTION));
        }
      }
    };

    function report(node: Rule.Node, tool: string, fix: Rule.ReportFixer): void {
      context.report({ data: { tool }, fix, messageId: COMMIT_TOOL_NOT_INTERACTIVE_MESSAGE_ID, node });
    }
  },
  meta: {
    docs: {
      description: 'Require `isInteractive: true` where the shared `exec` runs a commit prompt'
    },
    fixable: 'code',
    messages: {
      [COMMIT_TOOL_NOT_INTERACTIVE_MESSAGE_ID]: '`{{tool}}` asks questions, and without `isInteractive: true` it gets a closed stdin and fails at the first one with `readline was closed`. Pass `{ isInteractive: true }`.'
    },
    schema: [],
    type: 'problem'
  }
};

function findProperty(node: TSESTree.ObjectExpression, name: string): null | TSESTree.Property {
  for (const property of node.properties) {
    if (property.type === AST_NODE_TYPES.Property && !property.computed && property.key.type === AST_NODE_TYPES.Identifier && property.key.name === name) {
      return property;
    }
  }
  return null;
}

function getCalledName(callee: TSESTree.Expression): null | string {
  const name = callee.type === AST_NODE_TYPES.MemberExpression && !callee.computed ? callee.property : callee;
  return name.type === AST_NODE_TYPES.Identifier ? name.name : null;
}

function getResolvedTool(node: TSESTree.CallExpression): null | TSESTree.Node {
  const [params] = node.arguments;
  return getCalledName(node.callee) === 'resolveToolCommand' && params?.type === AST_NODE_TYPES.ObjectExpression
    ? findProperty(params, 'tool')?.value ?? null
    : null;
}

function getWords(node: null | TSESTree.Node): string[] {
  if (node?.type === AST_NODE_TYPES.ArrayExpression) {
    return node.elements.flatMap((element) => getWords(element?.type === AST_NODE_TYPES.SpreadElement ? element.argument : element));
  }
  const command = node?.type === AST_NODE_TYPES.CallExpression ? getResolvedTool(node) : node;
  return command?.type === AST_NODE_TYPES.Literal && typeof command.value === 'string' ? command.value.split(/\s+/).filter(Boolean) : [];
}
