import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  PullRequestCredit,
  ReadPullRequestCreditsParams
} from './pull-request-credits.ts';

import {
  findMissingPullRequestCredits,
  readPullRequestCredits,
  renderPullRequestCredits
} from './pull-request-credits.ts';

const REPOSITORY_URL = 'https://github.com/owner/repo';
const CREDIT: PullRequestCredit = { author: 'some-user', number: 18, url: `${REPOSITORY_URL}/pull/18` };

interface PullRequestFixture {
  readonly author: string;
  readonly isBot?: boolean;
  readonly mergeCommit: null | string;
  readonly number: number;
}

interface RunFixture {
  readonly log: string;
  readonly login?: string;
  readonly pullRequests?: readonly PullRequestFixture[];
}

function createRun(fixture: RunFixture): ReadPullRequestCreditsParams['run'] {
  return vi.fn((command: readonly string[]) => {
    switch (command.slice(0, 2).join(' ')) {
      case 'gh api': {
        return fixture.login === undefined ? Promise.reject(new Error('no login')) : Promise.resolve(`${fixture.login}\n`);
      }
      case 'gh pr': {
        return fixture.pullRequests
          ? Promise.resolve(JSON.stringify(fixture.pullRequests.map(({ author, isBot = false, mergeCommit, number: $number }) => ({
            author: Object.fromEntries([['is_bot', isBot], ['login', author]]),
            mergeCommit: mergeCommit === null ? null : { oid: mergeCommit },
            number: $number,
            url: `${REPOSITORY_URL}/pull/${String($number)}`
          }))))
          : Promise.reject(new Error('not signed in'));
      }
      default: {
        return Promise.resolve(fixture.log);
      }
    }
  });
}

describe('readPullRequestCredits', () => {
  it('should credit a squash merge, a merge commit and a pull request carried by a merge to the commit that landed each', async () => {
    const run = createRun({
      // `m2` merges a branch holding `b1`, itself the merge commit of a pull request; `m1` is older and reachable from it.
      log: 'm2 m1 b1\r\nb1 base c1\nc1 base\nm1 base d1\nd1 base\nsquash root\nbase squash',
      login: 'publisher',
      pullRequests: [
        { author: 'third', mergeCommit: 'squash', number: 3 },
        { author: 'second', mergeCommit: 'b1', number: 2 },
        { author: 'first', mergeCommit: 'm1', number: 1 },
        { author: 'fourth', mergeCommit: 'c1', number: 4 }
      ]
    });

    const credits = await readPullRequestCredits({ range: '1.0.0..HEAD', repositoryUrl: REPOSITORY_URL, run });
    expect(credits.map((entryCredits) => entryCredits.map(({ author }) => author))).toEqual([['second', 'fourth'], ['first'], [], ['third']]);
    expect(credits[1]).toEqual([{ author: 'first', number: 1, url: `${REPOSITORY_URL}/pull/1` }]);
  });

  it('should leave out the owner, the publisher, bots and pull requests outside the range', async () => {
    const run = createRun({
      log: 'a1 root',
      login: 'Publisher',
      pullRequests: [
        { author: 'Owner', mergeCommit: 'a1', number: 1 },
        { author: 'publisher', mergeCommit: 'a1', number: 2 },
        { author: 'app/dependabot', isBot: true, mergeCommit: 'a1', number: 3 },
        { author: 'outside', mergeCommit: 'z9', number: 4 },
        { author: 'unknown', mergeCommit: null, number: 5 }
      ]
    });

    await expect(readPullRequestCredits({ range: 'HEAD', repositoryUrl: REPOSITORY_URL, run })).resolves.toEqual([[]]);
  });

  it('should credit without a signed-in login, as in a workflow', async () => {
    const run = createRun({ log: 'a1', pullRequests: [{ author: 'some-user', mergeCommit: 'a1', number: 18 }] });
    await expect(readPullRequestCredits({ range: 'HEAD', repositoryUrl: REPOSITORY_URL, run })).resolves.toEqual([[CREDIT]]);
  });

  it('should ask GitHub nothing outside GitHub or for an empty range', async () => {
    const run = createRun({ log: '' });
    await expect(readPullRequestCredits({ range: 'HEAD', repositoryUrl: null, run })).resolves.toEqual([]);
    expect(run).not.toHaveBeenCalled();
    await expect(readPullRequestCredits({ range: 'HEAD', repositoryUrl: REPOSITORY_URL, run })).resolves.toEqual([]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('should reject when the pull requests cannot be read', async () => {
    const run = createRun({ log: 'a1' });
    await expect(readPullRequestCredits({ range: 'HEAD', repositoryUrl: REPOSITORY_URL, run })).rejects.toThrow('Could not read the merged pull requests of owner/repo');
  });
});

describe('findMissingPullRequestCredits', () => {
  it.each([
    '- keep the height stable (#18, thanks @some-user)',
    `- keep the height stable ([#18](${REPOSITORY_URL}/pull/18), thanks @Some-User).`,
    `- keep the height stable, thanks @some-user: ${REPOSITORY_URL}/pull/18`
  ])('should accept %s', (text) => {
    expect(findMissingPullRequestCredits(text, [CREDIT])).toEqual([]);
  });

  it.each([
    '- keep the height stable',
    '- keep the height stable (#18)',
    '- keep the height stable, thanks @some-user',
    '- keep the height stable (#180, thanks @some-user)',
    '- keep the height stable (other/repo#18, thanks @some-user)',
    '- keep the height stable (#18, thanks @some-user-2)'
  ])('should report %s', (text) => {
    expect(findMissingPullRequestCredits(text, [CREDIT])).toEqual([CREDIT]);
  });
});

describe('renderPullRequestCredits', () => {
  const RENDERED = `([#18](${REPOSITORY_URL}/pull/18), thanks @some-user)`;

  it('should append each credit', () => {
    const other: PullRequestCredit = { author: 'other', number: 19, url: `${REPOSITORY_URL}/pull/19` };
    expect(renderPullRequestCredits('- x')).toBe('- x');
    expect(renderPullRequestCredits('- x', [CREDIT, other])).toBe(`- x ${RENDERED} ([#19](${REPOSITORY_URL}/pull/19), thanks @other)`);
  });

  it.each([
    '- x (#18)',
    `- x ([#18](${REPOSITORY_URL}/issues/18))`
  ])('should replace the reference a squash merge wrote: %s', (line) => {
    expect(renderPullRequestCredits(line, [CREDIT])).toBe(`- x ${RENDERED}`);
  });

  it('should keep the reference to the issue the pull request fixed', () => {
    expect(renderPullRequestCredits('- x (#18) (#10)', [CREDIT])).toBe(`- x (#10) ${RENDERED}`);
  });
});
