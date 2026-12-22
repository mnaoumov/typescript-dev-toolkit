/**
 * @file
 *
 * markdownlint rule: `no-bare-changelog-issue-reference`.
 *
 * Reports a bullet of a `CHANGELOG.md` that ends in a bare issue reference, `(#12)` or `(owner/repo#12)`. GitHub
 * autolinks such a reference in a conversation and a release body, never in a rendered repository file, so in
 * `CHANGELOG.md` (which an Obsidian plugin's update notice links) it is dead text. A release writes its new section with
 * the references linked, so a bare one arrives by a hand edit, a cherry-picked section or an older toolkit.
 *
 * The line is read by `findUnlinkedTrailingIssueReferences`, with the same patterns `rewrite-changelog
 * --link-references` rewrites with, so every line this rule reports is one that command fixes, and no other.
 */

import type {
  MicromarkToken,
  Rule,
  RuleOnError,
  RuleParams
} from 'markdownlint';

import { findUnlinkedTrailingIssueReferences } from '../../changelog-grouping.ts';

/**
 * The rule's name, as it is spelled in a `markdownlint-cli2` configuration.
 */
export const NO_BARE_CHANGELOG_ISSUE_REFERENCE_RULE_NAME = 'no-bare-changelog-issue-reference';

/**
 * The file the rule checks, by its base name. Any other Markdown file may write `#12` as it likes.
 */
const CHANGELOG_FILE_NAME_REG_EXP = /(?:^|[\\/])CHANGELOG\.md$/i;

/**
 * The remedy, attached to every finding. The fix needs `origin`'s URL, which a markdownlint rule cannot see, so the
 * rule carries no `fixInfo` and names the command that has it.
 */
const ERROR_DETAIL = 'Link the reference, or run `npx rewrite-changelog --link-references --write`';

/**
 * The micromark token type that opens a list item, on the line of its marker.
 */
const LIST_ITEM_PREFIX_TOKEN_TYPE = 'listItemPrefix';

/**
 * Collects the line numbers on which a list item opens. A bullet-looking line inside a code block or an HTML block opens
 * no list item, so it is never read.
 *
 * @param tokens - The tokens to walk.
 * @param lineNumbers - The set the line numbers are added to.
 */
function collectListItemLineNumbers(tokens: readonly MicromarkToken[], lineNumbers: Set<number>): void {
  for (const token of tokens) {
    if (token.type === LIST_ITEM_PREFIX_TOKEN_TYPE) {
      lineNumbers.add(token.startLine);
    }

    collectListItemLineNumbers(token.children, lineNumbers);
  }
}

/**
 * A markdownlint rule forbidding a bare trailing issue reference on a bullet of `CHANGELOG.md`.
 */
export const noBareChangelogIssueReferenceRule: Rule = {
  description: 'Changelog bullet ends in a bare issue reference, which GitHub does not link in a repository file',
  function: (params: RuleParams, onError: RuleOnError): void => {
    if (!CHANGELOG_FILE_NAME_REG_EXP.test(params.name)) {
      return;
    }

    const lineNumbers = new Set<number>();
    collectListItemLineNumbers(params.parsers.micromark.tokens, lineNumbers);

    for (const [index, line] of params.lines.entries()) {
      const lineNumber = index + 1;
      if (!lineNumbers.has(lineNumber)) {
        continue;
      }

      const references = findUnlinkedTrailingIssueReferences(line);
      if (references.length > 0) {
        onError({
          context: references.join(', '),
          detail: ERROR_DETAIL,
          lineNumber
        });
      }
    }
  },
  names: [NO_BARE_CHANGELOG_ISSUE_REFERENCE_RULE_NAME],
  parser: 'micromark',
  tags: ['links']
};
