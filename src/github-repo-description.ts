/**
 * @file
 *
 * Sets the `GitHub` repository description from the released package's `package.json` `description`, so a reworded
 * package cannot leave `GitHub` behind. `updateVersion` and `resumeRelease` (`version.ts`) call it once the release is
 * published.
 *
 * It runs with the developer's own `gh` login, because editing a repository's settings needs admin rights a workflow
 * token lacks. A failure is a warning naming the `gh repo edit` line that fixes it, never a failed release: the
 * release is public by then.
 */

import { errorToString } from '@mnaoumov/typescript-lib/error';

import { readPackageJson } from './npm.ts';
import { execFromRoot } from './root.ts';

/**
 * How {@link syncGitHubRepoDescription} ended.
 */
export type GitHubRepoDescriptionSyncResult = 'failed' | 'unchanged' | 'updated';

/**
 * How {@link syncPackageJsonGitHubDescription} ended: as {@link syncGitHubRepoDescription}, or `skipped` for a
 * `private` package or one with no `description`.
 */
export type PackageJsonGitHubDescriptionSyncResult = 'skipped' | GitHubRepoDescriptionSyncResult;

/**
 * Params for {@link syncGitHubRepoDescription}.
 */
export interface SyncGitHubRepoDescriptionParams {
  /**
   * The description `GitHub` should show.
   */
  readonly description: string;

  /**
   * Prints one line of progress or a warning.
   *
   * @default `console.warn`
   */
  readonly log?: (line: string) => void;
}

/**
 * Options for {@link syncPackageJsonGitHubDescription}.
 */
export interface SyncPackageJsonGitHubDescriptionOptions {
  /**
   * Prints one line of progress or a warning.
   *
   * @default `console.warn`
   */
  readonly log?: (line: string) => void;
}

/**
 * Sets the `GitHub` repository description of the current checkout to `description`, unless it already says that.
 * Never throws: a failure is logged with the command that fixes it.
 *
 * @param params - The {@link SyncGitHubRepoDescriptionParams}.
 * @returns A {@link Promise} that resolves to how it ended.
 */
export async function syncGitHubRepoDescription(params: SyncGitHubRepoDescriptionParams): Promise<GitHubRepoDescriptionSyncResult> {
  const log = params.log ?? writeWarning;
  const description = params.description.trim();
  try {
    const current = await execFromRoot(['gh', 'repo', 'view', '--json', 'description', '--jq', '.description'], { isQuiet: true });
    if (current.trim() === description) {
      return 'unchanged';
    }
    await execFromRoot(['gh', 'repo', 'edit', '--description', description], { isQuiet: true });
    log(`Set the GitHub repository description to "${description}".`);
    return 'updated';
  } catch (error) {
    log(`Could not set the GitHub repository description: ${errorToString(error)}. Set it with: gh repo edit --description ${JSON.stringify(description)}`);
    return 'failed';
  }
}

/**
 * Sets the `GitHub` repository description from `package.json` `description`. A `private` package is skipped,
 * because it is never published (an Obsidian plugin's description lives in its `manifest.json`), and so is one with
 * no `description`. Never throws.
 *
 * @param options - The {@link SyncPackageJsonGitHubDescriptionOptions}.
 * @returns A {@link Promise} that resolves to how it ended.
 */
export async function syncPackageJsonGitHubDescription(options: SyncPackageJsonGitHubDescriptionOptions = {}): Promise<PackageJsonGitHubDescriptionSyncResult> {
  const log = options.log ?? writeWarning;
  let description: string | undefined;
  try {
    const packageJson = await readPackageJson();
    if (packageJson.private === true) {
      return 'skipped';
    }
    description = packageJson.description?.trim();
  } catch (error) {
    log(`Could not read package.json to set the GitHub repository description: ${errorToString(error)}`);
    return 'failed';
  }
  return description ? (await syncGitHubRepoDescription({ description, log })) : 'skipped';
}

function writeWarning(line: string): void {
  console.warn(line);
}
