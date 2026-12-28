/**
 * @file
 *
 * ESLint rule: no-judging-words
 *
 * Reports a word that judges a person or a person's choice (`dummy`, `paranoid`), and a term the industry retired for
 * that reason (`whitelist`), in what this file names and says: a declared name, a comment, and a string that is prose.
 * The list and its matching live in `judging-words.ts`, which the markdownlint rule of the same name shares.
 *
 * Somebody else's word is left alone:
 *
 * - a name the file only uses or imports, and a key of an object literal, which another API may dictate;
 * - a string with no whitespace, which is a value such as `loading="lazy"` rather than a text;
 * - code in backticks, a URL and a quotation in double quotes, inside a comment or a string.
 *
 * A name is reported where it is declared, once, and never at its uses. There is no fix, because the right replacement
 * depends on what the word stood for.
 */
import type { TSESTree } from '@typescript-eslint/utils';
import type { Rule } from 'eslint';

import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import type { JudgingWordsOptions } from '../judging-words.ts';

import {
  blankQuotedText,
  findJudgingWords,
  JUDGING_WORDS_OPTIONS_SCHEMA
} from '../judging-words.ts';
import { toTSESTreeNode } from './ts-estree-node.ts';

/**
 * Message ID reported for a listed word.
 */
export const JUDGING_WORD_MESSAGE_ID = 'judgingWord';

/**
 * The start of a comment that addresses ESLint. Its rule names are not this file's words; the reason after `--` is.
 */
const ESLINT_DIRECTIVE_REG_EXP = /^\s*eslint-(?:disable|enable)(?:(?!\s--\s)[\s\S])*/;

/**
 * The length of `//` and of `/*`.
 */
const COMMENT_OPENING_LENGTH = 2;

/**
 * Members whose key is a name this file gives.
 */
const NAMED_MEMBER_SELECTOR = [
  'AccessorProperty',
  'MethodDefinition',
  'PropertyDefinition',
  'TSAbstractAccessorProperty',
  'TSAbstractMethodDefinition',
  'TSAbstractPropertyDefinition',
  'TSMethodSignature',
  'TSPropertySignature'
].map((type) => `${type}[computed=false][override!=true] > Identifier.key`).join(', ');

interface ReportParams {
  /**
   * The text to search, with whatever is exempt already blanked.
   */
  readonly text: string;

  /**
   * Where the text starts in the file.
   */
  readonly textStart: number;
}

/**
 * ESLint rule reporting words that judge a person or a choice, and terms retired for that reason.
 */
export const noJudgingWords: Rule.RuleModule = {
  create(context) {
    const { sourceCode } = context;
    const options = (context.options[0] ?? {}) as JudgingWordsOptions;

    function report(params: ReportParams): void {
      for (const match of findJudgingWords(params.text, options)) {
        context.report({
          data: {
            replacement: match.replacement,
            word: match.word
          },
          loc: {
            end: sourceCode.getLocFromIndex(params.textStart + match.end),
            start: sourceCode.getLocFromIndex(params.textStart + match.start)
          },
          messageId: JUDGING_WORD_MESSAGE_ID
        });
      }
    }

    function reportName(node: Rule.Node): void {
      const [textStart] = sourceCode.getRange(node);
      // The range of a parameter covers its type annotation too, so its name is read and not its text.
      report({ text: (toTSESTreeNode(node) as TSESTree.Identifier).name, textStart });
    }

    function reportProse(node: Rule.Node): void {
      const [start] = sourceCode.getRange(node);
      // The delimiters go first, or a string in double quotes would read as a quotation.
      const text = sourceCode.getText(node).slice(1, -1);
      if (/\s/.test(text.trim())) {
        report({ text: blankQuotedText(text), textStart: start + 1 });
      }
    }

    return {
      'Literal, TemplateElement'(node: Rule.Node): void {
        if (checkIsText(toTSESTreeNode(node))) {
          reportProse(node);
        }
      },
      [NAMED_MEMBER_SELECTOR]: reportName,
      'Program:exit'(): void {
        for (const comment of sourceCode.getAllComments()) {
          const [commentStart] = sourceCode.getRange(comment);
          const text = comment.value.replace(ESLINT_DIRECTIVE_REG_EXP, (directive) => ' '.repeat(directive.length));
          report({ text: blankQuotedText(text), textStart: commentStart + COMMENT_OPENING_LENGTH });
        }

        const reported = new Set<unknown>();
        for (const variable of sourceCode.scopeManager.scopes.flatMap((scope) => scope.variables)) {
          for (const definition of variable.defs) {
            const name = definition.name as Rule.Node;
            // A class declaration defines its name in two scopes. An enum member in quotes is a string, read as one.
            if (name.type !== 'Identifier' || reported.has(name) || checkIsNamedElsewhere(name)) {
              continue;
            }
            reported.add(name);
            reportName(name);
          }
        }
      }
    };
  },
  meta: {
    docs: {
      description: 'Disallow words that judge a person or a choice, and terms retired for that reason'
    },
    messages: {
      [JUDGING_WORD_MESSAGE_ID]: '"{{ word }}" judges a person or a choice, or is a retired term. Name the thing instead: {{ replacement }}. Put a third party\'s word in backticks, or list it in the `ignore` option.'
    },
    schema: [JUDGING_WORDS_OPTIONS_SCHEMA],
    type: 'suggestion'
  }
};

/**
 * Checks whether a binding only repeats a name given elsewhere: `import { lazy }`, or `const { lazy } = options`.
 *
 * @param name - The identifier that declares the binding.
 * @returns Whether the name is not this file's choice.
 */
function checkIsNamedElsewhere(name: Rule.Node): boolean {
  let { parent } = toTSESTreeNode(name);
  if (parent?.type === AST_NODE_TYPES.AssignmentPattern) {
    ({ parent } = parent);
  }
  return parent?.type === AST_NODE_TYPES.ImportSpecifier ? parent.imported.type === AST_NODE_TYPES.Identifier && parent.imported.name === parent.local.name : parent?.type === AST_NODE_TYPES.Property && parent.shorthand;
}

/**
 * Checks whether a literal holds text: a string, or a part of a template, that is no key of an object literal.
 *
 * @param node - The `Literal` or `TemplateElement` node.
 * @returns Whether the node holds text.
 */
function checkIsText(node: TSESTree.Node): boolean {
  if (node.type === AST_NODE_TYPES.TemplateElement) {
    return true;
  }
  const isKey = node.parent?.type === AST_NODE_TYPES.Property && node.parent.key === node;
  return node.type === AST_NODE_TYPES.Literal && typeof node.value === 'string' && !isKey;
}
