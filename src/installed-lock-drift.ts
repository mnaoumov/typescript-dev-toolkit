/**
 * @file
 *
 * Finds the packages whose installed copy in `node_modules` differs from what `package-lock.json` locks.
 *
 * A dependency update raises the lock, and the `node_modules` of a checkout that did not run `npm ci` afterwards still
 * holds the old versions. Every check passes on such a tree, and a build from it bundles the old code: an Obsidian
 * plugin's released `main.js` then differs from the one the community directory rebuilds from the tag with `npm ci`, and
 * its review reports that the build output does not match the released artifact. The release preflight refuses such a
 * tree before the build.
 *
 * The check reads files only: the lock, and the `package.json` of each locked package. It makes no network call.
 */

import { existsSync } from 'node:fs';
import {
  dirname,
  join
} from 'node:path';

import { readJson } from './json.ts';
import {
  getPackageLockJsonPath,
  readPackageLockJson
} from './npm.ts';

const NODE_MODULES_SEGMENT = 'node_modules/';

/**
 * One locked package whose installed copy differs from the lock.
 */
export interface InstalledLockDrift {
  /**
   * The version installed in `node_modules`, or `null` when the package is not installed or its `package.json` names no
   * version.
   */
  readonly installedVersion: null | string;

  /**
   * Whether the package has a `package.json` in `node_modules` at all.
   */
  readonly isInstalled: boolean;

  /**
   * The lock's key for the package, such as `node_modules/a` or `node_modules/a/node_modules/b`.
   */
  readonly key: string;

  /**
   * The version `package-lock.json` locks.
   */
  readonly lockedVersion: string;
}

/**
 * The fields of a `packages` entry this check reads. They are not on `PackageJson`, because they exist only in a lockfile.
 */
interface PackageLockEntry {
  readonly devOptional?: boolean;
  readonly inBundle?: boolean;
  readonly link?: boolean;
  readonly optional?: boolean;
  readonly version?: string;
}

interface VersionedManifest {
  readonly version?: unknown;
}

/**
 * Compares every package `package-lock.json` locks with its installed copy.
 *
 * Skipped are the entries that have no installed copy of their own: the root (`''`), a workspace source folder (its key
 * has no `node_modules/` segment), a `link` (its target is the workspace folder) and a bundled dependency (`inBundle`),
 * which comes inside its parent's tarball. An `optional` or `devOptional` entry that is not installed is skipped too,
 * because npm leaves out an optional package whose `os` or `cpu` does not match the machine; one that is
 * installed is still compared. A project with no `package-lock.json`, such as one on another package manager, has
 * nothing to compare.
 *
 * @param cwd - The folder to resolve the project root from. Defaults to the current one.
 * @returns A {@link Promise} that resolves to the differing packages, in lockfile order.
 */
export async function findInstalledLockDrift(cwd?: string): Promise<InstalledLockDrift[]> {
  const packageLockJsonPath = getPackageLockJsonPath(cwd);
  if (!existsSync(packageLockJsonPath)) {
    return [];
  }

  const rootFolder = dirname(packageLockJsonPath);
  const packageLockJson = await readPackageLockJson(cwd);
  const drifts: InstalledLockDrift[] = [];

  for (const [key, value] of Object.entries(packageLockJson.packages ?? {})) {
    const entry = value as PackageLockEntry;
    if (!key.includes(NODE_MODULES_SEGMENT) || entry.link || entry.inBundle || entry.version === undefined) {
      continue;
    }

    const installedPackageJsonPath = join(rootFolder, key, 'package.json');
    if (!existsSync(installedPackageJsonPath)) {
      if (!entry.optional && !entry.devOptional) {
        drifts.push({ installedVersion: null, isInstalled: false, key, lockedVersion: entry.version });
      }
      continue;
    }

    const installedVersion = await readManifestVersion(installedPackageJsonPath);
    if (installedVersion !== entry.version) {
      drifts.push({ installedVersion, isInstalled: true, key, lockedVersion: entry.version });
    }
  }

  return drifts;
}

/**
 * Describes one differing package for a message.
 *
 * @param drift - The {@link InstalledLockDrift}.
 * @returns The package's name or nested path, with its installed and locked versions.
 */
export function formatInstalledLockDrift(drift: InstalledLockDrift): string {
  const name = drift.key.startsWith(NODE_MODULES_SEGMENT) ? drift.key.slice(NODE_MODULES_SEGMENT.length) : drift.key;
  return drift.isInstalled
    ? `${name} is installed ${describeInstalledVersion(drift.installedVersion)} but locked at ${drift.lockedVersion}`
    : `${name} is locked at ${drift.lockedVersion} but not installed`;
}

function describeInstalledVersion(installedVersion: null | string): string {
  return installedVersion === null ? 'with no version' : `at ${installedVersion}`;
}

async function readManifestVersion(packageJsonPath: string): Promise<null | string> {
  const manifest = await readJson<VersionedManifest>(packageJsonPath);
  return typeof manifest.version === 'string' ? manifest.version : null;
}
