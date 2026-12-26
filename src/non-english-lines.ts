/**
 * @file
 *
 * Finds the lines of a commit message or of a changelog section that are written in a non-Latin script.
 *
 * Every commit subject since the last tag, and the issue title an issue-closing `re #<n>` merge carries in its body,
 * ships into the changelog and the GitHub release. An issue title copied word for word is whatever language its
 * reporter wrote, so a release once published an entry its readers could not read.
 *
 * The test counts letters, so it knows scripts and not languages: a line in Spanish passes. It allows a name or a short
 * quotation in another script inside an English sentence, because only a line where such letters are the majority is
 * reported, and an English paragraph around it clears it.
 */

const LETTER_REG_EXP = /\p{L}/gu;
const LATIN_LETTER_REG_EXP = /\p{Script=Latin}/gu;
const MAJORITY_DIVISOR = 2;
const PARAGRAPH_START_REG_EXP = /^\s*(?:[-*+]\s|#{1,6}\s|\[)/u;

/*
 * What a line opens on that is a label and not its text: a list marker, then a Conventional Commits type, a
 * breaking-change footer token or the bold scope a grouped changelog writes, then a bracketed prefix such as `[BUG]`.
 */
const LABEL_REG_EXP = /^\s*(?:[-*+]\s+)?(?:[a-z]+(?:\([^()]*\))?!?:\s+|BREAKING[ -]CHANGE:\s+|\*\*[^*]+:\*\*\s+)?(?:\[[^\]]*\]\s+)?/u;

// Code, link targets and quotations are quoted material, whatever script they are in.
const QUOTED_MATERIAL_REG_EXP = /`[^`]*`|\]\([^)]*\)|https?:\/\/\S+|"[^"]*"|“[^”]*”|«[^»]*»|「[^」]*」/gu;

/**
 * Finds the lines whose letters are mostly of a non-Latin script.
 *
 * A leading label (a list marker, a commit type, a bold scope, a bracketed prefix) and quoted material (code, links,
 * quotations) are not counted, unless nothing else on the line has a letter.
 *
 * A line that has some Latin letters is reported only when its whole paragraph is mostly non-Latin too: an English
 * paragraph that lists names wraps into lines that hold little but names. A list item, a heading and a line with a
 * bracketed prefix each start a paragraph of their own.
 *
 * @param text - The commit message or the changelog section.
 * @returns The offending lines, in order, as they stand in the text.
 */
export function findNonEnglishLines(text: string): string[] {
  return splitParagraphs(text).flatMap((lines) => {
    const isParagraphNonLatin = isMostlyNonLatin(lines.map((line) => toProse(line)).join('\n'));
    return lines.filter((line) => {
      const prose = toProse(line);
      return isMostlyNonLatin(prose) && (isParagraphNonLatin || countMatches(prose, LATIN_LETTER_REG_EXP) === 0);
    });
  });
}

function countMatches(text: string, regExp: RegExp): number {
  return text.match(regExp)?.length ?? 0;
}

function isMostlyNonLatin(text: string): boolean {
  const letterCount = countMatches(text, LETTER_REG_EXP);
  const nonLatinCount = letterCount - countMatches(text, LATIN_LETTER_REG_EXP);
  return nonLatinCount * MAJORITY_DIVISOR > letterCount;
}

function splitParagraphs(text: string): string[][] {
  const paragraphs: string[][] = [[]];
  for (const line of text.split(/\r?\n/u)) {
    if (line.trim() === '' || PARAGRAPH_START_REG_EXP.test(line)) {
      paragraphs.push([]);
    }
    paragraphs.at(-1)?.push(line);
  }
  return paragraphs;
}

function toProse(line: string): string {
  const unlabelled = line.replace(LABEL_REG_EXP, '');
  const prose = unlabelled.replaceAll(QUOTED_MATERIAL_REG_EXP, ' ');
  return countMatches(prose, LETTER_REG_EXP) === 0 ? unlabelled : prose;
}
