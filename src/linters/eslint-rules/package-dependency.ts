/**
 * @file
 *
 * Checks whether the project of a linted file declares a package, for a rule whose fix adds an import of it: in a
 * project that does not declare the package, the added import fails `import-x/no-extraneous-dependencies`, and in the
 * shipped source of a published package that declares it in `devDependencies` only, no user of the package can resolve
 * the import.
 */
import {
  existsSync,
  readFileSync
} from 'node:fs';
// `node:path`, not the POSIX helpers of `@mnaoumov/typescript-lib/path`: ESLint hands a Windows file name with
// backslashes, which those read as a relative path.
import {
  dirname,
  join,
  relative,
  resolve,
  sep
} from 'node:path';

const RUNTIME_DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'] as const;
const DEV_DEPENDENCY_FIELDS = ['devDependencies'] as const;
const SOURCE_FOLDER = 'src';

/**
 * The globs of the files {@link doesDependOnPackage} takes for tests. The shared configuration excludes the same files
 * from its check of dev-only imports: otherwise a fix here would add an import which that check then reports.
 */
export const UNSHIPPED_TEST_GLOBS: readonly string[] = [
  '**/*.@(spec|test).?([cm])[jt]s?(x)',
  '**/@(__mocks__|__tests__|test-helpers)/**'
];

// What `UNSHIPPED_TEST_GLOBS` says, for a path in hand.
const TEST_FOLDERS: ReadonlySet<string> = new Set(['__mocks__', '__tests__', 'test-helpers']);
const TEST_FILE_REG_EXP = /\.(?:spec|test)\.[cm]?[jt]sx?$/;

interface PackageManifest {
  readonly devPackages: ReadonlySet<string>;
  readonly folder: string;
  readonly isPublished: boolean;
  readonly runtimePackages: ReadonlySet<string>;
}

const packageManifestsCache = new Map<string, null | PackageManifest>();

/**
 * Checks whether a linted file can import a package, as the nearest `package.json` at or above it declares. The nearest
 * one decides, as it does for `import-x/no-extraneous-dependencies`; a malformed one, or none up to the root, declares
 * nothing.
 *
 * Every dependency field counts, except in the shipped source of a published package: installing that package does not
 * install its `devDependencies`, so they do not count there. The shipped source is what stands under `src` and is no
 * test.
 *
 * @param filename - The linted file's name, as ESLint's `context.filename` gives it.
 * @param packageName - The package name.
 * @returns `true` if the file can import the package; otherwise `false`.
 */
export function doesDependOnPackage(filename: string, packageName: string): boolean {
  const filePath = resolve(filename);
  const manifest = findPackageManifest(dirname(filePath));
  if (!manifest) {
    return false;
  }
  const canUseDevPackages = !manifest.isPublished || !isShippedSource(relative(manifest.folder, filePath));
  return manifest.runtimePackages.has(packageName) || (canUseDevPackages && manifest.devPackages.has(packageName));
}

/**
 * Checks whether a folder belongs to a package that is published for others to install: the nearest `package.json` at or
 * above the folder is not `private` and declares `files` or `exports`. An Obsidian plugin declares neither, and its
 * `devDependencies` are part of the bundle it ships.
 *
 * @param folder - The folder to start the search from.
 * @returns `true` if the folder belongs to a published package; otherwise `false`.
 */
export function isInPublishedPackage(folder: string): boolean {
  return findPackageManifest(resolve(folder))?.isPublished ?? false;
}

/**
 * Finds the nearest `package.json` at or above a folder.
 *
 * @param folder - The folder to start the search from.
 * @returns What the `package.json` declares, or `null` when none exists up to the root or the nearest one is malformed.
 */
function findPackageManifest(folder: string): null | PackageManifest {
  const cached = packageManifestsCache.get(folder);
  if (cached !== undefined) {
    return cached;
  }
  let manifest: null | PackageManifest;
  if (existsSync(join(folder, 'package.json'))) {
    manifest = readPackageManifest(folder);
  } else {
    const parent = dirname(folder);
    manifest = parent === folder ? null : findPackageManifest(parent);
  }
  packageManifestsCache.set(folder, manifest);
  return manifest;
}

/**
 * Collects the packages a `package.json` declares in the given fields.
 *
 * @param packageJson - The parsed `package.json`.
 * @param fields - The names of the dependency fields.
 * @returns The declared package names.
 */
function getDeclaredPackages(packageJson: Record<string, unknown>, fields: readonly string[]): ReadonlySet<string> {
  return new Set(fields.flatMap((field) => {
    const dependencies = packageJson[field];
    return typeof dependencies === 'object' && dependencies !== null ? Object.keys(dependencies) : [];
  }));
}

/**
 * Checks whether a file is a source the package is built from, rather than a test, a script or a configuration file.
 *
 * @param path - The file's path relative to the folder of its `package.json`.
 * @returns `true` if the file stands under `src` and is no test; otherwise `false`.
 */
function isShippedSource(path: string): boolean {
  const segments = path.split(sep);
  return segments[0] === SOURCE_FOLDER && !TEST_FILE_REG_EXP.test(path) && segments.every((segment) => !TEST_FOLDERS.has(segment));
}

/**
 * Reads what the `package.json` of a folder declares.
 *
 * @param folder - The folder holding the `package.json`.
 * @returns What it declares, or `null` when it cannot be parsed.
 */
function readPackageManifest(folder: string): null | PackageManifest {
  let packageJson: unknown;
  try {
    packageJson = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf-8'));
  } catch {
    // An unreadable or malformed `package.json` declares nothing.
    return null;
  }
  if (typeof packageJson !== 'object' || packageJson === null) {
    return null;
  }
  const record = packageJson as Record<string, unknown>;
  return {
    devPackages: getDeclaredPackages(record, DEV_DEPENDENCY_FIELDS),
    folder,
    isPublished: record['private'] !== true && (record['files'] !== undefined || record['exports'] !== undefined),
    runtimePackages: getDeclaredPackages(record, RUNTIME_DEPENDENCY_FIELDS)
  };
}
