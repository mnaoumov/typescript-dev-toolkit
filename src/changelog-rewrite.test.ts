import dedent from 'dedent';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  ChangelogRewriteSource,
  RewrittenChangelogSection
} from './changelog-rewrite.ts';

import {
  linkChangelogReferences,
  rewriteChangelog,
  rewriteReleaseNotes
} from './changelog-rewrite.ts';

function section(overrides: Partial<RewrittenChangelogSection> = {}): RewrittenChangelogSection {
  return { matchedCount: 0, newBody: 'This release has 1 fix.\n\n### Fixed\n\n- one', oldBody: '- fix: one', tag: '1.0.0', version: '1.0.0', ...overrides };
}

function source(tags: readonly string[], commits: Record<string, readonly string[]> = {}): ChangelogRewriteSource {
  return {
    getCommitMessages: vi.fn((fromTag: null | string, toTag: string) => Promise.resolve(commits[`${fromTag ?? ''}..${toTag}`] ?? [])),
    tags
  };
}

describe('rewriteChangelog', () => {
  it('should unwrap a hard-wrapped issue title, stopping at its paragraph and at a reference line', async () => {
    const changelog = '# CHANGELOG\n\n## 1.0.0\n\n- feat: re #5\n- feat: re #6\n';
    const repo = source(['1.0.0'], {
      '..1.0.0': [
        'feat: re #5\r\n\r\nAdd options to strip special characters\r\nthat break link functionality\r\n\r\nA later paragraph.\r\n',
        'feat: re #6\n\nControl the file name\nthrough the settings\nRefs owner/repo#1\nNot part of the title\n'
      ]
    });

    const result = await rewriteChangelog(changelog, repo);

    expect(result.content).toContain('- Add options to strip special characters that break link functionality (#5)\n');
    expect(result.content).toContain('- Control the file name through the settings (#6, <https://github.com/owner/repo/issues/1>)\n');
  });

  it('should keep the code spans and bracket escapes a matched bullet gained after its commit', async () => {
    const changelog = dedent`
      # CHANGELOG

      ## 1.0.0

      - feat(relations): label a link, as \`[[B]]%%:child%%\`
      - fix: keep \[BUG\] titles (#7)
      - docs: explain \`it\` (\`#8\`)
    `;
    const repo = source(['1.0.0'], {
      '..1.0.0': [
        'feat(relations): label a link, as [[B]]%%:child%%\n',
        'fix: keep [BUG] titles\n\nRefs #7\n',
        'docs: explain it\n\nRefs #8\n'
      ]
    });

    const result = await rewriteChangelog(changelog, repo);

    expect(result.rewritten[0]?.matchedCount).toBe(3);
    expect(result.content).toContain('- **relations:** label a link, as `[[B]]%%:child%%`\n');
    expect(result.content).toContain('- keep \\[BUG\\] titles (#7)\n');
    // Text and references can no longer be told apart, so the commit's own text is used.
    expect(result.content).toContain('- explain it (#8)\n');
  });

  it('should regroup a flat section, recovering issue titles and breaking footers from its tag range', async () => {
    const changelog = dedent`
      # CHANGELOG\r
      \r
      ## 2.0.0\r
      \r
      - test: cover it\r
      - feat: re #99\r
      - fix: drop the cache\r
      - feat: re #99\r
      - docs: explain it (#7)\r
      - fix: hand-edited bullet\r
      \r
      ## 1.0.0\r
      \r
      - feat: first\r\n
    `;
    const repo = source(['1.0.0', '2.0.0'], {
      '..1.0.0': ['feat: first\n'],
      '1.0.0..2.0.0': [
        'chore: release 2.0.0\n',
        'test: cover it\n',
        'feat: re #99\n\nKeep original names\n',
        'fix: drop the cache\n\nBREAKING CHANGE: the cache is gone\n',
        'feat: re #99\n\nKeep original names\n',
        'docs: explain it\n\nRefs #7\n'
      ]
    });

    const result = await rewriteChangelog(changelog, repo);

    expect(result.content).toBe(dedent`
      # CHANGELOG

      ## 2.0.0

      This release has 1 breaking change, 1 new feature, 1 fix and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

      ### Breaking changes

      - drop the cache
        - the cache is gone

      ### New

      - Keep original names (#99)

      ### Fixed

      - hand-edited bullet

      ### Documentation

      - explain it (#7)

      ## 1.0.0

      This release has 1 new feature.

      ### New

      - first\n
    `);
    expect(result.rewritten.map(({ matchedCount, tag, version }) => ({ matchedCount, tag, version }))).toEqual([
      { matchedCount: 5, tag: '2.0.0', version: '2.0.0' },
      { matchedCount: 1, tag: '1.0.0', version: '1.0.0' }
    ]);
    expect(result.rewritten[1]?.oldBody).toBe('- feat: first');
    expect(result.kept).toEqual([]);
    expect(repo.getCommitMessages).toHaveBeenCalledWith(null, '1.0.0');
  });

  it('should match a bullet an older toolkit wrote without its references', async () => {
    const result = await rewriteChangelog('# CHANGELOG\n\n## 1.0.0\n\n- feat: add it\n', source(['1.0.0'], { '..1.0.0': ['feat: add it\n\nRefs #3\n'] }));

    expect(result.content).toBe('# CHANGELOG\n\n## 1.0.0\n\nThis release has 1 new feature.\n\n### New\n\n- add it (#3)\n');
    expect(result.rewritten[0]?.matchedCount).toBe(1);
  });

  it('should keep empty and hand-written sections verbatim, and keep every heading', async () => {
    const changelog = dedent`
      # CHANGELOG

      ## 3.0.0 (2026-01-02)

      A summary a person wrote.

      - feat: something

      ## 2.0.0

      ## 1.0.0

      - fix: one
    `;

    const result = await rewriteChangelog(changelog, source(['v1.0.0', 'v3.0.0']));

    expect(result.kept).toEqual([
      { reason: 'the section is not a plain bullet list, so a person wrote or edited it', version: '3.0.0' },
      { reason: 'the section is empty', version: '2.0.0' }
    ]);
    expect(result.rewritten.map(({ tag, version }) => ({ tag, version }))).toEqual([{ tag: 'v1.0.0', version: '1.0.0' }]);
    expect(result.content).toBe(dedent`
      # CHANGELOG

      ## 3.0.0 (2026-01-02)

      A summary a person wrote.

      - feat: something

      ## 2.0.0

      ## 1.0.0

      This release has 1 fix.

      ### Fixed

      - one\n
    `);
  });

  it('should keep a section whose bullets match no commit and are all prose', async () => {
    const changelog = '# CHANGELOG\n\n## 2.0.0\n\n- Reworded by hand\n- fix: two\n\n## 1.0.0\n\n- Initial release as a standalone repository\n';
    const repo = source(['1.0.0', '2.0.0'], { '..1.0.0': ['chore: initial commit\n'] });

    const result = await rewriteChangelog(changelog, repo);

    expect(result.kept).toEqual([
      { reason: 'no bullet matched a commit or is a Conventional Commits subject, so a person wrote it', version: '1.0.0' }
    ]);
    expect(result.rewritten.map(({ matchedCount, version }) => ({ matchedCount, version }))).toEqual([{ matchedCount: 0, version: '2.0.0' }]);
    expect(result.content).toBe(dedent`
      # CHANGELOG

      ## 2.0.0

      This release has 1 fix and 1 other change.

      ### Fixed

      - two

      ### Other changes

      - Reworded by hand

      ## 1.0.0

      - Initial release as a standalone repository\n
    `);
  });

  it('should group from the bullets alone when the tag range is unknown', async () => {
    const repo = source(['2.0.0']);

    const result = await rewriteChangelog('## 3.0.0\n\n- fix: three\n\n## 2.0.0\n\n- fix: two\n\n## 1.0.0\n\n- fix: one\n', repo);

    expect(result.rewritten.map(({ tag, version }) => ({ tag, version }))).toEqual([
      { tag: null, version: '3.0.0' },
      { tag: '2.0.0', version: '2.0.0' },
      { tag: null, version: '1.0.0' }
    ]);
    expect(repo.getCommitMessages).not.toHaveBeenCalled();
    expect(result.content.startsWith('## 3.0.0\n\nThis release has 1 fix.')).toBe(true);
  });

  it('should leave a changelog with no section as it is', async () => {
    const result = await rewriteChangelog('# CHANGELOG\n\n', source([]));

    expect(result).toEqual({ content: '# CHANGELOG\n', kept: [], rewritten: [] });
  });
});

describe('rewriteReleaseNotes', () => {
  it('should rewrite notes that are still the section, keeping the compare link', () => {
    expect(rewriteReleaseNotes('- fix: one\r\n\r\n**Full Changelog**: https://example.com/compare/0.9.0...1.0.0\r\n', section())).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- one\n\n**Full Changelog**: https://example.com/compare/0.9.0...1.0.0'
    );
  });

  it('should keep an npm version link above the compare link as part of the trailer', () => {
    expect(
      rewriteReleaseNotes(
        '- fix: one\n\n**npm**: https://www.npmjs.com/package/x/v/1.0.0\n\n**Full Changelog**: https://example.com/compare/0.9.0...1.0.0',
        section()
      )
    ).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- one\n\n**npm**: https://www.npmjs.com/package/x/v/1.0.0\n\n**Full Changelog**: https://example.com/compare/0.9.0...1.0.0'
    );
  });

  it('should rewrite notes with no compare link', () => {
    expect(rewriteReleaseNotes('- fix: one\n', section())).toBe('This release has 1 fix.\n\n### Fixed\n\n- one');
  });

  it('should accept notes from before lint:md:fix wrapped names in backticks and escaped brackets', () => {
    const fixed = section({ oldBody: '- fix: keep `Some Plugin` \\[BUG\\] working' });

    expect(rewriteReleaseNotes('- fix: keep Some Plugin [BUG]  working', fixed)).toBe(fixed.newBody);
  });

  it('should accept notes whose references the changelog has since linked', () => {
    const linked = section({ oldBody: '- fix: one ([#1](https://github.com/owner/repo/issues/1))' });

    expect(rewriteReleaseNotes('- fix: one (#1)', linked)).toBe(linked.newBody);
  });

  it('should refuse notes edited after publishing', () => {
    expect(rewriteReleaseNotes('- fix: one, explained\n\n**Full Changelog**: https://example.com', section())).toBeNull();
    expect(rewriteReleaseNotes('- fix: one, explained\n\n**npm**: https://www.npmjs.com/package/x/v/1.0.0\n\n**Full Changelog**: https://example.com', section())).toBeNull();
    expect(rewriteReleaseNotes('- fix: one, explained\n\n**Full Changelog**: https://example.com', section(), true)).toBe(
      'This release has 1 fix.\n\n### Fixed\n\n- one\n\n**Full Changelog**: https://example.com'
    );
  });
});

describe('linkChangelogReferences', () => {
  it('should link the trailing references of every bullet, in any layout, and change nothing else', () => {
    const changelog = '# CHANGELOG\r\n\r\n## 2.0.0\r\n\r\n### Fixed\r\n\r\n- two (#2)\r\n  * nested (#5)\r\n\r\n## 1.0.0\r\n\r\nProse (#1).\r\n- see (#1) here\r\n';

    const result = linkChangelogReferences(changelog, 'https://github.com/owner/repo', ['v2.0.0']);

    expect(result.content).toBe(
      '# CHANGELOG\n\n## 2.0.0\n\n### Fixed\n\n- two ([#2](https://github.com/owner/repo/issues/2))\n  * nested ([#5](https://github.com/owner/repo/issues/5))\n\n## 1.0.0\n\nProse (#1).\n- see (#1) here\n'
    );
    expect(result.linked).toEqual([{
      linkedLineCount: 2,
      newBody: '### Fixed\n\n- two ([#2](https://github.com/owner/repo/issues/2))\n  * nested ([#5](https://github.com/owner/repo/issues/5))',
      oldBody: '### Fixed\n\n- two (#2)\n  * nested (#5)',
      tag: 'v2.0.0',
      version: '2.0.0'
    }]);
  });

  it('should leave a changelog with no section as it is', () => {
    expect(linkChangelogReferences('# CHANGELOG\n\n- loose (#1)\n', 'https://github.com/owner/repo', [])).toEqual({
      content: '# CHANGELOG\n\n- loose (#1)\n',
      linked: []
    });
  });
});

describe('rewriteChangelog with the commits a merge carries', () => {
  function carryingSource(): ChangelogRewriteSource {
    return {
      getCarriedCommitMessages: vi.fn(() => Promise.resolve([['ci: add the workflow\n', 'feat(settings): link the changelog\n', 'fix: keep the pager\n']])),
      getCommitMessages: vi.fn(() => Promise.resolve(['ci(release): cut releases on CI\n', 'docs: describe the pager\n'])),
      tags: ['1.0.0']
    };
  }

  it('should list a feat and a fix a ci merge carries under their own sections', async () => {
    const changelog = '# CHANGELOG\n\n## 1.0.0\n\n- ci(release): cut releases on CI\n- docs: describe the pager\n';
    const repo = carryingSource();
    const result = await rewriteChangelog(changelog, repo);
    expect(repo.getCarriedCommitMessages).toHaveBeenCalledWith(null, '1.0.0');
    expect(result.rewritten[0]?.newBody).toBe(dedent`
      This release has 1 new feature, 1 fix and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

      ### New

      - **settings:** link the changelog

      ### Fixed

      - keep the pager

      ### Documentation

      - describe the pager
    `);
  });

  it('should not list a carried commit twice when the section already lists it as a bullet of its own', async () => {
    const changelog = '# CHANGELOG\n\n## 1.0.0\n\n- ci(release): cut releases on CI\n- feat(settings): link the changelog\n';
    const result = await rewriteChangelog(changelog, carryingSource());
    expect(result.rewritten[0]?.newBody).toBe(dedent`
      This release has 1 new feature and 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

      ### New

      - **settings:** link the changelog

      ### Fixed

      - keep the pager
    `);
  });

  it('should list the footer a breaking merge carries under its entry', async () => {
    const result = await rewriteChangelog('# CHANGELOG\n\n## 1.0.0\n\n- feat!: re #12\n', {
      getCarriedCommitMessages: () => Promise.resolve([['feat!: drop the cache\n\nBREAKING CHANGE: the cache\nis gone\n']]),
      getCommitMessages: () => Promise.resolve(['feat!: re #12\n\nStart faster\n']),
      tags: ['1.0.0']
    });
    expect(result.rewritten[0]?.newBody).toBe('This release has 1 breaking change.\n\n### Breaking changes\n\n- Start faster (#12)\n  - the cache is gone');
  });
});
