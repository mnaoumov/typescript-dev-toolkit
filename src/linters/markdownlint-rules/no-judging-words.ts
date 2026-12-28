/**
 * @file
 *
 * markdownlint rule: `no-judging-words`.
 *
 * Reports a word that judges a person or a person's choice (`dummy`, `paranoid`), and a term the industry retired for
 * that reason (`whitelist`), in the text a document shows. The list and its matching live in `judging-words.ts`, which
 * the ESLint rule of the same name shares.
 *
 * Somebody else's word is left alone: code, a link's target, a URL, raw HTML, a quotation in double quotes, and a
 * blockquote that is no callout. `CHANGELOG.md` is not read, because it is a history whose lines come from commits that
 * cannot change.
 *
 * It takes the options of `JudgingWordsOptions`: `'no-judging-words': { ignore: ['lazy'] }`.
 */

import type {
  MicromarkToken,
  Rule,
  RuleOnError,
  RuleParams
} from 'markdownlint';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type { JudgingWordsOptions } from '../judging-words.ts';

import {
  blankQuotedText,
  findJudgingWords
} from '../judging-words.ts';

/**
 * The rule's name, as it is spelled in a `markdownlint-cli2` configuration.
 */
export const NO_JUDGING_WORDS_RULE_NAME = 'no-judging-words';

const CALLOUT_REG_EXP = /^\s*>[\s>]*\[!/;

const CHANGELOG_FILE_NAME_REG_EXP = /(?:^|[\\/])CHANGELOG\.md$/i;

/**
 * The micromark token type of a run of plain text on one line.
 */
const TEXT_TOKEN_TYPE = 'data';

/**
 * The tokens whose text is no wording of the document's own.
 */
const EXEMPT_TOKEN_TYPES = new Set<string>([
  'autolink',
  'codeFenced',
  'codeIndented',
  'codeText',
  'definition',
  'literalAutolink',
  'mathFlow',
  'mathText',
  'reference',
  'resource'
]);

/**
 * A markdownlint rule reporting words that judge a person or a choice, and terms retired for that reason.
 */
export const noJudgingWordsRule: Rule = {
  description: 'Word judges a person or a choice, or is a term retired for that reason',
  function: (params: RuleParams, onError: RuleOnError): void => {
    if (CHANGELOG_FILE_NAME_REG_EXP.test(params.name)) {
      return;
    }

    // Each line starts blank and gets the document's own text back in place, so every offset is one into the line.
    const lines = params.lines.map((line) => ' '.repeat(line.length));
    collectText(params.parsers.micromark.tokens, params.lines, lines);

    const options = params.config as JudgingWordsOptions;
    for (const [index, line] of lines.entries()) {
      for (const match of findJudgingWords(blankQuotedText(line), options)) {
        onError({
          context: match.word,
          detail: `Name the thing instead: ${match.replacement}. Put a third party's word in backticks, or list it in the rule's \`ignore\` option`,
          lineNumber: index + 1,
          range: [match.start + 1, match.end - match.start]
        });
      }
    }
  },
  names: [NO_JUDGING_WORDS_RULE_NAME],
  parser: 'micromark',
  tags: ['language']
};

function collectText(tokens: readonly MicromarkToken[], sourceLines: readonly string[], lines: string[]): void {
  for (const token of tokens) {
    const index = token.startLine - 1;
    if (EXEMPT_TOKEN_TYPES.has(token.type) || (token.type === 'blockQuote' && !CALLOUT_REG_EXP.test(ensureNonNullable(sourceLines[index])))) {
      continue;
    }

    if (token.type === TEXT_TOKEN_TYPE) {
      const line = ensureNonNullable(lines[index]);
      const start = token.startColumn - 1;
      lines[index] = line.slice(0, start) + token.text + line.slice(start + token.text.length);
    }

    collectText(token.children, sourceLines, lines);
  }
}
