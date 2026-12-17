/**
 * @file
 *
 * Checks whether the project of a linted file declares a package, for a rule whose fix adds an import of it: in a
 * project that does not declare the package, the added import fails `import-x/no-extraneous-dependencies`.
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
  resolve
} from 'node:path';

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const declaredPackagesCache = new Map<string, ReadonlySet<string>>();

/**
 * Checks whether the nearest `package.json` at or above a linted file declares a package in any of its dependency
 * fields. The nearest one decides, as it does for `import-x/no-extraneous-dependencies`; a malformed one, or none up to
 * the root, declares nothing.
 *
 * @param filename - The linted file's name, as ESLint's `context.filename` gives it.
 * @param packageName - The package name.
 * @returns `true` if the nearest `package.json` declares the package; otherwise `false`.
 */
export function doesDependOnPackage(filename: string, packageName: string): boolean {
  return getDeclaredPackages(dirname(resolve(filename))).has(packageName);
}

/**
 * Finds the packages the nearest `package.json` at or above a folder declares.
 *
 * @param folder - The folder to start the search from.
 * @returns The declared package names; none when no `package.json` exists up to the root.
 */
function getDeclaredPackages(folder: string): ReadonlySet<string> {
  const cached = declaredPackagesCache.get(folder);
  if (cached !== undefined) {
    return cached;
  }
  let declaredPackages: ReadonlySet<string>;
  const packageJsonPath = join(folder, 'package.json');
  if (existsSync(packageJsonPath)) {
    declaredPackages = readDeclaredPackages(packageJsonPath);
  } else {
    const parent = dirname(folder);
    declaredPackages = parent === folder ? new Set() : getDeclaredPackages(parent);
  }
  declaredPackagesCache.set(folder, declaredPackages);
  return declaredPackages;
}

/**
 * Reads the packages a `package.json` declares in any of its dependency fields.
 *
 * @param packageJsonPath - The path of the `package.json`.
 * @returns The declared package names; none when the file cannot be parsed.
 */
function readDeclaredPackages(packageJsonPath: string): ReadonlySet<string> {
  let packageJson: unknown;
  try {
    packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
  } catch {
    // An unreadable or malformed `package.json` declares nothing.
    return new Set();
  }
  if (typeof packageJson !== 'object' || packageJson === null) {
    return new Set();
  }
  const record = packageJson as Record<string, unknown>;
  return new Set(DEPENDENCY_FIELDS.flatMap((field) => {
    const dependencies = record[field];
    return typeof dependencies === 'object' && dependencies !== null ? Object.keys(dependencies) : [];
  }));
}
