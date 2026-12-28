/**
 * @file
 *
 * The word list and the matcher behind the two `no-judging-words` rules, the ESLint one and the markdownlint one.
 *
 * The list holds words that judge a person or a person's choice (`dummy`, `paranoid`) and terms the industry retired for
 * that reason (`whitelist`), each with a replacement. The retired terms are those of tier 1 of the Inclusive Naming
 * Initiative's word lists, <https://inclusivenaming.org/word-lists/>.
 *
 * A text is read as words, so one entry finds `whitelist`, `white-list`, `whiteList`, `WHITE_LIST` and `isWhitelisted`.
 */

import { escapeRegExp } from '@mnaoumov/typescript-lib/reg-exp';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

/**
 * One listed word found in a text.
 */
export interface JudgingWordMatch {
  /**
   * The offset right after the match.
   */
  readonly end: number;

  /**
   * What to write instead.
   */
  readonly replacement: string;

  /**
   * The offset the match starts at.
   */
  readonly start: number;

  /**
   * The matched text, as it stands.
   */
  readonly word: string;
}

/**
 * The options both `no-judging-words` rules take.
 */
export interface JudgingWordsOptions {
  /**
   * Words and phrases to leave alone, besides {@link DEFAULT_IGNORED_PHRASES}. Letter case does not matter. A phrase
   * exempts itself only; a single listed word exempts that word everywhere.
   */
  readonly ignore?: readonly string[];

  /**
   * The list to use in place of {@link DEFAULT_JUDGING_WORDS}, in the same form.
   */
  readonly terms?: Readonly<Record<string, string>>;
}

interface Word {
  readonly end: number;
  readonly start: number;
}

interface WordText {
  readonly text: string;
  readonly words: ReadonlyMap<number, Word>;
}

/**
 * The default list. A key is the source of a regular expression over lower-case words with one space between them, where
 * a camel case or snake case name is split into its words. A value is what to write instead.
 *
 * A lone `master` is absent on purpose: Git's branch, a master password and a chess master are nearly all of its uses.
 */
export const DEFAULT_JUDGING_WORDS: Readonly<Record<string, string>> = {
  // CSpell:disable -- A key is a pattern, not a word.
  'black ?hats?': 'attacker',
  'black ?list(?:s|ed|ing)?': 'denylist, or denied...',
  'craz(?:y|ily|iness)': 'unexpected, extreme',
  'crippl(?:e|es|ed|ing)': 'slow down, degrade, disable',
  'dumb': 'simple, plain',
  'dumm(?:y|ies)': 'placeholder, sample, stub',
  'grand ?father(?:ed|ing)': 'exempted, legacy',
  'idiot(?:s|ic)?': 'another sentence',
  'insan(?:e|ely|ity)': 'unexpected, extreme',
  'laz(?:y|ier|ily|iness)': 'on demand, deferred',
  'man hours?': 'person-hours',
  'man in the middle': 'on-path attacker',
  'newb(?:ie)?s?': 'new user',
  'noobs?': 'new user',
  'paranoi(?:a|ac|d)': 'strict, cautious, protective',
  'sanity (?:check|test)(?:s|ed|ing)?': 'quick check, confidence check',
  'slaves?': 'replica, follower, worker',
  'stupid(?:ity|ly)?': 'another sentence',
  'white ?hats?': 'ethical hacker',
  'white ?list(?:s|ed|ing)?': 'allowlist, or allowed...'
  // CSpell:enable
};

/**
 * Phrases that always pass, because a public specification or a well-known text fixes them: a regular expression's lazy
 * quantifier, CommonMark's lazy continuation line, and the pangram about the lazy dog.
 */
export const DEFAULT_IGNORED_PHRASES: readonly string[] = [
  'lazy continuation',
  'lazy dog',
  'lazy quantifier'
];

/**
 * The JSON schema of {@link JudgingWordsOptions}, for the ESLint rule.
 */
export const JUDGING_WORDS_OPTIONS_SCHEMA = {
  additionalProperties: false,
  properties: {
    ignore: {
      items: { type: 'string' },
      type: 'array',
      uniqueItems: true
    },
    terms: {
      additionalProperties: { type: 'string' },
      type: 'object'
    }
  },
  type: 'object'
} as const;

/**
 * What in a prose text is somebody else's wording or no wording at all: code in backticks, a URL, and a quotation in
 * straight or curly double quotes.
 */
const PROSE_EXEMPTION_REG_EXPS: readonly RegExp[] = [
  /(?<ticks>`+)(?!`)[\s\S]+?(?<!`)\k<ticks>(?!`)/g,
  /\b[a-z][a-z\d+.-]*:\/\/[^\s<>"]+/gi,
  /"[^"\n]*"/g,
  /\u{201C}[^\u{201D}\n]*\u{201D}/gu
];

const WORD_REG_EXP = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g;

/**
 * What may stand between two words of one phrase: nothing (camel case), one separator, or the line break of a wrapped
 * comment with the asterisk after it.
 */
const WORD_GAP_REG_EXP = /^(?:[\s_-]?|[^\S\n]*\n[^\S\n]*(?:\*[^\S\n]*)?)$/;

/**
 * What stands between two words that belong to no common phrase.
 */
const PHRASE_BREAK = ' | ';

/**
 * Blanks what a prose text quotes rather than says: code in backticks, URLs and quotations in double quotes. Every
 * offset stays the same.
 *
 * @param text - The prose text.
 * @returns The text, with spaces in place of what was taken out.
 */
export function blankQuotedText(text: string): string {
  let result = text;
  for (const regExp of PROSE_EXEMPTION_REG_EXPS) {
    result = result.replaceAll(regExp, (match) => ' '.repeat(match.length));
  }
  return result;
}

/**
 * Finds every listed word in a text. The text is searched as it stands; pass prose through {@link blankQuotedText} first.
 *
 * @param text - A name or a prose text.
 * @param options - The {@link JudgingWordsOptions}.
 * @returns The matches, in the order they stand.
 */
// eslint-disable-next-line typescript-dev-toolkit/params-options-name-match -- Both rules take these options as they are.
export function findJudgingWords(text: string, options: JudgingWordsOptions = {}): JudgingWordMatch[] {
  const terms = options.terms ?? DEFAULT_JUDGING_WORDS;
  const { text: wordText, words } = toWordText(text);
  const ignoredRanges = [...DEFAULT_IGNORED_PHRASES, ...(options.ignore ?? [])].flatMap((phrase) => findRanges(wordText, escapeRegExp(toWordText(phrase).text)));
  const matches: JudgingWordMatch[] = [];

  for (const [source, replacement] of Object.entries(terms)) {
    for (const range of findRanges(wordText, source)) {
      if (ignoredRanges.some((ignoredRange) => ignoredRange.start <= range.start && range.end <= ignoredRange.end)) {
        continue;
      }
      const { start } = ensureNonNullable(words.get(range.start));
      const { end } = ensureNonNullable(words.get(wordText.lastIndexOf(' ', range.end - 1) + 1));
      matches.push({ end, replacement, start, word: text.slice(start, end) });
    }
  }

  return matches.sort((left, right) => left.start - right.start);
}

function findRanges(wordText: string, source: string): Word[] {
  // Whole words only: the text holds lower-case words, single spaces and phrase breaks.
  return [...wordText.matchAll(new RegExp(`(?<![^ ])(?:${source})(?![^ ])`, 'g'))]
    .map((match) => ({ end: match.index + match[0].length, start: match.index }));
}

function toWordText(text: string): WordText {
  const words = new Map<number, Word>();
  let result = '';
  let previousEnd = 0;
  for (const match of text.matchAll(WORD_REG_EXP)) {
    if (result !== '') {
      result += WORD_GAP_REG_EXP.test(text.slice(previousEnd, match.index)) ? ' ' : PHRASE_BREAK;
    }
    previousEnd = match.index + match[0].length;
    words.set(result.length, { end: previousEnd, start: match.index });
    result += match[0].toLowerCase();
  }
  return { text: result, words };
}
