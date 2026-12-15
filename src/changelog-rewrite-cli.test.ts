import { noopAsync } from '@mnaoumov/typescript-lib/function';
import dedent from 'dedent';
import {
  mkdtempSync,
  readFileSync,
  rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  RewriteChangelogCommandResult,
  RewriteChangelogDependencies
} from './changelog-rewrite-cli.ts';

import {
  createNodeRewriteChangelogDependencies,
  parseRewriteChangelogArguments,
  runRewriteChangelogCli
} from './changelog-rewrite-cli.ts';

const { mockSpawnSync } = vi.hoisted(() => ({
  mockSpawnSync: vi.fn()
}));

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawnSync: mockSpawnSync
}));

const CHANGELOG = '# CHANGELOG\n\n## 3.0.0\n\n- fix: three\n\n## 2.0.0\n\n- fix: two\n\n## 1.0.0\n\nWritten by hand.\n\n## 0.1.0\n\n- feat: start\n';

interface FakeDependencies extends RewriteChangelogDependencies {
  readonly lines: string[];
  readonly sleeps: number[];
  readonly written: Map<string, string>;
}

interface FakeOptions {
  readonly editExitCode?: number;
  readonly editExitCodes?: readonly number[];
  readonly logExitCode?: number;
  readonly originUrl?: string;
  readonly releaseBodies?: Record<string, string>;
  readonly releasesExitCode?: number;
  readonly tagExitCode?: number;
}

function fake(options: FakeOptions = {}): FakeDependencies {
  const lines: string[] = [];
  const written = new Map<string, string>();
  const sleeps: number[] = [];
  const editExitCodes = [...(options.editExitCodes ?? [])];
  const releaseBodies = options.releaseBodies ?? {};
  return {
    exec(file, arguments_, input): RewriteChangelogCommandResult {
      const command = [file, ...arguments_].join(' ');
      if (command === 'git tag --list') {
        return { exitCode: options.tagExitCode ?? 0, stderr: 'not a git repository\n', stdout: '0.1.0\r\n2.0.0\n' };
      }
      if (command === 'git log --format=%B --first-parent -z 1.0.0..2.0.0') {
        throw new Error('2.0.0 has no tagged predecessor, so its range must not be read');
      }
      if (command === 'git config --get remote.origin.url') {
        return options.originUrl === undefined
          ? { exitCode: 1, stderr: '', stdout: '' }
          : { exitCode: 0, stderr: '', stdout: `${options.originUrl}\n` };
      }
      if (command.startsWith('git log')) {
        return { exitCode: options.logExitCode ?? 0, stderr: 'bad revision\n', stdout: 'feat: start\n\nRefs #1\n\0\n\0' };
      }
      if (command.startsWith('gh api --paginate repos/{owner}/{repo}/releases')) {
        const stdout = Object.entries(releaseBodies).map(([tag, body]) => `${JSON.stringify({ body, tag })}\r\n`).join('\n');
        return { exitCode: options.releasesExitCode ?? 0, stderr: 'HTTP 404\n', stdout };
      }
      lines.push(`${command} <<< ${String(input)}`);
      return { exitCode: editExitCodes.shift() ?? options.editExitCode ?? 0, stderr: 'HTTP 403\n', stdout: '' };
    },
    lines,
    log(text): void {
      lines.push(text);
    },
    readFile(): string {
      return CHANGELOG;
    },
    async sleep(milliseconds): Promise<void> {
      await noopAsync();
      sleeps.push(milliseconds);
    },
    sleeps,
    writeFile(path, content): void {
      written.set(path, content);
    },
    written
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  mockSpawnSync.mockReset();
});

describe('parseRewriteChangelogArguments', () => {
  it('should default to a dry run of ./CHANGELOG.md', () => {
    const defaults = {
      changelogPath: 'CHANGELOG.md',
      onlyReleases: [],
      shouldLinkReferences: false,
      shouldOverwriteEditedReleases: false,
      shouldRewriteReleases: false,
      shouldSyncReleases: false,
      shouldWrite: false
    };
    expect(parseRewriteChangelogArguments([])).toEqual(defaults);
    expect(parseRewriteChangelogArguments(['--path='])).toEqual(defaults);
  });

  it('should read every option', () => {
    expect(parseRewriteChangelogArguments(['--write', '--releases', '--overwrite-edited-releases', '--only=1.0.0, v2.0.0,', '--path=docs/CHANGELOG.md'])).toEqual({
      changelogPath: 'docs/CHANGELOG.md',
      onlyReleases: ['1.0.0', 'v2.0.0'],
      shouldLinkReferences: false,
      shouldOverwriteEditedReleases: true,
      shouldRewriteReleases: true,
      shouldSyncReleases: false,
      shouldWrite: true
    });
    expect(parseRewriteChangelogArguments(['--sync-releases', '--only=1.0.0'])).toMatchObject({ onlyReleases: ['1.0.0'], shouldSyncReleases: true });
    expect(parseRewriteChangelogArguments(['--link-references', '--releases'])).toMatchObject({ shouldLinkReferences: true, shouldRewriteReleases: true });
  });

  it('should refuse an unknown argument', () => {
    expect(() => parseRewriteChangelogArguments(['--dry-run', '-w'])).toThrow(
      'rewrite-changelog: unknown argument "--dry-run", "-w". Known: --write, --releases, --sync-releases, --link-references, --overwrite-edited-releases, --only=, --path=.'
    );
  });

  it('should refuse the combinations that could not do what they say', () => {
    expect(() => parseRewriteChangelogArguments(['--releases', '--sync-releases'])).toThrow('cannot be combined');
    expect(() => parseRewriteChangelogArguments(['--link-references', '--sync-releases'])).toThrow('--link-references and --sync-releases cannot be combined');
    expect(() => parseRewriteChangelogArguments(['--only=1.0.0'])).toThrow('--only needs');
    expect(() => parseRewriteChangelogArguments(['--releases', '--only=,'])).toThrow('--only needs');
  });
});

describe('runRewriteChangelogCli', () => {
  it('should print its usage and exit 0 on --help or -h, reading nothing', async () => {
    for (const helpArgument of ['--help', '-h']) {
      const dependencies = fake();
      const exec = vi.spyOn(dependencies, 'exec');

      expect(await runRewriteChangelogCli([helpArgument, '--bogus'], dependencies)).toBe(0);

      expect(dependencies.lines).toEqual([expect.stringMatching(/^Usage: rewrite-changelog \[--write\][\s\S]*--path=<file>/) as unknown]);
      expect(exec).not.toHaveBeenCalled();
    }
  });

  it('should report and write nothing on a dry run', async () => {
    const dependencies = fake({ releaseBodies: { '0.1.0': '- feat: start\n\n**Full Changelog**: https://example.com/commits/0.1.0' } });

    expect(await runRewriteChangelogCli(['--releases'], dependencies)).toBe(0);

    expect(dependencies.written.size).toBe(0);
    expect(dependencies.lines).toEqual([
      '3.0.0: rewritten, 0 of 1 bullets matched to commits, no tag, so grouped from the bullets alone',
      '2.0.0: rewritten, 0 of 1 bullets matched to commits',
      '0.1.0: rewritten, 1 of 1 bullets matched to commits',
      '1.0.0: kept, the section is not a plain bullet list, so a person wrote or edited it',
      'CHANGELOG.md: dry run, nothing written (pass --write to apply)',
      'release 2.0.0: left alone, the repository has no GitHub release for it',
      'release 0.1.0: would be rewritten'
    ]);
  });

  it('should write the changelog and edit the releases whose notes are unchanged', async () => {
    const dependencies = fake({
      releaseBodies: {
        '0.1.0': '- feat: start\n\n**Full Changelog**: https://example.com/commits/0.1.0',
        '2.0.0': '- fix: two, explained later'
      }
    });

    expect(await runRewriteChangelogCli(['--write', '--releases'], dependencies)).toBe(0);

    expect(dependencies.written.get('CHANGELOG.md')).toBe(
      '# CHANGELOG\n\n## 3.0.0\n\nThis release has 1 fix.\n\n### Fixed\n\n- three\n\n## 2.0.0\n\nThis release has 1 fix.\n\n### Fixed\n\n- two\n\n## 1.0.0\n\nWritten by hand.\n\n## 0.1.0\n\nThis release has 1 new feature.\n\n### New\n\n- start (#1)\n'
    );
    expect(dependencies.lines.slice(4)).toEqual([
      'CHANGELOG.md: written',
      'release 2.0.0: left alone, its notes are not the changelog section as it was (--overwrite-edited-releases rewrites it)',
      'gh release edit 0.1.0 --notes-file - <<< This release has 1 new feature.\n\n### New\n\n- start (#1)\n\n**Full Changelog**: https://example.com/commits/0.1.0',
      'release 0.1.0: rewritten'
    ]);
  });

  it('should link the references of a regrouped section to origin', async () => {
    const dependencies = fake({ originUrl: 'git@github.com:owner/repo.git' });

    expect(await runRewriteChangelogCli(['--write'], dependencies)).toBe(0);

    expect(dependencies.written.get('CHANGELOG.md')).toContain('- start ([#1](https://github.com/owner/repo/issues/1))\n');
  });

  it('should link the references of every section with --link-references, leaving the layout alone', async () => {
    const changelog = dedent`
      # CHANGELOG

      ## 2.0.0

      This release has 1 fix.

      ### Fixed

      - two (#2, other/repo#3)

      ## 1.0.0

      Written by hand (#1).

      ## 0.1.0

      - feat: start ([#1](https://github.com/owner/repo/issues/1))\n
    `;
    const dependencies = {
      ...fake({ originUrl: 'https://github.com/owner/repo', releaseBodies: { '2.0.0': 'This release has 1 fix.\n\n### Fixed\n\n- two (#2, other/repo#3)' } }),
      readFile: (): string => changelog
    };

    expect(await runRewriteChangelogCli(['--link-references', '--write', '--releases'], dependencies)).toBe(0);

    const linkedSection = 'This release has 1 fix.\n\n### Fixed\n\n- two ([#2](https://github.com/owner/repo/issues/2), <https://github.com/other/repo/issues/3>)';
    expect(dependencies.written.get('CHANGELOG.md')).toBe(changelog.replace('- two (#2, other/repo#3)', '- two ([#2](https://github.com/owner/repo/issues/2), <https://github.com/other/repo/issues/3>)'));
    expect(dependencies.lines).toEqual([
      '2.0.0: 1 line(s) with references linked',
      'CHANGELOG.md: written',
      `gh release edit 2.0.0 --notes-file - <<< ${linkedSection}`,
      'release 2.0.0: rewritten'
    ]);
  });

  it('should report a dry run of --link-references, and leave an untagged section out of the release edits', async () => {
    const dependencies = {
      ...fake({ originUrl: 'https://github.com/owner/repo' }),
      readFile: (): string => '# CHANGELOG\n\n## 9.0.0\n\n- fix: nine (#9)\n'
    };
    expect(await runRewriteChangelogCli(['--link-references'], dependencies)).toBe(0);
    expect(dependencies.lines).toEqual([
      '9.0.0: 1 line(s) with references linked',
      'CHANGELOG.md: dry run, nothing written (pass --write to apply)'
    ]);

    const withReleases = { ...fake({ originUrl: 'https://github.com/owner/repo' }), readFile: dependencies.readFile };
    expect(await runRewriteChangelogCli(['--link-references', '--releases'], withReleases)).toBe(0);
    expect(withReleases.lines.some((line) => line.startsWith('release '))).toBe(false);
  });

  it('should report a changelog with no bare reference left, and refuse --link-references without a GitHub origin', async () => {
    const linked = fake({ originUrl: 'https://github.com/owner/repo' });
    expect(await runRewriteChangelogCli(['--link-references'], linked)).toBe(0);
    expect(linked.lines).toEqual(['CHANGELOG.md: no bare reference left to link']);

    const stderrTexts: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
      stderrTexts.push(String(text));
      return true;
    });
    expect(await runRewriteChangelogCli(['--link-references'], fake())).toBe(1);
    expect(await runRewriteChangelogCli(['--link-references'], fake({ originUrl: 'https://gitlab.com/owner/repo.git' }))).toBe(1);
    expect(stderrTexts).toEqual([
      'rewrite-changelog: --link-references needs origin to be a GitHub repository, whose issues the references link to.\n',
      'rewrite-changelog: --link-references needs origin to be a GitHub repository, whose issues the references link to.\n'
    ]);
  });

  it('should read the range between two tagged sections', async () => {
    const dependencies = { ...fake(), readFile: (): string => '## 2.0.0\n\n- feat: start\n\n## 0.1.0\n\n- feat: start\n' };

    expect(await runRewriteChangelogCli([], dependencies)).toBe(0);

    expect(dependencies.lines.slice(0, 2)).toEqual([
      '2.0.0: rewritten, 1 of 1 bullets matched to commits',
      '0.1.0: rewritten, 1 of 1 bullets matched to commits'
    ]);
  });

  it('should rewrite a release edited after publishing when asked to', async () => {
    const dependencies = fake({ releaseBodies: { '2.0.0': '- fix: two, explained later' } });

    expect(await runRewriteChangelogCli(['--write', '--releases', '--overwrite-edited-releases'], dependencies)).toBe(0);

    expect(dependencies.lines).toContain('gh release edit 2.0.0 --notes-file - <<< This release has 1 fix.\n\n### Fixed\n\n- two');
  });

  it('should fail when a release edit fails, and leave the releases alone without --releases', async () => {
    const failing = fake({ editExitCode: 1, releaseBodies: { '0.1.0': '- feat: start' } });
    expect(await runRewriteChangelogCli(['--write', '--releases'], failing)).toBe(1);
    expect(failing.sleeps).toEqual([2000, 4000]);
    expect(failing.lines.slice(-5)).toEqual([
      'release 0.1.0: attempt 2 of 3 failed, retrying: HTTP 403',
      'gh release edit 0.1.0 --notes-file - <<< This release has 1 new feature.\n\n### New\n\n- start (#1)',
      'release 0.1.0: the edit FAILED: HTTP 403',
      '1 release edit(s) FAILED after 3 attempts each: 0.1.0',
      'To finish them: rewrite-changelog --sync-releases --overwrite-edited-releases --write --only=0.1.0'
    ]);

    const withoutReleases = fake({ releaseBodies: { '0.1.0': '- feat: start' } });
    expect(await runRewriteChangelogCli(['--write'], withoutReleases)).toBe(0);
    expect(withoutReleases.lines.some((line) => line.startsWith('release '))).toBe(false);
  });

  it('should succeed when a retry of a failed edit does', async () => {
    const dependencies = fake({ editExitCodes: [1], releaseBodies: { '0.1.0': '- feat: start' } });

    expect(await runRewriteChangelogCli(['--write', '--releases'], dependencies)).toBe(0);

    expect(dependencies.sleeps).toEqual([2000]);
    expect(dependencies.lines.at(-1)).toBe('release 0.1.0: rewritten');
  });

  it('should name the changelog in the recovery command when it is not the default one', async () => {
    const dependencies = fake({ editExitCode: 1, releaseBodies: { '0.1.0': '- feat: start' } });

    expect(await runRewriteChangelogCli(['--write', '--releases', '--path=docs/CHANGELOG.md'], dependencies)).toBe(1);

    expect(dependencies.lines.at(-1)).toBe(
      'To finish them: rewrite-changelog --sync-releases --overwrite-edited-releases --write --only=0.1.0 --path=docs/CHANGELOG.md'
    );
  });

  it('should edit only the releases --only names', async () => {
    const dependencies = fake({ releaseBodies: { '0.1.0': '- feat: start', '2.0.0': '- fix: two' } });

    expect(await runRewriteChangelogCli(['--write', '--releases', '--only=v0.1.0'], dependencies)).toBe(0);

    expect(dependencies.lines.filter((line) => line.startsWith('release '))).toEqual(['release 0.1.0: rewritten']);
  });

  it('should refuse an --only naming no section before writing anything', async () => {
    const stderrTexts: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
      stderrTexts.push(String(text));
      return true;
    });
    const dependencies = fake();

    expect(await runRewriteChangelogCli(['--write', '--releases', '--only=9.9.9'], dependencies)).toBe(1);
    expect(await runRewriteChangelogCli(['--write', '--sync-releases', '--only=9.9.9'], dependencies)).toBe(1);

    expect(dependencies.written.size).toBe(0);
    expect(stderrTexts).toEqual(Array.from({ length: 2 }, () => 'rewrite-changelog: --only names no section of CHANGELOG.md: 9.9.9.\n'));
  });

  describe('--sync-releases', () => {
    const GROUPED_LINT_FIXED = '## 2.0.0\n\nThis release has 1 fix.\n\n### Fixed\n\n- use `tool`\n\n## 0.1.0\n\n- feat: start\n\n## 0.0.1\n\n## 0.0.0\n\nNo tag.\n';
    const syncTags = 'git tag --list';

    function fakeSync(options: FakeOptions): FakeDependencies {
      const base = fake(options);
      return {
        ...base,
        exec(file, arguments_, input): RewriteChangelogCommandResult {
          return [file, ...arguments_].join(' ') === syncTags
            ? { exitCode: 0, stderr: '', stdout: '0.1.0\n2.0.0\n' }
            : base.exec(file, arguments_, input);
        },
        readFile: (): string => GROUPED_LINT_FIXED
      };
    }

    it('should update notes differing by formatting alone, leave edited ones and not touch the changelog', async () => {
      const dependencies = fakeSync({
        releaseBodies: {
          '0.1.0': '- feat: start, explained later',
          '2.0.0': 'This release has 1 fix.\n\n### Fixed\n\n- use tool\n\n**Full Changelog**: https://example.com/compare'
        }
      });

      expect(await runRewriteChangelogCli(['--write', '--sync-releases'], dependencies)).toBe(0);

      expect(dependencies.written.size).toBe(0);
      expect(dependencies.lines).toEqual([
        '0.0.0: left alone, the repository has no tag for it',
        'gh release edit 2.0.0 --notes-file - <<< This release has 1 fix.\n\n### Fixed\n\n- use `tool`\n\n**Full Changelog**: https://example.com/compare',
        'release 2.0.0: rewritten',
        'release 0.1.0: left alone, its notes are not the changelog section as it was (--overwrite-edited-releases rewrites it)'
      ]);
    });

    it('should have nothing to do for a changelog without sections', async () => {
      const dependencies = { ...fakeSync({}), readFile: (): string => '# CHANGELOG\n' };

      expect(await runRewriteChangelogCli(['--write', '--sync-releases'], dependencies)).toBe(0);

      expect(dependencies.lines).toEqual([]);
    });

    it('should replace edited notes of the named release when asked, and skip one already in step', async () => {
      const dependencies = fakeSync({
        releaseBodies: {
          '0.1.0': '- feat: start, explained later',
          '2.0.0': 'Edited by hand.'
        }
      });

      expect(await runRewriteChangelogCli(['--write', '--sync-releases', '--overwrite-edited-releases', '--only=2.0.0'], dependencies)).toBe(0);
      expect(dependencies.lines.slice(1)).toEqual([
        'gh release edit 2.0.0 --notes-file - <<< This release has 1 fix.\n\n### Fixed\n\n- use `tool`',
        'release 2.0.0: rewritten'
      ]);

      const inStep = fakeSync({ releaseBodies: { '2.0.0': 'This release has 1 fix.\r\n\r\n### Fixed\r\n\r\n- use `tool`\r\n' } });
      expect(await runRewriteChangelogCli(['--sync-releases', '--only=2.0.0'], inStep)).toBe(0);
      expect(inStep.lines.at(-1)).toBe('release 2.0.0: already up to date');
    });

    it('should refuse to publish a section that is a raw commit list, and exit 1', async () => {
      const dependencies = fakeSync({ releaseBodies: { '0.1.0': '- feat: start, explained later' } });

      expect(await runRewriteChangelogCli(['--write', '--sync-releases', '--overwrite-edited-releases', '--only=0.1.0'], dependencies)).toBe(1);
      expect(dependencies.lines.slice(1)).toEqual([
        'release 0.1.0: REFUSED, the new notes would be raw-commit-list; rewrite its changelog section for a reader first',
        '1 release(s) REFUSED, their notes would be empty, a compare link or a raw commit list: 0.1.0'
      ]);
    });

    it('should report a refusal beside a failed edit', async () => {
      const dependencies = fakeSync({ editExitCode: 1, releaseBodies: { '0.1.0': '- feat: start, explained later', '2.0.0': 'Edited by hand.' } });

      expect(await runRewriteChangelogCli(['--write', '--sync-releases', '--overwrite-edited-releases'], dependencies)).toBe(1);
      expect(dependencies.lines).toContain('1 release(s) REFUSED, their notes would be empty, a compare link or a raw commit list: 0.1.0');
      expect(dependencies.lines.some((line) => line.startsWith('1 release edit(s) FAILED'))).toBe(true);
    });
  });

  it('should report a git failure or a wrong argument as a message and exit 1', async () => {
    const stderrTexts: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
      stderrTexts.push(String(text));
      return true;
    });

    expect(await runRewriteChangelogCli([], fake({ tagExitCode: 128 }))).toBe(1);
    expect(await runRewriteChangelogCli([], fake({ logExitCode: 128 }))).toBe(1);
    expect(await runRewriteChangelogCli(['--releases'], fake({ releasesExitCode: 1 }))).toBe(1);
    expect(await runRewriteChangelogCli(['--bogus'], fake())).toBe(1);
    const throwing = {
      ...fake(),
      readFile: (): string => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- The case under test.
        throw 'unreadable';
      }
    };
    expect(await runRewriteChangelogCli([], throwing)).toBe(1);

    expect(stderrTexts).toEqual([
      'rewrite-changelog: git tag --list failed: not a git repository\n',
      'rewrite-changelog: git log --format=%B --first-parent -z 0.1.0 failed: bad revision\n',
      'rewrite-changelog: gh api --paginate repos/{owner}/{repo}/releases?per_page=100 --jq .[] | {tag: .tag_name, body: (.body // "")} failed: HTTP 404\n',
      'rewrite-changelog: unknown argument "--bogus". Known: --write, --releases, --sync-releases, --link-references, --overwrite-edited-releases, --only=, --path=.\n',
      'unreadable\n'
    ]);
  });
});

describe('createNodeRewriteChangelogDependencies', () => {
  it('should run commands through spawnSync and turn its result into a command result', () => {
    const dependencies = createNodeRewriteChangelogDependencies();

    mockSpawnSync.mockReturnValueOnce({ status: 0, stderr: 'warn', stdout: 'out' });
    expect(dependencies.exec('git', ['tag'], 'in')).toEqual({ exitCode: 0, stderr: 'warn', stdout: 'out' });
    expect(mockSpawnSync).toHaveBeenCalledWith('git', ['tag'], { encoding: 'utf-8', input: 'in', maxBuffer: Number.MAX_SAFE_INTEGER });

    mockSpawnSync.mockReturnValueOnce({ status: null, stderr: '', stdout: '' });
    expect(dependencies.exec('git', [])).toEqual({ exitCode: 1, stderr: '', stdout: '' });

    mockSpawnSync.mockReturnValueOnce({ error: new Error('spawn gh ENOENT') });
    expect(dependencies.exec('gh', [])).toEqual({ exitCode: 1, stderr: 'spawn gh ENOENT', stdout: '' });
  });

  it('should read and write files, log to stdout and sleep', async () => {
    const stdoutTexts: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
      stdoutTexts.push(String(text));
      return true;
    });
    const directory = mkdtempSync(join(tmpdir(), 'rewrite-changelog-'));
    try {
      const dependencies = createNodeRewriteChangelogDependencies();
      const path = join(directory, 'CHANGELOG.md');
      dependencies.writeFile(path, '# CHANGELOG\n');
      expect(readFileSync(path, 'utf-8')).toBe('# CHANGELOG\n');
      expect(dependencies.readFile(path)).toBe('# CHANGELOG\n');
      dependencies.log('line');
      expect(stdoutTexts).toEqual(['line\n']);
      await expect(dependencies.sleep(0)).resolves.toBeUndefined();
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });
});
