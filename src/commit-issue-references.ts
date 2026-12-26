/**
 * @file
 *
 * Reads the issue references a commit body names on a line of its own, such as `Refs owner/repo#12`.
 */

import { getOptionalNamedGroup } from '@mnaoumov/typescript-lib/reg-exp';
import { assertNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import { expandContinuedIssueReferences } from './continued-issue-references.ts';

/**
 * One issue reference a commit body names, as {@link parseIssueReferenceLine} reads it.
 */
export interface CommitIssueReference {
  /**
   * How the changelog line shows it: `#n` for a bare number, the issue URL in angle brackets otherwise.
   */
  readonly rendered: string;

  /**
   * Every way a line that already shows it may spell it: `#n`, or `owner/repo#n` and the issue URL.
   */
  readonly spellings: readonly string[];
}

/**
 * One issue reference inside an {@link ISSUE_REFERENCE_LINE_REG_EXP} line: an issue or pull request URL, an
 * `owner/repo#n`, or a bare `#n`.
 */
const ISSUE_REFERENCE_REG_EXP = /https:\/\/github\.com\/(?<urlSlug>[\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(?<urlNumber>\d+)|(?<![\w./-])(?<slug>[\w.-]+\/[\w.-]+)#(?<slugNumber>\d+)\b|(?<![\w/&#.-])#(?<bareNumber>\d+)\b/g;

/**
 * A commit body line that names the issues the commit works on: `Refs owner/repo#12`, `Fixes #3`,
 * `Closes https://github.com/owner/repo/issues/4, #5`. The keyword is followed by references and nothing else
 * (see {@link parseIssueReferenceLine}), so a prose line that merely opens with `Fixes` names nothing.
 *
 * A fix made in one repository for an issue in another closes nothing here, and its commit subject cannot carry
 * the other repository's number, so this line is the only place the release can learn which issue it fixes.
 */
const ISSUE_REFERENCE_LINE_REG_EXP = /^(?:refs?|re|fix(?:e[sd])?|close[sd]?|resolve[sd]?|implements?):?\s+(?<references>.+)$/i;

/**
 * Reads the issue references off one {@link ISSUE_REFERENCE_LINE_REG_EXP} line.
 *
 * A cross-repository reference is rendered as its URL rather than as `owner/repo#n`: GitHub shows the URL as the
 * same short link, and the spellchecker the changelog section is held to skips a URL but not a repository name.
 * A bare `#n` that continues its list (`owner/repo#1, #2`) names an issue of the same repository.
 *
 * @param line - One line of a commit body.
 * @returns The references, or `null` when the line is not a reference line or holds anything but references.
 */
export function parseIssueReferenceLine(line: string): CommitIssueReference[] | null {
  const referencesText = ISSUE_REFERENCE_LINE_REG_EXP.exec(expandContinuedIssueReferences(line.trim()))?.groups?.['references'];
  if (referencesText?.replaceAll(ISSUE_REFERENCE_REG_EXP, '').replaceAll(/\band\b|[\s,]/g, '') !== '') {
    return null;
  }

  return Array.from(referencesText.matchAll(ISSUE_REFERENCE_REG_EXP), (match): CommitIssueReference => {
    const bareNumber = getOptionalNamedGroup(match, 'bareNumber');
    if (bareNumber !== null) {
      return { rendered: `#${bareNumber}`, spellings: [`#${bareNumber}`] };
    }
    const repoSlug = getOptionalNamedGroup(match, 'urlSlug') ?? getOptionalNamedGroup(match, 'slug');
    const issueNumber = getOptionalNamedGroup(match, 'urlNumber') ?? getOptionalNamedGroup(match, 'slugNumber');
    assertNonNullable(repoSlug);
    assertNonNullable(issueNumber);
    const url = `https://github.com/${repoSlug}/issues/${issueNumber}`;
    return { rendered: `<${url}>`, spellings: [`${repoSlug}#${issueNumber}`, url, `https://github.com/${repoSlug}/pull/${issueNumber}`] };
  });
}
