/**
 * @file
 *
 * ESLint rule: no-jsdoc-tag-in-code
 *
 * Reports an at-sign inside a code span or a fenced code block of a JSDoc comment that TypeScript reads as the start of
 * a block tag.
 *
 * TypeScript's JSDoc parser starts a tag at an at-sign that follows whitespace, and in a description it does so between
 * backticks too. The description then ends in the middle of the code: its backtick is never closed, so the markup the
 * code was showing goes live (a sample link becomes a real, broken one), and the rest of the text moves into a tag
 * nobody wrote. Editors and the API docs generator both read the comment that way. The rules of `eslint-plugin-jsdoc`
 * and `eslint-plugin-tsdoc` parse the comment themselves and see nothing wrong.
 *
 * Whether a tag starts is asked of TypeScript itself, so a shape it keeps whole (an at-sign after any other character,
 * or a code span in the text of a tag) is never reported.
 */
import type { Rule } from 'eslint';
import type {
  JSDocTag,
  Node
} from 'typescript';

import {
  createSourceFile,
  getJSDocCommentsAndTags,
  isJSDoc,
  ScriptTarget
} from 'typescript';

/**
 * Message ID reported for a JSDoc tag that starts inside code.
 */
export const JSDOC_TAG_IN_CODE_MESSAGE_ID = 'jsdocTagInCode';

interface CodeRange {
  readonly end: number;
  readonly start: number;
}

/*
 * What decorates a comment's lines rather than belonging to its text: the opening, the closing, and each line's
 * leading asterisk.
 */
const COMMENT_DECORATION_REG_EXP = /^\/\*\*|\*\/$|^[^\S\n]*\*(?!\/)/gm;

const FENCED_BLOCK_REG_EXP = /^[^\S\n]*(?<fence>`{3,}|~{3,})[^\n`]*\n[\s\S]*?^[^\S\n]*\k<fence>[^\S\n]*$/gm;

/*
 * A code span stays inside its paragraph, so it stops at a blank line. It also stops at a line that opens with an
 * at-sign: that is where a real tag starts, and a stray backtick above must not reach into it.
 */
const CODE_SPAN_REG_EXP = /(?<![\\`])(?<delimiter>`+)(?!`)(?:(?!\n[^\S\n]*(?:[\n@]|$))[\s\S])*?(?<!`)\k<delimiter>(?!`)/g;

/**
 * ESLint rule reporting a JSDoc block tag that TypeScript finds inside a code span or a fenced code block.
 */
export const noJsdocTagInCode: Rule.RuleModule = {
  create(context) {
    return {
      Program(): void {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type !== 'Block' || !comment.value.startsWith('*')) {
            continue;
          }

          const commentText = `/*${comment.value}*/`;
          const codeRanges = findCodeRanges(commentText);
          if (codeRanges.length === 0) {
            continue;
          }

          const [commentStart] = context.sourceCode.getRange(comment);
          const tags = parseTags(commentText);
          for (const codeRange of codeRanges) {
            // The first tag is the one that cut the code. Any other in the same range is read from what is left of it.
            const tag = tags.find((candidate) => candidate.getStart() > codeRange.start && candidate.getStart() < codeRange.end);
            if (!tag) {
              continue;
            }
            context.report({
              data: {
                tag: `@${tag.tagName.text}`
              },
              loc: {
                end: context.sourceCode.getLocFromIndex(commentStart + tag.tagName.getEnd()),
                start: context.sourceCode.getLocFromIndex(commentStart + tag.getStart())
              },
              messageId: JSDOC_TAG_IN_CODE_MESSAGE_ID
            });
          }
        }
      }
    };
  },
  meta: {
    docs: {
      description: 'Disallow an at-sign in JSDoc code that TypeScript reads as the start of a block tag'
    },
    messages: {
      [JSDOC_TAG_IN_CODE_MESSAGE_ID]: 'TypeScript reads `{{tag}}` as a JSDoc tag although it stands in code, so the text is cut there. Put a character other than whitespace before the at-sign, or reword.'
    },
    schema: [],
    type: 'problem'
  }
};

function blank(text: string): string {
  return text.replaceAll(/[^\n]/g, ' ');
}

function findCodeRanges(commentText: string): CodeRange[] {
  // Everything taken out is replaced by as many spaces, so every offset stays one into the comment.
  const text = commentText.replaceAll(COMMENT_DECORATION_REG_EXP, blank);
  const textOutsideFences = text.replaceAll(FENCED_BLOCK_REG_EXP, blank);
  return [
    ...text.matchAll(FENCED_BLOCK_REG_EXP),
    ...textOutsideFences.matchAll(CODE_SPAN_REG_EXP)
  ].map((match) => ({ end: match.index + match[0].length, start: match.index }));
}

function parseTags(commentText: string): JSDocTag[] {
  // The comment is parsed on its own, before a declaration it can belong to, so the rule needs no type information.
  const sourceFile = createSourceFile('comment.ts', `${commentText}\nlet declaration;`, ScriptTarget.Latest, true);
  return sourceFile.statements
    .flatMap((statement): readonly Node[] => getJSDocCommentsAndTags(statement))
    .filter((node) => isJSDoc(node))
    .flatMap((jsDoc) => [...(jsDoc.tags ?? [])]);
}
