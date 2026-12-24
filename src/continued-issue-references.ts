/**
 * @file
 *
 * Reads a list of issue references that names its repository only once, such as `owner/repo#1, #2 and #3`.
 */

/**
 * The `#` of a bare `#n` that continues a list opened by an `owner/repo#n`. Only a separator may stand between two
 * numbers of the list, so a keyword (`owner/repo#1, fixes #2`), a parenthesis (`owner/repo#1 (#2)`) or a URL ends it.
 */
const CONTINUED_REFERENCE_REG_EXP = /(?<=(?<![\w./-])(?<slug>[\w.-]+\/[\w.-]+)(?:#\d+(?:\s*,\s*(?:and\s+)?|\s+(?:and|&|\/)\s+))+)#(?=\d+\b)/g;

/**
 * Writes the repository into every bare `#n` that continues a list opened by an `owner/repo#n`: the second number of
 * `owner/repo#1, #2` is an issue of `owner/repo`, not of the repository the text belongs to. The numbers may be
 * separated by a comma, `and`, `&` or `/`. Every other reference stays as it is.
 *
 * @param text - The text to read, such as a commit message.
 * @returns The text with `owner/repo#1, #2` written as `owner/repo#1, owner/repo#2`.
 */
export function expandContinuedIssueReferences(text: string): string {
  return text.replaceAll(CONTINUED_REFERENCE_REG_EXP, '$<slug>#');
}
