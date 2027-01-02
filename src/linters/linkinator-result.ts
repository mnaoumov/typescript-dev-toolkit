/**
 * @file
 *
 * Decides whether a failed `linkinator` run failed only on links whose status says nothing about the link itself.
 */

import { stripVTControlCharacters } from 'node:util';

import type { ExecResult } from '../exec.ts';

/**
 * The hosts whose links are badge images rendered by a third-party service.
 *
 * @deprecated Use {@link TOLERATED_STATUSES_BY_HOST}, which holds these hosts with status `0`. Removed in the next major.
 */
export const BADGE_HOSTS: ReadonlySet<string> = new Set(['img.shields.io']);

/**
 * The status `linkinator` reports for a request that got no answer.
 */
const NO_ANSWER_STATUS = '0';

/**
 * The statuses that, on a given host, say nothing about whether the link is right, so a run failing only on them warns.
 *
 * Both link checks read it: the markdown one, which runs `linkinator`, and the built documentation site's.
 *
 * - `forum.obsidian.md` → `0`, `500`, `502`, `503`, `504`: while the forum is down it drops connections or answers every
 *   page, a right one included, with a `503` or an empty `500`. A missing topic or page answers `404` while it is up.
 * - `img.shields.io` → `0`: a badge URL is generated from a template, so a host that does not answer at all (a timeout,
 *   a reset, a DNS failure) says nothing about the link. A badge with a wrong path still gets a real `404`.
 * - `github.com` → `403`, `429`: GitHub throttles unauthenticated page fetches from CI runner addresses with a `403`
 *   (a rerun of the same commit minutes later passes), and with a `429`. A missing repository or page answers `404`,
 *   which stays an error, as a private one does to an unauthenticated request.
 */
export const TOLERATED_STATUSES_BY_HOST: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['forum.obsidian.md', new Set(['500', '502', '503', '504', NO_ANSWER_STATUS])],
  ['github.com', new Set(['403', '429'])],
  ['img.shields.io', new Set([NO_ANSWER_STATUS])]
]);

/**
 * A broken link `linkinator` reported.
 */
export interface LinkinatorBrokenLink {
  /**
   * The status `linkinator` printed: a number, or `#` for a missing fragment.
   */
  readonly status: string;

  /**
   * The URL.
   */
  readonly url: string;
}

/**
 * `linkinator` exits with this code when it finished and found a broken link.
 */
const LINKINATOR_BROKEN_LINKS_EXIT_CODE = 1;

/**
 * A broken link line: `[404] https://example.com/` while streaming, or the same indented in the summary.
 */
const BROKEN_LINK_LINE_REG_EXP = /^\s*\[(?<status>[^\]\s]+)\]\s+(?<url>\S+)/;

/**
 * Lists the broken links a `linkinator` run printed.
 *
 * `linkinator` prints a broken link on standard error and a passing one (a warned status included) on standard output,
 * so every bracketed line of standard error is a broken link. Each appears twice, once while streaming and once in the
 * summary, so the list is deduplicated.
 *
 * @param stderr - The standard error of the run.
 * @returns The broken links, in the order first printed.
 */
export function getLinkinatorBrokenLinks(stderr: string): LinkinatorBrokenLink[] {
  const linksByKey = new Map<string, LinkinatorBrokenLink>();
  for (const line of stripVTControlCharacters(stderr).split(/\r?\n/)) {
    const groups = BROKEN_LINK_LINE_REG_EXP.exec(line)?.groups;
    const status = groups?.['status'];
    const url = groups?.['url'];
    if (status === undefined || url === undefined) {
      continue;
    }
    linksByKey.set(`${status} ${url}`, { status, url });
  }
  return [...linksByKey.values()];
}

/**
 * Returns the tolerated links that are the ONLY cause of a failed `linkinator` run.
 *
 * Such a run failed only on statuses {@link TOLERATED_STATUSES_BY_HOST} lists for their host, so the caller warns
 * instead of failing. Any other broken link, a run that did not finish (another exit code or a signal), or a failure
 * that printed no broken link, returns `null`, and the run stays a failure.
 *
 * @param result - The result of the run.
 * @returns The tolerated links, or `null` when the run's failure is not only those.
 */
export function getToleratedLinksOnlyFailure(result: ExecResult): LinkinatorBrokenLink[] | null {
  return getLinksOnlyFailure(result, isToleratedLink);
}

/**
 * Returns the badge links that are the ONLY cause of a failed `linkinator` run.
 *
 * @deprecated Use {@link getToleratedLinksOnlyFailure}, which also tolerates the other hosts of
 * {@link TOLERATED_STATUSES_BY_HOST}. Removed in the next major.
 * @param result - The result of the run.
 * @returns The unanswered badge links, or `null` when the run's failure is not only those.
 */
export function getUnansweredBadgeLinksOnlyFailure(result: ExecResult): LinkinatorBrokenLink[] | null {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Both are deprecated together, and the shared map also holds hosts that serve no badges.
  return getLinksOnlyFailure(result, (link) => isToleratedLink(link) && BADGE_HOSTS.has(new URL(link.url).hostname));
}

/**
 * Checks whether a broken link's status says nothing about the link, because {@link TOLERATED_STATUSES_BY_HOST} lists it
 * for the link's host.
 *
 * @param link - The broken link.
 * @returns Whether the link is tolerated.
 */
export function isToleratedLink(link: LinkinatorBrokenLink): boolean {
  return URL.canParse(link.url) && (TOLERATED_STATUSES_BY_HOST.get(new URL(link.url).hostname)?.has(link.status) ?? false);
}

function getLinksOnlyFailure(result: ExecResult, isTolerated: (link: LinkinatorBrokenLink) => boolean): LinkinatorBrokenLink[] | null {
  if (result.exitCode !== LINKINATOR_BROKEN_LINKS_EXIT_CODE || result.exitSignal !== null) {
    return null;
  }
  const brokenLinks = getLinkinatorBrokenLinks(result.stderr);
  if (brokenLinks.length === 0) {
    return null;
  }
  return brokenLinks.every((link) => isTolerated(link)) ? brokenLinks : null;
}
