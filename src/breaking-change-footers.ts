/**
 * @file
 *
 * Reads the `BREAKING CHANGE:` footers of a commit message, whose text says what stops working and how to migrate.
 */

import { parseIssueReferenceLine } from './commit-issue-references.ts';

/**
 * The text of one breaking-change footer, unwrapped.
 */
export interface BreakingChangeNote {
  /**
   * The items of the list that ends the footer, without their markers.
   */
  readonly items: readonly string[];

  /**
   * The text before the list, or an empty string when the footer is a list alone.
   */
  readonly text: string;
}

/**
 * A commit body cut into its breaking-change footers and the rest.
 */
export interface SplitBreakingChangeFootersResult {
  /**
   * The lines of each footer, the first of which carries the `BREAKING CHANGE:` token.
   */
  readonly footers: readonly (readonly string[])[];

  /**
   * The body lines, with an empty line in place of every footer line, so a footer ends the paragraph before it.
   */
  readonly otherLines: readonly string[];
}

/**
 * The token that opens a footer, in both spellings Conventional Commits allows. Matched per line (`m`) rather than
 * against the whole message, because a footer sits at the bottom of the body.
 */
const FOOTER_TOKEN_REG_EXP = /^BREAKING[ -]CHANGE:/m;

const LIST_ITEM_REG_EXP = /^[-*] +(?<text>\S.*)$/;

/**
 * A git trailer such as `Co-Authored-By: ...`. A one-word `Word: ...` line is not taken for one, because a wrapped line
 * of the footer's own text can open that way, and cutting it there would lose the rest of the migration steps.
 */
const TRAILER_REG_EXP = /^[A-Z][A-Za-z]*(?:-[A-Za-z]+)+: /;

/**
 * Checks whether a commit message or body carries a `BREAKING CHANGE:` / `BREAKING-CHANGE:` footer.
 *
 * @param text - The message or the body.
 * @returns Whether it carries one.
 */
export function hasBreakingChangeFooter(text: string): boolean {
  return FOOTER_TOKEN_REG_EXP.test(text);
}

/**
 * Reads the text of every breaking-change footer of a commit message, each unwrapped onto one line. A list in the
 * footer keeps its items apart. A footer with no text is left out.
 *
 * @param commitMessage - The full commit message.
 * @returns The notes, in the order of the footers.
 */
export function readBreakingChangeNotes(commitMessage: string): BreakingChangeNote[] {
  return splitBreakingChangeFooters(commitMessage).footers.map((footer) => toNote(footer)).filter((note) => note.text !== '' || note.items.length > 0);
}

/**
 * Cuts the body of a commit message into its breaking-change footers and the rest.
 *
 * A footer runs to the next blank line, issue reference line (`Refs #1`), git trailer or footer. The specification lets
 * a footer go on past a blank line, but what follows one in practice explains the commit rather than the break. The one
 * exception is a footer line ending in a colon, which a list after the blank line belongs to.
 *
 * @param commitMessage - The full commit message. Its subject is not read.
 * @returns The footers and the other lines.
 */
export function splitBreakingChangeFooters(commitMessage: string): SplitBreakingChangeFootersResult {
  const messageLines = commitMessage.split(/\r?\n/);
  const bodyLines = messageLines.slice(messageLines.findIndex(Boolean) + 1);
  const footers: string[][] = [];
  const otherLines: string[] = [];
  let footer: null | string[] = null;

  for (const [index, line] of bodyLines.entries()) {
    if (hasBreakingChangeFooter(line)) {
      footer = [line];
      footers.push(footer);
      otherLines.push('');
    } else if (footer && isFooterContinuation(footer, line.trim(), bodyLines[index + 1] ?? '')) {
      footer.push(line.trim());
      otherLines.push('');
    } else {
      footer = null;
      otherLines.push(line);
    }
  }

  return { footers, otherLines };
}

function isFooterContinuation(footer: readonly string[], line: string, nextLine: string): boolean {
  return line === '' ? footer.slice(-1).join('').trimEnd().endsWith(':') && LIST_ITEM_REG_EXP.test(nextLine.trim()) : !parseIssueReferenceLine(line) && !TRAILER_REG_EXP.test(line);
}

function toNote(footer: readonly string[]): BreakingChangeNote {
  const items: string[] = [];
  let text = '';
  for (const footerLine of footer) {
    const line = footerLine.replace(FOOTER_TOKEN_REG_EXP, '').trim();
    const item = LIST_ITEM_REG_EXP.exec(line)?.groups?.['text'];
    if (item !== undefined) {
      items.push(item);
    } else if (items.length > 0) {
      items.push(`${items.splice(-1).join('')} ${line}`);
    } else {
      text = `${text} ${line}`.trim();
    }
  }

  return { items, text };
}
