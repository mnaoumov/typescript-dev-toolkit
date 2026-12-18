/**
 * @file
 *
 * Integration tests for {@link readCarriedCommitMessages} against a real `git`.
 *
 * The fixture is the shape that dropped a minor release's whole content from its notes: a `feat` commit landed inside a
 * `ci:` merge and a `fix` inside a `test:` merge, so the first-parent history held only maintenance subjects. The
 * section rendered from the first-parent subjects alone has no `### New` and no `### Fixed`; with the carried commits
 * it has both.
 */

import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path/posix';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import { renderGroupedChangelogSection } from './changelog-grouping.ts';
import { readCarriedCommitMessages } from './merged-branch-commits.ts';
import {
  toChangelogCommitEntry,
  toChangelogCommitMessages
} from './version.ts';

let fixtureFolder = '';

function git(...gitArguments: string[]): string {
  const result = spawnSync('git', gitArguments, { cwd: fixtureFolder, encoding: 'utf-8' });
  if (result.status !== 0) {
    throw new Error(`git ${gitArguments.join(' ')} failed: ${result.stderr}`);
  }
  return result.stdout;
}

function landBranch(branch: string, branchSubjects: readonly string[], mergeSubject: string): void {
  const defaultBranch = git('branch', '--show-current').trim();
  git('switch', '--quiet', '-c', branch);
  for (const subject of branchSubjects) {
    git('commit', '--quiet', '--allow-empty', '--message', subject);
  }
  git('switch', '--quiet', defaultBranch);
  git('merge', '--quiet', '--no-ff', '--message', mergeSubject, branch);
}

beforeAll(() => {
  fixtureFolder = mkdtempSync(join(tmpdir().replaceAll('\\', '/'), 'merged-branch-commits-'));
  git('init', '--quiet');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.com');
  git('commit', '--quiet', '--allow-empty', '--message', 'chore: init');
  git('tag', '1.0.0');
  landBranch('release-workflow', ['feat(settings): link the update notice to the changelog', 'ci: add the release workflow'], 'ci(release): cut releases on CI');
  landBranch('demo-film', ['fix: keep the pager in place after the first page change'], 'test: record the page-through demo film');
  landBranch('pager', ['fix: handle an empty page'], 'feat: page through the results');
  git('commit', '--quiet', '--allow-empty', '--message', 'docs: describe the pager');
});

afterAll(() => {
  rmSync(fixtureFolder, { force: true, recursive: true });
});

async function renderSection(shouldListCarriedCommits: boolean): Promise<string> {
  const messages = git('log', '--format=%B', '--first-parent', '-z', '1.0.0..HEAD').split('\0').filter(Boolean);
  const carriedMessages = await readCarriedCommitMessages('1.0.0..HEAD', (gitArguments) => Promise.resolve(git(...gitArguments)));
  expect(carriedMessages).toHaveLength(messages.length);
  const listedMessages = shouldListCarriedCommits
    ? messages.flatMap((message, index) => toChangelogCommitMessages(message, carriedMessages[index] ?? []))
    : messages;
  return renderGroupedChangelogSection(listedMessages.map((message) => toChangelogCommitEntry(message)));
}

describe('readCarriedCommitMessages against a real git', () => {
  it('should read the commits each first-parent merge carries, and nothing for a plain commit', async () => {
    const carriedMessages = await readCarriedCommitMessages('1.0.0..HEAD', (gitArguments) => Promise.resolve(git(...gitArguments)));
    expect(carriedMessages.map((messages) => messages.map((message) => message.trim()))).toEqual([
      [],
      ['fix: handle an empty page'],
      ['fix: keep the pager in place after the first page change'],
      ['ci: add the release workflow', 'feat(settings): link the update notice to the changelog']
    ]);
  });

  it('should read the root commit of a whole-history range as carrying nothing', async () => {
    const carriedMessages = await readCarriedCommitMessages('1.0.0', (gitArguments) => Promise.resolve(git(...gitArguments)));
    expect(carriedMessages).toEqual([[]]);
  });

  it('should leave the feat and fix commits out of a section read from the first-parent subjects alone', async () => {
    const section = await renderSection(false);
    expect(section).not.toContain('### Fixed');
    expect(section).not.toContain('link the update notice');
  });

  it('should list a feat carried by a ci merge and a fix carried by a test merge under their own sections', async () => {
    const section = await renderSection(true);
    expect(section).toContain('### New\n\n- page through the results\n- **settings:** link the update notice to the changelog');
    expect(section).toContain('### Fixed\n\n- keep the pager in place after the first page change');
    // A fix inside a feat merge is what that merge's subject already describes.
    expect(section).not.toContain('handle an empty page');
  });
});
