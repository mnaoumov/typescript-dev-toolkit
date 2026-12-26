import {
  describe,
  expect,
  it
} from 'vitest';

import type { ChangelogCommitEntry } from './changelog-grouping.ts';
import type { PullRequestCredit } from './pull-request-credits.ts';

import {
  escapeLinkBrackets,
  findUnlinkedTrailingIssueReferences,
  getChangelogEntryRank,
  isChangelogBulletLine,
  linkTrailingIssueReferences,
  renderGroupedChangelogSection,
  selectOutrankingEntries
} from './changelog-grouping.ts';

const REPOSITORY_URL = 'https://github.com/owner/repo';

function entry(text: string, overrides: Partial<ChangelogCommitEntry> = {}): ChangelogCommitEntry {
  return { detailLines: [], entry: text, hasBreakingFooter: false, references: [], ...overrides };
}

describe('renderGroupedChangelogSection', () => {
  it('should keep every credit when entries with the same text or the same issue are merged', () => {
    function toCredit($number: number): PullRequestCredit {
      return { author: `user-${String($number)}`, number: $number, url: `https://github.com/owner/repo/pull/${String($number)}` };
    }

    const base = { hasBreakingFooter: false, references: [] };
    const body = renderGroupedChangelogSection([
      { ...base, credits: [toCredit(1)], detailLines: [], entry: 'fix: x' },
      { ...base, credits: [toCredit(2)], detailLines: [], entry: 'fix: x' },
      { ...base, credits: [toCredit(3)], detailLines: ['Title'], entry: 'feat: re #9' },
      { ...base, credits: [toCredit(4)], detailLines: ['Title'], entry: 'fix(y): re #9' },
      { ...base, credits: [toCredit(5)], detailLines: [], entry: 'no type' }
    ]);
    expect(body).toContain('- x ([#1](https://github.com/owner/repo/pull/1), thanks @user-1) ([#2](https://github.com/owner/repo/pull/2), thanks @user-2)');
    expect(body).toContain('- Title (#9) ([#3](https://github.com/owner/repo/pull/3), thanks @user-3) ([#4](https://github.com/owner/repo/pull/4), thanks @user-4)');
    expect(body).toContain('- no type ([#5](https://github.com/owner/repo/pull/5), thanks @user-5)');
  });

  it('should say so when there is nothing at all', () => {
    expect(renderGroupedChangelogSection([])).toBe('This release has no changes.');
  });

  it('should count maintenance commits and list nothing when they are all there is', () => {
    expect(renderGroupedChangelogSection([entry('test: cover it'), entry('ci: cache'), entry('refactor: split')])).toBe(
      'This release has maintenance changes only. 3 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.'
    );
  });

  it('should render every section in order, with plural counts', () => {
    expect(renderGroupedChangelogSection([
      entry('Initial commit'),
      entry('docs: explain it'),
      entry('docs(readme): explain more'),
      entry('perf: faster'),
      entry('fix: one'),
      entry('fix: two'),
      entry('feat: new'),
      entry('revert: undo'),
      entry('chore: tidy', { hasBreakingFooter: true }),
      entry('Plain subject', { hasBreakingFooter: true })
    ])).toBe([
      'This release has 2 breaking changes, 1 new feature, 2 fixes, 1 improvement, 2 documentation changes and 2 other changes.',
      '### Breaking changes',
      '- tidy\n- Plain subject',
      '### New',
      '- new',
      '### Fixed',
      '- one\n- two',
      '### Improved',
      '- faster',
      '### Documentation',
      '- explain it\n- **readme:** explain more',
      '### Other changes',
      '- Initial commit\n- undo'
    ].join('\n\n'));
  });

  it('should merge identical entries and union their references', () => {
    expect(renderGroupedChangelogSection([
      entry('docs(readme): link the changelog', { references: ['#1'] }),
      entry('docs(readme): link the changelog', { references: ['#1', '#2'] }),
      entry('docs(readme): link the changelog')
    ])).toBe('This release has 1 documentation change.\n\n### Documentation\n\n- **readme:** link the changelog (#1, #2)');
  });

  it('should list the footers of merged entries under the one that stays, each once', () => {
    const first = { items: [], text: 'the first' };
    const second = { items: ['`a` is now `b`'], text: 'renamed:' };
    expect(renderGroupedChangelogSection([
      entry('feat!: rename', { breakingNotes: [first] }),
      entry('feat!: rename', { breakingNotes: [first, second] }),
      entry('fix!: re #4', { breakingNotes: [first], detailLines: ['Title'] }),
      entry('feat(ui)!: re #4', { breakingNotes: [second], detailLines: ['Title'] })
    ])).toBe(
      'This release has 2 breaking changes.\n\n### Breaking changes\n\n'
        + '- rename\n  - the first\n  - renamed:\n    - `a` is now `b`\n'
        + '- Title (#4)\n  - the first\n  - renamed:\n    - `a` is now `b`'
    );
  });

  it('should link the references that end a footer', () => {
    expect(renderGroupedChangelogSection([entry('feat!: rename', { breakingNotes: [{ items: ['one (#1)'], text: '' }] })], { repositoryUrl: REPOSITORY_URL }))
      .toContain('- rename\n  - one ([#1](https://github.com/owner/repo/issues/1))');
  });

  it('should keep an issue-only subject when the body carries no title', () => {
    expect(renderGroupedChangelogSection([entry('fix: re #4', { references: ['#40'] })])).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- re #4 (#40)'
    );
  });

  it('should take the issue title from the body of an issue-only subject', () => {
    expect(renderGroupedChangelogSection([entry('feat(ui): re #4', { detailLines: ['Add a toggle'], references: ['#40'] })])).toBe(
      'This release has 1 new feature.\n\n### New\n\n- **ui:** Add a toggle (#4, #40)'
    );
  });

  it('should escape the brackets of an issue title so they are not read as a reference link', () => {
    expect(renderGroupedChangelogSection([entry('fix: re #10', { detailLines: ['Image [links] in the Canvas break on renaming'] })])).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- Image \\[links\\] in the Canvas break on renaming (#10)'
    );
  });

  it.each([
    ['[BUG] Links break', 'Links break'],
    ['[FR] Add a toggle', 'Add a toggle'],
    ['[fr]Add a toggle', 'Add a toggle'],
    ['[BUG]', '\\[BUG\\]'],
    ['Links [BUG] break', 'Links \\[BUG\\] break'],
    ['[Docs] Add a page', '\\[Docs\\] Add a page']
  ])('should strip only a leading issue-form prefix from %s', (title, expected) => {
    expect(renderGroupedChangelogSection([entry('fix: re #10', { detailLines: [title] })])).toBe(`This release has 1 fix.\n\n### Fixed\n\n- ${expected} (#10)`);
  });

  it('should strip the form prefix and escape a wikilink opener in an issue title', () => {
    expect(renderGroupedChangelogSection([entry('feat: re #12', { detailLines: ['[FR] Format links inserted by [[ autocomplete'] })])).toBe(
      'This release has 1 new feature.\n\n### New\n\n- Format links inserted by \\[\\[ autocomplete (#12)'
    );
  });

  it('should not strip the prefix from a subject the author wrote', () => {
    expect(renderGroupedChangelogSection([entry('fix: [BUG] marker in the parser')])).toBe('This release has 1 fix.\n\n### Fixed\n\n- [BUG] marker in the parser');
  });

  it('should list an issue once, in the earliest section, with every reference', () => {
    expect(renderGroupedChangelogSection([
      entry('fix: re #99', { detailLines: ['[FR] Configurable folder'], references: ['#7'] }),
      entry('feat: re #99', { detailLines: ['[FR] Configurable folder'], references: ['#8'] }),
      entry('fix: re #102', { detailLines: ['[BUG] Sync warnings'] })
    ])).toBe('This release has 1 new feature and 1 fix.\n\n### New\n\n- Configurable folder (#99, #8, #7)\n\n### Fixed\n\n- Sync warnings (#102)');
  });

  it('should list an issue once when two commits in one section give it different scopes', () => {
    expect(renderGroupedChangelogSection([
      entry('fix(a): re #5', { detailLines: ['Title'] }),
      entry('fix(b): re #5', { detailLines: ['Title'] })
    ])).toBe('This release has 1 fix.\n\n### Fixed\n\n- **a:** Title (#5)');
  });

  it('should keep a differently worded entry that merely references a listed issue', () => {
    expect(renderGroupedChangelogSection([
      entry('feat: re #5', { detailLines: ['Title'] }),
      entry('fix: tidy the parser', { references: ['#5'] })
    ])).toBe('This release has 1 new feature and 1 fix.\n\n### New\n\n- Title (#5)\n\n### Fixed\n\n- tidy the parser (#5)');
  });

  it('should keep an issue-only subject with no title apart from the same issue with one', () => {
    expect(renderGroupedChangelogSection([
      entry('feat: re #5', { detailLines: ['Title'] }),
      entry('fix: re #5')
    ])).toBe('This release has 1 new feature and 1 fix.\n\n### New\n\n- Title (#5)\n\n### Fixed\n\n- re #5');
  });

  it.each([
    'clear the glob cancellation advisory',
    'raise solid-js past two advisories',
    'clear dependency audit findings',
    'patch vulnerable transitive dependencies',
    'override glob to clear GHSA-3g3m-2fjr-6pw4',
    'bump a package past CVE-2026-1234'
  ])('should count a deps commit that only clears an advisory: %s', (description) => {
    expect(renderGroupedChangelogSection([entry(`fix(deps): ${description}`), entry('fix: real')])).toBe(
      'This release has 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.\n\n### Fixed\n\n- real'
    );
  });

  it('should list a deps commit a user notices', () => {
    expect(renderGroupedChangelogSection([entry('fix(deps): load at Obsidian startup again')])).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- **deps:** load at Obsidian startup again'
    );
  });

  it('should list an advisory fix outside the deps scope', () => {
    expect(renderGroupedChangelogSection([entry('fix(parser): handle the advisory block')])).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- **parser:** handle the advisory block'
    );
  });

  it('should list a breaking deps commit even when it clears an advisory', () => {
    expect(renderGroupedChangelogSection([entry('fix(deps)!: clear the advisory by raising the Node floor')])).toBe(
      'This release has 1 breaking change.\n\n### Breaking changes\n\n- **deps:** clear the advisory by raising the Node floor'
    );
  });

  it('should list an issue-closing deps commit, whose subject names no advisory', () => {
    expect(renderGroupedChangelogSection([entry('fix(deps): re #3', { detailLines: ['Security advisory in a package'] })])).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- **deps:** Security advisory in a package (#3)'
    );
  });

  it('should gather api changes under For developers, in order', () => {
    expect(renderGroupedChangelogSection([
      entry('docs: guide'),
      entry('feat(api): publish moveMany'),
      entry('fix(API-Contract): report the vendor'),
      entry('fix: other')
    ])).toBe([
      'This release has 1 fix, 2 developer changes and 1 documentation change.',
      '### Fixed',
      '- other',
      '### For developers',
      '- **api:** publish moveMany\n- **API-Contract:** report the vendor',
      '### Documentation',
      '- guide'
    ].join('\n\n'));
  });

  it('should count one api change in the singular', () => {
    expect(renderGroupedChangelogSection([entry('feat(api): one')])).toBe('This release has 1 developer change.\n\n### For developers\n\n- **api:** one');
  });

  it('should keep a breaking api change under breaking changes and count an api refactor as maintenance', () => {
    expect(renderGroupedChangelogSection([entry('feat(api)!: drop a member'), entry('refactor(api): split')])).toBe(
      'This release has 1 breaking change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.\n\n### Breaking changes\n\n- **api:** drop a member'
    );
  });

  it('should not escape the brackets of a subject the author wrote', () => {
    expect(renderGroupedChangelogSection([entry('fix: handle [x] items')])).toBe('This release has 1 fix.\n\n### Fixed\n\n- handle [x] items');
  });
});

describe('renderGroupedChangelogSection with a repository URL', () => {
  it('should link a bare reference to the repository\'s issue', () => {
    expect(renderGroupedChangelogSection([entry('fix: re #10', { detailLines: ['Accept a custom date format'] })], { repositoryUrl: REPOSITORY_URL })).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- Accept a custom date format ([#10](https://github.com/owner/repo/issues/10))'
    );
  });

  it('should keep a cross-repository reference as its URL, and link the bare one beside it', () => {
    expect(
      renderGroupedChangelogSection([entry('fix: tidy the parser', { references: ['<https://github.com/other/repo/issues/1>', '#2'] })], {
        repositoryUrl: `${REPOSITORY_URL}/`
      })
    ).toBe('This release has 1 fix.\n\n### Fixed\n\n- tidy the parser (<https://github.com/other/repo/issues/1>, [#2](https://github.com/owner/repo/issues/2))');
  });

  it('should link the number a squash merge appends to its subject', () => {
    expect(renderGroupedChangelogSection([entry('feat: add a toggle (#7)')], { repositoryUrl: REPOSITORY_URL })).toBe(
      'This release has 1 new feature.\n\n### New\n\n- add a toggle ([#7](https://github.com/owner/repo/issues/7))'
    );
  });

  it('should leave the references bare without a repository URL', () => {
    expect(renderGroupedChangelogSection([entry('fix: re #10', { detailLines: ['Title'] })], { repositoryUrl: null })).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- Title (#10)'
    );
  });
});

describe('linkTrailingIssueReferences', () => {
  it('should link a bare reference, write an owner/repo reference as its URL and keep a URL or a link', () => {
    expect(
      linkTrailingIssueReferences('- fix: x (#1, other/repo#2, <https://github.com/a/b/issues/3>, [#4](https://github.com/owner/repo/issues/4))', REPOSITORY_URL)
    ).toBe(
      '- fix: x ([#1](https://github.com/owner/repo/issues/1), <https://github.com/other/repo/issues/2>, <https://github.com/a/b/issues/3>, [#4](https://github.com/owner/repo/issues/4))'
    );
  });

  it('should link a bare reference continuing an owner/repo list to that repository', () => {
    expect(linkTrailingIssueReferences('- fix: x (#1, other/repo#2, #3) (#4)', REPOSITORY_URL)).toBe(
      '- fix: x ([#1](https://github.com/owner/repo/issues/1), <https://github.com/other/repo/issues/2>, <https://github.com/other/repo/issues/3>) ([#4](https://github.com/owner/repo/issues/4))'
    );
  });

  it('should link every reference group at the end of the line', () => {
    expect(linkTrailingIssueReferences('- feat: x (#7) (#8) done (#9)', REPOSITORY_URL)).toBe(
      '- feat: x (#7) (#8) done ([#9](https://github.com/owner/repo/issues/9))'
    );
    expect(linkTrailingIssueReferences('- feat: x (#7) (#8)', REPOSITORY_URL)).toBe(
      '- feat: x ([#7](https://github.com/owner/repo/issues/7)) ([#8](https://github.com/owner/repo/issues/8))'
    );
  });

  it('should give the same line when run over its own output', () => {
    const once = linkTrailingIssueReferences('- fix: x (#1, other/repo#2)', REPOSITORY_URL);
    expect(linkTrailingIssueReferences(once, REPOSITORY_URL)).toBe(once);
  });

  it('should write an owner/repo reference as its URL even without a repository URL', () => {
    expect(linkTrailingIssueReferences('- fix: x (#1, other/repo#2)', undefined)).toBe('- fix: x (#1, <https://github.com/other/repo/issues/2>)');
  });

  it('should leave a line whose trailing parenthesis is prose, or that has none', () => {
    for (const line of ['- fix: x (see #1)', '- fix: x (#1) later', '- fix: x', '(#1)', '- fix: x (#1,#2)']) {
      expect(linkTrailingIssueReferences(line, REPOSITORY_URL)).toBe(line);
    }
  });
});

describe('escapeLinkBrackets', () => {
  it('should escape every unescaped bracket', () => {
    expect(escapeLinkBrackets('[FR] Add [a] toggle]')).toBe('\\[FR\\] Add \\[a\\] toggle\\]');
  });

  it('should leave a bracket that is already escaped', () => {
    expect(escapeLinkBrackets('\\[BUG\\] and \\\\[x]')).toBe('\\[BUG\\] and \\\\\\[x\\]');
  });

  it('should leave the brackets inside code spans', () => {
    expect(escapeLinkBrackets('[BUG] `a[0]` and ``b[`1`]`` [c]')).toBe('\\[BUG\\] `a[0]` and ``b[`1`]`` \\[c\\]');
  });

  it('should escape after an unmatched backtick', () => {
    expect(escapeLinkBrackets('a ` [b]')).toBe('a ` \\[b\\]');
  });

  it('should return a title without brackets unchanged', () => {
    expect(escapeLinkBrackets('Plain title')).toBe('Plain title');
  });
});

describe('getChangelogEntryRank', () => {
  function rank(text: string, hasBreakingFooter = false): number {
    return getChangelogEntryRank(entry(text, { hasBreakingFooter }));
  }

  it('should rank a breaking change above a feature, a feature above a fix and a fix above anything else', () => {
    expect(rank('ci!: drop the old workflow')).toBe(3);
    expect(rank('docs: rewrite', true)).toBe(3);
    expect(rank('Plain prose', true)).toBe(3);
    expect(rank('FEAT(settings): add an option')).toBe(2);
    expect(rank('fix: keep the pager in place')).toBe(1);
    expect(rank('ci(release): cut releases on CI')).toBe(0);
    expect(rank('Plain prose')).toBe(0);
  });
});

describe('selectOutrankingEntries', () => {
  it('should keep only the carried entries that rank above the merge', () => {
    const carried = [entry('ci: add the workflow'), entry('feat: link the changelog'), entry('fix: keep the pager'), entry('feat!: rename the option')];
    expect(selectOutrankingEntries(entry('ci(release): cut releases on CI'), carried).map(({ entry: text }) => text)).toEqual([
      'feat: link the changelog',
      'fix: keep the pager',
      'feat!: rename the option'
    ]);
    expect(selectOutrankingEntries(entry('feat: re #12'), carried).map(({ entry: text }) => text)).toEqual(['feat!: rename the option']);
  });
});

describe('findUnlinkedTrailingIssueReferences', () => {
  it.each([
    ['- fix: x (#1)', ['#1']],
    ['  * fix: x (owner/repo#2)', ['owner/repo#2']],
    ['+ fix: x (#3) (#4, <https://github.com/owner/repo/issues/5>)', ['#3', '#4']],
    ['- fix: x ([#1](https://github.com/owner/repo/issues/1))', []],
    ['- fix: x (#1) later', []],
    ['fix: x (#1)', []]
  ])('should read %j as %j', (line, expected) => {
    expect(findUnlinkedTrailingIssueReferences(line)).toEqual(expected);
  });

  it('should list nothing in a line `linkTrailingIssueReferences` has linked', () => {
    expect(findUnlinkedTrailingIssueReferences(linkTrailingIssueReferences('- fix: x (#3) (#4, owner/other#5)', REPOSITORY_URL))).toEqual([]);
  });
});

describe('isChangelogBulletLine', () => {
  it.each([
    ['- a', true],
    ['  * a', true],
    ['+ a', true],
    ['1. a', false],
    ['-a', false]
  ])('should read %j as %j', (line, expected) => {
    expect(isChangelogBulletLine(line)).toBe(expected);
  });
});
