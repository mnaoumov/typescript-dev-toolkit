/**
 * @file
 *
 * This module provides functions for managing version updates in a project.
 * It includes tasks such as validating version update types, checking the state
 * of Git and GitHub CLI, updating version numbers in files, and performing
 * Git operations such as tagging and pushing.
 */

import type { ParseArgsConfig } from 'node:util';
import type { ReleaseType } from 'semver';

import { getLibDebugger } from '@mnaoumov/typescript-lib/debug';
import { errorToString } from '@mnaoumov/typescript-lib/error';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { join } from '@mnaoumov/typescript-lib/path';
import { escapeRegExp } from '@mnaoumov/typescript-lib/reg-exp';
import { replaceAll } from '@mnaoumov/typescript-lib/string';
import { assertNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { existsSync } from 'node:fs';
import {
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import {
  compare,
  inc,
  lt,
  parse,
  prerelease,
  valid
} from 'semver';

import type {
  ChangelogCommitEntry,
  ChangelogStyle
} from './changelog-grouping.ts';
import type { PackageLockJson } from './npm.ts';
import type {
  PullRequestCredit,
  ReadPullRequestCreditsParams
} from './pull-request-credits.ts';

import {
  hasBreakingChangeFooter,
  readBreakingChangeNotes,
  splitBreakingChangeFooters
} from './breaking-change-footers.ts';
import {
  CHANGELOG_STYLES,
  isBreakingChangelogEntry,
  linkTrailingIssueReferences,
  renderGroupedChangelogSection,
  selectOutrankingEntries
} from './changelog-grouping.ts';
import { parseIssueReferenceLine } from './commit-issue-references.ts';
import { expandContinuedIssueReferences } from './continued-issue-references.ts';
import {
  findForbiddenPatternMatches,
  FORBIDDEN_PATTERNS_FILE_ENV_VARIABLE,
  readForbiddenPatterns
} from './forbidden-patterns.ts';
import { gate } from './gate.ts';
import { syncPackageJsonGitHubDescription } from './github-repo-description.ts';
import { spellcheckContent } from './linters/cspell-content.ts';
import {
  fixMarkdownContent,
  lintMarkdownContent
} from './linters/markdownlint-content.ts';
import { readCarriedCommitMessages } from './merged-branch-commits.ts';
import { findNonEnglishLines } from './non-english-lines.ts';
import { parseNpmPackOutput } from './npm-pack.ts';
import { getNpmVersionLinkLine } from './npm-release-link.ts';
import {
  editNpmShrinkWrapJson,
  editPackageJson,
  editPackageLockJson,
  readPackageJson
} from './npm.ts';
import {
  findMissingPullRequestCredits,
  readPullRequestCredits,
  renderPullRequestCredits
} from './pull-request-credits.ts';
import {
  guardReleaseInterrupt,
  readWorkingTreeChanges,
  renderWorkingTreeDiff,
  restoreWorkingTreeChanges
} from './release-interrupt.ts';
import { assertReleaseNotesAreReadable } from './release-notes-quality.ts';
import {
  assertBranchNotBehindOrigin,
  assertReleasePreflight,
  parseGitHubRemoteSlug
} from './release-preflight.ts';
import {
  assertReleaseResumable,
  continueRelease,
  getResumeCommand,
  ReleaseProgress
} from './release-resume.ts';
import { closeReleasedIssues } from './released-issues.ts';
import { RepoPaths } from './repo-paths.ts';
import {
  execFromRoot,
  resolvePathFromRootSafe
} from './root.ts';

/**
 * Options for {@link addUpdatedFilesToGit}.
 */
export interface AddUpdatedFilesToGitOptions {
  /**
   * Whether to run the pre-commit hook when creating the release commit. When `false`, `--no-verify`
   * is passed to the release commit to skip the hook.
   *
   * @default `true`
   */
  readonly shouldVerifyCommit?: boolean;
}

/**
 * The result of parsing the command-line arguments for a version update.
 */
export interface ParsedVersionArguments {
  /**
   * The {@link UpdateVersionOptions} parsed from the flags.
   */
  readonly options: UpdateVersionOptions;

  /**
   * The positional version update type argument, or `undefined` if none was provided.
   */
  readonly versionUpdateType: string | undefined;
}

/**
 * Options for {@link publishGitHubRelease}.
 */
export interface PublishGitHubReleaseOptions {
  /**
   * Returns the files to attach to the GitHub release, as paths relative to the project root. A path that does
   * not exist is skipped.
   *
   * @default the `npm pack` tarball of the project, written into `dist/`, and `dist/styles.css`
   */
  readonly getReleaseAssetPaths?: (() => Promise<string[]>) | undefined;

  /**
   * Whether to close the issues the release carries once it is published: every issue a commit since the previous
   * tag names with a closing keyword (`fixes #12`) is closed with a `Fixed in` / `Implemented in` comment linking
   * the release. See {@link closeReleasedIssues}.
   *
   * @default `true`
   */
  readonly shouldCloseReleasedIssues?: boolean;

  /**
   * Whether to require every asset to exist, require an existing remote tag, and verify the published
   * non-draft release and its uploaded assets before closing issues.
   *
   * @default `false`
   */
  readonly shouldVerifyRelease?: boolean;
}

/**
 * Options for {@link resumeRelease}: the publishing half of {@link UpdateVersionOptions}, so {@link updateVersion}
 * hands its own options over unchanged.
 */
export type ResumeReleaseOptions = Pick<
  UpdateVersionOptions,
  'getReleaseAssetPaths' | 'prepareGitHubRelease' | 'shouldCloseReleasedIssues' | 'shouldPublishBeforePush' | 'shouldSyncGitHubDescription'
>;

/**
 * Options for {@link updateChangelog}.
 */
export interface UpdateChangelogOptions {
  /**
   * A path to a file whose contents become the body of the new version's changelog section, instead of
   * the bullets derived from the commit messages. Use it to supply prepared release notes from a
   * non-interactive caller (a background process, CI, an agent).
   *
   * Setting it implies no interactive review: the commit log is not read, and the changelog is never
   * opened in the editor nor waited on at the console, regardless of {@link shouldEditChangelog}.
   *
   * @default the first-parent commit subjects since the previous version
   */
  readonly changelogFilePath?: string | undefined;

  /**
   * How the section generated from the commit messages is laid out: `grouped` sorts the entries under plain-language
   * headings and counts the maintenance commits instead of listing them, `commits` writes one bullet per first-parent
   * commit. See {@link ChangelogStyle}.
   *
   * Ignored when {@link changelogFilePath} is set.
   *
   * @default `'grouped'`
   */
  readonly changelogStyle?: ChangelogStyle | undefined;

  /**
   * Whether to open the generated changelog in the editor for an interactive review. When `false`,
   * the changelog is still generated from commit messages, but it is not opened in the editor for
   * manual review.
   *
   * Ignored when {@link changelogFilePath} is set.
   *
   * @default `true`
   */
  readonly shouldEditChangelog?: boolean;
}

/**
 * Options for {@link updateVersion}.
 */
export interface UpdateVersionOptions {
  /**
   * A path to a file whose contents become the body of the new version's changelog section, instead of
   * the bullets derived from the commit messages. Use it to supply prepared release notes from a
   * non-interactive caller (a background process, CI, an agent).
   *
   * Setting it implies no interactive review: the commit log is not read, and the changelog is never
   * opened in the editor nor waited on at the console, regardless of {@link shouldEditChangelog}.
   *
   * @default the first-parent commit subjects since the previous version
   */
  readonly changelogFilePath?: string | undefined;

  /**
   * How the section generated from the commit messages is laid out. See {@link UpdateChangelogOptions.changelogStyle}.
   *
   * @default `'grouped'`
   */
  readonly changelogStyle?: ChangelogStyle | undefined;

  /**
   * Returns the files to attach to the GitHub release. See {@link PublishGitHubReleaseOptions.getReleaseAssetPaths}.
   */
  readonly getReleaseAssetPaths?: (() => Promise<string[]>) | undefined;

  /**
   * A callback function to prepare the GitHub release.
   *
   * @param newVersion - The new version number for the release.
   * @returns A {@link Promise} that resolves when the GitHub release has been prepared.
   */
  readonly prepareGitHubRelease?: (newVersion: string) => Promise<void>;

  /**
   * Whether to run the build step. The build is a publishing prerequisite, not a verification check,
   * so it is governed by this flag independently of {@link shouldRunChecks} — it runs even when the
   * checks are skipped, so a fast release still ships fresh artifacts. Set to `false` only when the
   * build output is known to already match the current code; otherwise the release would publish
   * stale artifacts.
   *
   * @default `true`
   */
  readonly shouldBuild?: boolean;

  /**
   * Whether the release preflight compares every `@mnaoumov/*-toolkit` package the project declares with the latest
   * published version, refusing a release built on an outdated one, or on one the registry could not be asked about.
   * Turn it off (`--no-toolkit-check`) only for an offline hotfix; the release then prints that it skipped the check.
   *
   * @default `true`
   */
  readonly shouldCheckToolkits?: boolean;

  /**
   * Whether to close the issues the release carries once it is published. See
   * {@link PublishGitHubReleaseOptions.shouldCloseReleasedIssues}.
   *
   * @default `true`
   */
  readonly shouldCloseReleasedIssues?: boolean;

  /**
   * Whether to stop before anything reaches git. A dry run does every step a release does up to the release commit —
   * the preflight, the gate, the changelog, the edits of the version files and of `CHANGELOG.md` — then prints the
   * diff of those edits to standard output, restores the edited files and returns. Nothing is committed, tagged,
   * pushed or published, and {@link prepareGitHubRelease} is not called. The remote half of the preflight still runs
   * unless {@link shouldRelease} is `false`, so a dry run answers whether the release would be refused.
   *
   * @default `false`
   */
  readonly shouldDryRun?: boolean;

  /**
   * Whether to open the generated changelog in the editor for an interactive review.
   *
   * Ignored when {@link changelogFilePath} is set. When it is neither set nor disabled, the release
   * requires an interactive terminal, and {@link updateVersion} refuses up front without one rather
   * than blocking on an editor nobody will close.
   *
   * @default `true`
   */
  readonly shouldEditChangelog?: boolean;

  /**
   * Whether to publish and verify the GitHub release before pushing the version commit to the branch.
   * Preparation and asset validation happen before any push. Only the release tag is pushed first;
   * a failed preparation, publication or verification leaves the remote branch unchanged.
   * Uses the `origin` remote and pushes the verified commit to the original branch without force.
   * Ignored when {@link shouldRelease} is `false`.
   *
   * @default `false`
   */
  readonly shouldPublishBeforePush?: boolean;

  /**
   * Whether to publish the release. When `false`, all local steps are executed (version bump,
   * changelog, commit, tag), but the changes are not pushed and no GitHub release is published.
   *
   * @default `true`
   */
  readonly shouldRelease?: boolean;

  /**
   * Whether to continue a release that stopped after its local tag instead of making a new one. The version update
   * type is then the version to continue (`package.json`'s when omitted). See {@link resumeRelease}.
   *
   * @default `false`
   */
  readonly shouldResume?: boolean;

  /**
   * Whether to run the preflight verification checks (clean-repo check, format, spellcheck, lint,
   * over-exposure analysis, and tests). The build step is not one of these checks — it is governed
   * separately by {@link shouldBuild}.
   *
   * @default `true`
   */
  readonly shouldRunChecks?: boolean;

  /**
   * Whether to set the `GitHub` repository description from `package.json` `description` once the release is
   * published (`github-repo-description.ts`). A `private` package, or one with no `description`, is skipped. Skipped
   * by a dry run and by {@link shouldRelease} `false`, and a failure is only a warning, since the release is public by
   * then. A wrapper that sets the description from another source (an Obsidian plugin's `manifest.json`) turns it off.
   *
   * @default `true`
   */
  readonly shouldSyncGitHubDescription?: boolean;

  /**
   * Whether to run the pre-commit hook when creating the release commit. When `false`, `--no-verify`
   * is passed to the release commit to skip the hook.
   *
   * @default `true`
   */
  readonly shouldVerifyCommit?: boolean;

  /**
   * Updates the version in any file beyond `package.json` and the lockfiles, once the new version is known and
   * before the release commit is made. An Obsidian plugin's `manifest.json` and `versions.json` are the case this
   * exists for.
   *
   * @param newVersion - The version being released.
   * @returns A {@link Promise} that resolves when the files are updated.
   */
  readonly updateVersionInExtraFiles?: ((newVersion: string) => Promise<void>) | undefined;
}

/**
 * The lowest bump a range of commits may be published under, and the commits that force it.
 */
interface BumpFloor {
  /**
   * The commits whose Conventional-Commits markers force {@link level}, in the order `git log` reported them.
   * Empty when nothing forces anything, which is the ordinary case for a range of `fix`es and `chore`s.
   */
  readonly forcingCommits: readonly ForcingCommit[];

  /**
   * The lowest {@link BumpLevel} the range may ship as.
   */
  readonly level: BumpLevel;
}

/**
 * What {@link toBumpFloorError} needs beyond the {@link BumpFloor} itself to say what was asked for and what
 * that would have shipped as.
 */
interface BumpFloorRefusalContext {
  /**
   * The previous release tag the range was measured from.
   */
  readonly lastTag: string;

  /**
   * The version the requested bump would have produced.
   */
  readonly newVersion: string;

  /**
   * The {@link BumpLevel} {@link newVersion} actually moves, relative to {@link lastTag}.
   */
  readonly takenLevel: BumpLevel;

  /**
   * The version update type the release was asked for, verbatim — which is a pre-release type or an explicit
   * version as often as it is a plain `patch`, and is therefore worth quoting back rather than inferring.
   */
  readonly versionUpdateType: string;
}

/**
 * The three release lines a bump can move, ordered by {@link isBumpLevelAtLeast}.
 *
 * A pre-release type is not one of these: `premajor` moves the major line and `prerelease` moves whichever
 * line an earlier pre-release already chose, so what a pre-release did is read off the resulting version
 * rather than off its type. See {@link toEffectiveBumpLevel}.
 */
type BumpLevel = typeof VersionUpdateType.Major | typeof VersionUpdateType.Minor | typeof VersionUpdateType.Patch;

/**
 * One finding reported over the settled changelog section, tagged with the npm script whose check produced it.
 *
 * The tag is what lets one message name `lint:md`, `spellcheck` or both, truthfully. Both checks run over
 * every settle, so an author who has to fix a hard-wrapped line and a coined word fixes them in ONE round of
 * the review rather than being sent back twice.
 */
interface ChangelogFinding {
  /**
   * The npm script that would have reported this on the branch.
   */
  readonly scriptName: string;

  /**
   * The reported line, exactly as that script's own output would have carried it.
   */
  readonly text: string;
}

/**
 * The {@link UpdateChangelogOptions} with what the composition reads its contributors through.
 */
interface ComposeChangelogOptions extends UpdateChangelogOptions {
  /**
   * Reads the credits of the commits being released, one reader per release (see {@link createReleaseCreditsReader}).
   */
  readonly readCredits: ReadReleaseCredits;
}

/**
 * Parameters for {@link editReleaseFiles}.
 */
interface EditReleaseFilesParams {
  /**
   * The settled changelog to write.
   */
  readonly newChangeLog: string;

  /**
   * The version being released.
   */
  readonly newVersion: string;

  /**
   * Whether to print the diff and restore the files instead of committing them.
   */
  readonly shouldDryRun: boolean;

  /**
   * Whether the release commit runs the pre-commit hook.
   */
  readonly shouldVerifyCommit: boolean;

  /**
   * See {@link UpdateVersionOptions.updateVersionInExtraFiles}.
   */
  readonly updateVersionInExtraFiles: ((newVersion: string) => Promise<void>) | undefined;
}

/**
 * One commit that forces a {@link BumpFloor}, rendered into the refusal so the author can go and look at it.
 */
interface ForcingCommit {
  /**
   * The {@link BumpLevel} this one commit forces on its own.
   */
  readonly level: BumpLevel;

  /**
   * What in the commit forced it — the `!` marker, the `BREAKING CHANGE:` footer, or the `feat` type — named
   * so a reader can tell a deliberate breaking marker from a footer somebody wrote in passing.
   */
  readonly marker: string;

  /**
   * The full commit hash.
   */
  readonly sha: string;

  /**
   * The commit subject.
   */
  readonly subject: string;
}

/**
 * Reads the credits of the pull requests each first-parent commit being released landed.
 */
type ReadReleaseCredits = (scope: ReleaseCreditsScope) => Promise<PullRequestCredit[][]>;

/**
 * The commits a release credits, and the repository whose pull requests they came from.
 */
type ReleaseCreditsScope = Pick<ReadPullRequestCreditsParams, 'range' | 'repositoryUrl'>;

/**
 * The marker names a {@link ForcingCommit} carries, and therefore what the refusal message says forced the
 * floor. They are spelled out rather than reduced to the level alone, because `feat!` and a `BREAKING CHANGE:`
 * footer buried in a body are very different things to be told about.
 */
const BREAKING_CHANGE_FOOTER_MARKER = 'a `BREAKING CHANGE:` footer';

/**
 * See {@link BREAKING_CHANGE_FOOTER_MARKER}.
 */
const BREAKING_MARKER = 'the `!` breaking marker';

/**
 * See {@link BREAKING_CHANGE_FOOTER_MARKER}.
 */
const FEAT_TYPE_MARKER = 'a `feat` type';

/**
 * A Conventional-Commits subject: a type, an optional scope, an optional `!`, then the colon.
 *
 * Deliberately tolerant of a subject that is not one at all — an unparsable subject simply constrains
 * nothing, which is the same answer a `chore:` gives. This gate exists to catch a bump that is too LOW, so
 * failing to recognize a subject can only under-constrain, never refuse a release that should have shipped.
 */
const CONVENTIONAL_COMMIT_SUBJECT_REG_EXP = /^(?<type>[a-z]+)(?:\([^()]*\))?(?<breaking>!)?:\s/i;

/**
 * The default pre-release identifier used for pre-release versions.
 */
const DEFAULT_PREID = 'beta';

/**
 * The Conventional-Commits type that forces a minor.
 */
const FEAT_TYPE = 'feat';

/**
 * A changelog section heading, with the version it names.
 */
const CHANGELOG_VERSION_HEADING_REG_EXP = /^## +\[?v?(?<version>\d[^\s\]]*)/;

/**
 * The directive {@link getCreditedAuthorsSpellingDirective} writes, with the blank line before it.
 */
const SPELLING_DIRECTIVE_REG_EXP = /\n*<!-- cspell:ignore [^\n]*-->/g;

/**
 * The npm scripts whose checks the settled changelog is held to, named in the messages so a reader knows which
 * gate they are looking at — and knows that fixing it here is the same fix as fixing it on the branch.
 */
const LINT_MD_SCRIPT_NAME = 'lint:md';

/**
 * How much of a commit hash the bump-floor refusal prints. Long enough to paste into `git show`, short enough
 * that a list of them stays readable.
 */
const SHORT_SHA_LENGTH = 8;

/**
 * See {@link LINT_MD_SCRIPT_NAME}.
 */
const SPELLCHECK_SCRIPT_NAME = 'spellcheck';

/**
 * The shape of a merge subject git wrote itself, rather than one an author chose.
 *
 * It matches only the shapes git (and GitHub's merge button) write: `Merge branch 'x'`, `Merge branches 'x' and 'y'`,
 * `Merge remote-tracking branch 'x'`, `Merge pull request #1 from y`, `Merge tag 'x'`, `Merge commit 'abc'` (each
 * with its plural), `Merge 'x'` for any other ref, and `Merge <url>` for a pull of a remote's `HEAD`. A bare
 * `Merge` followed by a word is NOT one: the grouped changelog renders an issue-closing merge (`feat: re #315`) as
 * the issue's title, and a title such as `Merge all linked notes back into the active note` starts with the verb.
 * An earlier, broader pattern (`Merge` plus a word boundary) refused every release carrying such an issue.
 *
 * ONE pattern drives both halves of the guard, so they cannot drift apart: {@link toChangelogEntry} rewrites
 * a commit whose subject matches it, and {@link assertChangelogHasNoMergeSubjects} refuses a changelog line
 * that still does. The refusal is therefore reachable only for a merge the rewrite had nothing to work with.
 */
const MERGE_SUBJECT_REG_EXP = /^Merge (?:(?:remote-tracking )?branch(?:es)? '|tags? '|commits? '|pull request #\d|'|[a-z][\w+.-]*:\/\/|[\w.-]+@[\w.-]+:)/;

/**
 * Enum representing different types of version updates.
 *
 * Aligns with npm's `npm version` increment types plus `Manual` for explicit versions.
 */
export const VersionUpdateType = {
  Invalid: 'invalid',
  Major: 'major',
  Manual: 'manual',
  Minor: 'minor',
  Patch: 'patch',
  PreMajor: 'premajor',
  PreMinor: 'preminor',
  PrePatch: 'prepatch',
  PreRelease: 'prerelease'
} as const;

/**
 * One of the values of the `VersionUpdateType` object.
 */
export type VersionUpdateType = (typeof VersionUpdateType)[keyof typeof VersionUpdateType];

/**
 * The version update types a caller names directly, keyed by their name, as opposed to the two `getVersionUpdateType` derives.
 */
const NAMED_VERSION_UPDATE_TYPES = new Map<string, VersionUpdateType>([
  VersionUpdateType.Major,
  VersionUpdateType.Minor,
  VersionUpdateType.Patch,
  VersionUpdateType.PreMajor,
  VersionUpdateType.PreMinor,
  VersionUpdateType.PrePatch,
  VersionUpdateType.PreRelease
].map((type) => [type, type]));

/**
 * Where `HEAD` stood when a release started: the branch it is on (empty for a detached `HEAD`) and its commit.
 */
export interface GitHeadState {
  /**
   * The checked-out branch, or an empty string for a detached `HEAD`.
   */
  readonly branch: string;

  /**
   * The commit `HEAD` points at.
   */
  readonly sha: string;
}

/**
 * Creates a Git tag for the new version.
 *
 * @param newVersion - The new version number to use for the tag.
 * @param commitSha - The commit to tag. When omitted, `HEAD` is tagged.
 * @returns A {@link Promise} that resolves when the tag has been created.
 */
export async function addGitTag(newVersion: string, commitSha?: string): Promise<void> {
  await execFromRoot(`git tag -a ${newVersion} -m ${newVersion} --force${commitSha ? ` ${commitSha}` : ''}`, { isQuiet: true });
}

/**
 * Adds updated files to the Git staging area and commits them with the new version message.
 *
 * If the commit fails (for example, the pre-commit hook rejects a new word in the changelog) and the
 * process is attached to an interactive terminal, the user is prompted to fix the issue (for example,
 * add the missing word to `cspell.json`) and press Enter to retry. The retry re-stages all files, so the
 * fix is picked up without restarting the whole release lifecycle. In a non-interactive environment (no
 * TTY, such as CI), the error is re-thrown instead of prompting, so the script fails fast rather than
 * hanging. Pass `shouldVerifyCommit: false` to skip the pre-commit hook entirely in such cases.
 *
 * @param newVersion - The new version number used as the commit message.
 * @param options - The {@link AddUpdatedFilesToGitOptions} controlling the commit behavior.
 * @returns A {@link Promise} that resolves when the files have been added and committed.
 */
export async function addUpdatedFilesToGit(newVersion: string, options: AddUpdatedFilesToGitOptions = {}): Promise<void> {
  const { shouldVerifyCommit = true } = options;
  const versionDebugger = getLibDebugger('Version');

  const commitArguments = ['git', 'commit', '-m', `chore: release ${newVersion}`, '--allow-empty', ...(shouldVerifyCommit ? [] : ['--no-verify'])];

  for (;;) {
    try {
      await execFromRoot(['git', 'add', '--all'], { isQuiet: true });
      await execFromRoot(commitArguments, { isQuiet: true });
      return;
    } catch (error) {
      if (!process.stdin.isTTY) {
        throw error;
      }

      versionDebugger(
        `Failed to commit the release.\n${errorToString(error)}\n`
          + 'Fix the issues (for example, add the missing word to cspell.json) and press Enter to retry the commit, or Ctrl+C to abort.'
      );
      await createInterface(process.stdin, process.stdout).question('Press Enter to retry the commit...');
    }
  }
}

/**
 * Checks if the GitHub CLI is installed on the system.
 *
 * Throws an error if the GitHub CLI is not installed.
 *
 * @throws Error if the GitHub CLI is not installed.
 */
export async function assertGitHubCliInstalled(): Promise<void> {
  try {
    await execFromRoot('gh --version', { isQuiet: true });
  } catch {
    throw new Error('GitHub CLI is not installed. Please install it from https://cli.github.com/');
  }
}

/**
 * Checks if Git is installed on the system.
 *
 * Throws an error if Git is not installed.
 *
 * @throws Error if Git is not installed.
 */
export async function assertGitInstalled(): Promise<void> {
  try {
    await execFromRoot('git --version', { isQuiet: true });
  } catch {
    throw new Error('Git is not installed. Please install it from https://git-scm.com/');
  }
}

/**
 * Checks if the Git repository is clean, meaning there are no uncommitted changes.
 *
 * Throws an error if the Git repository is not clean.
 *
 * @throws Error if the Git repository is not clean.
 */
export async function assertGitRepoClean(): Promise<void> {
  try {
    const stdout = await execFromRoot('git status --porcelain --untracked-files=all', { isQuiet: true });
    if (stdout) {
      throw new Error();
    }
  } catch {
    throw new Error('Git repository is not clean. Please commit or stash your changes before releasing a new version.');
  }
}

/**
 * Asserts that `HEAD` is the release commit: on the branch the release started on, a single commit on top of the
 * commit it started from, with the `chore: release <version>` subject.
 *
 * A successful `git commit` proves only that a commit was made somewhere. A checkout switched underneath a
 * release by another process takes the commit onto that other branch, and when it is switched back the tag and
 * the GitHub release go out on the commit before the bump, with the bump left staged in the working tree and nothing
 * reported. So the release checks where the commit landed before tagging, and again before pushing.
 *
 * @param newVersion - The version being released.
 * @param startHead - Where `HEAD` stood when the release started.
 * @param stage - The step about to run, for the error message (for example `tagging`).
 * @returns A {@link Promise} that resolves to the release commit's SHA.
 */
export async function assertReleaseCommitLanded(newVersion: string, startHead: GitHeadState, stage: string): Promise<string> {
  const expectedSubject = `chore: release ${newVersion}`;
  const branch = await execFromRoot(['git', 'branch', '--show-current'], { isQuiet: true });
  const headLogFieldCount = 3;
  const headLog = await execFromRoot(['git', 'log', '-1', '--format=%H%n%P%n%s'], { isQuiet: true });
  const [sha = '', parents = '', subject = ''] = headLog.split('\n', headLogFieldCount);

  if (branch === startHead.branch && parents === startHead.sha && subject === expectedSubject) {
    return sha;
  }

  throw new Error(
    `Refusing to continue before ${stage}: the release commit for ${newVersion} is not where it should be. `
      + `The release started on ${describeBranch(startHead.branch)} at ${startHead.sha} and expects a '${expectedSubject}' commit on top of it, `
      + `but HEAD is ${sha} ('${subject}', parent ${parents || 'none'}) on ${describeBranch(branch)}. `
      + 'Something else moved HEAD in this working tree while the release ran (a concurrent checkout, reset or commit). '
      + 'Check `git reflog` to find the release commit, put it on the release branch, and tag and push it by hand.'
  );
}

/**
 * Wraps any bare `http(s)://` URL in the given text in angle brackets (`<url>`) so that text emitted
 * into a Markdown document (such as a generated changelog bullet) passes markdownlint's
 * `MD034/no-bare-urls` rule while still rendering as a clickable autolink on GitHub.
 *
 * URLs that are already wrapped in angle brackets (`<url>`) or that form the target of a Markdown
 * link (`[text](url)`) are left untouched, so the function is safe to run repeatedly. Trailing
 * sentence punctuation (`.`, `,`, `;`, `:`, `!`, `?`) is kept outside the angle brackets so it does
 * not become part of the link.
 *
 * @param text - The text possibly containing bare URLs.
 * @returns The text with every bare URL wrapped in angle brackets.
 */
export function autolinkBareUrls(text: string): string {
  return text.replaceAll(/(?<![<[]|\]\()https?:\/\/[^\s<>)\]]+/g, (url) => {
    const trailingPunctuation = /[.,;:!?]+$/.exec(url)?.[0] ?? '';
    const bareUrl = url.slice(0, url.length - trailingPunctuation.length);
    return `<${bareUrl}>${trailingPunctuation}`;
  });
}

/**
 * Generates a new version string based on the current version and the specified update type.
 *
 * Uses the `semver` package to compute the next version, supporting all npm increment types:
 * `major`, `minor`, `patch`, `premajor`, `preminor`, `prepatch`, and `prerelease`.
 * Pre-release versions use the `beta` identifier by default (e.g., `1.2.4-beta.0`).
 *
 * @param versionUpdateType - The type of version update or an explicit version string.
 * @returns A {@link Promise} that resolves to the new version string.
 * @throws Error if the current version is invalid or the increment fails.
 */
export async function getNewVersion(versionUpdateType: string): Promise<string> {
  const versionType = getVersionUpdateType(versionUpdateType);
  if (versionType === VersionUpdateType.Manual) {
    return versionUpdateType;
  }

  const packageJson = await readPackageJson();
  const currentVersion = packageJson.version ?? '';

  const releaseType = versionType as ReleaseType;
  const isPreReleaseType = releaseType.startsWith('pre');
  const newVersion = isPreReleaseType
    ? inc(currentVersion, releaseType, DEFAULT_PREID)
    : inc(currentVersion, releaseType);
  assertNonNullable(newVersion, `Failed to increment version from '${currentVersion}' with type '${versionType}'`);

  return newVersion;
}

/**
 * Retrieves the release notes for a specific version from the changelog.
 *
 * When the package is published to npm from this repository, a `**npm**: <version page>` paragraph goes right before
 * the `**Full Changelog**` line (see {@link getNpmVersionLinkLine}).
 *
 * The `**Full Changelog**` line compares with the highest lower version whose tag the new version's tag contains, so
 * a fix release of an older major is compared with that major's previous release and not with the newest tag. With no
 * such tag, as for a first release, it links the commits of the new version.
 *
 * @param newVersion - The new version number for which to get the release notes.
 * @returns A {@link Promise} that resolves to the release notes for the specified version.
 */
export async function getReleaseNotes(newVersion: string): Promise<string> {
  const changelogPath = resolvePathFromRootSafe({ path: RepoPaths.ChangelogMd });
  const content = await readFile(changelogPath, 'utf-8');
  // The spelling directive serves the file alone; a release body is never spellchecked.
  const section = extractChangelogSection(content, newVersion).replaceAll(SPELLING_DIRECTIVE_REG_EXP, '');
  let releaseNotes = section ? `${section}\n\n` : '';

  const tagOutput = await execFromRoot(['git', 'tag', '--merged', `refs/tags/${newVersion}`], { isQuiet: true });
  const previousVersion = findPreviousVersionTag(tagOutput.split(/\r?\n/), newVersion);

  const repoUrl = await execFromRoot('gh repo view --json url -q .url', { isQuiet: true });

  const changesUrl = previousVersion ? `${repoUrl}/compare/${previousVersion}...${newVersion}` : `${repoUrl}/commits/${newVersion}`;

  const packageJson = await readPackageJson();
  const npmVersionLinkLine = await getNpmVersionLinkLine({
    isPrivate: packageJson.private,
    packageName: packageJson.name,
    repoUrl,
    version: newVersion
  });
  if (npmVersionLinkLine) {
    releaseNotes += `${npmVersionLinkLine}\n\n`;
  }

  releaseNotes += `**Full Changelog**: ${changesUrl}`;
  return releaseNotes;
}

/**
 * Determines the type of version update based on the input string.
 *
 * @param versionUpdateType - The input string representing the version update type.
 * @returns The corresponding `VersionUpdateType`.
 */
export function getVersionUpdateType(versionUpdateType: string): VersionUpdateType {
  const namedVersionUpdateType = NAMED_VERSION_UPDATE_TYPES.get(versionUpdateType);
  if (namedVersionUpdateType) {
    return namedVersionUpdateType;
  }

  return /^\d+\.\d+\.\d+(?:-[\w\d.-]+)?$/.test(versionUpdateType) ? VersionUpdateType.Manual : VersionUpdateType.Invalid;
}

/**
 * Pushes commits and tags to the remote Git repository.
 *
 * The branch is never force-pushed: a release made on a checkout that is behind `origin` fails here rather than
 * overwriting the commits `origin` has. Only the release tag is forced, because `addGitTag` re-makes it with
 * `--force` and a re-run of a failed release would otherwise be refused by the tag `origin` already holds. The tag
 * is pushed after the branch, so a refused branch push leaves `origin` without the tag.
 *
 * @param tag - The release tag to push. Without it, the annotated tags reachable from the pushed commits go along
 * with the branch (`--follow-tags`), unforced.
 * @returns A {@link Promise} that resolves when the push operation is complete.
 */
export async function gitPush(tag?: string): Promise<void> {
  if (tag === undefined) {
    await execFromRoot(['git', 'push', '--follow-tags'], { isQuiet: true });
    return;
  }

  await execFromRoot(['git', 'push'], { isQuiet: true });
  await execFromRoot(['git', 'push', '--force', 'origin', `refs/tags/${tag}:refs/tags/${tag}`], { isQuiet: true });
}

/**
 * Reads where `HEAD` stands now.
 *
 * @returns A {@link Promise} that resolves to the current {@link GitHeadState}.
 */
export async function readGitHeadState(): Promise<GitHeadState> {
  const branch = await execFromRoot(['git', 'branch', '--show-current'], { isQuiet: true });
  const sha = await execFromRoot(['git', 'rev-parse', 'HEAD'], { isQuiet: true });
  return { branch, sha };
}

/**
 * The flags {@link parseVersionArguments} recognizes, in the shape Node's `parseArgs` takes. Exported so a wrapper
 * that adds flags of its own can parse them all in one pass and still read these through
 * {@link toUpdateVersionOptions}.
 */
export const VERSION_ARGUMENT_OPTIONS = {
  'changelog-file': { type: 'string' },
  'changelog-style': { type: 'string' },
  'dry-run': { type: 'boolean' },
  'no-build': { type: 'boolean' },
  'no-changelog-editing': { type: 'boolean' },
  'no-checks': { type: 'boolean' },
  'no-commit-verification': { type: 'boolean' },
  'no-github-description': { type: 'boolean' },
  'no-issue-closing': { type: 'boolean' },
  'no-release': { type: 'boolean' },
  'no-toolkit-check': { type: 'boolean' },
  'resume': { type: 'boolean' }
} as const satisfies NonNullable<ParseArgsConfig['options']>;

/**
 * The values `parseArgs` reports for {@link VERSION_ARGUMENT_OPTIONS}.
 */
export type VersionArgumentValues = ReturnType<typeof parseArgs<VersionArgumentParseConfig>>['values'];

/**
 * An uploaded asset returned by GitHub CLI for publication verification.
 */
interface GitHubReleaseAssetMetadata {
  /**
   * The downloadable file name.
   */
  readonly name: string;
  /**
   * GitHub's upload state.
   */
  readonly state: string;
}

/**
 * The release fields returned by GitHub CLI for publication verification.
 */
interface GitHubReleaseMetadata {
  /**
   * Uploaded assets.
   */
  readonly assets: readonly GitHubReleaseAssetMetadata[];
  /**
   * Whether the release remains private as a draft.
   */
  readonly isDraft: boolean;
  /**
   * Whether GitHub marks it as a pre-release.
   */
  readonly isPrerelease: boolean;
  /**
   * The exact tag users will download.
   */
  readonly tagName: string;
}

/**
 * The `parseArgs` configuration {@link VersionArgumentValues} is derived from.
 */
interface VersionArgumentParseConfig {
  /**
   * The recognized flags.
   */
  readonly options: typeof VERSION_ARGUMENT_OPTIONS;
}

/**
 * Whether a version is a pre-release, such as `1.2.4-beta.0`.
 *
 * @param version - The version.
 * @returns Whether it carries a pre-release part.
 */
export function isPreRelease(version: string): boolean {
  return prerelease(version) !== null;
}
/**
 * Parses the command-line arguments for a version update into a version update type and
 * {@link UpdateVersionOptions}.
 *
 * Each behavior is enabled by default; the corresponding `--no-*` flag turns it off. `--changelog-file` takes a
 * value instead and has no default. Recognized flags:
 * - `--changelog-file=<path>` — use this file's contents as the new version's changelog section instead of
 *   the commit-derived bullets, and skip the interactive review entirely.
 * - `--changelog-style=<grouped|commits>` — how the commit-derived section is laid out (default `grouped`).
 * - `--dry-run` — do everything up to the release commit, print the diff of the edited files, restore them and stop.
 * - `--no-build` — skip the build step (only safe when the build output already matches the current code).
 * - `--no-changelog-editing` — generate the changelog without opening it for manual review.
 * - `--no-checks` — skip the clean-repo check, format, spellcheck, lint, over-exposure analysis, and tests (the build still runs).
 * - `--no-commit-verification` — pass `--no-verify` to the release commit, skipping the pre-commit hook.
 * - `--no-github-description` — do not set the `GitHub` repository description from `package.json` once it is published.
 * - `--no-issue-closing` — do not close the issues the release carries once it is published.
 * - `--no-release` — run all local steps but skip the push and the GitHub release.
 * - `--no-toolkit-check` — do not compare the installed `@mnaoumov/*-toolkit` packages with the registry (offline hotfix only).
 * - `--resume` — continue a release that stopped after its local tag; the positional is then the version.
 *
 * @param $arguments - The command-line arguments to parse (typically `process.argv.slice(2)`).
 * @returns The {@link ParsedVersionArguments} containing the version update type and the options.
 */
export function parseVersionArguments($arguments: string[]): ParsedVersionArguments {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    // eslint-disable-next-line unicorn/name-replacements -- `args` is the option name Node's `parseArgs` reads.
    args: $arguments,
    options: VERSION_ARGUMENT_OPTIONS
  });

  return {
    options: toUpdateVersionOptions(values),
    versionUpdateType: positionals[0]
  };
}

/**
 * Publishes a GitHub release for the new version.
 *
 * Creates the release and attaches the files {@link PublishGitHubReleaseOptions.getReleaseAssetPaths} names.
 *
 * Once the release exists, the issues it carries are closed with a link to it (see {@link closeReleasedIssues}),
 * unless {@link PublishGitHubReleaseOptions.shouldCloseReleasedIssues} is `false`. A failure there is reported and
 * does not fail the release, which is already published.
 *
 * @param newVersion - The new version number for the release.
 * @param options - The {@link PublishGitHubReleaseOptions}.
 * @returns A {@link Promise} that resolves when the release has been published.
 */
export async function publishGitHubRelease(newVersion: string, options: PublishGitHubReleaseOptions = {}): Promise<void> {
  const { getReleaseAssetPaths = getNpmPackReleaseAssetPaths, shouldCloseReleasedIssues = true, shouldVerifyRelease = false } = options;
  const filePaths = await resolveReleaseAssetPaths(getReleaseAssetPaths, shouldVerifyRelease);

  await execFromRoot([
    'gh',
    'release',
    'create',
    newVersion,
    ...filePaths,
    '--title',
    `v${newVersion}`,
    ...(shouldVerifyRelease ? ['--verify-tag'] : []),
    ...(isPreRelease(newVersion) ? ['--prerelease'] : []),
    '--notes-file',
    '-'
  ], {
    isQuiet: true,
    stdin: await getReadableReleaseNotes(newVersion)
  });

  if (shouldVerifyRelease) {
    await verifyGitHubRelease(newVersion, filePaths);
  }

  if (!shouldCloseReleasedIssues) {
    return;
  }

  await closeReleasedIssuesSafely(newVersion, true);
}

/**
 * Reads the GitHub URL of `origin`, the repository the release is published to, which a bare `#n` reference in the
 * generated section links to.
 *
 * @returns A {@link Promise} that resolves to `https://github.com/<owner>/<repo>`, or `null` when `origin` is missing
 * or not a GitHub repository, in which case the references stay bare text.
 */
export async function readOriginRepositoryUrl(): Promise<null | string> {
  const originUrl = await execFromRoot(['git', 'config', '--get', 'remote.origin.url'], { isQuiet: true, shouldIgnoreExitCode: true });
  const slug = parseGitHubRemoteSlug(originUrl);
  return slug === null ? null : `https://github.com/${slug}`;
}
/**
 * Continues a release that stopped after its local tag: a failed push, a GitHub outage, Ctrl+C. Run it with the
 * release branch checked out at the tagged commit, which is where the stopped release left it
 * (`npm run release '--' <version> --resume`).
 *
 * Every step checks origin first and skips what is already there (see {@link continueRelease}): the branch is pushed
 * without force when origin's lacks the release commit, the tag when origin has none (one naming another commit is
 * refused), the GitHub release is created when none exists, and the issues it carries are closed. A stop reports
 * the same way {@link updateVersion}'s does.
 *
 * @param version - The version whose tag exists locally.
 * @param options - The {@link ResumeReleaseOptions}.
 * @returns A {@link Promise} that resolves when the release is complete.
 */
export async function resumeRelease(version: string, options: ResumeReleaseOptions = {}): Promise<void> {
  const {
    getReleaseAssetPaths = getNpmPackReleaseAssetPaths,
    prepareGitHubRelease,
    shouldCloseReleasedIssues = true,
    shouldPublishBeforePush = false
  } = options;

  if (getVersionUpdateType(version) !== VersionUpdateType.Manual) {
    throw new Error(`--resume continues the release of one version, so it takes that version (x.y.z[-suffix]), not '${version}'.`);
  }

  await assertGitInstalled();
  await assertGitHubCliInstalled();
  const branch = await execFromRoot(['git', 'branch', '--show-current'], { isQuiet: true });
  const tagSha = await assertReleaseResumable({ branch, version });
  const progress = new ReleaseProgress({ branch, shouldPublishBeforePush, version });
  await runReleaseSteps(progress, () =>
    continueRelease({
      closeIssues: () => closeReleasedIssuesSafely(version, shouldCloseReleasedIssues),
      progress,
      async publishRelease() {
        await prepareGitHubRelease?.(version);
        await publishGitHubRelease(version, { getReleaseAssetPaths, shouldCloseReleasedIssues: false, shouldVerifyRelease: shouldPublishBeforePush });
      },
      tagSha
    }));
  await syncGitHubDescriptionAfterRelease(options.shouldSyncGitHubDescription);
}

/**
 * Reads one first-parent commit into the parts both changelog styles render: the line {@link toChangelogEntry}
 * describes, the issue references it does not already show, the text of its breaking-change footers, and what else the
 * body says.
 *
 * @param commitMessage - The full commit message.
 * @returns The parts, with bare URLs in the entry, the notes and the detail lines autolinked.
 */
export function toChangelogCommitEntry(commitMessage: string): ChangelogCommitEntry {
  const lines = commitMessage.split(/\r?\n/).filter(Boolean);
  const subject = lines[0] ?? '';
  const bodyLines = lines.slice(1);
  const liftedLine = MERGE_SUBJECT_REG_EXP.test(subject) ? bodyLines.find((line) => !parseIssueReferenceLine(line)) : undefined;
  const entry = liftedLine ?? subject;
  const expandedEntry = expandContinuedIssueReferences(entry);
  const references = new Set<string>();
  for (const reference of bodyLines.flatMap((line) => parseIssueReferenceLine(line) ?? [])) {
    if (reference.spellings.every((spelling) => !new RegExp(String.raw`(?<![\w/])${escapeRegExp(spelling)}(?!\d)`).test(expandedEntry))) {
      references.add(reference.rendered);
    }
  }

  // A reference line or a footer ends the paragraph it follows, exactly as a blank line does.
  const detailText = splitBreakingChangeFooters(commitMessage).otherLines
    .map((line) => line === liftedLine || parseIssueReferenceLine(line) ? '' : line.trim())
    .join('\n');
  const detailLines = detailText.split(/\n{2,}/).map((paragraph) => paragraph.trim().replaceAll('\n', ' ')).filter(Boolean);
  return {
    breakingNotes: readBreakingChangeNotes(commitMessage).map(({ items, text }) => ({ items: items.map((item) => autolinkBareUrls(item)), text: autolinkBareUrls(text) })),
    detailLines: detailLines.map((line) => autolinkBareUrls(line)),
    entry: autolinkBareUrls(entry),
    hasBreakingFooter: hasBreakingChangeFooter(commitMessage),
    references: [...references]
  };
}

/**
 * Lists the messages one first-parent commit puts into a generated changelog section: its own, then those of the
 * commits it carries as a merge that {@link selectOutrankingEntries} keeps, so a `feat` or `fix` landed inside a merge
 * of a lower-ranked type is listed under its own section rather than lost behind the merge's subject. Its own
 * message is the one {@link withCarriedBreakingChangeFooters} returns.
 *
 * @param message - The first-parent commit's full message.
 * @param carriedMessages - The messages of the non-merge commits it brought in as a merge, in `git log` order.
 * @returns The messages to render, in order.
 */
export function toChangelogCommitMessages(message: string, carriedMessages: readonly string[]): string[] {
  const carried = carriedMessages.map((carriedMessage) => ({ entry: toChangelogCommitEntry(carriedMessage), message: carriedMessage }));
  const selected = new Set(selectOutrankingEntries(toChangelogCommitEntry(message), carried.map(({ entry }) => entry)));
  return [withCarriedBreakingChangeFooters(message, carriedMessages), ...carried.filter(({ entry }) => selected.has(entry)).map(({ message: carriedMessage }) => carriedMessage)];
}

/**
 * Maps the values `parseArgs` reports for {@link VERSION_ARGUMENT_OPTIONS} onto {@link UpdateVersionOptions}.
 *
 * @param values - The parsed values.
 * @returns The options.
 */
export function toUpdateVersionOptions(values: VersionArgumentValues): UpdateVersionOptions {
  return {
    changelogFilePath: values['changelog-file'],
    changelogStyle: toChangelogStyle(values['changelog-style']) ?? undefined,
    shouldBuild: !(values['no-build'] ?? false),
    shouldCheckToolkits: !(values['no-toolkit-check'] ?? false),
    shouldCloseReleasedIssues: !(values['no-issue-closing'] ?? false),
    shouldDryRun: values['dry-run'] ?? false,
    shouldEditChangelog: !(values['no-changelog-editing'] ?? false),
    shouldRelease: !(values['no-release'] ?? false),
    shouldResume: values.resume ?? false,
    shouldRunChecks: !(values['no-checks'] ?? false),
    shouldSyncGitHubDescription: !(values['no-github-description'] ?? false),
    shouldVerifyCommit: !(values['no-commit-verification'] ?? false)
  };
}

/**
 * Updates the changelog file with new version information and commit messages.
 *
 * This function reads the current changelog, appends new entries for the latest version,
 * and prompts the user to review the changes.
 *
 * The review happens on a scratch copy in the OS temporary folder, and the repository's own
 * `CHANGELOG.md` is written only once the review is over — so interrupting the review leaves the
 * repository untouched.
 *
 * @param newVersion - The new version number to be added to the changelog.
 * @param options - The {@link UpdateChangelogOptions} controlling the changelog review behavior.
 * @returns A {@link Promise} that resolves when the changelog update is complete.
 */
export async function updateChangelog(newVersion: string, options: UpdateChangelogOptions = {}): Promise<void> {
  await writeChangelog(await prepareChangelog(newVersion, { ...options, readCredits: createReleaseCreditsReader() }));
}

/**
 * Updates the version of the project based on the specified update type.
 *
 * This function performs a series of tasks to handle version updates:
 * 1. Validates the version update type.
 * 2. Checks if Git and GitHub CLI are installed.
 * 3. Verifies that the interactive changelog review, if one is due, can actually be answered.
 * 4. Verifies that the bump is not lower than the commits since the last tag force it to be, and runs the release
 *    preflight (`release-preflight.ts`): default branch, in step with `origin`, no existing tag, gh write access.
 * 5. Verifies that the Git repository is clean.
 * 6. Runs spellcheck and linting.
 * 7. Builds the project.
 * 8. Settles the changelog — the only step that can block on a human, and deliberately the last one before
 *    anything is written, so an interrupt here leaves the working tree clean and the release re-runnable.
 *    The settled text is linted here too: `lint:md` ran in step 6, before a character of it existed.
 * 9. Updates version in files (and in whatever {@link UpdateVersionOptions.updateVersionInExtraFiles} adds), then
 *    writes the settled changelog.
 * 10. Adds updated files to Git, tags the commit, and pushes to the repository.
 * 11. Prepares and publishes a GitHub release.
 * 12. Closes the issues the release carries, with a link to it.
 *
 * With {@link UpdateVersionOptions.shouldPublishBeforePush}, preparation and asset validation precede
 * the tag push. Publication and verification then precede the branch push, and issue closing remains last.
 *
 * From the first file edit to the release commit, Ctrl+C restores the edited files. A failure or Ctrl+C after the
 * tag reports what is on origin and the command that continues; with {@link UpdateVersionOptions.shouldResume}
 * this function continues a stopped release instead (see {@link resumeRelease}). With
 * {@link UpdateVersionOptions.shouldDryRun} it stops after step 9, prints the diff and restores the edited files.
 *
 * @param versionUpdateType - The type of version update to perform (major, minor, patch, premajor, preminor, prepatch, prerelease, or x.y.z[-suffix]).
 * @param options - The {@link UpdateVersionOptions} controlling the release behavior.
 * @returns A {@link Promise} that resolves when the version update is complete.
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- Every consumer's `scripts/version.ts` calls this positional signature; folding the type into the options would break them all.
export async function updateVersion(versionUpdateType?: string, options: UpdateVersionOptions = {}): Promise<void> {
  const {
    changelogFilePath,
    changelogStyle,
    getReleaseAssetPaths = getNpmPackReleaseAssetPaths,
    prepareGitHubRelease,
    shouldBuild = true,
    shouldCloseReleasedIssues = true,
    shouldEditChangelog = true,
    shouldPublishBeforePush = false,
    shouldRelease = true,
    shouldRunChecks = true,
    shouldVerifyCommit = true,
    updateVersionInExtraFiles
  } = options;

  if (options.shouldResume) {
    assertNotDryRun(options.shouldDryRun === true);
    const packageJson = await readPackageJson();
    await resumeRelease(versionUpdateType ?? packageJson.version ?? '', options);
    return;
  }

  if (!versionUpdateType) {
    const npmOldVersion = process.env['npm_old_version'];
    const npmNewVersion = process.env['npm_new_version'];

    if (npmOldVersion && npmNewVersion) {
      await updateVersionInFiles(npmOldVersion);
      await updateVersion(npmNewVersion, options);
      return;
    }

    throw new Error('No version update type provided');
  }

  validate(versionUpdateType);
  await assertGitInstalled();
  await assertGitHubCliInstalled();
  // Checked here, before the checks and the build, rather than at the changelog step itself: a non-interactive
  // caller learns in seconds instead of paying for the whole preflight and only then blocking on an editor
  // window nobody will ever close.
  assertChangelogStepIsNonBlocking(changelogFilePath, shouldEditChangelog);
  // Same placement, same reason. Deliberately NOT under `shouldRunChecks`: that flag buys a fast release by
  // skipping the VERIFICATION of the code, and this is a correctness gate on the release itself — the bump
  // a `--no-checks` release ships is as public, and as unfixable afterwards, as any other.
  await assertVersionUpdateTypeMeetsBumpFloor(versionUpdateType);
  // Same placement, same reason: a changelog section nobody will review is fully known before the gate, and a subject it
  // fails on is already pushed, so learning that after the preflight only costs the preflight.
  // It reads the credits in every case, and the changelog step below reuses them.
  const readCredits = createReleaseCreditsReader();
  await assertNonInteractiveChangelogIsPublishable(versionUpdateType, { changelogFilePath, changelogStyle, readCredits, shouldEditChangelog });
  // Same placement, same reason: the branch, origin, the tag and gh's access are known now, and each used to surface
  // only at the push or at `gh release create`, after the gate and sometimes after the release was already public.
  await assertReleasePreflight({
    newVersion: await getNewVersion(versionUpdateType),
    shouldCheckRemote: shouldRelease,
    shouldCheckToolkits: options.shouldCheckToolkits
  });

  if (shouldRunChecks) {
    await assertGitRepoClean();
  }

  // Read before the gate, so a checkout switched at any point of the release is caught after the commit.
  const startHead = await readGitHeadState();

  // The rest of the preflight IS `npm run gate`, not a copy of it: a check added to the gate is reachable
  // from the branch and from the release by construction, instead of by two lists happening to agree.
  // The clean-repo assertion above stays here, because the gate is run on a dirty tree on purpose.
  // The build is a prerequisite for publishing, not a verification check, so it runs unless `shouldBuild` is `false` — this keeps the released artifacts in sync with the current code even on a fast release.
  await gate({
    shouldBuild,
    shouldRunChecks,
    shouldRunIntegrationTests: true
  });

  const newVersion = await getNewVersion(versionUpdateType);

  // The changelog is settled BEFORE anything is written, because this is the only step that can block on a
  // human. Interrupting it therefore leaves the working tree pristine and the whole release re-runnable,
  // instead of stranding a bumped-but-uncommitted tree that `assertGitRepoClean` then refuses to re-release.
  const newChangeLog = await prepareChangelog(newVersion, {
    changelogFilePath,
    changelogStyle,
    readCredits,
    shouldEditChangelog
  });

  await editReleaseFiles({
    newChangeLog,
    newVersion,
    shouldDryRun: options.shouldDryRun === true,
    shouldVerifyCommit,
    updateVersionInExtraFiles
  });

  // Read from `options` rather than destructured with a default like the other flags: the default is one more branch,
  // which would put this function over the complexity limit.
  if (options.shouldDryRun) {
    writeDryRunSummary(newVersion, shouldRelease ? startHead.branch : null);
    return;
  }
  // The tag names the verified commit rather than whatever `HEAD` is by the time `git tag` runs.
  const releaseCommitSha = await assertReleaseCommitLanded(newVersion, startHead, 'tagging');
  await addGitTag(newVersion, releaseCommitSha);

  if (!shouldRelease) {
    getLibDebugger('Version')(
      'Skipping git push and GitHub release (--no-release). The version bump, changelog, commit, and tag have been created locally. '
        + `To publish them later, run: ${getResumeCommand(newVersion)}`
    );
    return;
  }

  const progress = new ReleaseProgress({ branch: startHead.branch, shouldPublishBeforePush, version: newVersion });
  await runReleaseSteps(progress, async () => {
    if (shouldPublishBeforePush) {
      await prepareGitHubRelease?.(newVersion);
      const filePaths = await resolveReleaseAssetPaths(getReleaseAssetPaths, true);
      await assertReleaseCommitLanded(newVersion, startHead, 'pushing');
      await assertBranchNotBehindOrigin({ branch: startHead.branch, newVersion, startSha: startHead.sha });
      const tagCommitSha = await execFromRoot(['git', 'rev-parse', `refs/tags/${newVersion}^{}`], { isQuiet: true });
      if (tagCommitSha !== releaseCommitSha) {
        throw new Error(`Refusing to push ${newVersion}: its tag no longer names the verified release commit.`);
      }
      await progress.run('push-tag', async () => {
        await execFromRoot(['git', 'push', 'origin', `refs/tags/${newVersion}:refs/tags/${newVersion}`], { isQuiet: true });
      });
      await progress.run('publish-release', () =>
        publishGitHubRelease(newVersion, {
          getReleaseAssetPaths: () => Promise.resolve(filePaths),
          shouldCloseReleasedIssues: false,
          shouldVerifyRelease: true
        }));
      await assertReleaseCommitLanded(newVersion, startHead, 'pushing');
      await progress.run('push-branch', async () => {
        await execFromRoot(['git', 'push', 'origin', `${releaseCommitSha}:refs/heads/${startHead.branch}`], { isQuiet: true });
      });
      await progress.run('close-issues', () => closeReleasedIssuesSafely(newVersion, shouldCloseReleasedIssues));
      return;
    }

    await assertReleaseCommitLanded(newVersion, startHead, 'pushing');
    await assertBranchNotBehindOrigin({ branch: startHead.branch, newVersion, startSha: startHead.sha });
    // What `gitPush(newVersion)` does, one step at a time, so a stop can say which of the two reached origin.
    await progress.run('push-branch', async () => {
      await execFromRoot(['git', 'push'], { isQuiet: true });
    });
    await progress.run('push-tag', async () => {
      await execFromRoot(['git', 'push', '--force', 'origin', `refs/tags/${newVersion}:refs/tags/${newVersion}`], { isQuiet: true });
    });
    await progress.run('publish-release', async () => {
      await prepareGitHubRelease?.(newVersion);
      await publishGitHubRelease(newVersion, { getReleaseAssetPaths, shouldCloseReleasedIssues: false });
    });
    await progress.run('close-issues', () => closeReleasedIssuesSafely(newVersion, shouldCloseReleasedIssues));
  });
  await syncGitHubDescriptionAfterRelease(options.shouldSyncGitHubDescription);
}

/**
 * Updates the version in `package.json` and, where they exist, `package-lock.json` and `npm-shrinkwrap.json`.
 *
 * @param newVersion - The new version string to update in the files.
 * @returns A {@link Promise} that resolves when the update is complete.
 */
export async function updateVersionInFiles(newVersion: string): Promise<void> {
  await editPackageJson((packageJson) => {
    packageJson.version = newVersion;
  });

  await editPackageLockJson(update, { shouldSkipIfMissing: true });
  await editNpmShrinkWrapJson(update, { shouldSkipIfMissing: true });

  function update(packageLockJson: PackageLockJson): void {
    packageLockJson.version = newVersion;
    const defaultPackage = packageLockJson.packages?.[''];
    if (defaultPackage) {
      defaultPackage.version = newVersion;
    }
  }
}

/**
 * Validates the version update type to ensure it is either a recognized type
 * or a valid manual version string.
 *
 * @param versionUpdateType - The version update type to validate.
 * @throws Error if the version update type is invalid.
 */
export function validate(versionUpdateType: string): void {
  if (getVersionUpdateType(versionUpdateType) === VersionUpdateType.Invalid) {
    throw new Error(
      'Invalid version update type. Please use \'major\', \'minor\', \'patch\', \'premajor\', \'preminor\', \'prepatch\', \'prerelease\', or \'x.y.z[-suffix]\' format.'
    );
  }
}

/**
 * Gives a breaking merge commit the breaking-change footers of the commits it carries, when its own message has none.
 *
 * A merge's subject says that something breaks (`feat!: re #12`), while the footer saying what and how to migrate is
 * usually on the branch commit, which the changelog does not list beside a merge of the same rank. A merge that has a
 * footer of its own, and one that is not breaking, stay as they are.
 *
 * @param message - The first-parent commit's full message.
 * @param carriedMessages - The messages of the non-merge commits it brought in as a merge.
 * @returns The message, with the carried footers at its end.
 */
export function withCarriedBreakingChangeFooters(message: string, carriedMessages: readonly string[]): string {
  if (!isBreakingChangelogEntry(toChangelogCommitEntry(message)) || readBreakingChangeNotes(message).length > 0) {
    return message;
  }

  const footers = carriedMessages.flatMap((carriedMessage) => splitBreakingChangeFooters(carriedMessage).footers).map((footer) => footer.join('\n'));
  return [message.trimEnd(), ...footers].join('\n\n');
}

/**
 * Refuses a changelog whose NEW section leaves out a merged pull request of another person, or its author. A generated
 * section always names both, so what reaches here without them is prepared notes or a review that dropped them.
 *
 * @param changelogContent - The full composed `CHANGELOG.md` content.
 * @param version - The version whose section is about to be published.
 * @param readCredits - Reads the credits.
 * @returns A {@link Promise} that resolves when every contributor is credited.
 */
async function assertChangelogCreditsPullRequests(changelogContent: string, version: string, readCredits: ReadReleaseCredits): Promise<void> {
  const credits = await readCredits(await resolveReleaseCreditsScope());
  const missing = findMissingPullRequestCredits(extractChangelogSection(changelogContent, version), credits.flat());
  if (missing.length === 0) {
    return;
  }

  throw new Error(
    `The ${version} section of ${RepoPaths.ChangelogMd} does not credit every contributor whose pull request it ships.`
      + ' End the entry that describes each of these pull requests with its credit:\n'
      + `${missing.map((credit) => renderPullRequestCredits('', [credit]).trim()).join('\n')}\n`
      + 'Nothing has been written yet, so add that to the release notes and re-run the release.'
  );
}

/**
 * Refuses a changelog whose NEW section matches one of the maintainer's own unpublished forbidden patterns.
 *
 * Every commit subject since the last tag ships verbatim into the new section, so a subject that carries
 * vocabulary private to the maintainer — an internal tracker id, a private project short name — lands in a
 * checked-in, published file inside the release commit, where nothing ever looks at it again. The list of what
 * counts as private cannot live in this library or in the repository without publishing the very thing it
 * protects, so it comes from the file {@link FORBIDDEN_PATTERNS_FILE_ENV_VARIABLE} names, and this is a no-op
 * wherever that is not configured.
 *
 * Like {@link assertChangelogHasNoMergeSubjects}, only the section being published is scanned, and the throw
 * comes before anything is written.
 *
 * @param changelogContent - The full composed `CHANGELOG.md` content.
 * @param version - The version whose section is about to be published.
 * @returns A {@link Promise} that resolves when the section is clean.
 */
async function assertChangelogHasNoForbiddenPatterns(changelogContent: string, version: string): Promise<void> {
  const patterns = await readForbiddenPatterns();
  const matches = findForbiddenPatternMatches(extractChangelogSection(changelogContent, version), patterns);

  if (matches.length === 0) {
    return;
  }

  throw new Error(
    `The ${version} section of ${RepoPaths.ChangelogMd} matches a pattern from the file`
      + ` ${FORBIDDEN_PATTERNS_FILE_ENV_VARIABLE} names:\n`
      + `${matches.map(({ line, match }) => `${line}    <- ${match}`).join('\n')}\n`
      + 'Nothing has been written yet. Supply release notes that say the same thing without it, with'
      + ' `--changelog-file <path>`, or remove it at the interactive review, and re-run the release.'
  );
}

/**
 * Refuses a changelog whose NEW section still carries an entry that reads as a merge subject git wrote itself.
 *
 * The convention this enforces is that a non-ff merge takes the same Conventional-Commits subject as the branch
 * commit it lands. Nothing used to hold it: for a non-ff merge the first-parent commit is the merge commit, so a
 * default subject ships verbatim, publishing a bare branch name (`Merge branch 'fix-the-thing'`) as a changelog
 * entry — which says nothing about what changed, and on a branch named after a private tracker item decodes to
 * nothing at all for a reader. The interactive review was the de facto catch, and `--no-changelog-editing`, the
 * flag an unattended release actually uses, skips it; one sweep across this workspace found twelve such
 * published entries in a single repository.
 *
 * Only the section being published is scanned, so an entry already shipped under an older version cannot block
 * every future release. {@link toChangelogEntry} has already rewritten every merge that had a body to rewrite
 * from, so what reaches here is a merge whose author wrote nothing at all — which no rewrite can invent, and
 * which is therefore worth stopping the release for.
 *
 * @param changelogContent - The full composed `CHANGELOG.md` content.
 * @param version - The version whose section is about to be published.
 */
function assertChangelogHasNoMergeSubjects(changelogContent: string, version: string): void {
  const BULLET_REG_EXP = /^- /;
  const offendingEntries = extractChangelogSection(changelogContent, version)
    .split('\n')
    .filter((line) => MERGE_SUBJECT_REG_EXP.test(line.replace(BULLET_REG_EXP, '')));

  if (offendingEntries.length === 0) {
    return;
  }

  throw new Error(
    `The ${version} section of ${RepoPaths.ChangelogMd} carries a merge subject git wrote itself:\n`
      + `${offendingEntries.join('\n')}\n`
      + 'Such an entry publishes a branch name instead of saying what shipped. Give the merge commit the same'
      + ' subject as the branch commit it lands (`git commit --amend` on the merge, then re-run the release), or'
      + ' supply the release notes yourself with `--changelog-file <path>`.'
  );
}

/**
 * Refuses a changelog whose NEW section has a line written in a non-Latin script.
 *
 * An issue-closing `re #<n>` merge is listed by the issue title its body carries, and a title copied word for word is
 * in whatever language its reporter wrote. Such an entry was once published to readers who could not read it. The
 * commit-msg hook refuses the message too, but a merge made with the hooks off never runs it.
 *
 * @param changelogContent - The full composed `CHANGELOG.md` content.
 * @param version - The version whose section is about to be published.
 */
function assertChangelogIsInEnglish(changelogContent: string, version: string): void {
  const lines = findNonEnglishLines(extractChangelogSection(changelogContent, version));
  if (lines.length === 0) {
    return;
  }

  throw new Error(
    `The ${version} section of ${RepoPaths.ChangelogMd} has lines that are not in English:\n`
      + `${lines.join('\n')}\n`
      + 'Nothing has been written yet. Supply release notes with an English translation of them, with'
      + ' `--changelog-file <path>`, or translate them at the interactive review, and re-run the release.'
  );
}

/**
 * Refuses a changelog whose NEW section is empty, a compare link alone or a raw list of commit subjects, whatever
 * {@link ChangelogStyle} produced it. The GitHub release body is that section plus a compare link, so this also keeps
 * an unreadable release body from being published.
 *
 * @param changelogContent - The full composed `CHANGELOG.md` content.
 * @param version - The version whose section is about to be published.
 */
function assertChangelogSectionIsReadable(changelogContent: string, version: string): void {
  assertReleaseNotesAreReadable(
    extractChangelogSection(changelogContent, version),
    `The ${version} section of ${RepoPaths.ChangelogMd}`,
    'Nothing has been written yet. Supply release notes written for a reader with `--changelog-file <path>`, or'
      + ' rewrite the section at the interactive review, and re-run the release.'
  );
}

/**
 * Refuses a release that would have to stop at the interactive changelog review with nobody there to
 * finish it. Called from the preflight so the refusal costs seconds, not the whole check-and-build gate.
 *
 * @param changelogFilePath - The path to the prepared release notes, or `undefined` when there is none.
 * @param shouldEditChangelog - Whether the generated changelog is meant to be reviewed interactively.
 */
function assertChangelogStepIsNonBlocking(changelogFilePath: string | undefined, shouldEditChangelog: boolean): void {
  if (changelogFilePath !== undefined || !shouldEditChangelog || process.stdin.isTTY) {
    return;
  }

  throw new Error(
    'The interactive changelog review needs a terminal, and this process has none, so the release would block forever.'
      + ' Pass `--changelog-file <path>` to supply prepared release notes, or `--no-changelog-editing` to accept the'
      + ' changelog generated from the commit messages as is.'
  );
}

/**
 * Runs the checks {@link prepareChangelog} runs on a changelog nobody will review, before the gate rather than
 * after it.
 *
 * Without an interactive review (`--no-changelog-editing`, or `--changelog-file`), the new section is fully decided
 * by what is already committed, so every check `prepareChangelog` would throw on can be answered in seconds. A
 * release once passed its whole 25-minute preflight and was then refused by `lint:md` over a pushed commit subject
 * it could have named at the start. With a review due, no text is checked here, because the author can still fix
 * a finding in the editor. The credits are read all the same, so GitHub refusing them stops the release now and not
 * after the gate.
 *
 * @param versionUpdateType - The requested version update type.
 * @param options - Where the section body comes from and whether the interactive review was asked for.
 * @returns A {@link Promise} that resolves when the section would pass, and rejects naming what it fails on.
 */
async function assertNonInteractiveChangelogIsPublishable(versionUpdateType: string, options: ComposeChangelogOptions): Promise<void> {
  const { changelogFilePath, readCredits, shouldEditChangelog = true } = options;
  if (isChangelogReviewDue(changelogFilePath, shouldEditChangelog)) {
    await readCredits(await resolveReleaseCreditsScope());
    return;
  }

  const newVersion = await getNewVersion(versionUpdateType);
  const changelog = await composeChangelogNobodyReviews(newVersion, options);
  const findings = await getChangelogSectionFindings(changelog, newVersion);
  if (findings.length > 0) {
    throw toChangelogFindingsError(findings, newVersion);
  }

  assertChangelogHasNoMergeSubjects(changelog, newVersion);
  await assertChangelogHasNoForbiddenPatterns(changelog, newVersion);
  assertChangelogIsInEnglish(changelog, newVersion);
  assertChangelogSectionIsReadable(changelog, newVersion);
  await assertChangelogCreditsPullRequests(changelog, newVersion, readCredits);
}

function assertNotDryRun(shouldDryRun: boolean): void {
  if (shouldDryRun) {
    throw new Error('--dry-run cannot be combined with --resume: a resumed release only pushes and publishes, which a dry run never does.');
  }
}

/**
 * Refuses a release whose bump is LOWER than the commits it is about to publish force it to be.
 *
 * The rule this enforces is old and was written down after `96.5.1` shipped six unreleased `feat:` commits as
 * a patch: choose the bump from the whole range since the last tag, never from the change you happen to be
 * working on. It did not hold — `105.1.0` of this library is a MINOR carrying `feat(vitest-config)!`, so every
 * consumer on a caret range took a breaking change with no version signal — and it could not hold, because it
 * asked a human to scan a range and then type a bump that nothing compared against what the scan would have
 * found. This is that comparison, at the one moment the rule is being broken.
 *
 * It refuses only a bump that is too LOW. A deliberately higher one — a major cut to signal a break late, a
 * minor for a range of pure `fix`es — passes untouched, and there is no flag to switch the gate off: an
 * opt-out is what gets reached for reflexively, and the legitimate escape (bump higher) already exists.
 *
 * Called from the preflight rather than at the bump itself, so a refusal costs seconds instead of the whole
 * check-and-build gate, and nothing has been written when it throws.
 *
 * @param versionUpdateType - The version update type the release was asked for.
 */
async function assertVersionUpdateTypeMeetsBumpFloor(versionUpdateType: string): Promise<void> {
  const versionDebugger = getLibDebugger('Version');
  const lastTag = await resolveLastReleasedTag(await readPreviousChangelogLines());

  // No baseline, no range, no floor. This is a first release, or one whose previous tag was deleted — the
  // changelog step falls back to the full history there, and deriving a floor from the full history of a repo
  // about to cut `1.0.0` would refuse it over commits that predate the concept of a published surface.
  if (!lastTag) {
    versionDebugger('No previous release tag resolved, so the bump floor is not derived. The bump is taken as given.');
    return;
  }

  const bumpFloor = await getBumpFloor(`${lastTag}..HEAD`);
  const floorLevel = bumpFloor.level;
  if (floorLevel === VersionUpdateType.Patch) {
    return;
  }

  const newVersion = await getNewVersion(versionUpdateType);
  const takenLevel = toEffectiveBumpLevel(lastTag, newVersion);

  // An unparsable baseline or target is not this gate's business to fail a release over. It can only happen
  // for a tag that is not a version at all, which every other step here would have its own trouble with.
  if (!takenLevel) {
    versionDebugger(`Could not compare '${newVersion}' against the previous tag '${lastTag}', so the bump floor is not enforced.`);
    return;
  }

  if (isBumpLevelAtLeast(takenLevel, floorLevel)) {
    return;
  }

  throw toBumpFloorError(bumpFloor, {
    lastTag,
    newVersion,
    takenLevel,
    versionUpdateType
  });
}

/**
 * Reports issue-closing failures without failing an already published release.
 *
 * @param newVersion - The published version whose issues should close.
 * @param shouldClose - Whether to close the issues after successful delivery.
 */
async function closeReleasedIssuesSafely(newVersion: string, shouldClose: boolean): Promise<void> {
  if (!shouldClose) {
    return;
  }
  try {
    const failedNumbers = await closeReleasedIssues({ newVersion });
    if (failedNumbers.length > 0) {
      console.warn(
        `The ${newVersion} release is published in full; only the issues ${failedNumbers.map((issueNumber) => `#${String(issueNumber)}`).join(', ')} could not be processed (see above). Do not run the release again: finish those issues by hand.`
      );
    }
  } catch (error) {
    console.warn(`The ${newVersion} release is published, but closing the issues it carries failed: ${errorToString(error)}`);
  }
}

/**
 * Composes the new `CHANGELOG.md` content — the new section from the commits since the last tag, or from the
 * prepared notes, above the previous sections — without reviewing, checking or writing it.
 *
 * @param newVersion - The new version number the changelog section is written for.
 * @param options - The {@link ComposeChangelogOptions} saying where the section body comes from and how it is laid out.
 * @returns A {@link Promise} that resolves to the composed content.
 */
async function composeChangelog(newVersion: string, options: ComposeChangelogOptions): Promise<string> {
  const { changelogFilePath, changelogStyle = 'grouped', readCredits } = options;
  const previousChangelogLines = await readPreviousChangelogLines();

  let newChangeLog = `# CHANGELOG\n\n## ${newVersion}\n\n`;

  if (changelogFilePath === undefined) {
    const commitRange = await resolveChangelogRange(previousChangelogLines);
    const commitMessagesString = await execFromRoot(`git log ${commitRange} --format=%B --first-parent -z`, { isQuiet: true });
    const repositoryUrl = await readOriginRepositoryUrl();
    const carriedMessages = await readCarriedCommitMessages(commitRange, (gitArguments) => execFromRoot(['git', ...gitArguments], { isQuiet: true }));
    const credits = await readCredits({ range: commitRange, repositoryUrl });
    const entries = commitMessagesString
      .split('\0')
      .filter(Boolean)
      .flatMap((commitMessage, index) =>
        toChangelogCommitMessages(commitMessage, carriedMessages[index] ?? []).map((message, messageIndex): ChangelogCommitEntry => ({
          ...toChangelogCommitEntry(message),
          // The first message is the landing commit's own; the ones it carries follow it.
          credits: messageIndex === 0 ? credits[index] ?? [] : []
        }))
      );

    if (changelogStyle === 'grouped') {
      newChangeLog += `${renderGroupedChangelogSection(entries, { repositoryUrl })}\n`;
    } else {
      for (const entry of entries) {
        const line = linkTrailingIssueReferences(autolinkBareUrls(toChangelogEntry(entry)), repositoryUrl);
        newChangeLog += `- ${renderPullRequestCredits(line, entry.credits)}\n`;
      }
    }

    newChangeLog += await getCreditedAuthorsSpellingDirective(credits.flat());
  } else {
    const preparedNotes = await readFile(changelogFilePath, 'utf-8');
    newChangeLog += `${replaceAll({ $string: preparedNotes, replacer: '\n', searchValue: '\r\n' }).trim()}\n`;
  }

  if (previousChangelogLines.length > 0) {
    newChangeLog += '\n';
    for (const line of previousChangelogLines) {
      newChangeLog += `${line}\n`;
    }
  }

  return newChangeLog;
}

/**
 * Composes the new `CHANGELOG.md` content for a release nobody reviews, applying `lint:md:fix`'s fixes to a section
 * generated from commit subjects.
 *
 * A subject can fail `lint:md` without anyone having had the chance to fix it: a `--no-ff` merge is made with
 * `HUSKY=0`, so commitlint never sees it, and an issue-closing merge takes the issue title verbatim. An Obsidian
 * plugin's subject naming the plugin without backticks stopped a release that way three times, after the whole
 * preflight. Whatever the repository's configuration can fix is fixed here, and what it cannot is still refused by
 * the findings check that follows. Prepared notes are the author's reviewed text, so they are never rewritten, and
 * only the new section is touched, never a published one.
 *
 * @param newVersion - The new version number the changelog section is written for.
 * @param options - The {@link ComposeChangelogOptions} saying where the section body comes from and how it is laid out.
 * @returns A {@link Promise} that resolves to the composed content.
 */
async function composeChangelogNobodyReviews(newVersion: string, options: ComposeChangelogOptions): Promise<string> {
  const changelog = await composeChangelog(newVersion, options);
  if (options.changelogFilePath !== undefined) {
    return changelog;
  }

  const packageJson = await readPackageJson();
  if (!Object.keys(packageJson.scripts ?? {}).includes(LINT_MD_SCRIPT_NAME)) {
    return changelog;
  }

  const section = extractChangelogSection(changelog, newVersion);
  const { content, fixCount } = await fixMarkdownContent({
    content: toChangelogSectionDocument(changelog, newVersion),
    filePath: resolvePathFromRootSafe({ path: RepoPaths.ChangelogMd })
  });
  if (fixCount === 0) {
    return changelog;
  }

  console.warn(`Fixed ${String(fixCount)} markdownlint finding(s) in the generated ${newVersion} changelog section, so it differs from the commit subjects.`);
  const heading = `## ${newVersion}\n\n`;
  return changelog.replace(`${heading}${section}`, () => `${heading}${extractChangelogSection(content, newVersion)}`);
}

/**
 * Creates the reader of the credits a release gives. It asks GitHub once and answers from that read for as long as
 * `HEAD`, the released range and `origin` stay what they were.
 *
 * The credits are needed before the gate, to check the section, and again after it, to write the section. When the
 * second need asked GitHub again, a rate limit reached in between threw away every check that had passed.
 *
 * @returns The reader.
 */
function createReleaseCreditsReader(): ReadReleaseCredits {
  const creditsByState = new Map<string, PullRequestCredit[][]>();
  return async ({ range, repositoryUrl }) => {
    if (repositoryUrl === null) {
      return [];
    }

    const state = [await execFromRoot(['git', 'rev-parse', 'HEAD'], { isQuiet: true }), range, repositoryUrl].join('\n');
    const credits = creditsByState.get(state) ?? await readPullRequestCredits({ range, repositoryUrl, run: runCreditCommand });
    creditsByState.set(state, credits);
    return credits;
  };
}

function describeBranch(branch: string): string {
  return branch ? `branch '${branch}'` : 'a detached HEAD';
}

/**
 * Edits the version files and `CHANGELOG.md`, then makes the release commit, or, in a dry run, prints the diff of the
 * edits and restores them. From the first edit to the commit, Ctrl+C puts the edited files back, so the tree is clean
 * and the release can simply be run again.
 *
 * @param params - The {@link EditReleaseFilesParams}.
 * @returns A {@link Promise} that resolves when the commit is made or the dry run's files are restored.
 */
async function editReleaseFiles(params: EditReleaseFilesParams): Promise<void> {
  const { newChangeLog, newVersion, shouldDryRun, shouldVerifyCommit, updateVersionInExtraFiles } = params;
  const changesBeforeEdit = await readWorkingTreeChanges();
  const editGuard = guardReleaseInterrupt({
    async onInterrupt(write) {
      const restoredPaths = await restoreWorkingTreeChanges(changesBeforeEdit);
      const restoredList = restoredPaths.length > 0 ? ` (${restoredPaths.join(', ')})` : '';
      write(
        `Interrupted before the release commit: restored ${String(restoredPaths.length)} file(s) the release had edited${restoredList}. `
          + 'Nothing was committed or pushed; run the release again.'
      );
    }
  });
  try {
    await updateVersionInFiles(newVersion);
    await updateVersionInExtraFiles?.(newVersion);

    await writeChangelog(newChangeLog);
    if (shouldDryRun) {
      process.stdout.write(`\n${await renderWorkingTreeDiff(changesBeforeEdit)}\n`);
    } else {
      await addUpdatedFilesToGit(newVersion, { shouldVerifyCommit });
    }
  } finally {
    editGuard.stop();
    if (shouldDryRun) {
      await restoreWorkingTreeChanges(changesBeforeEdit);
    }
  }
}

function extractChangelogSection(changelogContent: string, version: string): string {
  const lines = changelogContent.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) => CHANGELOG_VERSION_HEADING_REG_EXP.exec(line)?.groups?.['version'] === version);
  if (headingIndex === -1) {
    return '';
  }

  const bodyStartIndex = headingIndex + 1;
  const nextHeadingOffset = lines.slice(bodyStartIndex).findIndex((line) => line.startsWith('## '));
  const bodyEndIndex = nextHeadingOffset === -1 ? lines.length : bodyStartIndex + nextHeadingOffset;
  return lines.slice(bodyStartIndex, bodyEndIndex).join('\n').trim();
}
/**
 * Finds the release a version is compared with: the highest version below it among its tags.
 *
 * @param tags - The tags the version's own tag contains, itself included. A tag that is not a version is skipped.
 * @param version - The version being released.
 * @returns The tag as written, or `null` when no lower version is tagged.
 */
function findPreviousVersionTag(tags: readonly string[], version: string): null | string {
  return tags
    .map((tag) => tag.trim())
    .filter((tag) => valid(tag) !== null && lt(tag, version))
    .sort((left, right) => compare(right, left))[0] ?? null;
}

/**
 * Derives the lowest bump a commit range may be published under, from the Conventional-Commits markers the
 * commits in it carry.
 *
 * A `!` before the subject's colon, or a `BREAKING CHANGE:` / `BREAKING-CHANGE:` footer, forces a major; a
 * `feat` type forces a minor; everything else — `fix`, `chore`, `docs`, `refactor`, an unparsable subject —
 * constrains nothing and yields a patch floor, which is no constraint at all.
 *
 * **Every commit in the range is read, deliberately NOT only the first-parent ones**, which is where this
 * differs from the changelog generated over the same range. The changelog is first-parent because it publishes
 * one line per landed change; a breaking change is breaking whichever parent it arrived on. Concretely,
 * {@link toChangelogEntry} lifts only the FIRST line of a merge body onto a default merge subject, so a
 * `BREAKING CHANGE:` footer written on a branch commit is invisible to the first-parent history — and a footer
 * is the one breaking signal Conventional Commits puts in the body rather than the subject. The cost of
 * reading everything is over-detection: a branch whose breaking commit was reworked into a non-breaking merge
 * still forces a major. That direction is safe — an over-bump costs a consumer nothing and the message names
 * the commit so the author can see exactly which one — and the other direction is the defect this exists for.
 *
 * @param commitRange - The git revision range to scan, e.g. `105.2.0..HEAD`.
 * @returns A {@link Promise} that resolves to the {@link BumpFloor} the range forces.
 */
async function getBumpFloor(commitRange: string): Promise<BumpFloor> {
  // `%H%n%B` puts the hash on its own first line and the full message under it, and `-z` separates the
  // commits with NUL — so nothing in a commit message can be mistaken for a record boundary.
  const output = await execFromRoot(['git', 'log', commitRange, '--format=%H%n%B', '-z'], { isQuiet: true });

  const forcingCommits = output
    .split('\0')
    .map((record) => toForcingCommit(record))
    .filter((forcingCommit) => forcingCommit !== null);

  return {
    forcingCommits,
    level: toHighestBumpLevel(forcingCommits)
  };
}

/**
 * Runs `lint:md`'s and `spellcheck`'s checks over the NEW section of a composed changelog, before any of it
 * reaches the repository.
 *
 * Only the new section is checked, and deliberately so. The honest check is the whole file, but it fails a
 * release on a defect in a section somebody shipped years ago — which is a release nobody can cut without
 * first fixing history, and is exactly how a changelog defect becomes a permanent blocker instead of a
 * two-minute fix. That is not hypothetical for the spelling half in particular: it is the state five
 * repositories in this workspace are in, each with a coined word already published in an old section. The new
 * section is the only part this release is responsible for.
 *
 * BOTH checks run over every settle, and neither short-circuits the other. An author who has a hard-wrapped
 * line and a coined word is told about both at once, in one round of the review, rather than fixing one and
 * being sent back for the other.
 *
 * Each half runs only where the project defines the script it stands for, just as {@link gate} runs that script
 * only where it is defined. A project with no `spellcheck` has no spelling configuration either, so `cspell` would
 * judge its release notes against the stock dictionaries alone and refuse the release over the plugin's own name:
 * a check the project never adopted, enforced only at release time.
 *
 * @param changelogContent - The full composed `CHANGELOG.md` content.
 * @param version - The version whose section is about to be published.
 * @returns A {@link Promise} that resolves to the findings, or an empty array when the section is clean.
 */
async function getChangelogSectionFindings(changelogContent: string, version: string): Promise<ChangelogFinding[]> {
  const content = toChangelogSectionDocument(changelogContent, version);
  const filePath = resolvePathFromRootSafe({ path: RepoPaths.ChangelogMd });
  const packageJson = await readPackageJson();
  const scriptNames = Object.keys(packageJson.scripts ?? {});

  const markdownlintFindings = scriptNames.includes(LINT_MD_SCRIPT_NAME)
    ? await lintMarkdownContent({
      content,
      filePath
    })
    : [];
  const spellingFindings = scriptNames.includes(SPELLCHECK_SCRIPT_NAME)
    ? await spellcheckContent({
      content,
      filePath
    })
    : [];

  return [
    ...markdownlintFindings.map((text) => ({
      scriptName: LINT_MD_SCRIPT_NAME,
      text
    })),
    ...spellingFindings.map((text) => ({
      scriptName: SPELLCHECK_SCRIPT_NAME,
      text
    }))
  ];
}

/**
 * Builds the `cspell` directive that lets a generated section thank contributors whose logins are not words. A login is
 * nobody's spelling mistake, and nobody is there to add it to the configuration in an unattended release, so the
 * document itself says to ignore it. The comment is not shown in the rendered changelog.
 *
 * @param credits - The credits the section renders.
 * @returns A {@link Promise} that resolves to the directive as a paragraph of its own, or an empty string when the
 * project has no `spellcheck` or it accepts every login.
 */
async function getCreditedAuthorsSpellingDirective(credits: readonly PullRequestCredit[]): Promise<string> {
  if (credits.length === 0) {
    return '';
  }

  const packageJson = await readPackageJson();
  if (!Object.keys(packageJson.scripts ?? {}).includes(SPELLCHECK_SCRIPT_NAME)) {
    return '';
  }

  const findings = await spellcheckContent({
    content: `${credits.map(({ author }) => `@${author}`).join('\n')}\n`,
    filePath: resolvePathFromRootSafe({ path: RepoPaths.ChangelogMd })
  });
  const words = new Set(findings.flatMap((finding) => /\((?<word>[^()]+)\)/.exec(finding)?.groups?.['word'] ?? []));
  return words.size === 0 ? '' : `\n<!-- cspell:ignore ${[...words].join(' ')} -->\n`;
}

/**
 * The default release assets: the project's `npm pack` tarball, written into `dist/`, and `dist/styles.css`.
 *
 * @returns The asset paths, relative to the project root.
 */
async function getNpmPackReleaseAssetPaths(): Promise<string[]> {
  const resultOutput = await execFromRoot(['npm', 'pack', '--pack-destination', RepoPaths.Dist, '--json'], { isQuiet: true });
  const result = parseNpmPackOutput(resultOutput);
  return [
    join(RepoPaths.Dist, result.filename),
    join(RepoPaths.Dist, RepoPaths.StylesCss)
  ];
}

/**
 * Extracts the body of one version's `CHANGELOG.md` section — everything between its `## <version>` heading
 * and whichever comes first, the next `## ` heading or the end of the file.
 *
 * Ending at the end of the file is not an edge case but the normal shape of a FIRST release: sections are
 * prepended, so the newest one is bounded by the previous release only once a previous release exists. The
 * regex this replaced required a trailing `\n\n##`, so every `1.0.0` silently published empty release notes.
 * The heading is `## <version>`, as this package writes it, or one of the forms a changelog kept by hand uses:
 * `## [<version>]`, `## v<version>`, either followed by a date.
 *
 * Terminating on `'## '` WITH its trailing space is what keeps an `###` sub-heading inside the section
 * instead of truncating it there.
 *
 * @param changelogContent - The full contents of `CHANGELOG.md`.
 * @param version - The version whose section to extract.
 * @returns The section body, trimmed, or an empty string when the changelog has no section for that version.
 */
/**
 * Reads the release body with {@link getReleaseNotes} and refuses one that is not human-readable. The changelog
 * section was checked when it was composed, but a release published by hand (`publishGitHubRelease` alone) or from a
 * changelog edited since reaches here without that check.
 *
 * @param newVersion - The version being released.
 * @returns A {@link Promise} that resolves to the release body.
 */
async function getReadableReleaseNotes(newVersion: string): Promise<string> {
  const releaseNotes = await getReleaseNotes(newVersion);
  assertReleaseNotesAreReadable(
    releaseNotes,
    `The GitHub release body for ${newVersion}`,
    `No release has been created. Rewrite the ${newVersion} section of ${RepoPaths.ChangelogMd} for a reader, then`
      + ` create the release with \`gh release create ${newVersion} --notes-file <notes>\`.`
  );
  return releaseNotes;
}

/**
 * Whether a bump reaches a floor.
 *
 * Spelled out rather than given numeric ranks, because three levels do not need an ordering scheme and a
 * `2 >= 3` in a release gate is one transposition away from silently passing everything. `floorLevel` excludes
 * {@link VersionUpdateType.Patch} for the same reason it is not tested for: a patch floor is no floor, and its
 * only caller has already returned by then — a branch that can only ever answer `true` is one nobody reads and
 * nothing covers.
 *
 * @param level - The {@link BumpLevel} actually taken.
 * @param floorLevel - The {@link BumpLevel} required.
 * @returns Whether `level` is at least `floorLevel`.
 */
function isBumpLevelAtLeast(level: BumpLevel, floorLevel: typeof VersionUpdateType.Major | typeof VersionUpdateType.Minor): boolean {
  return floorLevel === VersionUpdateType.Major
    ? level === VersionUpdateType.Major
    : level !== VersionUpdateType.Patch;
}

/**
 * Whether the release opens the interactive changelog review. Prepared notes are already the reviewed text, so
 * they never open an editor, whatever `shouldEditChangelog` says.
 *
 * @param changelogFilePath - The prepared notes, when the release was given them.
 * @param shouldEditChangelog - Whether the interactive review was asked for.
 * @returns Whether the review is due.
 */
function isChangelogReviewDue(changelogFilePath: string | undefined, shouldEditChangelog: boolean): boolean {
  return changelogFilePath === undefined && shouldEditChangelog;
}

/**
 * Composes the full new `CHANGELOG.md` content — including the interactive review, when one is due —
 * WITHOUT touching the repository. Nothing here writes into the repo, so an interrupt anywhere in the
 * review window (the whole point of the split) leaves the working tree exactly as it was.
 *
 * The settled content is handed to {@link assertChangelogHasNoMergeSubjects} before it is returned, which is
 * how that guard reaches every caller and every path — reviewed or not, commit-derived or prepared — from a
 * single site.
 *
 * It is also where the new section is LINTED and SPELLCHECKED, for the same reason and one the release's
 * ordering forces: the release's only `lint:md` and `spellcheck` run in the gate, which is over before this
 * text exists, so every character of a new changelog section used to enter the repository after the only
 * checks that could have looked at it. The generator's own bullets cannot fail them — they are one
 * `toFirstLine` per commit — but the two paths a human or an agent writes, the interactive review and
 * `--changelog-file`, are exactly the paths that carry prose. A defect there does not fail the release: it
 * lands on the default branch inside the `chore: release` commit, and turns the NEXT gate red, on a branch
 * belonging to somebody who did not write it.
 *
 * @param newVersion - The new version number the changelog section is written for.
 * @param options - The {@link ComposeChangelogOptions} controlling where the section body comes from.
 * @returns A {@link Promise} that resolves to the settled `CHANGELOG.md` content.
 */
async function prepareChangelog(newVersion: string, options: ComposeChangelogOptions): Promise<string> {
  const {
    changelogFilePath,
    readCredits,
    shouldEditChangelog = true
  } = options;
  const isReviewDue = isChangelogReviewDue(changelogFilePath, shouldEditChangelog);
  const newChangeLog = isReviewDue
    ? await composeChangelog(newVersion, options)
    : await composeChangelogNobodyReviews(newVersion, options);
  let settledChangeLog = newChangeLog;
  let findings: ChangelogFinding[] = [];

  // The checks run on the SETTLED text, so the review sits inside the loop rather than before it: the author is
  // still sitting at the editor, so they are handed the findings and the same scratch copy back. A review that
  // returns byte-identical text is the author declining to fix them, which ends the loop instead of reopening
  // for ever. There is nobody to hand a finding to on the other paths, so those throw on the first one.
  for (;;) {
    if (isReviewDue) {
      const reviewedChangeLog = await reviewChangelog(settledChangeLog, findings);
      if (findings.length > 0 && reviewedChangeLog === settledChangeLog) {
        throw toChangelogFindingsError(findings, newVersion);
      }

      settledChangeLog = reviewedChangeLog;
    }

    findings = await getChangelogSectionFindings(settledChangeLog, newVersion);
    if (findings.length === 0) {
      break;
    }

    if (!isReviewDue) {
      throw toChangelogFindingsError(findings, newVersion);
    }
  }

  // The last thing the composition does, and that placement is the whole point: this ONE site sees the
  // commit-derived bullets, the prepared notes and whatever a review left behind, so the guard runs whether or not
  // the interactive review does — and the review is precisely what `--no-changelog-editing` skips. Nothing has been
  // written to the repository yet either, so the throw leaves the working tree pristine and the release re-runnable.
  assertChangelogHasNoMergeSubjects(settledChangeLog, newVersion);
  await assertChangelogHasNoForbiddenPatterns(settledChangeLog, newVersion);
  assertChangelogIsInEnglish(settledChangeLog, newVersion);
  assertChangelogSectionIsReadable(settledChangeLog, newVersion);
  await assertChangelogCreditsPullRequests(settledChangeLog, newVersion, readCredits);
  return settledChangeLog;
}

/**
 * Reads `CHANGELOG.md` and returns everything below its `# CHANGELOG` header — so the first line is the
 * newest `## <version>` heading, which is what names the last released version.
 *
 * @returns A {@link Promise} that resolves to the lines, or an empty array when the repository has no changelog
 * yet.
 */
async function readPreviousChangelogLines(): Promise<string[]> {
  const HEADER_LINES_COUNT = 2;
  const changelogPath = resolvePathFromRootSafe({ path: RepoPaths.ChangelogMd });
  if (!existsSync(changelogPath)) {
    return [];
  }

  const content = await readFile(changelogPath, 'utf-8');
  const previousChangelogLines = content.split('\n').slice(HEADER_LINES_COUNT);
  if (previousChangelogLines.at(-1) === '') {
    previousChangelogLines.pop();
  }

  return previousChangelogLines;
}

/**
 * Resolves the commits the new changelog section describes: everything since the last released version.
 *
 * @param previousChangelogLines - The lines {@link readPreviousChangelogLines} returned.
 * @returns A {@link Promise} that resolves to the revision range.
 */
async function resolveChangelogRange(previousChangelogLines: string[]): Promise<string> {
  const lastTag = await resolveLastReleasedTag(previousChangelogLines);
  return lastTag ? `${lastTag}..HEAD` : 'HEAD';
}

/**
 * Resolves the tag of the last released version — the baseline both the changelog range and the bump floor are
 * measured from, derived once here so those two can never disagree about which commits are being published.
 *
 * A heading is not a tag. A hand-written `## 0.0.0` placeholder in a never-tagged repo, or a tag deleted after
 * the fact, would otherwise reach `git log` as a revision it cannot resolve — and it used to reach it at the
 * very END of the release, after the whole preflight had been paid for. Falling back to no baseline
 * over-includes when a tag was deleted, but that is safe and visible: the changelog review is exactly where an
 * over-included range gets trimmed, and the bump floor declines to derive anything at all without a baseline.
 *
 * @param previousChangelogLines - The lines {@link readPreviousChangelogLines} returned.
 * @returns A {@link Promise} that resolves to the tag name, or an empty string when there is none to resolve.
 */
async function resolveLastReleasedTag(previousChangelogLines: string[]): Promise<string> {
  const lastTag = replaceAll({
    $string: previousChangelogLines[0] ?? '',
    replacer: '',
    searchValue: '## '
  });

  if (!lastTag) {
    return '';
  }

  const resolvedLastTag = await execFromRoot(['git', 'rev-parse', '--verify', '--quiet', `refs/tags/${lastTag}`], {
    isQuiet: true,
    shouldIgnoreExitCode: true
  });

  if (!resolvedLastTag) {
    getLibDebugger('Version')(
      `${RepoPaths.ChangelogMd} starts at '## ${lastTag}', but no such tag exists. Generating the changelog from the full history instead.`
    );
    return '';
  }

  return lastTag;
}

/**
 * Resolves assets once preparation has finished, refusing missing files in the guarded mode.
 *
 * @param getPaths - The callback naming the prepared assets.
 * @param shouldRequireAssets - Whether a missing requested asset fails the release.
 * @returns The existing paths to attach.
 */
async function resolveReleaseAssetPaths(getPaths: () => Promise<string[]>, shouldRequireAssets: boolean): Promise<string[]> {
  const paths = await getPaths();
  return paths.filter((path) => {
    const isExists = existsSync(resolvePathFromRootSafe({ path }));
    if (!isExists && shouldRequireAssets) {
      throw new Error(`Release asset does not exist: ${path}`);
    }
    return isExists;
  });
}

/**
 * Resolves what {@link ReadReleaseCredits} reads for the release being cut, where no composition has resolved it.
 *
 * @returns A {@link Promise} that resolves to the scope.
 */
async function resolveReleaseCreditsScope(): Promise<ReleaseCreditsScope> {
  return {
    range: await resolveChangelogRange(await readPreviousChangelogLines()),
    repositoryUrl: await readOriginRepositoryUrl()
  };
}

/**
 * Hands the composed changelog to the user for review on a scratch copy outside the repository, and
 * returns whatever they left behind. The scratch folder is removed even when the review fails.
 *
 * @param newChangeLog - The composed `CHANGELOG.md` content to hand over for review.
 * @param findings - The findings the previous round of this review left unfixed, printed above the prompt so
 * the author sees what has to change. Empty on the first round.
 * @returns A {@link Promise} that resolves to the reviewed content.
 */
async function reviewChangelog(newChangeLog: string, findings: ChangelogFinding[]): Promise<string> {
  const scratchFolder = await mkdtemp(join(tmpdir(), 'changelog-'));
  const scratchChangelogPath = join(scratchFolder, RepoPaths.ChangelogMd);

  try {
    await writeFile(scratchChangelogPath, newChangeLog, 'utf-8');

    const codeVersion = await execFromRoot('code --version', {
      isQuiet: true,
      shouldIgnoreExitCode: true
    });
    const versionDebugger = getLibDebugger('Version');
    if (findings.length > 0) {
      versionDebugger(
        `${RepoPaths.ChangelogMd} does not pass ${toFailedScriptNames(findings)} yet:\n${toFindingLines(findings)}`
      );
    }

    if (codeVersion) {
      versionDebugger(`Please update the ${RepoPaths.ChangelogMd} file. Close Visual Studio Code when you are done...`);
      await execFromRoot(['code', '-w', scratchChangelogPath], {
        isQuiet: true,
        shouldIgnoreExitCode: true
      });
    } else {
      versionDebugger('Could not find Visual Studio Code in your PATH. Using console mode instead.');
      await createInterface(process.stdin, process.stdout).question(
        `Please update the ${scratchChangelogPath} file. Press Enter when you are done...`
      );
    }

    return await readFile(scratchChangelogPath, 'utf-8');
  } finally {
    await rm(scratchFolder, {
      force: true,
      recursive: true
    });
  }
}

function runCreditCommand(command: readonly string[]): Promise<string> {
  return execFromRoot([...command], { isQuiet: true });
}

/**
 * Runs the steps of a release that reach origin. A failure is rethrown with the stop report appended, and Ctrl+C
 * prints the report and exits, so either way the person running it learns what is on origin and how to resume.
 *
 * @param progress - Where the steps are recorded.
 * @param action - Runs the steps.
 * @returns A {@link Promise} that resolves when the steps are done.
 */
async function runReleaseSteps(progress: ReleaseProgress, action: () => Promise<void>): Promise<void> {
  const guard = guardReleaseInterrupt({
    onInterrupt(write) {
      write(progress.describeStop(true));
      return noopAsync();
    }
  });
  try {
    await action();
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n\n${progress.describeStop(false)}`, { cause: error });
  } finally {
    guard.stop();
  }
}

/**
 * Sets the `GitHub` repository description from `package.json` once a release is published, unless turned off.
 * Never throws: the release is public by then, so a failure is only a warning.
 *
 * @param shouldSyncGitHubDescription - {@link UpdateVersionOptions.shouldSyncGitHubDescription}.
 * @returns A {@link Promise} that resolves when the description is set, skipped or warned about.
 */
async function syncGitHubDescriptionAfterRelease(shouldSyncGitHubDescription = true): Promise<void> {
  if (shouldSyncGitHubDescription) {
    await syncPackageJsonGitHubDescription();
  }
}

/**
 * Builds the error that refuses a bump lower than the range forces.
 *
 * It names every forcing commit with its short hash, its subject and WHICH marker forced it, because the
 * remedy depends on that: a `feat!` is a deliberate break somebody typed, while a `BREAKING CHANGE:` footer
 * sits in a body nobody re-reads and is exactly the thing this gate exists to surface. The instruction is to
 * take the higher bump, not to edit the commits — history that already reached the default branch is what a
 * release publishes, and rewriting it to dodge a version signal is the defect one level up.
 *
 * @param bumpFloor - The derived {@link BumpFloor}.
 * @param context - The {@link BumpFloorRefusalContext} describing what was asked for.
 * @returns The error to throw.
 */
function toBumpFloorError(bumpFloor: BumpFloor, context: BumpFloorRefusalContext): Error {
  const forcingLines = bumpFloor.forcingCommits
    .map((forcingCommit) => `  ${forcingCommit.sha.slice(0, SHORT_SHA_LENGTH)}  ${forcingCommit.subject}  (${forcingCommit.marker})`)
    .join('\n');

  return new Error(
    `The commits since ${context.lastTag} force at least a ${bumpFloor.level} release, but '${context.versionUpdateType}' would publish`
      + ` ${context.newVersion}, which is a ${context.takenLevel}.\n`
      + `${forcingLines}\n`
      + 'A release publishes every commit since the last tag, not the change you happen to be working on, so the'
      + ' bump has to answer for all of them. Re-run the release with a'
      + ` ${bumpFloor.level} bump — a higher one is always accepted, and nothing has been written yet.`
  );
}

/**
 * Turns one full commit message (`git log --format=%B`) into the changelog line it should contribute.
 *
 * Normally that is the subject. The exception is a merge whose subject git wrote itself: for a non-ff merge
 * the first-parent commit IS the merge commit, so its subject is what ships, and a default one publishes a
 * private branch name as a changelog entry. The message the author actually wrote is usually still there —
 * one line below, as the merge body — so it is lifted out rather than discarded, which is exactly the edit a
 * human makes by hand at the review step. A merge with no body has nothing to lift and keeps its subject;
 * {@link assertChangelogHasNoMergeSubjects} is what stops that one from being published.
 *
 * The issues the body names on {@link parseIssueReferenceLine} lines are appended to the line, so the
 * release links them. Only the first-parent commit's body is read, so for a merge it is the merge message that
 * has to carry them. A reference the line already shows is not repeated.
 *
 * @param commitEntry - The commit, as {@link toChangelogCommitEntry} read it.
 * @returns The changelog line for that commit.
 */
function toChangelogEntry(commitEntry: ChangelogCommitEntry): string {
  const { entry, references } = commitEntry;
  return references.length === 0 ? entry : `${entry} (${references.join(', ')})`;
}

/**
 * Builds the error that stops a release whose new changelog section does not pass `lint:md` or `spellcheck`.
 *
 * It is thrown from the composition step, which is BEFORE anything is written, so the recovery it describes is
 * the whole recovery: there is nothing to revert, and the release re-runs from the top.
 *
 * @param findings - The findings, as {@link getChangelogSectionFindings} collected them.
 * @param version - The version whose section was being published.
 * @returns The error to throw.
 */
function toChangelogFindingsError(findings: ChangelogFinding[], version: string): Error {
  const scriptNames = toFailedScriptNames(findings);
  return new Error(
    `The ${version} section of ${RepoPaths.ChangelogMd} does not pass ${scriptNames}:\n`
      + `${toFindingLines(findings)}\n`
      + 'The changelog is settled before it is written, so this stops the release with the repository untouched'
      + ' and nothing to revert. The line numbers are the ones the written file would have had. Fix the release'
      + ' notes — in the prepared notes file, or in the commit messages they were generated from — or, for a word'
      + ' this project really does use, add it to the project\'s `cspell` configuration, and re-run the release.'
      + ' Releasing anyway would land the defect on the default branch inside the release commit, where the next'
      + ` ${scriptNames} on anyone's branch reports it.`
  );
}

/**
 * Wraps one version's changelog section in the minimal document the checks are handed.
 *
 * The section goes inside a document rather than on its own, so the heading and list rules see the
 * context they need (a document whose first line is a list item is a different document). The line numbers a
 * finding reports are then the composed `CHANGELOG.md`'s own, which is not a coincidence and is worth keeping:
 * a section is PREPENDED, so this document is character-for-character the head of the file about to be written.
 *
 * @param changelogContent - The full composed `CHANGELOG.md` content.
 * @param version - The version whose section is about to be published.
 * @returns The minimal document to check.
 */
function toChangelogSectionDocument(changelogContent: string, version: string): string {
  const heading = `# CHANGELOG\n\n## ${version}`;
  const section = extractChangelogSection(changelogContent, version);
  // An empty section is a real shape — a release with no commits to describe, or prepared notes that are an
  // empty file — and appending a blank body to the heading would report a defect this release did not commit.
  return section === '' ? `${heading}\n` : `${heading}\n\n${section}\n`;
}

/**
 * Validates the `--changelog-style` value.
 *
 * @param value - The flag's value, or `undefined` when it was not passed.
 * @returns The style, or `null` for the default.
 * @throws If the value names no {@link ChangelogStyle}.
 */
function toChangelogStyle(value: string | undefined): ChangelogStyle | null {
  if (value === undefined) {
    return null;
  }

  const style = CHANGELOG_STYLES.find((candidate) => candidate === value);
  if (!style) {
    throw new Error(`Unknown --changelog-style '${value}'. Use one of: ${CHANGELOG_STYLES.join(', ')}.`);
  }

  return style;
}

/**
 * Reads off which release line a version actually moves, relative to the baseline it is being cut from.
 *
 * This is measured rather than read off the requested type on purpose, because the type does not always say.
 * `prerelease` advances whichever line an earlier `premajor` or `preminor` already chose, and an explicit
 * `x.y.z` says nothing at all until it is compared. Taking the coordinates of the resulting version answers all
 * of them with one rule — and it answers them the way a consumer's caret range sees it, which is the only
 * reading that matters for a published surface.
 *
 * @param baseVersion - The previous released version.
 * @param newVersion - The version about to be published.
 * @returns The {@link BumpLevel}, or `null` when either version is not parsable as semver.
 */
function toEffectiveBumpLevel(baseVersion: string, newVersion: string): BumpLevel | null {
  const base = parse(baseVersion);
  const next = parse(newVersion);
  if (!base || !next) {
    return null;
  }

  if (next.major > base.major) {
    return VersionUpdateType.Major;
  }

  return next.minor > base.minor ? VersionUpdateType.Minor : VersionUpdateType.Patch;
}

/**
 * Names the npm scripts that actually reported something, in the order they ran.
 *
 * Naming both unconditionally would be the easy version and would be a lie half the time: a release stopped by
 * a coined word would tell its author to go and look at `lint:md`, which passed.
 *
 * @param findings - The findings to name the scripts of.
 * @returns The script names, joined for prose — `lint:md`, `spellcheck`, or `lint:md and spellcheck`.
 */
function toFailedScriptNames(findings: ChangelogFinding[]): string {
  const scriptNames = [LINT_MD_SCRIPT_NAME, SPELLCHECK_SCRIPT_NAME].filter((scriptName) => findings.some((finding) => finding.scriptName === scriptName));
  return scriptNames.join(' and ');
}

/**
 * Renders the findings for a message, each line tagged with the script that reported it.
 *
 * The tag is not decoration: the two tools' output shapes are similar enough to be mistaken for each other,
 * and the fix for one is not the fix for the other.
 *
 * @param findings - The findings to render.
 * @returns The rendered lines, one finding per line.
 */
function toFindingLines(findings: ChangelogFinding[]): string {
  return findings.map((finding) => `[${finding.scriptName}] ${finding.text}`).join('\n');
}

/**
 * Classifies one `git log --format=%H%n%B -z` record into the {@link ForcingCommit} it is, or `null` when it
 * forces nothing.
 *
 * @param record - One NUL-delimited record: the full hash on the first line, the full commit message below it.
 * @returns The {@link ForcingCommit}, or `null` for a record that constrains nothing or is not a record at all
 * (the trailing empty string `-z` output ends with, among others).
 */
function toForcingCommit(record: string): ForcingCommit | null {
  // The trailing empty record `-z` leaves has no hash, and a record with no line under the hash is not one
  // this can classify. Both are the same non-answer.
  const [sha, subjectLine, ...bodyLines] = record.split('\n');
  if (!sha || subjectLine === undefined) {
    return null;
  }

  const subject = subjectLine.trim();
  const body = bodyLines.join('\n');
  const subjectMatch = CONVENTIONAL_COMMIT_SUBJECT_REG_EXP.exec(subject);

  if (subjectMatch?.groups?.['breaking']) {
    return {
      level: VersionUpdateType.Major,
      marker: BREAKING_MARKER,
      sha,
      subject
    };
  }

  if (hasBreakingChangeFooter(body)) {
    return {
      level: VersionUpdateType.Major,
      marker: BREAKING_CHANGE_FOOTER_MARKER,
      sha,
      subject
    };
  }

  return subjectMatch?.groups?.['type']?.toLowerCase() === FEAT_TYPE
    ? {
      level: VersionUpdateType.Minor,
      marker: FEAT_TYPE_MARKER,
      sha,
      subject
    }
    : null;
}

/**
 * Reduces the commits that force something to the one floor the range as a whole has to clear.
 *
 * @param forcingCommits - The {@link ForcingCommit}s found in the range.
 * @returns The highest {@link BumpLevel} any of them forces, or {@link VersionUpdateType.Patch} — no
 * constraint — when there are none.
 */
function toHighestBumpLevel(forcingCommits: readonly ForcingCommit[]): BumpLevel {
  if (forcingCommits.some((forcingCommit) => forcingCommit.level === VersionUpdateType.Major)) {
    return VersionUpdateType.Major;
  }

  return forcingCommits.length > 0 ? VersionUpdateType.Minor : VersionUpdateType.Patch;
}

/**
 * Verifies public release metadata and completed uploads before exposing its version on the branch.
 *
 * @param newVersion - The exact version tag expected on the release.
 * @param filePaths - The files whose uploads must be complete.
 */
async function verifyGitHubRelease(newVersion: string, filePaths: readonly string[]): Promise<void> {
  const release = JSON.parse(
    await execFromRoot([
      'gh',
      'release',
      'view',
      newVersion,
      '--json',
      'isDraft,isPrerelease,tagName,assets'
    ], { isQuiet: true })
  ) as GitHubReleaseMetadata;
  if (
    release.isDraft || release.tagName !== newVersion || release.isPrerelease !== isPreRelease(newVersion)
    || filePaths.some((path) => release.assets.every((asset) => !(asset.name === basename(path) && asset.state === 'uploaded')))
  ) {
    throw new Error(`Could not verify the public ${newVersion} release and its uploaded assets; the remote branch was not advanced.`);
  }
}

/**
 * Writes the composed changelog into the repository. Deliberately the last thing the changelog step does,
 * so nothing lands on disk until the content is settled.
 *
 * @param newChangeLog - The settled `CHANGELOG.md` content to write.
 * @returns A {@link Promise} that resolves once the changelog has been written.
 */
async function writeChangelog(newChangeLog: string): Promise<void> {
  await writeFile(resolvePathFromRootSafe({ path: RepoPaths.ChangelogMd }), newChangeLog, 'utf-8');
}

function writeDryRunSummary(newVersion: string, pushedBranch: null | string): void {
  const publishing = pushedBranch === null ? '' : `, pushes ${pushedBranch} and the tag, and publishes the GitHub release`;
  process.stdout.write(
    `Dry run of ${newVersion}: nothing was committed, and the edited files are restored. `
      + `Without --dry-run the release commits 'chore: release ${newVersion}', tags ${newVersion}${publishing}.\n`
  );
}
