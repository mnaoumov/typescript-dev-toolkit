/**
 * @file
 *
 * Finds the merged pull requests of other people that a release carries, so its notes can name each one and thank its
 * author, and lists the ones the notes leave out.
 *
 * A changelog entry is written from a commit message, and neither a squash merge nor a merge commit with a subject of
 * its own says who opened the pull request. GitHub knows, so it is asked: a merged pull request belongs to the release
 * whose commit range holds its merge commit.
 */

import { errorToString } from '@mnaoumov/typescript-lib/error';
import { escapeRegExp } from '@mnaoumov/typescript-lib/reg-exp';

/**
 * A merged pull request the release notes must credit.
 */
export interface PullRequestCredit {
  /**
   * The GitHub login of the person who opened it.
   */
  readonly author: string;

  /**
   * The pull request number.
   */
  readonly number: number;

  /**
   * The URL of the pull request page.
   */
  readonly url: string;
}

/**
 * Params for {@link readPullRequestCredits}.
 */
export interface ReadPullRequestCreditsParams {
  /**
   * The revision range (`<tag>..HEAD`, or a single revision for its whole history).
   */
  readonly range: string;

  /**
   * The repository's GitHub URL (`https://github.com/<owner>/<repo>`), or `null` when `origin` is not on GitHub, which
   * leaves nobody to credit.
   */
  readonly repositoryUrl: null | string;

  /**
   * Runs `git` or `gh`.
   */
  readonly run: RunCreditCommand;
}

/**
 * Runs a command, its name first, and resolves with its standard output. Rejects when the command fails.
 */
export type RunCreditCommand = (command: readonly string[]) => Promise<string>;

interface GitHubMergeCommit {
  readonly oid: string;
}

interface GitHubPullRequest {
  readonly author: GitHubPullRequestAuthor;
  readonly mergeCommit: GitHubMergeCommit | null;
  readonly number: number;
  readonly url: string;
}

interface GitHubPullRequestAuthor {
  readonly is_bot?: boolean;
  readonly login: string;
}

/**
 * A pull request as `GET /repos/<owner>/<repo>/pulls` lists it, cut down by {@link REST_PULL_REQUEST_FILTER}.
 */
interface GitHubRestPullRequest {
  readonly html_url: string;
  readonly merge_commit_sha: null | string;
  readonly merged_at: null | string;
  readonly number: number;
  readonly user: GitHubRestUser;
}

/**
 * The author of a {@link GitHubRestPullRequest}, with nothing in it when the account was deleted.
 */
interface GitHubRestUser {
  readonly login: null | string;
  readonly type: null | string;
}

/**
 * How many pull requests are read, newest first.
 */
const PULL_REQUEST_LIMIT = 1000;

/**
 * GitHub's refusal of a call past a quota, primary or secondary.
 */
const RATE_LIMIT_REG_EXP = /rate limit/i;

/**
 * How many pull requests one REST page holds, the most GitHub allows.
 */
const REST_PAGE_SIZE = 100;

/**
 * The `jq` filter that keeps what is read of a REST pull request. It holds no quotes and no pipes, which a shell on the
 * way to `gh` could take for its own.
 */
const REST_PULL_REQUEST_FILTER = 'map({html_url,merge_commit_sha,merged_at,number,user:{login:.user.login,type:.user.type}})';

/**
 * Lists the credits a text does not give: it must name the pull request (`#18`, or its URL) and mention its author
 * (`@login`).
 *
 * @param text - The release notes.
 * @param credits - The pull requests the release carries.
 * @returns The credits missing from the text, in the order given.
 */
export function findMissingPullRequestCredits(text: string, credits: readonly PullRequestCredit[]): PullRequestCredit[] {
  return credits.filter((credit) => {
    const isNumberNamed = new RegExp(String.raw`(?:(?<![\w/])#|/(?:pull|issues)/)${String(credit.number)}(?!\d)`).test(text);
    const isAuthorNamed = new RegExp(String.raw`(?<!\w)@${escapeRegExp(credit.author)}(?![\w-])`, 'i').test(text);
    return !isNumberNamed || !isAuthorNamed;
  });
}

/**
 * Reads the pull requests of other people that each first-parent commit of a range landed, whether it is their merge
 * commit, their squashed commit or a merge that carries either.
 *
 * Not credited: a bot's pull request, one of the repository owner's, and one of whoever is signed in to `gh`, who is
 * the person publishing the release.
 *
 * @param params - The {@link ReadPullRequestCreditsParams}.
 * @returns The credits of each commit, lined up with `git log <range> --first-parent`.
 */
export async function readPullRequestCredits(params: ReadPullRequestCreditsParams): Promise<PullRequestCredit[][]> {
  const { range, repositoryUrl, run } = params;
  if (repositoryUrl === null) {
    return [];
  }

  const entryIndexes = toEntryIndexes(await run(['git', 'log', '--format=%H %P', range]));
  if (entryIndexes.size === 0) {
    return [];
  }

  const slug = repositoryUrl.replace(/^https:\/\/github\.com\//, '');
  const creditsByIndex = new Map<number, PullRequestCredit[]>();
  const ownLogins = new Set([slug.replace(/\/.*$/, ''), await readSignedInLogin(run)].map((login) => login.toLowerCase()));
  const pullRequests = await readMergedPullRequests(slug, run);
  for (const { author, mergeCommit, number: $number, url } of pullRequests.sort((left, right) => left.number - right.number)) {
    const index = mergeCommit ? entryIndexes.get(mergeCommit.oid) : undefined;
    if (index !== undefined && !author.is_bot && !ownLogins.has(author.login.toLowerCase())) {
      creditsByIndex.set(index, [...(creditsByIndex.get(index) ?? []), { author: author.login, number: $number, url }]);
    }
  }

  return Array.from({ length: Math.max(...entryIndexes.values()) + 1 }, (_, index) => creditsByIndex.get(index) ?? []);
}

/**
 * Appends the credits to a changelog line: a linked `#18` and thanks to the author's login, in parentheses. A reference
 * to the same pull request that already stands in its own parentheses at the end of the line, as in a squash merge's subject,
 * is replaced.
 *
 * @param line - The changelog line, its trailing references already linked.
 * @param credits - The credits to append, none by default.
 * @returns The line with its credits.
 */
export function renderPullRequestCredits(line: string, credits: readonly PullRequestCredit[] = []): string {
  let creditedLine = line;
  for (const { author, number: $number, url } of credits) {
    const reference = `#${String($number)}`;
    const ownReferenceRegExp = new RegExp(String.raw` \((?:${reference}|\[${reference}\]\([^()\s]*\))\)(?= \(|$)`);
    creditedLine = `${creditedLine.replace(ownReferenceRegExp, '')} ([${reference}](${url}), thanks @${author})`;
  }

  return creditedLine;
}

/**
 * Reads the merged pull requests of a repository through `gh pr list`, and over REST when GitHub refuses that call for a
 * rate limit. `gh pr list` is a GraphQL call, and the GraphQL quota is shared by everything signed in as the same user,
 * while REST has a quota of its own.
 *
 * @param slug - The repository's `<owner>/<repo>`.
 * @param run - Runs the command.
 * @returns A {@link Promise} that resolves to the pull requests.
 */
async function readMergedPullRequests(slug: string, run: RunCreditCommand): Promise<GitHubPullRequest[]> {
  try {
    try {
      const output = await run(['gh', 'pr', 'list', '--repo', slug, '--state', 'merged', '--limit', String(PULL_REQUEST_LIMIT), '--json', 'author,mergeCommit,number,url']);
      return JSON.parse(output) as GitHubPullRequest[];
    } catch (error) {
      if (!RATE_LIMIT_REG_EXP.test(errorToString(error))) {
        throw error;
      }

      console.warn(`GitHub refused to list the merged pull requests of ${slug} for its GraphQL rate limit, so they are read over REST.`);
      return await readMergedPullRequestsOverRest(slug, run);
    }
  } catch (error) {
    throw new Error(
      `Could not read the merged pull requests of ${slug}, so the release notes cannot credit their authors: ${errorToString(error)}`,
      { cause: error }
    );
  }
}

/**
 * Reads the merged pull requests among the newest {@link PULL_REQUEST_LIMIT} closed ones. REST cannot ask for the merged
 * ones alone.
 *
 * @param slug - The repository's `<owner>/<repo>`.
 * @param run - Runs the command.
 * @returns A {@link Promise} that resolves to the pull requests.
 */
async function readMergedPullRequestsOverRest(slug: string, run: RunCreditCommand): Promise<GitHubPullRequest[]> {
  const pullRequests: GitHubPullRequest[] = [];
  for (let page = 1; page <= PULL_REQUEST_LIMIT / REST_PAGE_SIZE; page++) {
    const output = await run([
      'gh',
      'api',
      '--method',
      'GET',
      `repos/${slug}/pulls`,
      '-f',
      'state=closed',
      '-F',
      `per_page=${String(REST_PAGE_SIZE)}`,
      '-F',
      `page=${String(page)}`,
      '--jq',
      REST_PULL_REQUEST_FILTER
    ]);
    const restPullRequests = JSON.parse(output) as GitHubRestPullRequest[];
    for (const { html_url: url, merge_commit_sha: oid, merged_at: mergedAt, number: $number, user } of restPullRequests) {
      if (mergedAt !== null && oid !== null && user.login !== null) {
        pullRequests.push({
          // eslint-disable-next-line camelcase -- The name `gh pr list` gives the field.
          author: { is_bot: user.type === 'Bot', login: user.login },
          mergeCommit: { oid },
          number: $number,
          url
        });
      }
    }

    if (restPullRequests.length < REST_PAGE_SIZE) {
      break;
    }
  }

  return pullRequests;
}

/**
 * Reads the login `gh` acts as. A workflow's token has none, which leaves only the repository owner to leave out.
 *
 * @param run - Runs the command.
 * @returns A {@link Promise} that resolves to the login, or an empty string.
 */
async function readSignedInLogin(run: RunCreditCommand): Promise<string> {
  try {
    const login = await run(['gh', 'api', 'user', '--jq', '.login']);
    return login.trim();
  } catch {
    return '';
  }
}

/**
 * Maps every commit of a range to the first-parent commit that landed it, by that commit's index in
 * `git log --first-parent` order.
 *
 * @param output - The `<sha> <parent>...` line of each commit, the tip first.
 * @returns The index by commit.
 */
function toEntryIndexes(output: string): Map<string, number> {
  const parentsByCommit = new Map<string, string[]>();
  for (const line of output.split(/\r?\n/)) {
    const [commit, ...parents] = line.split(' ').filter(Boolean);
    if (commit !== undefined) {
      parentsByCommit.set(commit, parents);
    }
  }

  const firstParentCommits: string[] = [];
  let current = [...parentsByCommit.keys()][0];
  while (current !== undefined && parentsByCommit.has(current)) {
    firstParentCommits.push(current);
    current = parentsByCommit.get(current)?.[0];
  }

  // Oldest first, so a commit reachable from several merges belongs to the one that brought it in.
  const indexes = new Map<string, number>();
  for (const [index, firstParentCommit] of [...firstParentCommits.entries()].reverse()) {
    const pending = [firstParentCommit];
    for (let commit = pending.pop(); commit !== undefined; commit = pending.pop()) {
      const parents = parentsByCommit.get(commit);
      if (!parents || indexes.has(commit)) {
        continue;
      }

      indexes.set(commit, index);
      pending.push(...parents);
    }
  }

  return indexes;
}
