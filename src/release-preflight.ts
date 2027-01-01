/**
 * @file
 *
 * Checks, before anything is bumped, that a release can be pushed and published from this checkout.
 *
 * A release writes, commits, tags and pushes, and some of those cannot be undone once they reach `origin`. Every
 * check here answers something that used to surface only at the push or at `gh release create`, after the gate had
 * been paid for and, with `shouldPublishBeforePush`, after the tag and the release were already public:
 *
 * - `origin` is a GitHub repository, and the repository `gh` resolves (where the release is created) is that one.
 * - The signed-in `gh` account may write to it.
 * - `HEAD` is on the repository's default branch, as GitHub reports it.
 * - That branch is neither behind `origin` (the push would be refused) nor ahead of it (the release would tag commits
 *   no CI run has seen).
 * - The version's tag exists neither locally nor on `origin`.
 * - `package.json` has no `version` script. The release entry is `release`: npm runs a `version` script as a lifecycle
 *   hook of `npm version`, so a stray `npm version patch` started a release, and the name read as a bump only.
 * - Every `@mnaoumov/*-toolkit` package the project declares is installed at the latest published version, so the
 *   release is not built, linted and gated with tooling the registry has already replaced. A registry that cannot be
 *   reached is reported as such, never taken as a pass; `shouldCheckToolkits: false` (`--no-toolkit-check`) skips it.
 *   When another installed package the project declares (another toolkit) depends on that toolkit through a range the
 *   latest version falls outside, the toolkit is held to the newest published version every such range allows: the
 *   latest is then a release of that dependent's to take, and installing it would put a second copy beside the
 *   dependent's own. That case is printed as a warning naming the dependent, not refused.
 * - Every package `package-lock.json` locks is installed in `node_modules` at the locked version. A dependency update
 *   raises the lock, and a checkout that did not run `npm ci` afterwards still builds from the old versions: the
 *   released assets then differ from what anyone rebuilding the tag with `npm ci` gets (the Obsidian community
 *   directory rebuilds a plugin's `main.js` and reports the mismatch). The check reads files only.
 *
 * All problems are collected and reported together, each with its fix, so one run says everything that is wrong.
 *
 * The last two need no version and no git, so the `check-toolkits` command runs them alone ({@link getToolingProblems}),
 * before a release is dispatched to CI.
 *
 * The checks were re-implemented after the release preflight of `obsidian-plugin-dev-kit`, which ran the same set.
 */

import type { PackageJson } from 'type-fest';

import { errorToString } from '@mnaoumov/typescript-lib/error';
import {
  lt,
  maxSatisfying,
  satisfies,
  valid,
  validRange
} from 'semver';

import {
  findInstalledLockDrift,
  formatInstalledLockDrift
} from './installed-lock-drift.ts';
import { readJson } from './json.ts';
import { readPackageJson } from './npm.ts';
import {
  execFromRoot,
  resolvePathFromRootSafe
} from './root.ts';

/**
 * Params for {@link assertBranchNotBehindOrigin}.
 */
export interface AssertBranchNotBehindOriginParams {
  /**
   * The branch the release commit goes to.
   */
  readonly branch: string;

  /**
   * The version being released, for the message.
   */
  readonly newVersion: string;

  /**
   * The commit the release started from, which the release commit sits on.
   */
  readonly startSha: string;
}

/**
 * Params for {@link assertReleasePreflight}.
 */
export interface AssertReleasePreflightParams {
  /**
   * The version about to be released; its tag must not exist yet.
   */
  readonly newVersion: string;

  /**
   * Whether the release will push and publish. Without it only the local tag and the toolkits are checked, because
   * nothing leaves the machine.
   */
  readonly shouldCheckRemote: boolean;

  /**
   * Whether to compare every `@mnaoumov/*-toolkit` package the project declares with the latest published version.
   * Turn it off only for an offline hotfix: the release may then ship on an outdated toolkit.
   *
   * @default `true`
   */
  readonly shouldCheckToolkits?: boolean | undefined;
}

/**
 * Params for {@link getReleasePreflightProblems}.
 */
export type GetReleasePreflightProblemsParams = AssertReleasePreflightParams;

/**
 * One reason the release cannot start, with what to do about it.
 */
export interface ReleasePreflightProblem {
  /**
   * What to do about it.
   */
  readonly fix: string;

  /**
   * What is wrong.
   */
  readonly problem: string;
}

interface DependentRange {
  readonly name: string;
  readonly range: string;
  readonly version: string;
}

interface GetHeldToolkitProblemParams {
  readonly holdingRanges: readonly DependentRange[];
  readonly installedVersion: string;
  readonly latestVersion: string;
  readonly name: string;
}

interface GhBranchRef {
  readonly name?: string;
}

interface GhRepoView {
  readonly defaultBranchRef?: GhBranchRef | null;
  readonly nameWithOwner?: string;
  readonly viewerPermission?: string;
}

/**
 * How many differing packages the lock problem names before it summarizes the rest as a count.
 */
const MAX_REPORTED_LOCK_DRIFTS = 10;
const PERMISSIONS_THAT_CAN_RELEASE = new Set(['ADMIN', 'MAINTAIN', 'WRITE']);
const TOOLKIT_PACKAGE_NAME_REG_EXP = /^@mnaoumov\/[^/]+-toolkit$/;
const GITHUB_REMOTE_URL_REG_EXP = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)(?<Slug>[^/]+\/[^/]+?)(?:\.git)?\/?$/;

/**
 * Fetches the release branch again and refuses when `origin` gained commits the release commit does not sit on.
 *
 * The preflight checked this before the gate, but the gate takes minutes and `origin` can move meanwhile. Run before
 * the first push, it stops the release while nothing has left the machine, instead of after the tag and the GitHub
 * release are public and only the branch push is refused.
 *
 * @param params - The {@link AssertBranchNotBehindOriginParams}.
 * @returns A {@link Promise} that resolves when `origin` has nothing the release commit lacks.
 */
export async function assertBranchNotBehindOrigin(params: AssertBranchNotBehindOriginParams): Promise<void> {
  const { branch, newVersion, startSha } = params;
  await fetchBranch(branch);
  const behind = await execFromRoot(['git', 'rev-list', '--count', `${startSha}..${toRemoteTrackingRef(branch)}`], { isQuiet: true });
  if (behind === '0') {
    return;
  }

  throw new Error(
    `Refusing to push ${newVersion}: origin/${branch} gained ${behind} commit(s) while the release ran, so the push would be refused. `
      + `Nothing has been pushed. The release commit and the tag ${newVersion} are local only: drop them with `
      + `\`git tag -d ${newVersion}\` and \`git reset --keep ${startSha}\`, then \`git pull --ff-only\` and release again.`
  );
}

/**
 * Checks everything described in the file overview and throws one error listing every problem found.
 *
 * @param params - The {@link AssertReleasePreflightParams}.
 * @returns A {@link Promise} that resolves when the release can start.
 */
export async function assertReleasePreflight(params: AssertReleasePreflightParams): Promise<void> {
  const problems = await getReleasePreflightProblems(params);
  if (problems.length === 0) {
    return;
  }

  const lines = problems.map((problem, index) => `${String(index + 1)}. ${problem.problem} Fix: ${problem.fix}`);
  throw new Error(`Refusing to release ${params.newVersion}: the release preflight found ${String(problems.length)} problem(s).\n${lines.join('\n')}`);
}

/**
 * Collects the problems {@link assertReleasePreflight} reports.
 *
 * @param params - The {@link GetReleasePreflightProblemsParams}.
 * @returns A {@link Promise} that resolves to every problem found, in the order they are reported.
 */
export async function getReleasePreflightProblems(params: GetReleasePreflightProblemsParams): Promise<ReleasePreflightProblem[]> {
  const { shouldCheckToolkits = true } = params;
  const problems = await getGitPreflightProblems(params);
  const releaseScriptProblem = getReleaseScriptProblem(await readPackageJson());
  if (releaseScriptProblem) {
    problems.push(releaseScriptProblem);
  }

  const installedLockProblem = await getInstalledLockProblem();
  if (installedLockProblem) {
    problems.push(installedLockProblem);
  }

  if (shouldCheckToolkits) {
    problems.push(...(await getOutdatedToolkitProblems()));
  } else {
    console.warn('--no-toolkit-check: the installed @mnaoumov toolkits were not compared with the npm registry, so this release may ship on an outdated toolkit.');
  }

  return problems;
}

/**
 * Refuses a `package.json` that still names its release entry `version`.
 *
 * npm runs a `version` script as a lifecycle hook of `npm version`, so a stray `npm version patch` started a release,
 * and `npm run version` read as "bump the version only". The entry is `release` (`npm run release`).
 *
 * @param packageJson - The project's `package.json`.
 * @returns The problem, or `null` when there is no `version` script.
 */
export function getReleaseScriptProblem(packageJson: PackageJson): null | ReleasePreflightProblem {
  const versionScript = packageJson.scripts?.version;
  if (versionScript === undefined) {
    return null;
  }

  const hasReleaseScript = packageJson.scripts?.['release'] !== undefined;
  return {
    fix: hasReleaseScript
      ? 'remove the `version` script from `package.json`; `release` is already the release entry.'
      : `rename the \`version\` script in \`package.json\` to \`release\` (\`"release": "${versionScript}"\`), and release with \`npm run release\`.`,
    problem: '`package.json` still has a `version` script: npm runs it as a lifecycle hook of `npm version`, and the release entry is `release`.'
  };
}

/**
 * Collects the preflight problems of the installed tooling alone: a `node_modules` that differs from
 * `package-lock.json`, and every declared `@mnaoumov/*-toolkit` package behind the published one.
 *
 * These need neither a version nor git, so they can be asked before a release is dispatched to CI, where the preflight
 * itself runs only after the test suites. The lock is part of it because CI installs from the lock: a current toolkit
 * in `node_modules` says nothing about that run while the lock still holds the old one.
 *
 * @returns A {@link Promise} that resolves to every problem found, in the order they are reported.
 */
export async function getToolingProblems(): Promise<ReleasePreflightProblem[]> {
  const installedLockProblem = await getInstalledLockProblem();
  return [...(installedLockProblem ? [installedLockProblem] : []), ...(await getOutdatedToolkitProblems())];
}

/**
 * Parses the `<owner>/<repo>` out of a GitHub remote URL.
 *
 * @param url - The remote URL, HTTPS or SSH.
 * @returns The `<owner>/<repo>`, or `null` when the URL is not a GitHub repository's.
 */
export function parseGitHubRemoteSlug(url: string): null | string {
  return GITHUB_REMOTE_URL_REG_EXP.exec(url.trim())?.groups?.['Slug'] ?? null;
}

async function addBranchProblems(defaultBranch: string, problems: ReleasePreflightProblem[]): Promise<void> {
  const branch = await execFromRoot(['git', 'branch', '--show-current'], { isQuiet: true });
  if (branch !== defaultBranch) {
    problems.push({
      fix: `switch with \`git switch ${defaultBranch}\`.`,
      problem: `Releases are cut from the default branch ${defaultBranch}, but this is ${branch ? `the branch ${branch}` : 'a detached HEAD'}.`
    });
    return;
  }

  try {
    await fetchBranch(defaultBranch);
  } catch (error) {
    problems.push({
      fix: 'check the network and your access to origin, then release again.',
      problem: `Could not fetch ${defaultBranch} from origin: ${errorToString(error)}`
    });
    return;
  }

  const counts = await execFromRoot(['git', 'rev-list', '--left-right', '--count', `HEAD...${toRemoteTrackingRef(defaultBranch)}`], { isQuiet: true });
  const [ahead = 0, behind = 0] = counts.split(/\s+/).map(Number);
  if (behind > 0) {
    problems.push({
      fix: 'run `git pull --ff-only` first.',
      problem: `${defaultBranch} is ${String(behind)} commit(s) behind origin/${defaultBranch}, so the release push would be refused.`
    });
  }

  if (ahead > 0) {
    problems.push({
      fix: 'push them first, wait for CI to pass on them, and release again.',
      problem: `${defaultBranch} is ${String(ahead)} commit(s) ahead of origin/${defaultBranch}: no CI run has seen them, and the release would tag them.`
    });
  }
}

async function addRemoteTagProblems(newVersion: string, problems: ReleasePreflightProblem[]): Promise<void> {
  let remoteTag: string;
  try {
    remoteTag = await execFromRoot(['git', 'ls-remote', '--tags', 'origin', `refs/tags/${newVersion}`], { isQuiet: true });
  } catch (error) {
    problems.push({
      fix: 'check the network and your access to origin, then release again.',
      problem: `Could not ask origin whether the tag ${newVersion} exists: ${errorToString(error)}`
    });
    return;
  }

  if (remoteTag) {
    problems.push({
      fix: 'a published tag is never moved or deleted; pick a version above the latest tag.',
      problem: `The tag ${newVersion} already exists on origin.`
    });
  }
}

async function fetchBranch(branch: string): Promise<void> {
  await execFromRoot(['git', 'fetch', '--no-tags', 'origin', `+refs/heads/${branch}:${toRemoteTrackingRef(branch)}`], { isQuiet: true });
}

async function getGitPreflightProblems(params: GetReleasePreflightProblemsParams): Promise<ReleasePreflightProblem[]> {
  const { newVersion, shouldCheckRemote } = params;
  const problems: ReleasePreflightProblem[] = [];

  const localTag = await execFromRoot(['git', 'rev-parse', '--verify', '--quiet', `refs/tags/${newVersion}`], {
    isQuiet: true,
    shouldIgnoreExitCode: true
  });
  if (localTag) {
    problems.push({
      fix: `if it is left over from an abandoned attempt, delete it with \`git tag -d ${newVersion}\`; otherwise pick a version above the latest tag.`,
      problem: `The tag ${newVersion} already exists locally.`
    });
  }

  if (!shouldCheckRemote) {
    return problems;
  }

  const originSlug = await readOriginSlug(problems);
  if (originSlug === null) {
    return problems;
  }

  const defaultBranch = await readGitHubRepo(originSlug, problems);
  if (defaultBranch !== null) {
    await addBranchProblems(defaultBranch, problems);
  }

  await addRemoteTagProblems(newVersion, problems);
  return problems;
}

/*
 * A newer toolkit another installed package cannot take is not the consumer's to install: npm would put it at the root
 * beside the dependent's nested copy, and the two copies' classes are distinct types (`CliTaskResult` broke a plugin
 * build that way). So the toolkit is held to the highest published version every dependent range allows, and the
 * newer one is named with the package whose release would admit it.
 */
async function getHeldToolkitProblem(params: GetHeldToolkitProblemParams): Promise<null | ReleasePreflightProblem> {
  const { holdingRanges, installedVersion, latestVersion, name } = params;
  const holdersText = holdingRanges.map((dependent) => `${dependent.name} ${dependent.version} declares ${name} ${dependent.range}`).join(', ');

  let publishedVersions: string[];
  try {
    publishedVersions = parsePublishedVersions(await execFromRoot(['npm', 'view', name, 'versions', '--json'], { isQuiet: true }));
  } catch (error) {
    return toUncheckedToolkitProblem(name, errorToString(error));
  }

  const allowedVersion = maxSatisfying(
    publishedVersions.filter((version) => holdingRanges.every((dependent) => satisfies(version, dependent.range))),
    '*'
  );

  if (allowedVersion === null || !lt(installedVersion, allowedVersion)) {
    console.warn(
      `${name} ${latestVersion} is published, but ${holdersText}, which excludes it. ${name} stays at ${installedVersion} until a release of `
        + `${holdingRanges.map((dependent) => dependent.name).join(' and ')} takes ${latestVersion}; installing it now would put a second copy beside that one.`
    );
    return null;
  }

  return {
    fix: `update it with \`npm install ${name}@${allowedVersion}\` (or the project's dependency update), commit and push the update, then release again. `
      + `Do not install ${latestVersion} itself: ${holdersText}, so it would be a second copy beside that one.`,
    problem: `${name} ${installedVersion} is installed, but ${allowedVersion} is the newest version that ${holdingRanges.map((dependent) => dependent.name).join(' and ')} allow, `
      + 'so the release would be built and gated with an outdated toolkit.'
  };
}

/*
 * Refuses a `node_modules` whose packages differ from `package-lock.json`, so the release is built from exactly the
 * tree `npm ci` gives anyone rebuilding the tag.
 */
async function getInstalledLockProblem(): Promise<null | ReleasePreflightProblem> {
  const drifts = await findInstalledLockDrift();
  if (drifts.length === 0) {
    return null;
  }

  const shown = drifts.slice(0, MAX_REPORTED_LOCK_DRIFTS).map((drift) => formatInstalledLockDrift(drift));
  const remainingCount = drifts.length - shown.length;
  if (remainingCount > 0) {
    shown.push(`and ${String(remainingCount)} more`);
  }

  return {
    fix: 'run `npm ci`, so `node_modules` holds exactly what `package-lock.json` locks, then release again.',
    problem: `${String(drifts.length)} installed package(s) differ from \`package-lock.json\` (${shown.join('; ')}), so the release would be built `
      + 'from a tree nobody rebuilding the tag with `npm ci` gets, and its assets could not be reproduced.'
  };
}

async function getOutdatedToolkitProblems(): Promise<ReleasePreflightProblem[]> {
  const problems: ReleasePreflightProblem[] = [];
  const packageJson = await readPackageJson();
  const declaredNames = new Set([
    ...Object.keys(packageJson.dependencies ?? {}),
    ...Object.keys(packageJson.devDependencies ?? {}),
    ...Object.keys(packageJson.optionalDependencies ?? {}),
    ...Object.keys(packageJson.peerDependencies ?? {})
  ]);
  // The toolkit's own repository builds itself from its sources, so it has no installed copy of itself to be behind.
  const toolkitNames = [...declaredNames].filter((name) => TOOLKIT_PACKAGE_NAME_REG_EXP.test(name) && name !== packageJson.name).sort();
  for (const name of toolkitNames) {
    const problem = await getToolkitProblem(name, declaredNames);
    if (problem) {
      problems.push(problem);
    }
  }

  return problems;
}

async function getToolkitProblem(name: string, declaredNames: ReadonlySet<string>): Promise<null | ReleasePreflightProblem> {
  const installedVersion = await readInstalledVersion(name);
  if (installedVersion === null) {
    return {
      fix: 'run `npm install`, then release again.',
      problem: `${name} is declared but not installed, so the release would run without the tooling it declares.`
    };
  }

  let latestVersion: string;
  try {
    latestVersion = await execFromRoot(['npm', 'view', name, 'version'], { isQuiet: true });
  } catch (error) {
    return toUncheckedToolkitProblem(name, errorToString(error));
  }

  if (valid(latestVersion) === null) {
    return toUncheckedToolkitProblem(name, `the registry answered '${latestVersion}', which is not a version.`);
  }

  if (!lt(installedVersion, latestVersion)) {
    return null;
  }

  const dependentRanges = await readDependentRanges(name, declaredNames);
  const holdingRanges = dependentRanges.filter((dependent) => !satisfies(latestVersion, dependent.range));
  if (holdingRanges.length === 0) {
    return {
      fix: `update it with \`npm install ${name}@${latestVersion}\` (or the project's dependency update), commit and push the update, `
        + 'then release again.',
      problem: `${name} ${installedVersion} is installed, but ${latestVersion} is published, so the release would be built and gated with an outdated toolkit.`
    };
  }

  return getHeldToolkitProblem({ holdingRanges, installedVersion, latestVersion, name });
}

function parsePublishedVersions(json: string): string[] {
  // `npm view <name> versions --json` prints a bare string when only one version is published.
  const parsed: unknown = JSON.parse(json);
  const versions: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  return versions.filter((version): version is string => typeof version === 'string' && valid(version) !== null);
}

async function readDependentRanges(name: string, declaredNames: ReadonlySet<string>): Promise<DependentRange[]> {
  const dependents: DependentRange[] = [];
  for (const dependentName of [...declaredNames].filter((declaredName) => declaredName !== name).sort()) {
    const packageJson = await readInstalledPackageJson(dependentName);
    const range = packageJson?.dependencies?.[name] ?? packageJson?.peerDependencies?.[name] ?? packageJson?.optionalDependencies?.[name];
    if (range !== undefined && validRange(range) !== null) {
      dependents.push({ name: dependentName, range, version: packageJson?.version ?? 'unknown' });
    }
  }

  return dependents;
}

async function readGitHubRepo(originSlug: string, problems: ReleasePreflightProblem[]): Promise<null | string> {
  let repo: GhRepoView;
  try {
    repo = JSON.parse(await execFromRoot(['gh', 'repo', 'view', '--json', 'nameWithOwner,viewerPermission,defaultBranchRef'], { isQuiet: true })) as GhRepoView;
  } catch (error) {
    problems.push({
      fix: 'sign in with `gh auth login`, or switch to the account that can push to origin with `gh auth switch` (check `gh auth status`).',
      problem: `gh cannot see the repository: ${errorToString(error)}`
    });
    return null;
  }

  const nameWithOwner = repo.nameWithOwner ?? '';
  if (nameWithOwner.toLowerCase() !== originSlug.toLowerCase()) {
    problems.push({
      fix: `point gh at origin with \`gh repo set-default ${originSlug}\`.`,
      problem: `gh resolves this checkout to ${nameWithOwner || 'no repository'}, but origin is ${originSlug}, so the tag and the GitHub release would go to different repositories.`
    });
    return null;
  }

  const permission = repo.viewerPermission ?? '';
  if (!PERMISSIONS_THAT_CAN_RELEASE.has(permission)) {
    problems.push({
      fix: 'switch to an account that can push to the repository with `gh auth switch` (check `gh auth status`).',
      problem: `The signed-in gh account has ${permission ? permission.toLowerCase() : 'no'} access to ${originSlug}, and releasing needs write access.`
    });
  }

  const defaultBranch = repo.defaultBranchRef?.name ?? '';
  if (!defaultBranch) {
    problems.push({
      fix: 'push a branch to the repository and set it as the default on GitHub.',
      problem: `GitHub reports no default branch for ${originSlug}.`
    });
    return null;
  }

  return defaultBranch;
}

async function readInstalledPackageJson(name: string): Promise<null | PackageJson> {
  try {
    return await readJson<PackageJson>(resolvePathFromRootSafe({ path: `node_modules/${name}/package.json` }));
  } catch {
    return null;
  }
}

async function readInstalledVersion(name: string): Promise<null | string> {
  const packageJson = await readInstalledPackageJson(name);
  return packageJson === null ? null : valid(packageJson.version ?? '');
}

async function readOriginSlug(problems: ReleasePreflightProblem[]): Promise<null | string> {
  const originUrl = await execFromRoot(['git', 'config', '--get', 'remote.origin.url'], { isQuiet: true, shouldIgnoreExitCode: true });
  if (!originUrl) {
    problems.push({
      fix: 'add it with `git remote add origin <url>`.',
      problem: 'The repository has no remote called origin.'
    });
    return null;
  }

  const slug = parseGitHubRemoteSlug(originUrl);
  if (slug === null) {
    problems.push({
      fix: 'the release needs origin to be https://github.com/<owner>/<repo>.git or git@github.com:<owner>/<repo>.git.',
      problem: `origin (${originUrl}) is not a GitHub repository URL.`
    });
  }

  return slug;
}

function toRemoteTrackingRef(branch: string): string {
  return `refs/remotes/origin/${branch}`;
}

function toUncheckedToolkitProblem(name: string, reason: string): ReleasePreflightProblem {
  return {
    fix: 'check the network and your access to the npm registry, then release again. For an offline hotfix only, pass `--no-toolkit-check` '
      + 'to the release, which skips this check.',
    problem: `Could not check whether ${name} is current: asking the npm registry for its latest version failed: ${reason}`
  };
}
