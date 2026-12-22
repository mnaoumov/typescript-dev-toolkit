import { lint } from 'markdownlint/promise';
import {
  describe,
  expect,
  it
} from 'vitest';

import { linkTrailingIssueReferences } from '../../changelog-grouping.ts';
import { obsidianDevUtilsConfig } from '../markdownlint-cli2-config.ts';
import {
  NO_BARE_CHANGELOG_ISSUE_REFERENCE_RULE_NAME,
  noBareChangelogIssueReferenceRule
} from './no-bare-changelog-issue-reference.ts';

const CHANGELOG_FILE_NAME = 'CHANGELOG.md';
const REPOSITORY_URL = 'https://github.com/owner/repo';

interface Finding {
  readonly context: null | string;
  readonly lineNumber: number;
}

async function getFindings(markdown: string, fileName = CHANGELOG_FILE_NAME): Promise<Finding[]> {
  const results = await lint({
    config: {
      default: false,
      [NO_BARE_CHANGELOG_ISSUE_REFERENCE_RULE_NAME]: true
    },
    customRules: [noBareChangelogIssueReferenceRule],
    strings: {
      [fileName]: markdown
    }
  });

  return (results[fileName] ?? []).map((error) => ({ context: error.errorContext, lineNumber: error.lineNumber }));
}

describe('noBareChangelogIssueReferenceRule', () => {
  describe('reports', () => {
    it.each([
      ['a bare `#n`', '# CHANGELOG\n\n## 1.0.0\n\n- fix: thing (#12)\n', [{ context: '#12', lineNumber: 5 }]],
      ['an `owner/repo#n`', '- fix: thing (owner/other#3)\n', [{ context: 'owner/other#3', lineNumber: 1 }]],
      ['the bare half of a mixed list', '- fix: thing ([#1](https://github.com/owner/repo/issues/1), #2)\n', [{ context: '#2', lineNumber: 1 }]],
      ['both groups of a squash merge', '- fix: thing (#7) (#8, owner/other#9)\n', [{ context: '#7, #8, owner/other#9', lineNumber: 1 }]],
      ['a `*` bullet', '* fix: thing (#12)\n', [{ context: '#12', lineNumber: 1 }]],
      ['a nested bullet', '- feat: a\n  - fix: b (#4)\n', [{ context: '#4', lineNumber: 2 }]],
      ['the real line number after front matter', '---\na: 1\n---\n\n- fix: thing (#5)\n', [{ context: '#5', lineNumber: 5 }]],
      ['a lowercase file name in a folder', '- fix: thing (#6)\n', [{ context: '#6', lineNumber: 1 }], 'docs/changelog.md']
    ])('%s', async (_caseName: string, markdown: string, expected: Finding[], fileName?: string) => {
      await expect(getFindings(markdown, fileName)).resolves.toEqual(expected);
    });
  });

  describe('reports nothing for', () => {
    it.each([
      ['a linked `#n`', '- fix: thing ([#12](https://github.com/owner/repo/issues/12))\n'],
      ['an issue URL in angle brackets', '- fix: thing (<https://github.com/owner/other/issues/3>)\n'],
      ['a `#n` that does not end the bullet', '- fix: thing (#12) in the parser\n'],
      ['a `#n` inside prose parentheses', '- fix: thing (see #12)\n'],
      ['a paragraph, not a bullet', 'Fixed a thing (#12)\n'],
      ['an ordered list item', '1. fix: thing (#12)\n'],
      ['a fenced code block', '```md\n- fix: thing (#12)\n```\n']
    ])('%s', async (_caseName: string, markdown: string) => {
      await expect(getFindings(markdown)).resolves.toEqual([]);
    });

    it('a file that is not a changelog', async () => {
      await expect(getFindings('- fix: thing (#12)\n', 'README.md')).resolves.toEqual([]);
    });
  });

  it('reports nothing once `linkTrailingIssueReferences` has linked the line', async () => {
    const line = '- fix: thing (#7) (#8, owner/other#9)';
    await expect(getFindings(`${linkTrailingIssueReferences(line, REPOSITORY_URL)}\n`)).resolves.toEqual([]);
  });

  it('is registered and on in the shared configuration', () => {
    expect(obsidianDevUtilsConfig.customRules).toContain(noBareChangelogIssueReferenceRule);
    expect(obsidianDevUtilsConfig.config?.[NO_BARE_CHANGELOG_ISSUE_REFERENCE_RULE_NAME]).toBe(true);
  });
});
