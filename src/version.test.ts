import type { GenericObject } from '@mnaoumov/typescript-lib/type-guards';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { SpellcheckContentParams } from './linters/cspell-content.ts';
import type {
  FixMarkdownContentParams,
  FixMarkdownContentResult
} from './linters/markdownlint-content.ts';
import type { GetNpmVersionLinkLineParams } from './npm-release-link.ts';
import type {
  GuardReleaseInterruptParams,
  ReleaseInterruptGuard,
  WorkingTreeChanges
} from './release-interrupt.ts';
import type {
  AssertBranchNotBehindOriginParams,
  AssertReleasePreflightParams
} from './release-preflight.ts';
import type { ResolvePathFromRootSafeParams } from './root.ts';

import {
  addGitTag,
  addUpdatedFilesToGit,
  assertGitHubCliInstalled,
  assertGitInstalled,
  assertGitRepoClean,
  assertReleaseCommitLanded,
  autolinkBareUrls,
  getNewVersion,
  getReleaseNotes,
  getVersionUpdateType,
  gitPush,
  isPreRelease,
  parseVersionArguments,
  publishGitHubRelease,
  readGitHeadState,
  toUpdateVersionOptions,
  updateChangelog,
  updateVersion,
  updateVersionInFiles,
  validate,
  VERSION_ARGUMENT_OPTIONS,
  VersionUpdateType
} from './version.ts';

const {
  mockAssertBranchNotBehindOrigin,
  mockAssertReleaseNotesAreReadable,
  mockAssertReleasePreflight,
  mockCloseReleasedIssues,
  mockCreateInterface,
  mockEditNpmShrinkWrapJson,
  mockEditPackageJson,
  mockEditPackageLockJson,
  mockExecFromRoot,
  mockExistsSync,
  mockFixMarkdownContent,
  mockGetNpmVersionLinkLine,
  mockGuardReleaseInterrupt,
  mockLintMarkdownContent,
  mockMkdtemp,
  mockNpmRun,
  mockNpmRunOptional,
  mockReadFile,
  mockReadForbiddenPatterns,
  mockReadPackageJson,
  mockReadWorkingTreeChanges,
  mockRenderWorkingTreeDiff,
  mockResolvePathFromRootSafe,
  mockRestoreWorkingTreeChanges,
  mockRm,
  mockSpellcheckContent,
  mockSyncPackageJsonGitHubDescription,
  mockWriteFile
} = vi.hoisted(() => ({
  mockAssertBranchNotBehindOrigin: vi.fn<(params: AssertBranchNotBehindOriginParams) => Promise<void>>(),
  mockAssertReleaseNotesAreReadable: vi.fn<(text: string, what: string, remedy: string) => void>(),
  mockAssertReleasePreflight: vi.fn<(params: AssertReleasePreflightParams) => Promise<void>>(),
  mockCloseReleasedIssues: vi.fn(),
  mockCreateInterface: vi.fn(),
  mockEditNpmShrinkWrapJson: vi.fn(),
  mockEditPackageJson: vi.fn(),
  mockEditPackageLockJson: vi.fn(),
  mockExecFromRoot: vi.fn(),
  mockExistsSync: vi.fn<(path: string) => boolean>(),
  mockFixMarkdownContent: vi.fn<(params: FixMarkdownContentParams) => Promise<FixMarkdownContentResult>>(),
  mockGetNpmVersionLinkLine: vi.fn<(params: GetNpmVersionLinkLineParams) => Promise<null | string>>(),
  mockGuardReleaseInterrupt: vi.fn<(params: GuardReleaseInterruptParams) => ReleaseInterruptGuard>(),
  mockLintMarkdownContent: vi.fn<() => Promise<string[]>>(),
  mockMkdtemp: vi.fn(),
  mockNpmRun: vi.fn(),
  mockNpmRunOptional: vi.fn(),
  mockReadFile: vi.fn(),
  mockReadForbiddenPatterns: vi.fn<() => Promise<RegExp[]>>(),
  mockReadPackageJson: vi.fn(),
  mockReadWorkingTreeChanges: vi.fn<() => Promise<WorkingTreeChanges>>(),
  mockRenderWorkingTreeDiff: vi.fn<(before: WorkingTreeChanges) => Promise<string>>(),
  mockResolvePathFromRootSafe: vi.fn<(params: ResolvePathFromRootSafeParams) => string>(),
  mockRestoreWorkingTreeChanges: vi.fn<(before: WorkingTreeChanges) => Promise<string[]>>(),
  mockRm: vi.fn(),
  mockSpellcheckContent: vi.fn<(params: SpellcheckContentParams) => Promise<string[]>>(),
  mockSyncPackageJsonGitHubDescription: vi.fn(),
  mockWriteFile: vi.fn()
}));

vi.mock('./npm.ts', () => ({
  editNpmShrinkWrapJson: mockEditNpmShrinkWrapJson,
  editPackageJson: mockEditPackageJson,
  editPackageLockJson: mockEditPackageLockJson,
  readPackageJson: mockReadPackageJson
}));

vi.mock('./root.ts', () => ({
  execFromRoot: mockExecFromRoot,
  resolvePathFromRootSafe: mockResolvePathFromRootSafe
}));

vi.mock('node:fs', async (importOriginal) => {
  const $module = await importOriginal<typeof import('node:fs')>();
  return {
    ...$module,
    existsSync: mockExistsSync
  };
});

vi.mock('node:fs/promises', async (importOriginal) => {
  const $module = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...$module,
    mkdtemp: mockMkdtemp,
    readFile: mockReadFile,
    rm: mockRm,
    writeFile: mockWriteFile
  };
});

vi.mock('node:readline/promises', async (importOriginal) => {
  const $module = await importOriginal<typeof import('node:readline/promises')>();
  return {
    ...$module,
    createInterface: mockCreateInterface
  };
});

vi.mock('./forbidden-patterns.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./forbidden-patterns.ts')>()),
  readForbiddenPatterns: mockReadForbiddenPatterns
}));

vi.mock('./linters/cspell-content.ts', () => ({
  spellcheckContent: mockSpellcheckContent
}));

vi.mock('./linters/markdownlint-content.ts', () => ({
  fixMarkdownContent: mockFixMarkdownContent,
  lintMarkdownContent: mockLintMarkdownContent
}));

// The description sync is tested in its own module.
vi.mock('./github-repo-description.ts', () => ({
  syncPackageJsonGitHubDescription: mockSyncPackageJsonGitHubDescription
}));

// The registry lookup is tested in its own module.
vi.mock('./npm-release-link.ts', () => ({
  getNpmVersionLinkLine: mockGetNpmVersionLinkLine
}));

vi.mock('./released-issues.ts', () => ({
  closeReleasedIssues: mockCloseReleasedIssues
}));

// The classification itself is tested in its own module; most fixtures here carry deliberately bare sections.
vi.mock('./release-notes-quality.ts', () => ({
  assertReleaseNotesAreReadable: mockAssertReleaseNotesAreReadable
}));

// The preflight reads git and gh state of its own; it is tested in its own module.
vi.mock('./release-preflight.ts', async (importOriginal) => {
  const { parseGitHubRemoteSlug } = await importOriginal<typeof import('./release-preflight.ts')>();
  return {
    assertBranchNotBehindOrigin: mockAssertBranchNotBehindOrigin,
    assertReleasePreflight: mockAssertReleasePreflight,
    // A pure parser, which the changelog step uses to link the references to origin's issues.
    parseGitHubRemoteSlug
  };
});

// The interrupt guard registers a real SIGINT listener and reads git state of its own; it is tested in its own
// module. Here each guard is recorded, so a case can play out a Ctrl+C by calling its `onInterrupt`.
vi.mock('./release-interrupt.ts', () => ({
  guardReleaseInterrupt: mockGuardReleaseInterrupt,
  readWorkingTreeChanges: mockReadWorkingTreeChanges,
  renderWorkingTreeDiff: mockRenderWorkingTreeDiff,
  restoreWorkingTreeChanges: mockRestoreWorkingTreeChanges
}));

vi.mock('./package-lock-integrity.ts', () => ({
  assertPackageLockIntegrity: noopAsync
}));

vi.mock('./npm-run.ts', async (importOriginal) => {
  const $module = await importOriginal<typeof import('./npm-run.ts')>();
  return {
    ...$module,
    npmRun: mockNpmRun,
    npmRunOptional: mockNpmRunOptional
  };
});

vi.mock('@mnaoumov/typescript-lib/debug', () => ({
  getLibDebugger: vi.fn(() => vi.fn())
}));

const SCRATCH_FOLDER = '/tmp/changelog-abc123';
const SCRATCH_CHANGELOG_PATH = `${SCRATCH_FOLDER}/CHANGELOG.md`;
const MARKDOWNLINT_FINDINGS = ['CHANGELOG.md:5 error no-soft-break-in-paragraph Paragraph is hard-wrapped (soft line break inside a paragraph)'];
// The word is assembled rather than written out for the same reason its sibling suite assembles one: this file
// is read by `spellcheck` too, and a literal unknown word here is the very defect the check exists to catch.
const SPELLING_FINDINGS = [`CHANGELOG.md:5:11 - Unknown word (${['lint', 'able'].join('')})`];
// The two scripts whose checks the settled changelog is held to. A project defining neither skips both checks.
const CHANGELOG_CHECK_SCRIPTS = {
  'lint:md': 'node scripts/lint-md.ts',
  'spellcheck': 'node scripts/spellcheck.ts'
};

beforeEach(() => {
  vi.resetAllMocks();
  mockExecFromRoot.mockResolvedValue('');
  mockEditPackageJson.mockResolvedValue(undefined);
  mockEditPackageLockJson.mockResolvedValue(undefined);
  mockEditNpmShrinkWrapJson.mockResolvedValue(undefined);
  mockMkdtemp.mockResolvedValue(SCRATCH_FOLDER);
  mockRm.mockResolvedValue(undefined);
  mockNpmRun.mockResolvedValue(undefined);
  mockNpmRunOptional.mockResolvedValue(undefined);
  mockWriteFile.mockResolvedValue(undefined);
  mockCloseReleasedIssues.mockResolvedValue([]);
  mockResolvePathFromRootSafe.mockImplementation((params: ResolvePathFromRootSafeParams) => `/root/${params.path}`);
  mockExistsSync.mockReturnValue(false);
  mockReadPackageJson.mockResolvedValue({ scripts: CHANGELOG_CHECK_SCRIPTS });
  mockLintMarkdownContent.mockResolvedValue([]);
  mockFixMarkdownContent.mockImplementation((params) => Promise.resolve({ content: params.content, fixCount: 0 }));
  mockSpellcheckContent.mockResolvedValue([]);
  mockReadForbiddenPatterns.mockResolvedValue([]);
  mockAssertReleasePreflight.mockResolvedValue(undefined);
  mockAssertBranchNotBehindOrigin.mockResolvedValue(undefined);
  mockReadWorkingTreeChanges.mockResolvedValue({ changedPaths: [], untrackedPaths: [] });
  mockRestoreWorkingTreeChanges.mockResolvedValue([]);
  mockGuardReleaseInterrupt.mockImplementation(() => ({ stop: vi.fn() }));
  mockGetNpmVersionLinkLine.mockResolvedValue(null);
});

const START_SHA = 'a'.repeat(40);
const RELEASE_SHA = 'b'.repeat(40);
const SIDE_BRANCH_SHA = 'c'.repeat(40);

type ExecImplementation = (command: string | string[]) => Promise<unknown>;

function setIsTty(value: boolean | undefined): void {
  Object.defineProperty(process.stdin, 'isTTY', {
    configurable: true,
    value,
    writable: true
  });
}

/**
 * Mimics a review that leaves the composed changelog exactly as it was handed over: whatever is written to
 * the scratch copy is what is read back from it. Any other path reads back `previousChangelog`.
 */
function stubPassThroughReview(previousChangelog = ''): void {
  let scratchContent = '';
  mockWriteFile.mockImplementation((path: string, content: string) => {
    if (path === SCRATCH_CHANGELOG_PATH) {
      scratchContent = content;
    }
    return noopAsync();
  });
  mockReadFile.mockImplementation((path: string) => Promise.resolve(path === SCRATCH_CHANGELOG_PATH ? scratchContent : previousChangelog));
}

/**
 * Mimics a review that hands back a prepared text per round, so a case can play out an author fixing — or
 * declining to fix — what the linter reported. The last entry is repeated once the list runs out, which is
 * what makes a one-entry list an author who changes nothing.
 */
function stubReviewReturning(...reviewedContents: string[]): void {
  let roundIndex = 0;
  mockReadFile.mockImplementation((path: string) => {
    if (path !== SCRATCH_CHANGELOG_PATH) {
      return Promise.resolve('');
    }

    const reviewedContent = reviewedContents[Math.min(roundIndex, reviewedContents.length - 1)] ?? '';
    roundIndex++;
    return Promise.resolve(reviewedContent);
  });
}

/**
 * Plays a repository whose release commit lands where the release started: `main` at {@link START_SHA} until
 * `git commit` succeeds, then the release commit {@link RELEASE_SHA} on top of it. Every other command goes to
 * `fallback`.
 */
function withReleaseCommitLanding(fallback: ExecImplementation): ExecImplementation {
  let releaseSubject = '';
  return async (command) => {
    const commandString = Array.isArray(command) ? command.join(' ') : command;
    if (commandString === 'git branch --show-current') {
      return 'main';
    }
    if (commandString === 'git rev-parse HEAD') {
      return START_SHA;
    }
    if (commandString === 'git log -1 --format=%H%n%P%n%s') {
      return releaseSubject ? `${RELEASE_SHA}\n${START_SHA}\n${releaseSubject}` : `${START_SHA}\n${SIDE_BRANCH_SHA}\nfeat: the last change`;
    }
    const result = await fallback(command);
    if (Array.isArray(command) && commandString.startsWith('git commit -m')) {
      releaseSubject = command[3] ?? '';
    }
    return result;
  };
}

describe('VersionUpdateType', () => {
  it('should have Major equal to "major"', () => {
    expect(VersionUpdateType.Major).toBe('major');
  });

  it('should have Minor equal to "minor"', () => {
    expect(VersionUpdateType.Minor).toBe('minor');
  });

  it('should have Patch equal to "patch"', () => {
    expect(VersionUpdateType.Patch).toBe('patch');
  });

  it('should have PreMajor equal to "premajor"', () => {
    expect(VersionUpdateType.PreMajor).toBe('premajor');
  });

  it('should have PreMinor equal to "preminor"', () => {
    expect(VersionUpdateType.PreMinor).toBe('preminor');
  });

  it('should have PrePatch equal to "prepatch"', () => {
    expect(VersionUpdateType.PrePatch).toBe('prepatch');
  });

  it('should have PreRelease equal to "prerelease"', () => {
    expect(VersionUpdateType.PreRelease).toBe('prerelease');
  });

  it('should have Manual equal to "manual"', () => {
    expect(VersionUpdateType.Manual).toBe('manual');
  });

  it('should have Invalid equal to "invalid"', () => {
    expect(VersionUpdateType.Invalid).toBe('invalid');
  });
});

describe('getVersionUpdateType', () => {
  it.each([
    ['major', VersionUpdateType.Major],
    ['minor', VersionUpdateType.Minor],
    ['patch', VersionUpdateType.Patch],
    ['premajor', VersionUpdateType.PreMajor],
    ['preminor', VersionUpdateType.PreMinor],
    ['prepatch', VersionUpdateType.PrePatch],
    ['prerelease', VersionUpdateType.PreRelease],
    ['1.2.3', VersionUpdateType.Manual],
    ['1.2.3-beta.1', VersionUpdateType.Manual],
    ['0.0.1', VersionUpdateType.Manual],
    ['invalid', VersionUpdateType.Invalid],
    ['abc', VersionUpdateType.Invalid],
    ['', VersionUpdateType.Invalid],
    ['1.2', VersionUpdateType.Invalid]
  ])('should return %j for input %j', (input: string, expected: VersionUpdateType) => {
    expect(getVersionUpdateType(input)).toBe(expected);
  });
});

describe('validate', () => {
  it.each([
    ['major'],
    ['minor'],
    ['patch'],
    ['premajor'],
    ['preminor'],
    ['prepatch'],
    ['prerelease'],
    ['1.2.3']
  ])('should not throw for valid input %j', (input: string) => {
    expect(() => {
      validate(input);
    }).not.toThrow();
  });

  it.each([
    ['invalid'],
    ['abc'],
    ['']
  ])('should throw for invalid input %j', (input: string) => {
    expect(() => {
      validate(input);
    }).toThrow();
  });
});

describe('getNewVersion', () => {
  it('should return manual version as-is without reading package.json', async () => {
    const result = await getNewVersion('2.0.0');
    expect(result).toBe('2.0.0');
    expect(mockReadPackageJson).not.toHaveBeenCalled();
  });

  it('should bump major version', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.3' });
    const result = await getNewVersion('major');
    expect(result).toBe('2.0.0');
  });

  it('should bump minor version', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.3' });
    const result = await getNewVersion('minor');
    expect(result).toBe('1.3.0');
  });

  it('should bump patch version', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.3' });
    const result = await getNewVersion('patch');
    expect(result).toBe('1.2.4');
  });

  it('should bump prerelease from non-prerelease version', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.3' });
    const result = await getNewVersion('prerelease');
    expect(result).toBe('1.2.4-beta.0');
  });

  it('should increment prerelease from existing prerelease version', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.4-beta.0' });
    const result = await getNewVersion('prerelease');
    expect(result).toBe('1.2.4-beta.1');
  });

  it('should bump premajor version', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.3' });
    const result = await getNewVersion('premajor');
    expect(result).toBe('2.0.0-beta.0');
  });

  it('should bump preminor version', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.3' });
    const result = await getNewVersion('preminor');
    expect(result).toBe('1.3.0-beta.0');
  });

  it('should bump prepatch version', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.3' });
    const result = await getNewVersion('prepatch');
    expect(result).toBe('1.2.4-beta.0');
  });

  it('should promote prerelease to release on patch bump', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.4-beta.2' });
    const result = await getNewVersion('patch');
    expect(result).toBe('1.2.4');
  });

  it('should reset prerelease on major bump', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.4-beta.2' });
    const result = await getNewVersion('major');
    expect(result).toBe('2.0.0');
  });

  it('should reset prerelease on minor bump', async () => {
    mockReadPackageJson.mockResolvedValue({ version: '1.2.4-beta.2' });
    const result = await getNewVersion('minor');
    expect(result).toBe('1.3.0');
  });

  it('should throw for invalid current version', async () => {
    mockReadPackageJson.mockResolvedValue({ version: 'invalid' });
    await expect(getNewVersion('patch')).rejects.toThrow('Failed to increment version');
  });

  it('should throw for missing version in package.json', async () => {
    mockReadPackageJson.mockResolvedValue({});
    await expect(getNewVersion('patch')).rejects.toThrow('Failed to increment version');
  });
});

describe('assertGitInstalled', () => {
  it('should not throw when git is installed', async () => {
    mockExecFromRoot.mockResolvedValue('git version 2.40.0');
    await expect(assertGitInstalled()).resolves.toBeUndefined();
  });

  it('should throw when git is not installed', async () => {
    mockExecFromRoot.mockRejectedValue(new Error('command not found'));
    await expect(assertGitInstalled()).rejects.toThrow('Git is not installed');
  });
});

describe('assertGitHubCliInstalled', () => {
  it('should not throw when gh is installed', async () => {
    mockExecFromRoot.mockResolvedValue('gh version 2.30.0');
    await expect(assertGitHubCliInstalled()).resolves.toBeUndefined();
  });

  it('should throw when gh is not installed', async () => {
    mockExecFromRoot.mockRejectedValue(new Error('command not found'));
    await expect(assertGitHubCliInstalled()).rejects.toThrow('GitHub CLI is not installed');
  });
});

describe('assertGitRepoClean', () => {
  it('should not throw when repo is clean', async () => {
    mockExecFromRoot.mockResolvedValue('');
    await expect(assertGitRepoClean()).resolves.toBeUndefined();
  });

  it('should throw when repo has uncommitted changes', async () => {
    mockExecFromRoot.mockResolvedValue('M src/file.ts');
    await expect(assertGitRepoClean()).rejects.toThrow('Git repository is not clean');
  });

  it('should throw when git status command fails', async () => {
    mockExecFromRoot.mockRejectedValue(new Error('not a git repo'));
    await expect(assertGitRepoClean()).rejects.toThrow('Git repository is not clean');
  });
});

describe('addGitTag', () => {
  it('should execute git tag command with version', async () => {
    await addGitTag('1.0.0');
    expect(mockExecFromRoot).toHaveBeenCalledWith('git tag -a 1.0.0 -m 1.0.0 --force', { isQuiet: true });
  });

  it('should tag the given commit rather than HEAD', async () => {
    await addGitTag('1.0.0', RELEASE_SHA);
    expect(mockExecFromRoot).toHaveBeenCalledWith(`git tag -a 1.0.0 -m 1.0.0 --force ${RELEASE_SHA}`, { isQuiet: true });
  });
});

describe('readGitHeadState', () => {
  it('should read the branch and the commit HEAD points at', async () => {
    mockExecFromRoot.mockImplementation(withReleaseCommitLanding(() => Promise.resolve('')));
    await expect(readGitHeadState()).resolves.toEqual({ branch: 'main', sha: START_SHA });
  });
});

describe('assertReleaseCommitLanded', () => {
  const START_HEAD = { branch: 'main', sha: START_SHA };

  function stubHead(branch: string, log: string): void {
    mockExecFromRoot.mockImplementation((command: string | string[]) => {
      const commandString = Array.isArray(command) ? command.join(' ') : command;
      if (commandString === 'git branch --show-current') {
        return Promise.resolve(branch);
      }
      return Promise.resolve(commandString === 'git log -1 --format=%H%n%P%n%s' ? log : '');
    });
  }

  it('should return the release commit when it sits on the start commit, on the start branch', async () => {
    stubHead('main', `${RELEASE_SHA}\n${START_SHA}\nchore: release 1.0.1`);
    await expect(assertReleaseCommitLanded('1.0.1', START_HEAD, 'tagging')).resolves.toBe(RELEASE_SHA);
  });

  it('should refuse a release commit that landed on a branch another process switched to', async () => {
    // The shape that shipped an untagged bump: the commit succeeded, on the branch somebody else had checked out.
    stubHead('feature/other-work', `${RELEASE_SHA}\n${SIDE_BRANCH_SHA}\nchore: release 1.0.1`);
    await expect(assertReleaseCommitLanded('1.0.1', START_HEAD, 'tagging')).rejects.toThrow(
      `Refusing to continue before tagging: the release commit for 1.0.1 is not where it should be. The release started on branch 'main' at ${START_SHA}`
    );
  });

  it('should refuse when the checkout was switched back and HEAD is the commit before the bump', async () => {
    stubHead('main', `${START_SHA}\n${SIDE_BRANCH_SHA}\nfeat: the last change`);
    await expect(assertReleaseCommitLanded('1.0.1', START_HEAD, 'pushing')).rejects.toThrow(
      `but HEAD is ${START_SHA} ('feat: the last change', parent ${SIDE_BRANCH_SHA}) on branch 'main'`
    );
  });

  it('should refuse a release commit with another subject', async () => {
    stubHead('main', `${RELEASE_SHA}\n${START_SHA}\nchore: release 1.0.2`);
    await expect(assertReleaseCommitLanded('1.0.1', START_HEAD, 'tagging')).rejects.toThrow('is not where it should be');
  });

  it('should name a detached HEAD and a root commit', async () => {
    stubHead('', RELEASE_SHA);
    await expect(assertReleaseCommitLanded('1.0.1', START_HEAD, 'tagging')).rejects.toThrow(
      `but HEAD is ${RELEASE_SHA} ('', parent none) on a detached HEAD`
    );
  });
});

describe('addUpdatedFilesToGit', () => {
  it('should stage all files and commit with version message', async () => {
    await addUpdatedFilesToGit('1.0.0');
    expect(mockExecFromRoot).toHaveBeenCalledWith(['git', 'add', '--all'], { isQuiet: true });
    expect(mockExecFromRoot).toHaveBeenCalledWith(['git', 'commit', '-m', 'chore: release 1.0.0', '--allow-empty'], { isQuiet: true });
  });

  it('should add --no-verify when commit verification is disabled', async () => {
    await addUpdatedFilesToGit('1.0.0', { shouldVerifyCommit: false });
    expect(mockExecFromRoot).toHaveBeenCalledWith(['git', 'commit', '-m', 'chore: release 1.0.0', '--allow-empty', '--no-verify'], { isQuiet: true });
  });

  it('should retry the commit after the user fixes the issue in an interactive terminal', async () => {
    const isOriginallyTty = process.stdin.isTTY;
    setIsTty(true);
    try {
      const question = vi.fn().mockResolvedValue(undefined);
      mockCreateInterface.mockReturnValue({ question });
      let commitAttempts = 0;
      mockExecFromRoot.mockImplementation((command: string | string[]) => {
        const commandString = Array.isArray(command) ? command.join(' ') : command;
        if (commandString.startsWith('git commit')) {
          commitAttempts++;
          if (commitAttempts === 1) {
            return Promise.reject(new Error('Unknown word in cspell'));
          }
        }
        return Promise.resolve('');
      });

      await addUpdatedFilesToGit('1.0.0');

      expect(commitAttempts).toBe(2);
      expect(question).toHaveBeenCalledTimes(1);
      const gitAddCalls = mockExecFromRoot.mock.calls.filter((call: unknown[]) => Array.isArray(call[0]) && (call[0] as string[]).join(' ') === 'git add --all');
      expect(gitAddCalls).toHaveLength(2);
    } finally {
      setIsTty(isOriginallyTty);
    }
  });

  it('should re-throw the commit error without prompting in a non-interactive environment', async () => {
    const isOriginallyTty = process.stdin.isTTY;
    setIsTty(false);
    try {
      mockExecFromRoot.mockImplementation((command: string | string[]) => {
        const commandString = Array.isArray(command) ? command.join(' ') : command;
        return commandString.startsWith('git commit') ? Promise.reject(new Error('Unknown word in cspell')) : Promise.resolve('');
      });

      await expect(addUpdatedFilesToGit('1.0.0')).rejects.toThrow('Unknown word in cspell');
      expect(mockCreateInterface).not.toHaveBeenCalled();
    } finally {
      setIsTty(isOriginallyTty);
    }
  });
});

describe('gitPush', () => {
  it('should push with follow-tags and without force when no tag is given', async () => {
    await gitPush();
    expect(mockExecFromRoot.mock.calls).toEqual([[['git', 'push', '--follow-tags'], { isQuiet: true }]]);
  });

  it('should push the branch unforced, then force only the release tag', async () => {
    await gitPush('1.0.1');
    expect(mockExecFromRoot.mock.calls).toEqual([
      [['git', 'push'], { isQuiet: true }],
      [['git', 'push', '--force', 'origin', 'refs/tags/1.0.1:refs/tags/1.0.1'], { isQuiet: true }]
    ]);
  });

  it('should not push the tag when origin is ahead and refuses the branch push', async () => {
    mockExecFromRoot.mockImplementation((command: unknown) =>
      Array.isArray(command) && command.join(' ') === 'git push'
        ? Promise.reject(new Error('! [rejected] main -> main (fetch first)'))
        : Promise.resolve('')
    );
    await expect(gitPush('1.0.1')).rejects.toThrow('fetch first');
    expect(mockExecFromRoot).toHaveBeenCalledTimes(1);
    expect(mockExecFromRoot).not.toHaveBeenCalledWith(expect.arrayContaining(['--force']), expect.anything());
  });
});

describe('updateVersionInFiles', () => {
  it('should update version in package.json', async () => {
    await updateVersionInFiles('2.0.0');
    expect(mockEditPackageJson).toHaveBeenCalledTimes(1);
    const editFunction = mockEditPackageJson.mock.calls[0]?.[0] as ($package: Record<string, string>) => void;
    const $package: Record<string, string> = { version: '1.0.0' };
    editFunction($package);
    expect($package['version']).toBe('2.0.0');
  });

  it('should update version in package-lock.json with shouldSkipIfMissing', async () => {
    await updateVersionInFiles('2.0.0');
    expect(mockEditPackageLockJson).toHaveBeenCalledWith(expect.any(Function), { shouldSkipIfMissing: true });
  });

  it('should update version in npm-shrinkwrap.json with shouldSkipIfMissing', async () => {
    await updateVersionInFiles('2.0.0');
    expect(mockEditNpmShrinkWrapJson).toHaveBeenCalledWith(expect.any(Function), { shouldSkipIfMissing: true });
  });

  it('should update version and packages default entry in lock file', async () => {
    await updateVersionInFiles('3.0.0');
    const updateFunction = mockEditPackageLockJson.mock.calls[0]?.[0] as (lock: GenericObject) => void;
    const lockJson: GenericObject = { packages: { '': { version: '1.0.0' } }, version: '1.0.0' };
    updateFunction(lockJson);
    expect(lockJson['version']).toBe('3.0.0');
    expect((lockJson['packages'] as Record<string, Record<string, string>>)['']?.['version']).toBe('3.0.0');
  });

  it('should handle lock file without packages entry', async () => {
    await updateVersionInFiles('3.0.0');
    const updateFunction = mockEditPackageLockJson.mock.calls[0]?.[0] as (lock: GenericObject) => void;
    const lockJson: GenericObject = { version: '1.0.0' };
    updateFunction(lockJson);
    expect(lockJson['version']).toBe('3.0.0');
  });
});

describe('getReleaseNotes', () => {
  it('should leave the spelling directive of credited logins out of the release body', async () => {
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n## 1.0.0\n\n- x (#18, thanks @xqzt)\n\n<!-- cspell:ignore xqzt -->\n');
    mockExecFromRoot.mockResolvedValueOnce('1.0.0').mockResolvedValueOnce('https://github.com/user/repo');
    await expect(getReleaseNotes('1.0.0')).resolves.toBe('- x (#18, thanks @xqzt)\n\n**Full Changelog**: https://github.com/user/repo/commits/1.0.0');
  });

  it('should return release notes with compare URL when previous tag exists', async () => {
    mockReadFile.mockResolvedValue('\n## 1.0.0\n\nSome changes here\n\n## 0.9.0\n\nOld\n');
    mockExecFromRoot
      .mockResolvedValueOnce('1.0.0\n0.9.0')
      .mockResolvedValueOnce('https://github.com/user/repo');
    const notes = await getReleaseNotes('1.0.0');
    expect(notes).toContain('Some changes here');
    expect(notes).toContain('https://github.com/user/repo/compare/0.9.0...1.0.0');
  });

  it.each([
    ['the highest lower version, not the newest tag', '2.0.0\n1.10.0\n1.9.0', '2.0.0', 'compare/1.10.0...2.0.0'],
    ['the previous release of an older major for its fix release', '1.9.0\n1.9.1\n1.8.0', '1.9.1', 'compare/1.9.0...1.9.1'],
    ['the last pre-release for the release after it', '2.0.0-beta.2\n2.0.0-beta.10\n2.0.0\n1.0.0', '2.0.0', 'compare/2.0.0-beta.10...2.0.0'],
    ['nothing when the other tags are not versions', 'nightly\n1.0.0\n', '1.0.0', 'commits/1.0.0'],
    ['nothing when every other version is higher', '1.0.0\n1.1.0', '1.0.0', 'commits/1.0.0'],
    ['a tag written with a v', 'v0.9.0\n1.0.0', '1.0.0', 'compare/v0.9.0...1.0.0']
  ])('should compare with %s', async (_title, tags, version, expected) => {
    mockReadFile.mockResolvedValue(`# CHANGELOG\n\n## ${version}\n\nText\n`);
    mockExecFromRoot.mockResolvedValueOnce(tags).mockResolvedValueOnce('https://github.com/user/repo');
    await expect(getReleaseNotes(version)).resolves.toBe(`Text\n\n**Full Changelog**: https://github.com/user/repo/${expected}`);
    expect(mockExecFromRoot).toHaveBeenCalledWith(['git', 'tag', '--merged', `refs/tags/${version}`], { isQuiet: true });
  });

  it.each(['## [1.2.3] - 2026-11-19', '## v1.2.3', '## 1.2.3 (2026-11-19)'])('should find the section under %s', async (heading) => {
    mockReadFile.mockResolvedValue(`# CHANGELOG\n\n## 1.2.30\n\nNewer\n\n${heading}\n\n- a fix\n\n## [1.2.2]\n\n- another\n`);
    mockExecFromRoot.mockResolvedValueOnce('1.2.3').mockResolvedValueOnce('https://github.com/user/repo');
    await expect(getReleaseNotes('1.2.3')).resolves.toBe('- a fix\n\n**Full Changelog**: https://github.com/user/repo/commits/1.2.3');
  });

  it('should use commits URL when no previous tag exists', async () => {
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n');
    mockExecFromRoot
      .mockResolvedValueOnce('1.0.0')
      .mockResolvedValueOnce('https://github.com/user/repo');
    const notes = await getReleaseNotes('1.0.0');
    expect(notes).toContain('https://github.com/user/repo/commits/1.0.0');
  });

  it('should handle missing release notes section in changelog', async () => {
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n## 0.9.0\n\nOld stuff\n');
    mockExecFromRoot
      .mockResolvedValueOnce('1.0.0\n0.9.0')
      .mockResolvedValueOnce('https://github.com/user/repo');
    const notes = await getReleaseNotes('1.0.0');
    expect(notes).toBe('**Full Changelog**: https://github.com/user/repo/compare/0.9.0...1.0.0');
  });

  it('should return the only section when no older release follows it', async () => {
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n## 1.0.0\n\nInitial release\n');
    mockExecFromRoot
      .mockResolvedValueOnce('1.0.0')
      .mockResolvedValueOnce('https://github.com/user/repo');
    const notes = await getReleaseNotes('1.0.0');
    expect(notes).toBe('Initial release\n\n**Full Changelog**: https://github.com/user/repo/commits/1.0.0');
  });

  it('should return only the requested section when it sits between two others', async () => {
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n## 1.1.0\n\nNewer\n\n## 1.0.0\n\nWanted\n\n## 0.9.0\n\nOlder\n');
    mockExecFromRoot
      .mockResolvedValueOnce('1.1.0\n1.0.0')
      .mockResolvedValueOnce('https://github.com/user/repo');
    const notes = await getReleaseNotes('1.0.0');
    expect(notes).toContain('Wanted');
    expect(notes).not.toContain('Newer');
    expect(notes).not.toContain('Older');
  });

  it('should keep a sub-heading inside the section instead of truncating there', async () => {
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n## 1.0.0\n\nIntro\n\n### Details\n\nMore\n\n## 0.9.0\n\nOld\n');
    mockExecFromRoot
      .mockResolvedValueOnce('1.0.0\n0.9.0')
      .mockResolvedValueOnce('https://github.com/user/repo');
    const notes = await getReleaseNotes('1.0.0');
    expect(notes).toContain('Intro\n\n### Details\n\nMore');
    expect(notes).not.toContain('Old');
  });

  it('should read a changelog with Windows line endings', async () => {
    mockReadFile.mockResolvedValue('# CHANGELOG\r\n\r\n## 1.0.0\r\n\r\nInitial release\r\n');
    mockExecFromRoot
      .mockResolvedValueOnce('1.0.0')
      .mockResolvedValueOnce('https://github.com/user/repo');
    const notes = await getReleaseNotes('1.0.0');
    expect(notes).toBe('Initial release\n\n**Full Changelog**: https://github.com/user/repo/commits/1.0.0');
  });

  it('should put the npm version link right before the Full Changelog line when the package is published', async () => {
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n## 1.0.0\n\nInitial release\n');
    mockReadPackageJson.mockResolvedValue({ name: '@scope/library', private: false });
    mockGetNpmVersionLinkLine.mockResolvedValue('**npm**: https://www.npmjs.com/package/@scope/library/v/1.0.0');
    mockExecFromRoot
      .mockResolvedValueOnce('1.0.0')
      .mockResolvedValueOnce('https://github.com/user/repo');
    const notes = await getReleaseNotes('1.0.0');
    expect(notes).toBe(
      'Initial release\n\n**npm**: https://www.npmjs.com/package/@scope/library/v/1.0.0\n\n**Full Changelog**: https://github.com/user/repo/commits/1.0.0'
    );
    expect(mockGetNpmVersionLinkLine).toHaveBeenCalledWith({
      isPrivate: false,
      packageName: '@scope/library',
      repoUrl: 'https://github.com/user/repo',
      version: '1.0.0'
    });
  });
});

describe('publishGitHubRelease', () => {
  /**
   * The `npm pack --json` payload as npm 12 emits it: an object keyed by package name, preceded on stdout
   * by whatever the `prepare` script printed. npm 11 emitted an array instead, and mocking only that array
   * is what let four releases fail in a row with coverage still at 100%, so both shapes are covered.
   */
  const NPM_12_PACK_OUTPUT = `> library@1.0.0 prepare\n${JSON.stringify({ library: { filename: 'library-1.0.0.tgz' } }, null, 2)}`;

  function setupReleaseNotesMocks(packOutput = NPM_12_PACK_OUTPUT): void {
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n');
    mockExecFromRoot.mockImplementation((command: string | string[]) => {
      const commandString = Array.isArray(command) ? command.join(' ') : command;
      if (commandString.startsWith('git tag')) {
        return Promise.resolve('1.0.0');
      }
      if (commandString.startsWith('gh repo view')) {
        return Promise.resolve('https://github.com/user/repo');
      }
      return Promise.resolve(commandString.includes('npm pack') ? packOutput : '');
    });
  }

  function getGhReleaseArguments(): null | string[] {
    const ghReleaseCall = mockExecFromRoot.mock.calls.find(
      (call: unknown[]) => Array.isArray(call[0]) && (call[0] as string[]).includes('release')
    ) as [string[], unknown] | undefined;
    return ghReleaseCall?.[0] ?? null;
  }

  function getAssetPaths(...assetPaths: string[]): () => Promise<string[]> {
    return () => Promise.resolve(assetPaths);
  }

  it('should publish the release with the npm pack tarball and the stylesheet by default', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockReturnValue(true);
    await publishGitHubRelease('1.0.0');
    expect(mockExecFromRoot).toHaveBeenCalledWith(
      expect.arrayContaining(['npm', 'pack', '--pack-destination', 'dist', '--json']),
      expect.any(Object)
    );
    expect(mockExecFromRoot).toHaveBeenCalledWith(
      expect.arrayContaining(['gh', 'release', 'create', '1.0.0']),
      expect.objectContaining({ isQuiet: true })
    );
    expect(getGhReleaseArguments()).toContain('dist/library-1.0.0.tgz');
    expect(getGhReleaseArguments()).toContain('dist/styles.css');
  });

  it('should check the release body before creating the release, and create none when it is refused', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockReturnValue(true);
    mockAssertReleaseNotesAreReadable.mockImplementation(() => {
      throw new Error('raw');
    });
    await expect(publishGitHubRelease('1.0.0')).rejects.toThrow('raw');
    expect(mockAssertReleaseNotesAreReadable).toHaveBeenCalledWith(
      '**Full Changelog**: https://github.com/user/repo/commits/1.0.0',
      'The GitHub release body for 1.0.0',
      expect.stringContaining('No release has been created')
    );
    expect(getGhReleaseArguments()).toBeNull();
  });

  it('should attach the files a custom getReleaseAssetPaths returns instead of packing', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockReturnValue(true);
    await publishGitHubRelease('1.0.0', { getReleaseAssetPaths: getAssetPaths('dist/build/main.js', 'dist/build/manifest.json') });
    const ghReleaseArguments = getGhReleaseArguments();
    expect(ghReleaseArguments).toContain('dist/build/main.js');
    expect(ghReleaseArguments).toContain('dist/build/manifest.json');
    expect(mockExecFromRoot).not.toHaveBeenCalledWith(expect.arrayContaining(['npm', 'pack']), expect.any(Object));
  });

  it('should resolve the tarball from the npm 11 array-shaped pack output', async () => {
    setupReleaseNotesMocks(JSON.stringify([{ filename: 'library-1.0.0.tgz' }], null, 2));
    mockExistsSync.mockReturnValue(true);
    await publishGitHubRelease('1.0.0');
    expect(getGhReleaseArguments()).toContain('dist/library-1.0.0.tgz');
  });

  it('should resolve the tarball when the prepare script printed a brace before the pack JSON', async () => {
    setupReleaseNotesMocks(`husky - { not json }\n${JSON.stringify({ library: { filename: 'library-1.0.0.tgz' } })}`);
    mockExistsSync.mockReturnValue(true);
    await publishGitHubRelease('1.0.0');
    expect(getGhReleaseArguments()).toContain('dist/library-1.0.0.tgz');
  });

  it('should throw when npm pack output does not contain expected JSON', async () => {
    setupReleaseNotesMocks('some unexpected output without json');
    mockExistsSync.mockReturnValue(true);
    await expect(publishGitHubRelease('1.0.0')).rejects.toThrow('Failed to find the JSON payload in the `npm pack --json` output');
  });

  it('should throw when npm pack output holds no pack result', async () => {
    setupReleaseNotesMocks('{}');
    mockExistsSync.mockReturnValue(true);
    await expect(publishGitHubRelease('1.0.0')).rejects.toThrow('Found no pack result in the `npm pack --json` output');
  });

  it('should filter out non-existent files', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockImplementation((path: string) => !path.includes('missing'));
    await publishGitHubRelease('1.0.0', { getReleaseAssetPaths: getAssetPaths('dist/build/main.js', 'dist/build/missing.js') });
    const ghReleaseArguments = getGhReleaseArguments();
    expect(ghReleaseArguments).toContain('dist/build/main.js');
    expect(ghReleaseArguments).not.toContain('dist/build/missing.js');
  });

  it('should add --prerelease flag for pre-release versions', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockReturnValue(true);
    await publishGitHubRelease('1.0.0-beta.1', { getReleaseAssetPaths: getAssetPaths('dist/build/main.js') });
    expect(mockExecFromRoot).toHaveBeenCalledWith(
      expect.arrayContaining(['--prerelease']),
      expect.any(Object)
    );
  });

  it('should not add --prerelease flag for stable versions', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockReturnValue(true);
    await publishGitHubRelease('1.0.0', { getReleaseAssetPaths: getAssetPaths('dist/build/main.js') });
    const ghReleaseCall = mockExecFromRoot.mock.calls.find(
      (call: unknown[]) => Array.isArray(call[0]) && (call[0] as string[]).includes('gh')
    ) as [string[], unknown] | undefined;
    expect(ghReleaseCall?.[0]).not.toContain('--prerelease');
  });

  it('should close the released issues after the release is created', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockReturnValue(true);
    mockCloseReleasedIssues.mockImplementation(() => {
      expect(getGhReleaseArguments()).not.toBeNull();
      return Promise.resolve([]);
    });
    await publishGitHubRelease('1.0.0', { getReleaseAssetPaths: getAssetPaths('dist/build/main.js') });
    expect(mockCloseReleasedIssues).toHaveBeenCalledWith({ newVersion: '1.0.0' });
  });

  it('should not close the released issues when shouldCloseReleasedIssues is false', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockReturnValue(true);
    await publishGitHubRelease('1.0.0', { getReleaseAssetPaths: getAssetPaths('dist/build/main.js'), shouldCloseReleasedIssues: false });
    expect(mockCloseReleasedIssues).not.toHaveBeenCalled();
  });

  it('should warn and not throw when closing the released issues fails', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockReturnValue(true);
    mockCloseReleasedIssues.mockRejectedValue(new Error('gh is offline'));
    const warnSpy = vi.spyOn(console, 'warn');
    await publishGitHubRelease('1.0.0', { getReleaseAssetPaths: getAssetPaths('dist/build/main.js') });
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('The 1.0.0 release is published, but closing the issues it carries failed'));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('gh is offline'));
  });

  it('should say the release is published when some released issues could not be processed', async () => {
    setupReleaseNotesMocks();
    mockExistsSync.mockReturnValue(true);
    mockCloseReleasedIssues.mockResolvedValue([3, 7]);
    const warnSpy = vi.spyOn(console, 'warn');
    await publishGitHubRelease('1.0.0', { getReleaseAssetPaths: getAssetPaths('dist/build/main.js') });
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('The 1.0.0 release is published in full; only the issues #3, #7 could not be processed'));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Do not run the release again'));
  });
});

describe('autolinkBareUrls', () => {
  it('should wrap a bare URL in angle brackets', () => {
    expect(autolinkBareUrls('fix: re https://github.com/user/repo/issues/146')).toBe(
      'fix: re <https://github.com/user/repo/issues/146>'
    );
  });

  it('should wrap a bare URL that appears mid-text and keep trailing punctuation outside the brackets', () => {
    expect(autolinkBareUrls('see https://example.com/foo. for details')).toBe(
      'see <https://example.com/foo>. for details'
    );
  });

  it('should leave an already angle-bracket-wrapped URL untouched', () => {
    expect(autolinkBareUrls('fix: re <https://github.com/user/repo/issues/25>')).toBe(
      'fix: re <https://github.com/user/repo/issues/25>'
    );
  });

  it('should leave a URL inside a Markdown link untouched', () => {
    expect(autolinkBareUrls('fix: see [issue 25](https://github.com/user/repo/issues/25)')).toBe(
      'fix: see [issue 25](https://github.com/user/repo/issues/25)'
    );
  });

  it('should wrap a bare URL in parentheses that is not a link target', () => {
    expect(autolinkBareUrls('moved to the plugin (https://example.com/foo).')).toBe('moved to the plugin (<https://example.com/foo>).');
  });

  it('should return a subject with no URL unchanged', () => {
    expect(autolinkBareUrls('feat: add a shiny new feature')).toBe('feat: add a shiny new feature');
  });
});

describe('updateChangelog', () => {
  describe('the credit of a contributor', () => {
    const CREDIT_TEXT = '([#18](https://github.com/owner/repo/pull/18), thanks @xqzt)';

    beforeEach(() => {
      mockExistsSync.mockReturnValue(false);
      mockSpellcheckContent.mockImplementation(({ content }) => Promise.resolve(content === '@xqzt\n' ? ['CHANGELOG.md:1:2 - Unknown word (xqzt)', 'cannot read a word here'] : []));
      mockExecFromRoot.mockImplementation((command: string | string[]) => {
        const text = Array.isArray(command) ? command.join(' ') : command;
        if (text.startsWith('gh pr list --repo owner/repo ')) {
          return Promise.resolve('[{"author":{"is_bot":false,"login":"xqzt"},"mergeCommit":{"oid":"b1"},"number":18,"url":"https://github.com/owner/repo/pull/18"}]');
        }
        switch (text) {
          case 'git config --get remote.origin.url': {
            return Promise.resolve('https://github.com/owner/repo.git');
          }
          case 'git log --format=%B --no-merges -z b2 --not c1': {
            return Promise.resolve('fix: a carried fix\n\0');
          }
          case 'git log --format=%H %P HEAD': {
            return Promise.resolve('a1 b1\nb1 c1 b2\nb2 c1\nc1');
          }
          case 'git log --format=P%P --first-parent HEAD': {
            return Promise.resolve('Pb1\nPc1 b2\nP');
          }
          case 'git log HEAD --format=%B --first-parent -z': {
            return Promise.resolve('docs: describe it\n\0chore: tidy up (#18)\n\0feat: start\n\0');
          }
          default: {
            return Promise.resolve('');
          }
        }
      });
    });

    it('should be generated in the grouped layout, on a maintenance commit too', async () => {
      await updateChangelog('1.0.0', { shouldEditChangelog: false });
      expect(mockWriteFile).toHaveBeenCalledWith(
        '/root/CHANGELOG.md',
        '# CHANGELOG\n\n## 1.0.0\n\nThis release has 1 new feature, 1 fix, 1 documentation change and 1 other change.\n\n'
          + '### New\n\n- start\n\n### Fixed\n\n- a carried fix\n\n### Documentation\n\n- describe it\n\n'
          + `### Other changes\n\n- tidy up ${CREDIT_TEXT}\n\n<!-- cspell:ignore xqzt -->\n`,
        'utf-8'
      );
    });

    it('should be generated in the commits layout, with no directive when nothing spellchecks', async () => {
      mockReadPackageJson.mockResolvedValue({});
      await updateChangelog('1.0.0', { changelogStyle: 'commits', shouldEditChangelog: false });
      expect(mockWriteFile).toHaveBeenCalledWith(
        '/root/CHANGELOG.md',
        `# CHANGELOG\n\n## 1.0.0\n\n- docs: describe it\n- chore: tidy up ${CREDIT_TEXT}\n- fix: a carried fix\n- feat: start\n`,
        'utf-8'
      );
    });

    it('should need no directive for a login the spellcheck accepts', async () => {
      mockSpellcheckContent.mockResolvedValue([]);
      await updateChangelog('1.0.0', { shouldEditChangelog: false });
      expect(mockWriteFile).toHaveBeenCalledWith('/root/CHANGELOG.md', expect.not.stringContaining('cspell'), 'utf-8');
    });

    it('should be required of prepared notes', async () => {
      mockReadFile.mockResolvedValue('- Tidied up (#18)\n');
      await expect(updateChangelog('1.0.0', { changelogFilePath: 'notes.md' })).rejects.toThrow(CREDIT_TEXT);
      expect(mockWriteFile).not.toHaveBeenCalled();
      mockReadFile.mockResolvedValue('- Tidied up (#18, thanks @xqzt)\n');
      await expect(updateChangelog('1.0.0', { changelogFilePath: 'notes.md' })).resolves.toBeUndefined();
    });
  });

  it('should group the generated section by default', async () => {
    mockExistsSync.mockReturnValue(false);
    mockExecFromRoot
      .mockResolvedValueOnce([
        'fix: re #12\n\nThe pad closes on https://example.com\0',
        'feat(api)!: drop the old entry point\0',
        'chore(deps): bump everything\0',
        'Merge branch \'T1\'\n\nRefs owner/consumer#5\nfeat: add the thing\0'
      ].join(''))
      .mockResolvedValueOnce('');
    await updateChangelog('1.0.0', { shouldEditChangelog: false });
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      '# CHANGELOG\n\n## 1.0.0\n\n'
        + 'This release has 1 breaking change, 1 new feature and 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.\n\n'
        + '### Breaking changes\n\n- **api:** drop the old entry point\n\n'
        + '### New\n\n- add the thing (<https://github.com/owner/consumer/issues/5>)\n\n'
        + '### Fixed\n\n- The pad closes on <https://example.com> (#12)\n',
      'utf-8'
    );
  });

  it('should list a feat and a fix a lower-ranked merge carries, in either layout', async () => {
    for (const changelogStyle of ['grouped', 'commits'] as const) {
      mockWriteFile.mockClear();
      mockExistsSync.mockReturnValue(false);
      mockExecFromRoot.mockImplementation((command: string | string[]) => {
        const text = Array.isArray(command) ? command.join(' ') : command;
        switch (text) {
          case 'git log --format=%B --no-merges -z b2 --not b1': {
            return Promise.resolve('ci: add the workflow\n\0feat(settings): link the changelog\n\0');
          }
          case 'git log --format=%B --no-merges -z c2 --not c1': {
            return Promise.resolve('fix: handle an empty page\n\0');
          }
          case 'git log --format=P%P --first-parent HEAD': {
            return Promise.resolve('Pa1\nPb1 b2\nPc1 c2');
          }
          case 'git log HEAD --format=%B --first-parent -z': {
            return Promise.resolve('docs: describe the pager\n\0ci(release): cut releases on CI\n\0feat: page through the results\n\0');
          }
          default: {
            return Promise.resolve('');
          }
        }
      });
      await updateChangelog('1.0.0', { changelogStyle, shouldEditChangelog: false });
      const expectedBody = changelogStyle === 'grouped'
        ? 'This release has 2 new features and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.\n\n'
          + '### New\n\n- **settings:** link the changelog\n- page through the results\n\n'
          + '### Documentation\n\n- describe the pager\n'
        : '- docs: describe the pager\n- ci(release): cut releases on CI\n- feat(settings): link the changelog\n- feat: page through the results\n';
      expect(mockWriteFile).toHaveBeenCalledWith('/root/CHANGELOG.md', `# CHANGELOG\n\n## 1.0.0\n\n${expectedBody}`, 'utf-8');
    }
  });

  it('should link the references of the generated section to the issues of a GitHub origin, in either layout', async () => {
    for (const changelogStyle of ['grouped', 'commits'] as const) {
      mockWriteFile.mockClear();
      mockExistsSync.mockReturnValue(false);
      mockExecFromRoot
        .mockResolvedValueOnce('fix: re #12\n\nThe pad closes\0feat: add a toggle (#7)\n\nRefs owner/consumer#5\0')
        .mockResolvedValueOnce('git@github.com:owner/repo.git');
      await updateChangelog('1.0.0', { changelogStyle, shouldEditChangelog: false });
      const expectedBody = changelogStyle === 'grouped'
        ? 'This release has 1 new feature and 1 fix.\n\n'
          + '### New\n\n- add a toggle ([#7](https://github.com/owner/repo/issues/7)) (<https://github.com/owner/consumer/issues/5>)\n\n'
          + '### Fixed\n\n- The pad closes ([#12](https://github.com/owner/repo/issues/12))\n'
        : '- fix: re #12\n- feat: add a toggle ([#7](https://github.com/owner/repo/issues/7)) (<https://github.com/owner/consumer/issues/5>)\n';
      expect(mockWriteFile).toHaveBeenCalledWith('/root/CHANGELOG.md', `# CHANGELOG\n\n## 1.0.0\n\n${expectedBody}`, 'utf-8');
    }
    expect(mockExecFromRoot).toHaveBeenCalledWith(['git', 'config', '--get', 'remote.origin.url'], { isQuiet: true, shouldIgnoreExitCode: true });
  });

  it('should autolink bare URLs in the generated bullets', async () => {
    mockExistsSync.mockReturnValue(false);
    stubPassThroughReview();
    mockExecFromRoot
      .mockResolvedValueOnce('fix: re https://github.com/user/repo/issues/146\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0', { changelogStyle: 'commits' });
    expect(mockWriteFile).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('- fix: re <https://github.com/user/repo/issues/146>\n'),
      'utf-8'
    );
  });

  it('should create changelog from scratch when file does not exist', async () => {
    mockExistsSync.mockReturnValue(false);
    stubPassThroughReview();
    mockExecFromRoot
      .mockResolvedValueOnce('Initial commit\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0');
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('## 1.0.0'),
      'utf-8'
    );
  });

  it('should append to existing changelog', async () => {
    mockExistsSync.mockReturnValue(true);
    stubPassThroughReview('# CHANGELOG\n\n## 0.9.0\n\n- Old change\n');
    mockExecFromRoot
      .mockResolvedValueOnce('0123456789abcdef')
      .mockResolvedValueOnce('New feature\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0');
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('## 0.9.0'),
      'utf-8'
    );
  });

  it('should open VS Code when available', async () => {
    mockExistsSync.mockReturnValue(false);
    stubPassThroughReview();
    mockExecFromRoot
      .mockResolvedValueOnce('msg\0')
      // Origin, which no GitHub issue link is read from here
      .mockResolvedValueOnce('')
      // The parents of the commits, none of them a merge
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('1.92.0')
      .mockResolvedValueOnce('');
    await updateChangelog('1.0.0');
    expect(mockExecFromRoot).toHaveBeenCalledWith(
      expect.arrayContaining(['code', '-w']),
      expect.any(Object)
    );
  });

  it('should fall back to console when VS Code is not available', async () => {
    mockExistsSync.mockReturnValue(false);
    stubPassThroughReview();
    mockExecFromRoot
      .mockResolvedValueOnce('msg\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0');
    expect(mockCreateInterface).toHaveBeenCalled();
  });

  it('should review a scratch copy and write only the reviewed result into the repository', async () => {
    mockExistsSync.mockReturnValue(false);
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n## 1.0.0\n\n- Hand-written note\n');
    mockExecFromRoot
      .mockResolvedValueOnce('msg\0')
      // Origin, which no GitHub issue link is read from here
      .mockResolvedValueOnce('')
      // The parents of the commits, none of them a merge
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('1.92.0')
      .mockResolvedValueOnce('');
    await updateChangelog('1.0.0');

    expect(mockMkdtemp).toHaveBeenCalledWith(expect.stringContaining('changelog-'));
    expect(mockWriteFile).toHaveBeenCalledWith(SCRATCH_CHANGELOG_PATH, expect.stringContaining('- msg\n'), 'utf-8');
    expect(mockExecFromRoot).toHaveBeenCalledWith(['code', '-w', SCRATCH_CHANGELOG_PATH], expect.any(Object));
    expect(mockReadFile).toHaveBeenCalledWith(SCRATCH_CHANGELOG_PATH, 'utf-8');
    // The repository gets the REVIEWED text, and gets it only after the review is over.
    expect(mockWriteFile).toHaveBeenCalledWith('/root/CHANGELOG.md', '# CHANGELOG\n\n## 1.0.0\n\n- Hand-written note\n', 'utf-8');
    expect(mockRm).toHaveBeenCalledWith(SCRATCH_FOLDER, {
      force: true,
      recursive: true
    });
  });

  it('should leave the repository untouched and remove the scratch folder when the review fails', async () => {
    mockExistsSync.mockReturnValue(false);
    mockExecFromRoot.mockImplementation((command: string | string[]) => {
      const commandString = Array.isArray(command) ? command.join(' ') : command;
      if (commandString.startsWith('code -w')) {
        return Promise.reject(new Error('Editor crashed'));
      }
      return Promise.resolve(commandString === 'code --version' ? '1.92.0' : 'msg\0');
    });

    await expect(updateChangelog('1.0.0')).rejects.toThrow('Editor crashed');
    expect(mockWriteFile).not.toHaveBeenCalledWith('/root/CHANGELOG.md', expect.any(String), 'utf-8');
    expect(mockRm).toHaveBeenCalledWith(SCRATCH_FOLDER, {
      force: true,
      recursive: true
    });
  });

  it('should use the prepared notes file instead of the commit log, and skip the review entirely', async () => {
    mockExistsSync.mockReturnValue(false);
    mockReadFile.mockResolvedValue('- Prepared note\r\n- Another one\r\n');
    await updateChangelog('1.0.0', { changelogFilePath: '/notes.md' });

    expect(mockReadFile).toHaveBeenCalledWith('/notes.md', 'utf-8');
    expect(mockWriteFile).toHaveBeenCalledWith('/root/CHANGELOG.md', '# CHANGELOG\n\n## 1.0.0\n\n- Prepared note\n- Another one\n', 'utf-8');
    expect(mockExecFromRoot).not.toHaveBeenCalledWith(expect.stringContaining('git log'), expect.any(Object));
    expect(mockMkdtemp).not.toHaveBeenCalled();
    expect(mockCreateInterface).not.toHaveBeenCalled();
  });

  it('should prefer the prepared notes file over an explicitly requested review', async () => {
    mockExistsSync.mockReturnValue(false);
    mockReadFile.mockResolvedValue('- Prepared note\n');
    await updateChangelog('1.0.0', {
      changelogFilePath: '/notes.md',
      shouldEditChangelog: true
    });
    expect(mockMkdtemp).not.toHaveBeenCalled();
    expect(mockCreateInterface).not.toHaveBeenCalled();
  });

  it('should keep only the first line of multi-line commit messages', async () => {
    mockExistsSync.mockReturnValue(false);
    stubPassThroughReview();
    mockExecFromRoot
      .mockResolvedValueOnce('Line1\nLine2\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0');
    expect(mockWriteFile).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('- Line1\n'),
      'utf-8'
    );
    expect(mockWriteFile).not.toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('Line2'),
      'utf-8'
    );
  });

  it('should take the subject out of the merge body when the merge kept git\'s default subject', async () => {
    mockExistsSync.mockReturnValue(false);
    stubPassThroughReview();
    mockExecFromRoot
      .mockResolvedValueOnce('Merge branch \'a-branch\'\n\nfix(plugin): store the gate component before adding it\n\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0', { changelogStyle: 'commits' });
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('- fix(plugin): store the gate component before adding it\n'),
      'utf-8'
    );
    expect(mockWriteFile).not.toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('Merge branch'),
      'utf-8'
    );
  });

  it('should take the subject out of the body of a default pull request merge too', async () => {
    mockExistsSync.mockReturnValue(false);
    stubPassThroughReview();
    mockExecFromRoot
      .mockResolvedValueOnce('Merge pull request #12 from user/a-branch\n\nfeat: add a shiny new feature\n\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0', { changelogStyle: 'commits' });
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('- feat: add a shiny new feature\n'),
      'utf-8'
    );
  });

  // The residual case the rewrite cannot reach: the author wrote nothing at all, so there is no subject to lift
  // and the branch name is the whole of the entry. Refusing is the only honest answer left.
  it('should refuse a merge subject that has no body to take a subject from', async () => {
    mockExistsSync.mockReturnValue(false);
    stubPassThroughReview();
    mockExecFromRoot
      .mockResolvedValueOnce('Merge branch \'a-branch\'\n\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await expect(updateChangelog('1.0.0')).rejects.toThrow('carries a merge subject git wrote itself');
    expect(mockWriteFile).not.toHaveBeenCalledWith('/root/CHANGELOG.md', expect.any(String), 'utf-8');
  });

  // `--changelog-file` and `--no-changelog-editing` are the two flags an unattended release uses, and both bypass
  // the review that used to be the only catch. The guard sits below them rather than beside them.
  it('should refuse prepared release notes that carry a merge subject', async () => {
    mockExistsSync.mockReturnValue(false);
    mockReadFile.mockResolvedValue('Merge remote-tracking branch \'origin/a-branch\'\n');
    await expect(updateChangelog('1.0.0', { changelogFilePath: '/notes.md' })).rejects.toThrow('carries a merge subject git wrote itself');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it('should refuse a merge subject when the review is disabled', async () => {
    mockExistsSync.mockReturnValue(false);
    mockExecFromRoot.mockResolvedValueOnce('Merge branch \'a-branch\'\n\0');
    await expect(updateChangelog('1.0.0', { shouldEditChangelog: false })).rejects.toThrow('carries a merge subject git wrote itself');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it.each([
    'Merge branch \'a-branch\'',
    'Merge branches \'a\' and \'b\'',
    'Merge remote-tracking branch \'origin/a-branch\'',
    'Merge pull request #1 from user/a-branch',
    'Merge tag \'v1.0.0\'',
    'Merge tags \'v1\' and \'v2\'',
    'Merge commit \'0123abc\'',
    'Merge \'refs/notes/a\'',
    'Merge https://github.com/owner/repo',
    'Merge git@github.com:owner/repo'
  ])('should refuse the git-written merge subject %s', async (subject) => {
    mockExistsSync.mockReturnValue(false);
    mockReadFile.mockResolvedValue(`- ${subject}\n`);
    await expect(updateChangelog('1.0.0', { changelogFilePath: '/notes.md' })).rejects.toThrow('carries a merge subject git wrote itself');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  // An issue title that starts with the verb "Merge" is not a merge subject: the grouped section renders an
  // issue-closing merge as its issue's title, so the earlier `Merge\b` pattern refused a release with nothing wrong.
  it('should write prepared release notes whose entry merely starts with the word Merge', async () => {
    mockExistsSync.mockReturnValue(false);
    mockReadFile.mockResolvedValue('- Merge all linked notes back into the active note at once (#315)\n');
    await updateChangelog('1.0.0', { changelogFilePath: '/notes.md' });
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      '# CHANGELOG\n\n## 1.0.0\n\n- Merge all linked notes back into the active note at once (#315)\n',
      'utf-8'
    );
  });

  it('should release a grouped issue-closing commit whose issue title starts with the word Merge', async () => {
    mockExistsSync.mockReturnValue(false);
    mockExecFromRoot
      .mockResolvedValueOnce('feat: re #315\n\n[FR] Merge all linked notes back into the active note at once\0')
      .mockResolvedValueOnce('');
    await updateChangelog('1.0.0', { changelogStyle: 'grouped', shouldEditChangelog: false });
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('- Merge all linked notes back into the active note at once (#315)\n'),
      'utf-8'
    );
  });

  // Only the section being published is scanned. An entry that already shipped is part of the published record,
  // and scanning the whole file would leave such a repository unable to release anything ever again.
  it('should not refuse a merge subject that was already published under an older version', async () => {
    mockExistsSync.mockReturnValue(true);
    stubPassThroughReview('# CHANGELOG\n\n## 0.9.0\n\n- Merge branch \'an-old-branch\'\n');
    mockExecFromRoot
      .mockResolvedValueOnce('0123456789abcdef')
      .mockResolvedValueOnce('feat: add a shiny new feature\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0');
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('- Merge branch \'an-old-branch\''),
      'utf-8'
    );
  });

  it('should refuse a new section that matches a configured forbidden pattern', async () => {
    mockExistsSync.mockReturnValue(false);
    mockReadForbiddenPatterns.mockResolvedValue([/\bSECRET-\d+\b/]);
    mockExecFromRoot.mockResolvedValueOnce('fix: close the gap noted in SECRET-42\0feat: add a shiny new feature\0');
    const promise = updateChangelog('1.0.0', { changelogStyle: 'commits', shouldEditChangelog: false });
    await expect(promise).rejects.toThrow('matches a pattern from the file FORBIDDEN_PATTERNS_FILE names');
    await expect(promise).rejects.toThrow('- fix: close the gap noted in SECRET-42    <- SECRET-42');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it('should not refuse a forbidden pattern that was already published under an older version', async () => {
    mockExistsSync.mockReturnValue(true);
    mockReadForbiddenPatterns.mockResolvedValue([/\bSECRET-\d+\b/]);
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n## 0.9.0\n\n- fix: close the gap noted in SECRET-42\n');
    mockExecFromRoot
      .mockResolvedValueOnce('0123456789abcdef')
      .mockResolvedValueOnce('feat: add a shiny new feature\0');
    await updateChangelog('1.0.0', { shouldEditChangelog: false });
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('- fix: close the gap noted in SECRET-42'),
      'utf-8'
    );
  });

  it('should refuse a new section whose entry is an issue title in a non-Latin script, naming the entry', async () => {
    mockExistsSync.mockReturnValue(false);
    mockExecFromRoot.mockResolvedValueOnce('fix: re #4\n\n[BUG] 如果在深色模式下报错是白色的，看不清字\0feat: add a shiny new feature\0');
    const promise = updateChangelog('1.0.0', { shouldEditChangelog: false });
    await expect(promise).rejects.toThrow('has lines that are not in English');
    await expect(promise).rejects.toThrow('- 如果在深色模式下报错是白色的，看不清字');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  // The Ukrainian sample is not in the dictionary.
  // cspell:ignore Мінюст
  it('should not refuse an English entry that names something in another script', async () => {
    mockExistsSync.mockReturnValue(false);
    mockExecFromRoot.mockResolvedValueOnce('fix: find the cases of the Мінюст by their short name\0');
    await updateChangelog('1.0.0', { shouldEditChangelog: false });
    expect(mockWriteFile).toHaveBeenCalledWith('/root/CHANGELOG.md', expect.stringContaining('Мінюст'), 'utf-8');
  });

  it('should produce an empty entry for a commit message that is nothing but blank lines', async () => {
    mockExistsSync.mockReturnValue(false);
    stubPassThroughReview();
    mockExecFromRoot
      .mockResolvedValueOnce('\n\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0', { changelogStyle: 'commits' });
    expect(mockWriteFile).toHaveBeenCalledWith('/root/CHANGELOG.md', '# CHANGELOG\n\n## 1.0.0\n\n- \n', 'utf-8');
  });

  // A fix made in a library for an issue in another repository: its subject cannot carry that number, so the merge
  // body's `Refs` line is the only thing that can link the release to the issue.
  it.each([
    {
      expected: '- fix: tidy the parser (<https://github.com/owner/consumer/issues/1>)',
      message: 'fix: tidy the parser\n\nRefs owner/consumer#1\0',
      name: 'an owner/repo#n reference as its URL'
    },
    {
      expected: '- fix: tidy the parser (<https://github.com/owner/consumer/issues/2>, #3)',
      message: 'fix: tidy the parser\n\nFixes: https://github.com/owner/consumer/pull/2, #3 and #3\0',
      name: 'every reference of a line once, a bare number as written'
    },
    {
      expected: '- fix: tidy the parser (<https://github.com/owner/consumer/issues/1>, <https://github.com/owner/consumer/issues/2>, #3)',
      message: 'fix: tidy the parser\n\nRefs owner/consumer#1, #2\nFixes #3\0',
      name: 'a bare number continuing an owner/repo#n list as an issue of that repository'
    },
    {
      expected: '- fix: tidy the parser (<https://github.com/owner/consumer/issues/1>, <https://github.com/owner/consumer/issues/2>) (#2)',
      message: 'fix: tidy the parser (owner/consumer#1, #2)\n\nRefs owner/consumer#2\nFixes #2\0',
      name: 'a number the subject shows only for another repository, and not the one it does show'
    },
    {
      expected: '- fix: re #4 (#40)',
      message: 'fix: re #4\n\nRefs #4\nCloses #40\0',
      name: 'only the references the subject does not already show'
    },
    {
      expected: '- feat: add the thing (<https://github.com/owner/consumer/issues/5>)',
      message: 'Merge branch \'T1\'\n\nRefs owner/consumer#5\nfeat: add the thing\0',
      name: 'the merge body line that is not a reference line, for a default merge subject'
    },
    {
      expected: '- fix: tidy the parser\n',
      message: 'fix: tidy the parser\n\nFixes the crash seen in #6 on start\nSee owner/consumer#7\0',
      name: 'nothing from a prose line, even one opening with a keyword'
    }
  ])('should append $name', async ({ expected, message }) => {
    mockExistsSync.mockReturnValue(false);
    mockExecFromRoot
      .mockResolvedValueOnce(message)
      .mockResolvedValueOnce('');
    await updateChangelog('1.0.0', { changelogStyle: 'commits', shouldEditChangelog: false });
    expect(mockWriteFile).toHaveBeenCalledWith('/root/CHANGELOG.md', expect.stringContaining(expected), 'utf-8');
  });

  // A linear `fix: re #<n>` commit, not a merge, whose body is an issue-form title holding a wikilink opener: the
  // grouped section is written with every bracket of that title escaped, so MD052 has no reference link to report.
  it('should escape the brackets of an issue title a linear re commit carries in its body', async () => {
    mockExistsSync.mockReturnValue(false);
    mockExecFromRoot
      .mockResolvedValueOnce('fix: re #46\n\n[FR] Format links inserted by [[ autocomplete with the configured style\0')
      .mockResolvedValueOnce('');
    await updateChangelog('1.0.0', { changelogStyle: 'grouped', shouldEditChangelog: false });
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('- Format links inserted by \\[\\[ autocomplete with the configured style (#46)\n'),
      'utf-8'
    );
  });

  it('should handle existing changelog without trailing newline', async () => {
    mockExistsSync.mockReturnValue(true);
    // No trailing \n — last element after split won't be ''
    stubPassThroughReview('# CHANGELOG\n\n## 0.9.0\n\n- Old change');
    mockExecFromRoot
      .mockResolvedValueOnce('0123456789abcdef')
      .mockResolvedValueOnce('New feature\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0');
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('## 0.9.0'),
      'utf-8'
    );
  });

  it('should log only the commits since the previous release when its heading resolves to a tag', async () => {
    mockExistsSync.mockReturnValue(true);
    stubPassThroughReview('# CHANGELOG\n\n## 0.9.0\n\n- Old change\n');
    mockExecFromRoot
      .mockResolvedValueOnce('0123456789abcdef')
      .mockResolvedValueOnce('New feature\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0');
    expect(mockExecFromRoot).toHaveBeenCalledWith(
      ['git', 'rev-parse', '--verify', '--quiet', 'refs/tags/0.9.0'],
      {
        isQuiet: true,
        shouldIgnoreExitCode: true
      }
    );
    expect(mockExecFromRoot).toHaveBeenCalledWith('git log 0.9.0..HEAD --format=%B --first-parent -z', { isQuiet: true });
  });

  // A heading is not a tag: a never-tagged repo carrying a hand-written `## 0.0.0` placeholder used to spend
  // it as a revision and die on `fatal: ambiguous argument`, at the very END of the release.
  it('should fall back to the full history when the previous heading resolves to no tag', async () => {
    mockExistsSync.mockReturnValue(true);
    stubPassThroughReview('# CHANGELOG\n\n## 0.0.0\n\n- Initial scaffold. Not released.\n');
    mockExecFromRoot
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('New feature\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0');
    expect(mockExecFromRoot).toHaveBeenCalledWith('git log HEAD --format=%B --first-parent -z', { isQuiet: true });
    expect(mockExecFromRoot).not.toHaveBeenCalledWith('git log 0.0.0..HEAD --format=%B --first-parent -z', { isQuiet: true });
    // The unresolvable heading is only skipped as a REVISION; its section is still carried forward.
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('## 0.0.0'),
      'utf-8'
    );
  });

  // The release's only `lint:md` runs in the gate, which is over before a character of this text exists. So the
  // settled section is linted here, where the working tree is still pristine and the release can still stop.
  it('should lint the settled new section, and only that section', async () => {
    mockExistsSync.mockReturnValue(true);
    stubPassThroughReview('# CHANGELOG\n\n## 0.9.0\n\n- Old change\n');
    mockExecFromRoot
      .mockResolvedValueOnce('0123456789abcdef')
      .mockResolvedValueOnce('feat: add a shiny new feature\0')
      .mockResolvedValueOnce('');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0', { changelogStyle: 'commits' });

    // The minimal document: the heading context the list and heading rules need, and nothing anybody else
    // shipped. Its line numbers are the written file's own, because a section is prepended.
    expect(mockLintMarkdownContent).toHaveBeenCalledWith({
      content: '# CHANGELOG\n\n## 1.0.0\n\n- feat: add a shiny new feature\n',
      filePath: '/root/CHANGELOG.md'
    });
  });

  it('should lint a bare heading when the new section has no body', async () => {
    mockReadFile.mockResolvedValue('');
    await updateChangelog('1.0.0', { changelogFilePath: '/notes.md' });
    expect(mockLintMarkdownContent).toHaveBeenCalledWith({
      content: '# CHANGELOG\n\n## 1.0.0\n',
      filePath: '/root/CHANGELOG.md'
    });
  });

  it('should refuse prepared release notes the markdown linter reports on, before writing them', async () => {
    mockReadFile.mockResolvedValue('- A note that is hard-wrapped\n  onto a second line\n');
    mockLintMarkdownContent.mockResolvedValue(MARKDOWNLINT_FINDINGS);
    await expect(updateChangelog('1.0.0', { changelogFilePath: '/notes.md' })).rejects.toThrow('does not pass lint:md');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it('should refuse a reported new section when the review is disabled', async () => {
    mockExecFromRoot.mockResolvedValueOnce('feat: a note\0');
    mockLintMarkdownContent.mockResolvedValue(MARKDOWNLINT_FINDINGS);
    await expect(updateChangelog('1.0.0', { shouldEditChangelog: false })).rejects.toThrow(MARKDOWNLINT_FINDINGS[0] ?? '');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  // A `--no-ff` merge is made with `HUSKY=0`, so no commit hook ever saw the subject that becomes this entry.
  it('should apply the fixable findings to a generated section nobody reviews, and only to that section', async () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(noop);
    mockExistsSync.mockReturnValue(true);
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n## 0.9.0\n\n- fix: keep one Old Plugin minVersion\n');
    mockExecFromRoot
      .mockResolvedValueOnce('0123456789abcdef')
      .mockResolvedValueOnce('fix: keep one My Plugin minVersion\0');
    mockFixMarkdownContent.mockResolvedValue({
      content: '# CHANGELOG\n\n## 1.0.0\n\n- fix: keep one `My Plugin` minVersion\n',
      fixCount: 1
    });

    await updateChangelog('1.0.0', { changelogStyle: 'commits', shouldEditChangelog: false });

    expect(mockFixMarkdownContent).toHaveBeenCalledWith({
      content: '# CHANGELOG\n\n## 1.0.0\n\n- fix: keep one My Plugin minVersion\n',
      filePath: '/root/CHANGELOG.md'
    });
    expect(mockLintMarkdownContent).toHaveBeenCalledWith({
      content: '# CHANGELOG\n\n## 1.0.0\n\n- fix: keep one `My Plugin` minVersion\n',
      filePath: '/root/CHANGELOG.md'
    });
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      '# CHANGELOG\n\n## 1.0.0\n\n- fix: keep one `My Plugin` minVersion\n\n## 0.9.0\n\n- fix: keep one Old Plugin minVersion\n',
      'utf-8'
    );
    expect(consoleWarnSpy).toHaveBeenCalledWith(expect.stringContaining('Fixed 1 markdownlint finding(s)'));
  });

  it('should still refuse a generated section whose findings are left after the fixes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(noop);
    mockExecFromRoot.mockResolvedValueOnce('feat: a note\0');
    mockFixMarkdownContent.mockResolvedValue({
      content: '# CHANGELOG\n\n## 1.0.0\n\n- feat: a fixed note\n',
      fixCount: 1
    });
    mockLintMarkdownContent.mockResolvedValue(MARKDOWNLINT_FINDINGS);
    await expect(updateChangelog('1.0.0', { shouldEditChangelog: false })).rejects.toThrow('does not pass lint:md');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it('should never rewrite prepared release notes', async () => {
    mockReadFile.mockResolvedValue('- A prepared note\n');
    await updateChangelog('1.0.0', { changelogFilePath: '/notes.md' });
    expect(mockFixMarkdownContent).not.toHaveBeenCalled();
  });

  it('should not rewrite a generated section the author is about to review', async () => {
    stubPassThroughReview('');
    mockExecFromRoot.mockResolvedValueOnce('feat: a note\0');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    await updateChangelog('1.0.0');
    expect(mockFixMarkdownContent).not.toHaveBeenCalled();
  });

  it('should not fix a generated section in a project without a lint:md script', async () => {
    mockReadPackageJson.mockResolvedValue({ scripts: {} });
    mockExecFromRoot.mockResolvedValueOnce('feat: a note\0');
    await updateChangelog('1.0.0', { shouldEditChangelog: false });
    expect(mockFixMarkdownContent).not.toHaveBeenCalled();
  });

  // The author is still sitting at the editor, so the findings go back to them rather than ending the release.
  it('should re-open the review with the findings and accept the text they fixed', async () => {
    stubReviewReturning(
      '# CHANGELOG\n\n## 1.0.0\n\n- A note that is hard-wrapped\n  onto a second line\n',
      '# CHANGELOG\n\n## 1.0.0\n\n- A note that is hard-wrapped onto a second line\n'
    );
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    mockLintMarkdownContent
      .mockResolvedValueOnce(MARKDOWNLINT_FINDINGS)
      .mockResolvedValueOnce([]);
    await updateChangelog('1.0.0');

    expect(mockMkdtemp).toHaveBeenCalledTimes(2);
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      '# CHANGELOG\n\n## 1.0.0\n\n- A note that is hard-wrapped onto a second line\n',
      'utf-8'
    );
  });

  // A review that hands back byte-identical text is the author declining to fix it, which has to end the loop.
  it('should stop when the review hands the same reported text back', async () => {
    stubReviewReturning('# CHANGELOG\n\n## 1.0.0\n\n- A note that is hard-wrapped\n  onto a second line\n');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    mockLintMarkdownContent.mockResolvedValue(MARKDOWNLINT_FINDINGS);
    await expect(updateChangelog('1.0.0')).rejects.toThrow('does not pass lint:md');

    expect(mockMkdtemp).toHaveBeenCalledTimes(2);
    expect(mockWriteFile).not.toHaveBeenCalledWith('/root/CHANGELOG.md', expect.any(String), 'utf-8');
  });

  // The spelling half of the same ordering: the release's only `spellcheck` also runs in the gate, and a coined
  // word in a release note is the defect five repositories in this workspace are currently stuck on.
  it('should spellcheck the settled new section, and only that section', async () => {
    mockReadFile.mockResolvedValue('');
    await updateChangelog('1.0.0', { changelogFilePath: '/notes.md' });
    expect(mockSpellcheckContent).toHaveBeenCalledWith({
      content: '# CHANGELOG\n\n## 1.0.0\n',
      filePath: '/root/CHANGELOG.md'
    });
  });

  it('should check that the settled new section reads for a person, and write nothing when it does not', async () => {
    mockReadFile.mockResolvedValue('- fix: tidy\n');
    mockAssertReleaseNotesAreReadable.mockImplementation(() => {
      throw new Error('raw');
    });
    await expect(updateChangelog('1.0.0', { changelogFilePath: '/notes.md' })).rejects.toThrow('raw');
    expect(mockAssertReleaseNotesAreReadable).toHaveBeenCalledWith(
      '- fix: tidy',
      'The 1.0.0 section of CHANGELOG.md',
      expect.stringContaining('Nothing has been written yet')
    );
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it('should refuse prepared release notes the spellchecker reports on, before writing them', async () => {
    mockReadFile.mockResolvedValue('- A note nobody can spell\n');
    mockSpellcheckContent.mockResolvedValue(SPELLING_FINDINGS);
    await expect(updateChangelog('1.0.0', { changelogFilePath: '/notes.md' })).rejects.toThrow('does not pass spellcheck');
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  // Naming both unconditionally would be a lie half the time, so the message names only what actually reported:
  // a release stopped by a coined word would otherwise send its author to look at `lint:md`, which passed.
  it('should name only the check that reported', async () => {
    mockReadFile.mockResolvedValue('- A note nobody can spell\n');
    mockSpellcheckContent.mockResolvedValue(SPELLING_FINDINGS);
    await expect(updateChangelog('1.0.0', { changelogFilePath: '/notes.md' })).rejects.toThrow(
      `does not pass spellcheck:\n[spellcheck] ${SPELLING_FINDINGS[0] ?? ''}`
    );
  });

  // Neither check short-circuits the other, so an author with both defects fixes them in ONE round of the
  // review instead of being sent back twice.
  it('should report both checks at once, each finding tagged with the script that reported it', async () => {
    mockReadFile.mockResolvedValue('- A hard-wrapped note nobody can spell\n');
    mockLintMarkdownContent.mockResolvedValue(MARKDOWNLINT_FINDINGS);
    mockSpellcheckContent.mockResolvedValue(SPELLING_FINDINGS);

    await expect(updateChangelog('1.0.0', { changelogFilePath: '/notes.md' })).rejects.toThrow(
      `does not pass lint:md and spellcheck:\n[lint:md] ${MARKDOWNLINT_FINDINGS[0] ?? ''}\n[spellcheck] ${SPELLING_FINDINGS[0] ?? ''}`
    );
    expect(mockSpellcheckContent).toHaveBeenCalledTimes(1);
  });

  // A project that chose no spell checker has no spelling configuration, so `cspell` would judge its notes against
  // the stock dictionaries alone. The gate skips a check the project does not define, and so does this.
  it('should skip the spelling check in a project that defines no spellcheck script', async () => {
    mockReadPackageJson.mockResolvedValue({ scripts: { 'lint:md': CHANGELOG_CHECK_SCRIPTS['lint:md'] } });
    mockReadFile.mockResolvedValue('- A note nobody can spell\n');
    mockSpellcheckContent.mockResolvedValue(SPELLING_FINDINGS);
    await updateChangelog('1.0.0', { changelogFilePath: '/notes.md' });
    expect(mockSpellcheckContent).not.toHaveBeenCalled();
    expect(mockLintMarkdownContent).toHaveBeenCalledOnce();
  });

  it('should skip both checks in a project that defines no scripts at all', async () => {
    mockReadPackageJson.mockResolvedValue({});
    mockReadFile.mockResolvedValue('- A hard-wrapped note nobody can spell\n');
    mockLintMarkdownContent.mockResolvedValue(MARKDOWNLINT_FINDINGS);
    mockSpellcheckContent.mockResolvedValue(SPELLING_FINDINGS);
    await updateChangelog('1.0.0', { changelogFilePath: '/notes.md' });
    expect(mockLintMarkdownContent).not.toHaveBeenCalled();
    expect(mockSpellcheckContent).not.toHaveBeenCalled();
    expect(mockWriteFile).toHaveBeenCalledWith('/root/CHANGELOG.md', expect.stringContaining('## 1.0.0'), 'utf-8');
  });

  it('should re-open the review with the spelling findings and accept the text they fixed', async () => {
    stubReviewReturning(
      '# CHANGELOG\n\n## 1.0.0\n\n- A note nobody can spell\n',
      '# CHANGELOG\n\n## 1.0.0\n\n- A note anybody can spell\n'
    );
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    mockSpellcheckContent
      .mockResolvedValueOnce(SPELLING_FINDINGS)
      .mockResolvedValueOnce([]);
    await updateChangelog('1.0.0');

    expect(mockMkdtemp).toHaveBeenCalledTimes(2);
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      '# CHANGELOG\n\n## 1.0.0\n\n- A note anybody can spell\n',
      'utf-8'
    );
  });

  it('should skip the interactive review when changelog editing is disabled', async () => {
    mockExistsSync.mockReturnValue(false);
    mockExecFromRoot.mockResolvedValueOnce('msg\0');
    await updateChangelog('1.0.0', { shouldEditChangelog: false });
    expect(mockWriteFile).toHaveBeenCalledWith(
      '/root/CHANGELOG.md',
      expect.stringContaining('## 1.0.0'),
      'utf-8'
    );
    expect(mockMkdtemp).not.toHaveBeenCalled();
    expect(mockCreateInterface).not.toHaveBeenCalled();
    expect(mockExecFromRoot).not.toHaveBeenCalledWith(['code', '-w', expect.any(String)], expect.any(Object));
    expect(mockExecFromRoot).not.toHaveBeenCalledWith('code --version', expect.any(Object));
  });
});

describe('parseVersionArguments', () => {
  it('should parse the version update type with no flags', () => {
    const { options, versionUpdateType } = parseVersionArguments(['patch']);
    expect(versionUpdateType).toBe('patch');
    expect(options).toEqual({
      shouldBuild: true,
      shouldCheckToolkits: true,
      shouldCloseReleasedIssues: true,
      shouldDryRun: false,
      shouldEditChangelog: true,
      shouldRelease: true,
      shouldResume: false,
      shouldRunChecks: true,
      shouldSyncGitHubDescription: true,
      shouldVerifyCommit: true
    });
  });

  it('should parse all flags', () => {
    const { options, versionUpdateType } = parseVersionArguments([
      'patch',
      '--changelog-file=notes.md',
      '--dry-run',
      '--no-build',
      '--no-changelog-editing',
      '--no-checks',
      '--no-commit-verification',
      '--no-github-description',
      '--no-issue-closing',
      '--no-release',
      '--no-toolkit-check',
      '--resume'
    ]);
    expect(versionUpdateType).toBe('patch');
    expect(options).toEqual({
      changelogFilePath: 'notes.md',
      shouldBuild: false,
      shouldCheckToolkits: false,
      shouldCloseReleasedIssues: false,
      shouldDryRun: true,
      shouldEditChangelog: false,
      shouldRelease: false,
      shouldResume: true,
      shouldRunChecks: false,
      shouldSyncGitHubDescription: false,
      shouldVerifyCommit: false
    });
  });

  it('should return undefined version update type when no positional is provided', () => {
    const { versionUpdateType } = parseVersionArguments(['--no-release']);
    expect(versionUpdateType).toBeUndefined();
  });

  it('should parse the prepared changelog notes path with --changelog-file', () => {
    const { options } = parseVersionArguments(['patch', '--changelog-file=notes.md']);
    expect(options.changelogFilePath).toBe('notes.md');
  });

  it('should reject a flag it does not know', () => {
    expect(() => parseVersionArguments(['patch', '--no-demo-vault'])).toThrow();
  });

  it('should parse the changelog style with --changelog-style', () => {
    expect(parseVersionArguments(['patch', '--changelog-style=commits']).options.changelogStyle).toBe('commits');
    expect(parseVersionArguments(['patch', '--changelog-style=grouped']).options.changelogStyle).toBe('grouped');
  });

  it('should reject a changelog style it does not know', () => {
    expect(() => parseVersionArguments(['patch', '--changelog-style=prose'])).toThrow('Unknown --changelog-style \'prose\'. Use one of: grouped, commits.');
  });
});

describe('VERSION_ARGUMENT_OPTIONS', () => {
  it('should declare every flag parseVersionArguments recognizes', () => {
    expect(Object.keys(VERSION_ARGUMENT_OPTIONS).sort()).toEqual([
      'changelog-file',
      'changelog-style',
      'dry-run',
      'no-build',
      'no-changelog-editing',
      'no-checks',
      'no-commit-verification',
      'no-github-description',
      'no-issue-closing',
      'no-release',
      'no-toolkit-check',
      'resume'
    ]);
  });
});

describe('toUpdateVersionOptions', () => {
  it('should enable every behavior when no flag is set', () => {
    expect(toUpdateVersionOptions({})).toEqual({
      changelogFilePath: undefined,
      shouldBuild: true,
      shouldCheckToolkits: true,
      shouldCloseReleasedIssues: true,
      shouldDryRun: false,
      shouldEditChangelog: true,
      shouldRelease: true,
      shouldResume: false,
      shouldRunChecks: true,
      shouldSyncGitHubDescription: true,
      shouldVerifyCommit: true
    });
  });

  it('should map each flag onto its option', () => {
    expect(toUpdateVersionOptions({
      'changelog-file': 'notes.md',
      'dry-run': true,
      'no-build': true,
      'no-changelog-editing': true,
      'no-checks': true,
      'no-commit-verification': true,
      'no-github-description': true,
      'no-issue-closing': true,
      'no-release': true,
      'no-toolkit-check': true,
      'resume': true
    })).toEqual({
      changelogFilePath: 'notes.md',
      shouldBuild: false,
      shouldCheckToolkits: false,
      shouldCloseReleasedIssues: false,
      shouldDryRun: true,
      shouldEditChangelog: false,
      shouldRelease: false,
      shouldResume: true,
      shouldRunChecks: false,
      shouldSyncGitHubDescription: false,
      shouldVerifyCommit: false
    });
  });
});

describe('isPreRelease', () => {
  it('should be true for a version with a pre-release part', () => {
    expect(isPreRelease('1.2.4-beta.0')).toBe(true);
  });

  it('should be false for a stable version', () => {
    expect(isPreRelease('1.2.4')).toBe(false);
  });
});

describe('updateVersion', () => {
  let isOriginallyTty: boolean | undefined;

  beforeEach(() => {
    isOriginallyTty = process.stdin.isTTY;
  });

  afterEach(() => {
    setIsTty(isOriginallyTty);
  });

  function setupFullMocks(): void {
    // The interactive changelog review is on by default, and the preflight refuses it without a terminal.
    setIsTty(true);
    mockReadPackageJson.mockResolvedValue({ name: 'my-package', version: '1.0.0' });
    mockExistsSync.mockReturnValue(false);
    mockReadFile.mockResolvedValue('# CHANGELOG\n\n');
    mockCreateInterface.mockReturnValue({
      question: vi.fn().mockResolvedValue(undefined)
    });
    mockExecFromRoot.mockImplementation(withReleaseCommitLanding((command: string | string[]) => {
      const commandString = Array.isArray(command) ? command.join(' ') : command;
      if (commandString.startsWith('git tag')) {
        return Promise.resolve('1.0.1');
      }
      if (commandString.startsWith('gh repo view')) {
        return Promise.resolve('https://github.com/user/repo');
      }
      return Promise.resolve(commandString.includes('npm pack') ? JSON.stringify([{ filename: 'pkg-1.0.1.tgz' }], null, 2) : '');
    }));
  }

  it('should throw when no version update type provided and no env vars', async () => {
    await expect(updateVersion()).rejects.toThrow('No version update type provided');
  });

  it('should throw for invalid version update type', async () => {
    await expect(updateVersion('invalid')).rejects.toThrow('Invalid version update type');
  });

  it('should run the full pipeline', async () => {
    setupFullMocks();
    await updateVersion('patch');
    expect(mockNpmRunOptional).toHaveBeenCalledWith('check:dependencies', expect.anything());
    expect(mockNpmRunOptional).toHaveBeenCalledWith('format:check', {});
    expect(mockNpmRunOptional).toHaveBeenCalledWith('spellcheck', {});
    expect(mockNpmRunOptional).toHaveBeenCalledWith('lint:md', {});
    expect(mockNpmRun).toHaveBeenCalledWith('build', {});
    expect(mockNpmRunOptional).toHaveBeenCalledWith('lint', {});
    expect(mockNpmRunOptional).toHaveBeenCalledWith('find-overexposed', {});
    expect(mockNpmRunOptional).toHaveBeenCalledWith('test:coverage', {});
    expect(mockEditPackageJson).toHaveBeenCalled();
  });

  it('should call prepareGitHubRelease callback when provided', async () => {
    setupFullMocks();
    const prepareRelease = vi.fn().mockResolvedValue(undefined);
    await updateVersion('patch', { prepareGitHubRelease: prepareRelease });
    expect(prepareRelease).toHaveBeenCalledWith('1.0.1');
  });

  describe('the GitHub repository description', () => {
    it('should be set from package.json once the release is published', async () => {
      setupFullMocks();
      await updateVersion('patch');
      expect(mockSyncPackageJsonGitHubDescription).toHaveBeenCalledTimes(1);
      expect(mockCloseReleasedIssues.mock.invocationCallOrder[0]).toBeLessThan(mockSyncPackageJsonGitHubDescription.mock.invocationCallOrder[0] ?? 0);
    });

    it('should not be set with --no-github-description', async () => {
      setupFullMocks();
      await updateVersion('patch', { shouldSyncGitHubDescription: false });
      expect(mockSyncPackageJsonGitHubDescription).not.toHaveBeenCalled();
    });

    it('should not be set with --no-release', async () => {
      setupFullMocks();
      await updateVersion('patch', { shouldRelease: false });
      expect(mockSyncPackageJsonGitHubDescription).not.toHaveBeenCalled();
    });

    it('should not be set when the release stops before publishing', async () => {
      setupFullMocks();
      mockAssertBranchNotBehindOrigin.mockRejectedValue(new Error('Refusing to push 1.0.1'));
      await expect(updateVersion('patch')).rejects.toThrow('Refusing to push 1.0.1');
      expect(mockSyncPackageJsonGitHubDescription).not.toHaveBeenCalled();
    });
  });

  describe('the release preflight', () => {
    it('should run before the gate and check the remote for a release that pushes', async () => {
      setupFullMocks();
      await updateVersion('patch');
      expect(mockAssertReleasePreflight).toHaveBeenCalledWith({ newVersion: '1.0.1', shouldCheckRemote: true, shouldCheckToolkits: undefined });
      expect(mockAssertReleasePreflight.mock.invocationCallOrder[0]).toBeLessThan(mockNpmRun.mock.invocationCallOrder[0] ?? 0);
    });

    it('should check only the local tag with --no-release', async () => {
      setupFullMocks();
      await updateVersion('patch', { shouldRelease: false });
      expect(mockAssertReleasePreflight).toHaveBeenCalledWith({ newVersion: '1.0.1', shouldCheckRemote: false, shouldCheckToolkits: undefined });
      expect(mockAssertBranchNotBehindOrigin).not.toHaveBeenCalled();
    });

    it('should pass --no-toolkit-check on to the preflight', async () => {
      setupFullMocks();
      await updateVersion('patch', { shouldCheckToolkits: false });
      expect(mockAssertReleasePreflight).toHaveBeenCalledWith({ newVersion: '1.0.1', shouldCheckRemote: true, shouldCheckToolkits: false });
    });

    it('should stop before the gate when the preflight refuses, even with --no-checks', async () => {
      setupFullMocks();
      mockAssertReleasePreflight.mockRejectedValue(new Error('Refusing to release 1.0.1'));
      await expect(updateVersion('patch', { shouldRunChecks: false })).rejects.toThrow('Refusing to release 1.0.1');
      expect(mockNpmRun).not.toHaveBeenCalled();
      expect(mockEditPackageJson).not.toHaveBeenCalled();
    });

    it('should re-check origin before the push and push nothing when it moved', async () => {
      setupFullMocks();
      mockAssertBranchNotBehindOrigin.mockRejectedValue(new Error('Refusing to push 1.0.1'));
      await expect(updateVersion('patch')).rejects.toThrow('Refusing to push 1.0.1');
      expect(mockAssertBranchNotBehindOrigin).toHaveBeenCalledWith({ branch: 'main', newVersion: '1.0.1', startSha: START_SHA });
      const commands = mockExecFromRoot.mock.calls.map(([command]) => (Array.isArray(command) ? command.join(' ') : String(command)));
      expect(commands.some((command) => command.startsWith('git push'))).toBe(false);
    });
  });

  describe('publication before branch push', () => {
    interface SetupPublicationMocksOptions {
      readonly failure?: string;
      readonly metadata?: object;
    }

    function getPublicationStep(text: string): null | string {
      if (text.startsWith('git push origin refs/tags/')) {
        return 'tag';
      }
      if (text.startsWith('git push')) {
        return 'branch';
      }
      if (text.startsWith('gh release create')) {
        return 'publish';
      }
      return text.startsWith('gh release view') ? 'verify' : null;
    }

    function setupPublicationMocks(options: SetupPublicationMocksOptions = {}): string[] {
      setupFullMocks();
      const steps: string[] = [];
      const original = mockExecFromRoot.getMockImplementation() as ExecImplementation;
      mockExistsSync.mockImplementation((path) => path.endsWith('/main.js'));
      mockExecFromRoot.mockImplementation(implementation);
      return steps;

      async function implementation(command: string | string[]): Promise<unknown> {
        const text = Array.isArray(command) ? command.join(' ') : command;
        if (text.startsWith('git rev-parse refs/tags/')) {
          return RELEASE_SHA;
        }
        const step = getPublicationStep(text);
        if (step) {
          steps.push(step);
          if (options.failure === step) {
            throw new Error(`failed ${step}`);
          }
        }
        return step === 'verify'
          ? JSON.stringify(
            options.metadata ?? {
              assets: [{ name: 'main.js', state: 'uploaded' }],
              isDraft: false,
              isPrerelease: false,
              tagName: '1.0.1'
            }
          )
          : original(command);
      }
    }

    it('should push no tag and publish nothing when origin moved during the release', async () => {
      const steps = setupPublicationMocks();
      mockAssertBranchNotBehindOrigin.mockRejectedValue(new Error('Refusing to push 1.0.1'));
      await expect(updateVersion('patch', { getReleaseAssetPaths: () => Promise.resolve(['dist/main.js']), shouldPublishBeforePush: true })).rejects.toThrow(
        'Refusing to push 1.0.1'
      );
      expect(steps).toEqual([]);
    });

    it('should prepare, publish and verify the exact version tag before advancing the branch', async () => {
      const steps = setupPublicationMocks();
      let stableManifestVersion = '1.0.0';
      await updateVersion('patch', {
        getReleaseAssetPaths: () => {
          steps.push('assets');
          return Promise.resolve(['dist/main.js']);
        },
        prepareGitHubRelease: (version) => {
          steps.push('prepare');
          expect(stableManifestVersion).toBe(version);
          return noopAsync();
        },
        shouldPublishBeforePush: true,
        updateVersionInExtraFiles: (version) => {
          stableManifestVersion = version;
          return noopAsync();
        }
      });
      expect(steps).toEqual(['prepare', 'assets', 'tag', 'publish', 'verify', 'branch']);
      expect(mockExecFromRoot).toHaveBeenCalledWith(['git', 'push', 'origin', 'refs/tags/1.0.1:refs/tags/1.0.1'], { isQuiet: true });
      expect(mockExecFromRoot).toHaveBeenCalledWith(['git', 'push', 'origin', `${RELEASE_SHA}:refs/heads/main`], { isQuiet: true });
      expect(mockExecFromRoot).not.toHaveBeenCalledWith(['git', 'push'], expect.anything());
      expect(mockExecFromRoot).not.toHaveBeenCalledWith(expect.arrayContaining(['git', 'push', '--force']), expect.anything());
      expect(mockCloseReleasedIssues.mock.invocationCallOrder[0]).toBeGreaterThan(
        mockExecFromRoot.mock.invocationCallOrder[mockExecFromRoot.mock.calls.findIndex(([command]) => Array.isArray(command) && command.includes(`${RELEASE_SHA}:refs/heads/main`))] ?? 0
      );
    });

    it('should leave all remote refs untouched when preparation fails', async () => {
      const steps = setupPublicationMocks();
      await expect(updateVersion('patch', {
        prepareGitHubRelease: () => Promise.reject(new Error('preparation failed')),
        shouldPublishBeforePush: true
      })).rejects.toThrow('preparation failed');
      expect(steps).toEqual([]);
      expect(mockCloseReleasedIssues).not.toHaveBeenCalled();
    });

    it('should refuse missing assets before pushing the tag', async () => {
      const steps = setupPublicationMocks();
      await expect(updateVersion('patch', {
        getReleaseAssetPaths: () => Promise.resolve(['dist/missing.js']),
        shouldPublishBeforePush: true
      })).rejects.toThrow('missing.js');
      expect(steps).toEqual([]);
    });

    it.each(['tag', 'publish', 'verify'])('should leave the remote branch unchanged when %s fails', async (failure) => {
      const steps = setupPublicationMocks({ failure });
      await expect(updateVersion('patch', {
        getReleaseAssetPaths: () => Promise.resolve(['dist/main.js']),
        shouldPublishBeforePush: true
      })).rejects.toThrow(`failed ${failure}`);
      expect(steps).not.toContain('branch');
      expect(mockCloseReleasedIssues).not.toHaveBeenCalled();
    });

    it.each([
      { assets: [{ name: 'main.js', state: 'uploaded' }], isDraft: true, isPrerelease: false, tagName: '1.0.1' },
      { assets: [], isDraft: false, isPrerelease: false, tagName: '1.0.1' },
      { assets: [{ name: 'main.js', state: 'new' }], isDraft: false, isPrerelease: false, tagName: '1.0.1' },
      { assets: [{ name: 'main.js', state: 'uploaded' }], isDraft: false, isPrerelease: false, tagName: '1.0.0' },
      { assets: [{ name: 'main.js', state: 'uploaded' }], isDraft: false, isPrerelease: true, tagName: '1.0.1' }
    ])('should not advance the branch for an incomplete or mismatched release: %j', async (metadata) => {
      const steps = setupPublicationMocks({ metadata });
      await expect(updateVersion('patch', {
        getReleaseAssetPaths: () => Promise.resolve(['dist/main.js']),
        shouldPublishBeforePush: true
      })).rejects.toThrow('verify');
      expect(steps).not.toContain('branch');
      expect(mockCloseReleasedIssues).not.toHaveBeenCalled();
    });

    it('should retain prerelease metadata in the publication-first mode', async () => {
      const steps = setupPublicationMocks({
        metadata: {
          assets: [{ name: 'main.js', state: 'uploaded' }],
          isDraft: false,
          isPrerelease: true,
          tagName: '1.0.1-beta.0'
        }
      });
      await updateVersion('prepatch', {
        getReleaseAssetPaths: () => Promise.resolve(['dist/main.js']),
        shouldCloseReleasedIssues: false,
        shouldPublishBeforePush: true
      });
      expect(steps).toEqual(['tag', 'publish', 'verify', 'branch']);
      expect(mockExecFromRoot).toHaveBeenCalledWith(expect.arrayContaining(['--prerelease']), expect.anything());
      expect(mockCloseReleasedIssues).not.toHaveBeenCalled();
    });

    it('should keep publication-first releases local when shouldRelease is false', async () => {
      const steps = setupPublicationMocks();
      const prepare = vi.fn(noopAsync);
      await updateVersion('patch', { prepareGitHubRelease: prepare, shouldPublishBeforePush: true, shouldRelease: false });
      expect(steps).toEqual([]);
      expect(prepare).not.toHaveBeenCalled();
    });

    it('should refuse to push the branch when preparation switches HEAD', async () => {
      const steps = setupPublicationMocks();
      await expect(updateVersion('patch', {
        getReleaseAssetPaths: () => Promise.resolve(['dist/main.js']),
        prepareGitHubRelease: () => {
          const original = mockExecFromRoot.getMockImplementation() as ExecImplementation;
          mockExecFromRoot.mockImplementation((command: string | string[]) => Array.isArray(command) && command.join(' ') === 'git branch --show-current' ? Promise.resolve('other') : original(command));
          return noopAsync();
        },
        shouldPublishBeforePush: true
      })).rejects.toThrow('Refusing to continue before pushing');
      expect(steps).toEqual([]);
    });

    it('should refuse a tag changed by preparation', async () => {
      const steps = setupPublicationMocks();
      const original = mockExecFromRoot.getMockImplementation() as ExecImplementation;
      mockExecFromRoot.mockImplementation((command: string | string[]) => Array.isArray(command) && command[1] === 'rev-parse' && command[2]?.startsWith('refs/tags/') ? Promise.resolve(SIDE_BRANCH_SHA) : original(command));
      await expect(updateVersion('patch', {
        getReleaseAssetPaths: () => Promise.resolve(['dist/main.js']),
        shouldPublishBeforePush: true
      })).rejects.toThrow('tag no longer names');
      expect(steps).toEqual([]);
    });

    it('should refuse to advance the branch if HEAD moves during publication', async () => {
      const steps = setupPublicationMocks();
      const original = mockExecFromRoot.getMockImplementation() as ExecImplementation;
      let hasPublished = false;
      mockExecFromRoot.mockImplementation(implementation);
      await expect(updateVersion('patch', {
        getReleaseAssetPaths: () => Promise.resolve(['dist/main.js']),
        shouldPublishBeforePush: true
      })).rejects.toThrow('Refusing to continue before pushing');
      expect(steps).toEqual(['tag', 'publish', 'verify']);
      expect(mockCloseReleasedIssues).not.toHaveBeenCalled();

      async function implementation(command: string | string[]): Promise<unknown> {
        const text = Array.isArray(command) ? command.join(' ') : command;
        if (hasPublished && text === 'git log -1 --format=%H%n%P%n%s') {
          return `${SIDE_BRANCH_SHA}\n${RELEASE_SHA}\nfeat: another change`;
        }
        const result = await original(command);
        hasPublished ||= text.startsWith('gh release create');
        return result;
      }
    });

    it('should support a release with no assets', async () => {
      const steps = setupPublicationMocks();
      await updateVersion('patch', { getReleaseAssetPaths: () => Promise.resolve([]), shouldPublishBeforePush: true });
      expect(steps).toEqual(['tag', 'publish', 'verify', 'branch']);
    });
  });

  it('should close the released issues by default', async () => {
    setupFullMocks();
    await updateVersion('patch');
    expect(mockCloseReleasedIssues).toHaveBeenCalledWith({ newVersion: '1.0.1' });
  });

  it('should not close the released issues when shouldCloseReleasedIssues is false', async () => {
    setupFullMocks();
    await updateVersion('patch', { shouldCloseReleasedIssues: false });
    expect(mockCloseReleasedIssues).not.toHaveBeenCalled();
  });

  it('should skip the verification checks but still build when shouldRunChecks is false', async () => {
    setupFullMocks();
    await updateVersion('patch', { shouldRunChecks: false });
    expect(mockNpmRun).toHaveBeenCalledWith('build', {});
    expect(mockNpmRun).not.toHaveBeenCalledWith('lint');
    expect(mockNpmRunOptional).not.toHaveBeenCalled();
    expect(mockExecFromRoot).not.toHaveBeenCalledWith('git status --porcelain --untracked-files=all', expect.any(Object));
    expect(mockEditPackageJson).toHaveBeenCalled();
  });

  it('should skip the build but still run the verification checks when shouldBuild is false', async () => {
    setupFullMocks();
    await updateVersion('patch', { shouldBuild: false });
    expect(mockNpmRun).not.toHaveBeenCalledWith('build', expect.anything());
    expect(mockNpmRunOptional).toHaveBeenCalledWith('lint', {});
    expect(mockNpmRunOptional).toHaveBeenCalledWith('find-overexposed', {});
    expect(mockEditPackageJson).toHaveBeenCalled();
  });

  it('should stop before push and release when shouldRelease is false', async () => {
    setupFullMocks();
    const prepareRelease = vi.fn().mockResolvedValue(undefined);
    await updateVersion('patch', {
      prepareGitHubRelease: prepareRelease,
      shouldRelease: false
    });
    expect(mockExecFromRoot).toHaveBeenCalledWith(expect.stringContaining('git tag'), expect.any(Object));
    expect(mockExecFromRoot.mock.calls.some(([command]: unknown[]) => Array.isArray(command) && command[0] === 'git' && command[1] === 'push')).toBe(false);
    expect(prepareRelease).not.toHaveBeenCalled();
  });

  it('should tag the verified release commit', async () => {
    setupFullMocks();
    await updateVersion('patch');
    expect(mockExecFromRoot).toHaveBeenCalledWith(`git tag -a 1.0.1 -m 1.0.1 --force ${RELEASE_SHA}`, { isQuiet: true });
  });

  describe('a stop after the tag', () => {
    it('should rethrow a failed push with what is on origin and the command that resumes', async () => {
      setupFullMocks();
      const fullImplementation = mockExecFromRoot.getMockImplementation() as ExecImplementation;
      mockExecFromRoot.mockImplementation((command: string | string[]) =>
        Array.isArray(command) && command.join(' ').startsWith('git push --force origin refs/tags/')
          ? Promise.reject(new Error('push refused'))
          : fullImplementation(command)
      );
      const error = await updateVersion('patch').catch((error_: unknown) => error_);
      expect(error).toBeInstanceOf(Error);
      const { message } = error as Error;
      expect(message).toContain('push refused\n\nThe release of 1.0.1 stopped while pushing the tag 1.0.1.');
      expect(message).toContain('- The release commit is on origin\'s main.');
      expect(message).toContain('- The tag 1.0.1 was not pushed.');
      expect(message).toContain('- The GitHub release 1.0.1 is not published.');
      expect(message).toContain('npm run release \'--\' 1.0.1 --resume');
      expect(mockCloseReleasedIssues).not.toHaveBeenCalled();
    });

    it('should keep a non-Error failure readable', async () => {
      setupFullMocks();
      await expect(updateVersion('patch', {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- A hook may reject with anything; the report must stay readable.
        prepareGitHubRelease: () => Promise.reject('gh is down')
      })).rejects.toThrow(/^gh is down\n\nThe release of 1\.0\.1 stopped while publishing the GitHub release 1\.0\.1\./);
    });

    it('should print the stop report on Ctrl+C, naming the step in flight', async () => {
      setupFullMocks();
      const write = vi.fn<(text: string) => void>();
      await updateVersion('patch', {
        prepareGitHubRelease: async () => {
          const pushGuardParams = mockGuardReleaseInterrupt.mock.calls[1]?.[0];
          await pushGuardParams?.onInterrupt(write);
        }
      });
      expect(write).toHaveBeenCalledOnce();
      const report = write.mock.calls[0]?.[0] ?? '';
      expect(report).toContain('The release of 1.0.1 was interrupted while publishing the GitHub release 1.0.1.');
      expect(report).toContain('- The tag 1.0.1 is on origin.');
      expect(report).toContain('- Publishing the GitHub release 1.0.1 was in flight: `gh release view 1.0.1` shows whether it exists.');
      expect(report).toContain('- The issues the release carries are not closed yet.');
    });

    it('should stop every guard it starts', async () => {
      setupFullMocks();
      const stops: ReturnType<typeof vi.fn>[] = [];
      mockGuardReleaseInterrupt.mockImplementation(() => {
        const stop = vi.fn();
        stops.push(stop);
        return { stop };
      });
      await updateVersion('patch');
      expect(stops).toHaveLength(2);
      for (const stop of stops) {
        expect(stop).toHaveBeenCalledOnce();
      }
    });

    it('should start no publishing guard when the release stays local', async () => {
      setupFullMocks();
      await updateVersion('patch', { shouldRelease: false });
      expect(mockGuardReleaseInterrupt).toHaveBeenCalledOnce();
    });
  });

  describe('Ctrl+C before the release commit', () => {
    it.each([
      { expected: 'restored 2 file(s) the release had edited (CHANGELOG.md, package.json). ', restored: ['CHANGELOG.md', 'package.json'] },
      { expected: 'restored 0 file(s) the release had edited. ', restored: [] }
    ])('should put the edited files back and say so: $restored', async ({ expected, restored }) => {
      setupFullMocks();
      const before = { changedPaths: ['notes.txt'], untrackedPaths: [] };
      mockReadWorkingTreeChanges.mockResolvedValue(before);
      mockRestoreWorkingTreeChanges.mockResolvedValue(restored);
      await updateVersion('patch');
      const editGuardParams = mockGuardReleaseInterrupt.mock.calls[0]?.[0];
      const write = vi.fn<(text: string) => void>();
      await editGuardParams?.onInterrupt(write);
      expect(mockRestoreWorkingTreeChanges).toHaveBeenCalledWith(before);
      expect(write).toHaveBeenCalledWith(`Interrupted before the release commit: ${expected}Nothing was committed or pushed; run the release again.`);
    });

    it('should read the tree after the changelog review and before the first edit', async () => {
      setupFullMocks();
      await updateVersion('patch');
      expect(mockReadWorkingTreeChanges.mock.invocationCallOrder[0]).toBeLessThan(mockEditPackageJson.mock.invocationCallOrder[0] ?? 0);
    });

    it('should stop the guard when the commit fails', async () => {
      setupFullMocks();
      setIsTty(false);
      const stop = vi.fn();
      mockGuardReleaseInterrupt.mockImplementation(() => ({ stop }));
      const fullImplementation = mockExecFromRoot.getMockImplementation() as ExecImplementation;
      mockExecFromRoot.mockImplementation((command: string | string[]) => Array.isArray(command) && command[1] === 'commit' ? Promise.reject(new Error('hook failed')) : fullImplementation(command));
      await expect(updateVersion('patch', { changelogFilePath: 'notes.md' })).rejects.toThrow('hook failed');
      expect(stop).toHaveBeenCalledOnce();
    });
  });

  describe('--dry-run', () => {
    function commandsRun(): string[] {
      return mockExecFromRoot.mock.calls.map(([command]) => (Array.isArray(command) ? command.join(' ') : String(command)));
    }

    function captureStdout(): string[] {
      const chunks: string[] = [];
      vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
        chunks.push(String(chunk));
        return true;
      });
      return chunks;
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('should edit the files, print their diff, restore them, and reach neither git nor GitHub', async () => {
      setupFullMocks();
      const chunks = captureStdout();
      const before = { changedPaths: [], untrackedPaths: ['notes.txt'] };
      mockReadWorkingTreeChanges.mockResolvedValue(before);
      mockRenderWorkingTreeDiff.mockResolvedValue('diff --git a/package.json b/package.json');
      const prepareRelease = vi.fn().mockResolvedValue(undefined);
      await updateVersion('patch', { prepareGitHubRelease: prepareRelease, shouldDryRun: true });
      expect(mockNpmRun).toHaveBeenCalledWith('build', {});
      expect(mockEditPackageJson).toHaveBeenCalled();
      expect(mockRenderWorkingTreeDiff).toHaveBeenCalledWith(before);
      expect(mockRestoreWorkingTreeChanges).toHaveBeenCalledWith(before);
      expect(mockRenderWorkingTreeDiff.mock.invocationCallOrder[0]).toBeLessThan(mockRestoreWorkingTreeChanges.mock.invocationCallOrder[0] ?? 0);
      expect(prepareRelease).not.toHaveBeenCalled();
      expect(mockSyncPackageJsonGitHubDescription).not.toHaveBeenCalled();
      const commands = commandsRun();
      expect(commands.some((command) => /^git (?:add|commit|tag|push)\b/.test(command))).toBe(false);
      expect(commands.some((command) => command.startsWith('gh release'))).toBe(false);
      expect(chunks.join('')).toBe(
        '\ndiff --git a/package.json b/package.json\n'
          + 'Dry run of 1.0.1: nothing was committed, and the edited files are restored. '
          + 'Without --dry-run the release commits \'chore: release 1.0.1\', tags 1.0.1, pushes main and the tag, and publishes the GitHub release.\n'
      );
    });

    it('should name only the local steps with --no-release', async () => {
      setupFullMocks();
      const chunks = captureStdout();
      await updateVersion('patch', { shouldDryRun: true, shouldRelease: false });
      expect(mockAssertReleasePreflight).toHaveBeenCalledWith({ newVersion: '1.0.1', shouldCheckRemote: false, shouldCheckToolkits: undefined });
      expect(chunks.at(-1)).toBe('Dry run of 1.0.1: nothing was committed, and the edited files are restored. Without --dry-run the release commits \'chore: release 1.0.1\', tags 1.0.1.\n');
    });

    it('should still check the remote for a release that pushes', async () => {
      setupFullMocks();
      captureStdout();
      await updateVersion('patch', { shouldDryRun: true });
      expect(mockAssertReleasePreflight).toHaveBeenCalledWith({ newVersion: '1.0.1', shouldCheckRemote: true, shouldCheckToolkits: undefined });
    });

    it('should restore the edited files when an edit fails', async () => {
      setupFullMocks();
      captureStdout();
      mockEditPackageLockJson.mockRejectedValue(new Error('lockfile is broken'));
      await expect(updateVersion('patch', { shouldDryRun: true })).rejects.toThrow('lockfile is broken');
      expect(mockRestoreWorkingTreeChanges).toHaveBeenCalledOnce();
      expect(mockRenderWorkingTreeDiff).not.toHaveBeenCalled();
    });

    it('should refuse to be combined with --resume', async () => {
      await expect(updateVersion('1.0.1', { shouldDryRun: true, shouldResume: true })).rejects.toThrow('--dry-run cannot be combined with --resume');
      expect(mockExecFromRoot).not.toHaveBeenCalled();
    });
  });

  describe('--resume', () => {
    const RESUME_CHANGELOG = '# CHANGELOG\n\n## 1.0.1\n\n- fix: repair the thing\n';

    interface ResumeRepo {
      readonly branch?: string;
      readonly headSha?: string;
      readonly releaseViewError?: string;
      readonly tagSha?: string;
    }

    function setupResumeMocks(repo: ResumeRepo = {}): string[] {
      const commands: string[] = [];
      mockReadPackageJson.mockResolvedValue({ name: 'my-package', version: '1.0.1' });
      mockReadFile.mockResolvedValue(RESUME_CHANGELOG);
      mockExecFromRoot.mockImplementation((command: string | string[], options?: GenericObject) => {
        const text = Array.isArray(command) ? command.join(' ') : command;
        commands.push(text);
        if (text.startsWith('git rev-parse --verify --quiet refs/tags/')) {
          return Promise.resolve(repo.tagSha ?? RELEASE_SHA);
        }
        if (text === 'git rev-parse HEAD') {
          return Promise.resolve(repo.headSha ?? RELEASE_SHA);
        }
        if (text === 'git branch --show-current') {
          return Promise.resolve(repo.branch ?? 'main');
        }
        if (text.startsWith('git merge-base --is-ancestor')) {
          return Promise.resolve(options?.['shouldIncludeDetails'] ? { exitCode: 1 } : '');
        }
        if (text.startsWith('gh release view')) {
          return Promise.reject(new Error(repo.releaseViewError ?? 'release not found'));
        }
        if (text.startsWith('gh repo view')) {
          return Promise.resolve('https://github.com/user/repo');
        }
        if (text.startsWith('git tag --sort')) {
          return Promise.resolve('1.0.1\n1.0.0');
        }
        return Promise.resolve('');
      });
      return commands;
    }

    it('should push the branch and the tag, publish the release and close its issues', async () => {
      const commands = setupResumeMocks();
      await updateVersion('1.0.1', { getReleaseAssetPaths: () => Promise.resolve([]), shouldResume: true });
      expect(commands).toContain(`git push origin ${RELEASE_SHA}:refs/heads/main`);
      expect(commands).toContain('git push origin refs/tags/1.0.1:refs/tags/1.0.1');
      expect(commands.some((command) => command.startsWith('gh release create 1.0.1'))).toBe(true);
      expect(mockCloseReleasedIssues).toHaveBeenCalledWith({ newVersion: '1.0.1' });
      expect(mockSyncPackageJsonGitHubDescription).toHaveBeenCalledTimes(1);
      expect(mockNpmRun).not.toHaveBeenCalled();
      expect(mockEditPackageJson).not.toHaveBeenCalled();
    });

    it('should publish before the branch, and verify the release, with shouldPublishBeforePush', async () => {
      const commands = setupResumeMocks();
      const prepare = vi.fn(noopAsync);
      await expect(updateVersion('1.0.1', {
        getReleaseAssetPaths: () => Promise.resolve([]),
        prepareGitHubRelease: prepare,
        shouldPublishBeforePush: true,
        shouldResume: true
      })).rejects.toThrow('The release of 1.0.1 stopped while publishing the GitHub release 1.0.1.');
      expect(prepare).toHaveBeenCalledWith('1.0.1');
      expect(commands).toContain('git push origin refs/tags/1.0.1:refs/tags/1.0.1');
      expect(commands).not.toContain(`git push origin ${RELEASE_SHA}:refs/heads/main`);
      expect(commands.some((command) => command.startsWith('gh release create 1.0.1') && command.includes('--verify-tag'))).toBe(true);
    });

    it('should resume the version package.json names when none is given', async () => {
      const commands = setupResumeMocks();
      await updateVersion(undefined, {
        getReleaseAssetPaths: () => Promise.resolve([]),
        shouldCloseReleasedIssues: false,
        shouldResume: true,
        shouldSyncGitHubDescription: false
      });
      expect(commands).toContain('git push origin refs/tags/1.0.1:refs/tags/1.0.1');
      expect(mockCloseReleasedIssues).not.toHaveBeenCalled();
      expect(mockSyncPackageJsonGitHubDescription).not.toHaveBeenCalled();
    });

    it('should resume an empty version when package.json has none, and refuse it', async () => {
      setupResumeMocks();
      mockReadPackageJson.mockResolvedValue({});
      await expect(updateVersion(undefined, { shouldResume: true })).rejects.toThrow('not \'\'.');
    });

    it('should refuse a bump type instead of a version', async () => {
      const commands = setupResumeMocks();
      await expect(updateVersion('patch', { shouldResume: true })).rejects.toThrow(
        '--resume continues the release of one version, so it takes that version (x.y.z[-suffix]), not \'patch\'.'
      );
      expect(commands).toEqual([]);
    });

    it('should refuse without a stop report when the release cannot be resumed from here', async () => {
      setupResumeMocks({ tagSha: '' });
      const error = await updateVersion('1.0.1', { shouldResume: true }).catch((error_: unknown) => error_);
      expect((error as Error).message).toContain('there is no local tag 1.0.1');
      expect((error as Error).message).not.toContain('--resume');
    });
  });

  it('should refuse to tag, push or publish when the release commit did not land on the release branch', async () => {
    setupFullMocks();
    const fullImplementation = mockExecFromRoot.getMockImplementation() as ExecImplementation;
    let isSwitched = false;
    mockExecFromRoot.mockImplementation((command: string | string[]) => {
      const commandString = Array.isArray(command) ? command.join(' ') : command;
      // Another process checks out its own branch after the release read where it started.
      if (commandString === 'git branch --show-current' && isSwitched) {
        return Promise.resolve('feature/other-work');
      }
      if (commandString === 'git rev-parse HEAD') {
        isSwitched = true;
      }
      return fullImplementation(command);
    });

    await expect(updateVersion('patch')).rejects.toThrow('Refusing to continue before tagging');
    const commands = mockExecFromRoot.mock.calls.map(([command]: unknown[]) => Array.isArray(command) ? command.join(' ') : String(command));
    expect(commands.some((command) => command.startsWith('git tag -a'))).toBe(false);
    expect(commands.some((command) => command.startsWith('git push'))).toBe(false);
    expect(commands.some((command) => command.startsWith('gh release'))).toBe(false);
  });

  it('should refuse to push when HEAD moves after the tag', async () => {
    setupFullMocks();
    const fullImplementation = mockExecFromRoot.getMockImplementation() as ExecImplementation;
    let isTagged = false;
    mockExecFromRoot.mockImplementation((command: string | string[]) => {
      const commandString = Array.isArray(command) ? command.join(' ') : command;
      if (commandString.startsWith('git tag -a')) {
        isTagged = true;
      }
      return commandString === 'git log -1 --format=%H%n%P%n%s' && isTagged ? Promise.resolve(`${START_SHA}\n${SIDE_BRANCH_SHA}\nfeat: the last change`) : fullImplementation(command);
    });

    await expect(updateVersion('patch')).rejects.toThrow('Refusing to continue before pushing');
    expect(mockExecFromRoot.mock.calls.some(([command]: unknown[]) => Array.isArray(command) && command[0] === 'git' && command[1] === 'push')).toBe(false);
  });

  it('should add --no-verify to the release commit when shouldVerifyCommit is false', async () => {
    setupFullMocks();
    await updateVersion('patch', { shouldVerifyCommit: false });
    expect(mockExecFromRoot).toHaveBeenCalledWith(
      ['git', 'commit', '-m', 'chore: release 1.0.1', '--allow-empty', '--no-verify'],
      { isQuiet: true }
    );
  });

  describe('the credits of the contributors', () => {
    function setupCreditMocks(readHead: () => string = () => START_SHA): () => string[] {
      setupFullMocks();
      stubPassThroughReview();
      const fullImplementation = mockExecFromRoot.getMockImplementation() as ExecImplementation;
      const events: string[] = [];
      mockNpmRunOptional.mockImplementation(() => {
        events.push('gate');
        return noopAsync();
      });
      mockExecFromRoot.mockImplementation((command: string | string[]) => {
        const commandString = Array.isArray(command) ? command.join(' ') : command;
        if (commandString.startsWith('gh pr list')) {
          events.push('credits');
          return Promise.resolve('[]');
        }
        switch (commandString) {
          case 'git config --get remote.origin.url': {
            return Promise.resolve('https://github.com/owner/repo.git');
          }
          case 'git log --format=%H %P HEAD': {
            return Promise.resolve(START_SHA);
          }
          case 'git log HEAD --format=%B --first-parent -z': {
            return Promise.resolve('fix: a bug\n\0');
          }
          case 'git rev-parse HEAD': {
            return Promise.resolve(readHead());
          }
          default: {
            return fullImplementation(command);
          }
        }
      });
      return () => events.filter((eventName, index) => eventName !== events[index - 1]);
    }

    it.each([true, false])('should be read once, before the checks, with shouldEditChangelog: %s', async (shouldEditChangelog) => {
      const getEvents = setupCreditMocks();
      await updateVersion('patch', { shouldEditChangelog });
      expect(getEvents()).toEqual(['credits', 'gate']);
      expect(mockExecFromRoot.mock.calls.filter(([command]: unknown[]) => Array.isArray(command) && command[1] === 'pr')).toHaveLength(1);
    });

    it('should be read again when HEAD moved during the checks', async () => {
      let headReadCount = 0;
      const getEvents = setupCreditMocks(() => {
        headReadCount++;
        return headReadCount === 1 ? SIDE_BRANCH_SHA : START_SHA;
      });
      await updateVersion('patch');
      expect(getEvents()).toEqual(['credits', 'gate', 'credits']);
    });
  });

  it('should skip the interactive changelog review when shouldEditChangelog is false', async () => {
    setupFullMocks();
    await updateVersion('patch', { shouldEditChangelog: false });
    expect(mockExecFromRoot).not.toHaveBeenCalledWith('code --version', expect.any(Object));
  });

  it('should use npm env vars when no version type provided', async () => {
    vi.stubEnv('npm_old_version', '1.0.0');
    vi.stubEnv('npm_new_version', '1.0.1');
    try {
      setupFullMocks();
      await updateVersion(undefined);
      expect(mockEditPackageJson).toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('should call updateVersionInExtraFiles with the new version right after updating the package files', async () => {
    setupFullMocks();
    const steps: string[] = [];
    mockEditPackageJson.mockImplementation(() => {
      steps.push('bump');
      return noopAsync();
    });
    mockWriteFile.mockImplementation((path: string) => {
      if (path !== SCRATCH_CHANGELOG_PATH) {
        steps.push('write-changelog');
      }
      return noopAsync();
    });
    const updateVersionInExtraFiles = vi.fn((newVersion: string) => {
      steps.push(`extra-files ${newVersion}`);
      return noopAsync();
    });
    await updateVersion('patch', { updateVersionInExtraFiles });
    expect(updateVersionInExtraFiles).toHaveBeenCalledWith('1.0.1');
    expect(steps).toEqual(['bump', 'extra-files 1.0.1', 'write-changelog']);
  });

  it('should forward getReleaseAssetPaths to the GitHub release', async () => {
    setupFullMocks();
    mockExistsSync.mockReturnValue(true);
    const getReleaseAssetPaths = vi.fn(() => Promise.resolve(['dist/build/main.js']));
    await updateVersion('patch', { getReleaseAssetPaths });
    expect(getReleaseAssetPaths).toHaveBeenCalled();
    expect(mockExecFromRoot).toHaveBeenCalledWith(
      expect.arrayContaining(['gh', 'release', 'create', '1.0.1', 'dist/build/main.js']),
      expect.any(Object)
    );
    expect(mockExecFromRoot).not.toHaveBeenCalledWith(expect.arrayContaining(['npm', 'pack']), expect.any(Object));
  });

  it('should refuse up front when the interactive changelog review has no terminal to answer it', async () => {
    setupFullMocks();
    setIsTty(false);
    await expect(updateVersion('patch')).rejects.toThrow('--changelog-file');
    // The whole point of the preflight placement: nothing is checked, built or written first.
    expect(mockNpmRun).not.toHaveBeenCalled();
    expect(mockEditPackageJson).not.toHaveBeenCalled();
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it('should not refuse without a terminal when prepared changelog notes are supplied', async () => {
    setupFullMocks();
    setIsTty(false);
    await updateVersion('patch', { changelogFilePath: '/notes.md' });
    expect(mockEditPackageJson).toHaveBeenCalled();
    expect(mockMkdtemp).not.toHaveBeenCalled();
  });

  it('should not refuse without a terminal when the changelog review is disabled', async () => {
    setupFullMocks();
    setIsTty(false);
    await updateVersion('patch', { shouldEditChangelog: false });
    expect(mockEditPackageJson).toHaveBeenCalled();
  });

  // Nobody reviews this section, so it is decided by what is already committed: a subject it fails on is learned in
  // seconds, not after the whole gate.
  it.each(
    [
      ['the changelog review is disabled', { shouldEditChangelog: false }],
      ['prepared notes are supplied', { changelogFilePath: '/notes.md' }]
    ] as const
  )('should refuse a section nobody reviews the checks report on before the gate when %s', async (_label, options) => {
    setupFullMocks();
    mockReadPackageJson.mockResolvedValue({ name: 'my-package', scripts: CHANGELOG_CHECK_SCRIPTS, version: '1.0.0' });
    mockLintMarkdownContent.mockResolvedValue(MARKDOWNLINT_FINDINGS);
    await expect(updateVersion('patch', options)).rejects.toThrow('does not pass lint:md');
    expect(mockNpmRun).not.toHaveBeenCalled();
    expect(mockNpmRunOptional).not.toHaveBeenCalled();
    expect(mockEditPackageJson).not.toHaveBeenCalled();
  });

  it('should refuse an unreadable section nobody reviews before the gate', async () => {
    setupFullMocks();
    mockAssertReleaseNotesAreReadable.mockImplementation(() => {
      throw new Error('raw');
    });
    await expect(updateVersion('patch', { shouldEditChangelog: false })).rejects.toThrow('raw');
    expect(mockNpmRun).not.toHaveBeenCalled();
    expect(mockEditPackageJson).not.toHaveBeenCalled();
  });

  // The author can still fix a finding in the editor, so an interactive release is not refused up front.
  it('should not lint the section before the gate when the review is due', async () => {
    setupFullMocks();
    mockReadPackageJson.mockResolvedValue({ name: 'my-package', scripts: CHANGELOG_CHECK_SCRIPTS, version: '1.0.0' });
    await updateVersion('patch');
    expect(mockLintMarkdownContent).toHaveBeenCalledOnce();
  });

  it('should settle the changelog before any file is written, and write it only after the version bump', async () => {
    setupFullMocks();
    const steps: string[] = [];
    mockExecFromRoot.mockImplementation(withReleaseCommitLanding((command: string | string[]) => {
      const commandString = Array.isArray(command) ? command.join(' ') : command;
      if (commandString.startsWith('code -w')) {
        steps.push('review');
        return Promise.resolve('');
      }
      if (commandString === 'code --version') {
        return Promise.resolve('1.92.0');
      }
      if (commandString.startsWith('git commit')) {
        steps.push('commit');
        return Promise.resolve('');
      }
      if (commandString.startsWith('git tag')) {
        return Promise.resolve('1.0.1');
      }
      if (commandString.startsWith('gh repo view')) {
        return Promise.resolve('https://github.com/user/repo');
      }
      return Promise.resolve(commandString.includes('npm pack') ? JSON.stringify([{ filename: 'pkg-1.0.1.tgz' }], null, 2) : '');
    }));
    mockEditPackageJson.mockImplementation(() => {
      steps.push('bump');
      return noopAsync();
    });
    mockWriteFile.mockImplementation((path: string) => {
      steps.push(path === SCRATCH_CHANGELOG_PATH ? 'write-scratch' : 'write-changelog');
      return noopAsync();
    });

    await updateVersion('patch');
    expect(steps).toEqual(['write-scratch', 'review', 'bump', 'write-changelog', 'commit']);
  });

  describe('the bump floor', () => {
    const LAST_TAG = '1.0.0';

    /**
     * Sets up a repository whose changelog names {@link LAST_TAG} as the last release, whose tag resolves, and
     * whose range since that tag is the given commits.
     *
     * @param commits - One entry per commit, each a full commit message. The hash is synthesized from the
     * index, so a case only ever has to write the part that decides the floor.
     * @param currentVersion - The `package.json` version the bump is computed from.
     */
    function setupBumpFloorMocks(commits: string[], currentVersion = LAST_TAG): void {
      setupFullMocks();
      mockReadPackageJson.mockResolvedValue({ name: 'my-package', version: currentVersion });
      mockExistsSync.mockImplementation((path: string) => path.includes('CHANGELOG.md'));
      mockReadFile.mockImplementation((path: string) => Promise.resolve(path === SCRATCH_CHANGELOG_PATH ? '' : `# CHANGELOG\n\n## ${LAST_TAG}\n\n- chore: the previous release\n`));

      // `-z` separates the records with NUL and leaves a trailing empty one, which is exactly the shape the
      // real command produces and the one the parser has to survive.
      const log = `${commits.map((message, index) => `${String(index + 1).repeat(40)}\n${message}\n`).join('\0')}\0`;

      mockExecFromRoot.mockImplementation(withReleaseCommitLanding((command: string | string[]) => {
        const commandString = Array.isArray(command) ? command.join(' ') : command;
        if (commandString.startsWith('git rev-parse')) {
          return Promise.resolve(`refs/tags/${LAST_TAG}`);
        }
        if (commandString.includes('--format=%H%n%B')) {
          return Promise.resolve(log);
        }
        if (commandString.startsWith('git tag')) {
          return Promise.resolve(LAST_TAG);
        }
        if (commandString.startsWith('gh repo view')) {
          return Promise.resolve('https://github.com/user/repo');
        }
        return Promise.resolve(commandString.includes('npm pack') ? JSON.stringify([{ filename: 'pkg.tgz' }], null, 2) : '');
      }));
    }

    it('should refuse a patch when the range carries a feat', async () => {
      setupBumpFloorMocks(['fix: a small thing', 'feat(parser): accept a second syntax']);
      await expect(updateVersion('patch')).rejects.toThrow(
        /force at least a minor release, but 'patch' would publish 1\.0\.1, which is a patch/
      );
    });

    it('should name the forcing commit and its marker', async () => {
      setupBumpFloorMocks(['fix: a small thing', 'feat(parser): accept a second syntax']);
      await expect(updateVersion('patch')).rejects.toThrow('22222222  feat(parser): accept a second syntax  (a `feat` type)');
    });

    it('should refuse a minor when the range carries a breaking marker', async () => {
      setupBumpFloorMocks(['feat(vitest-config)!: run a plugin\'s unit tests on the VM pool']);
      await expect(updateVersion('minor')).rejects.toThrow(
        /force at least a major release, but 'minor' would publish 1\.1\.0, which is a minor/
      );
      await expect(updateVersion('minor')).rejects.toThrow('(the `!` breaking marker)');
    });

    it('should refuse a minor over a BREAKING CHANGE footer whose subject carries no marker', async () => {
      // The first-parent hole this gate exists to close: `toChangelogEntry` lifts only the FIRST line of a
      // merge body onto a default merge subject, so a footer written on a branch commit reaches no
      // first-parent history at all.
      setupBumpFloorMocks(['fix(build): drop the barrel re-export\n\nBREAKING CHANGE: the barrel entry point is gone.']);
      await expect(updateVersion('minor')).rejects.toThrow('(a `BREAKING CHANGE:` footer)');
    });

    it('should accept the BREAKING-CHANGE spelling too', async () => {
      setupBumpFloorMocks(['fix(build): drop the barrel re-export\n\nBREAKING-CHANGE: the barrel entry point is gone.']);
      await expect(updateVersion('minor')).rejects.toThrow('force at least a major release');
    });

    it('should refuse before anything is checked, built or written', async () => {
      setupBumpFloorMocks(['feat: a new capability']);
      await expect(updateVersion('patch')).rejects.toThrow('force at least a minor release');
      expect(mockNpmRun).not.toHaveBeenCalled();
      expect(mockEditPackageJson).not.toHaveBeenCalled();
      expect(mockWriteFile).not.toHaveBeenCalled();
    });

    it('should refuse even when the verification checks are skipped', async () => {
      setupBumpFloorMocks(['feat: a new capability']);
      await expect(updateVersion('patch', { shouldRunChecks: false })).rejects.toThrow('force at least a minor release');
    });

    it('should refuse an explicit version below the floor', async () => {
      setupBumpFloorMocks(['feat!: a breaking capability']);
      await expect(updateVersion('1.0.1')).rejects.toThrow(/force at least a major release, but '1\.0\.1' would publish 1\.0\.1/);
    });

    it('should accept the bump the floor asks for', async () => {
      setupBumpFloorMocks(['feat: a new capability']);
      await updateVersion('minor');
      expect(mockEditPackageJson).toHaveBeenCalled();
    });

    it('should accept a bump higher than the floor asks for', async () => {
      setupBumpFloorMocks(['feat: a new capability']);
      await updateVersion('major');
      expect(mockEditPackageJson).toHaveBeenCalled();
    });

    it('should accept a patch over a range that forces nothing', async () => {
      setupBumpFloorMocks(['fix: a small thing', 'chore: update libs', 'docs(agents): record the reason']);
      await updateVersion('patch');
      expect(mockEditPackageJson).toHaveBeenCalled();
    });

    it('should accept a prerelease that stays on the major line an earlier premajor already reached', async () => {
      // `prerelease` says nothing about a line on its own — this is why the level is read off the resulting
      // version rather than off the requested type.
      setupBumpFloorMocks(['feat!: a breaking capability'], '2.0.0-beta.0');
      await updateVersion('prerelease');
      expect(mockEditPackageJson).toHaveBeenCalled();
    });

    it('should refuse a prerelease that stays below the floor', async () => {
      setupBumpFloorMocks(['feat!: a breaking capability'], '1.0.1-beta.0');
      await expect(updateVersion('prerelease')).rejects.toThrow('force at least a major release');
    });

    it('should not enforce a floor it cannot compare against, when the previous tag is not a version', async () => {
      setupBumpFloorMocks(['feat!: a breaking capability']);
      mockReadFile.mockImplementation((path: string) => Promise.resolve(path === SCRATCH_CHANGELOG_PATH ? '' : '# CHANGELOG\n\n## the-first-cut\n\n- chore: the previous release\n'));
      await updateVersion('patch');
      expect(mockEditPackageJson).toHaveBeenCalled();
    });

    it('should not derive a floor when no previous release tag resolves', async () => {
      setupBumpFloorMocks(['feat!: a breaking capability']);
      mockExecFromRoot.mockImplementation(withReleaseCommitLanding((command: string | string[]) => {
        const commandString = Array.isArray(command) ? command.join(' ') : command;
        if (commandString.startsWith('git tag')) {
          return Promise.resolve(LAST_TAG);
        }
        if (commandString.startsWith('gh repo view')) {
          return Promise.resolve('https://github.com/user/repo');
        }
        // `git rev-parse --verify --quiet` answers with nothing for a heading that is not a tag.
        return Promise.resolve(commandString.includes('npm pack') ? JSON.stringify([{ filename: 'pkg.tgz' }], null, 2) : '');
      }));
      await updateVersion('patch');
      expect(mockEditPackageJson).toHaveBeenCalled();
    });
  });
});
