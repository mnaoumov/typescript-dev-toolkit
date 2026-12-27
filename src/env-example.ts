/**
 * @file
 *
 * Refuses a project whose `.env` file is not handled for the next person who clones it: `.env` must be gitignored and
 * untracked, and a tracked `.env.example` must name every key the project's own code reads, each under a comment.
 *
 * Every command wrapped in `wrapCliTask` loads `.env`, so a project linted through this package always loads one. A
 * project whose code reads no key of its own needs no `.env.example`, only the ignore pattern.
 *
 * **Only what git tracks counts**, because CI has no local `.env` and none of a developer's private git settings. So the
 * keys of the local `.env` are never read, an untracked `.env.example` counts as missing, and a pattern in
 * `.git/info/exclude` or in the global excludes file does not count as ignoring `.env`.
 */

import type {
  Expression,
  Node
} from 'typescript';

import { join } from '@mnaoumov/typescript-lib/path';
import { getMandatoryNamedGroup } from '@mnaoumov/typescript-lib/reg-exp';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { matchesGlob } from 'node:path/posix';
import {
  createSourceFile,
  forEachChild,
  isBinaryExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isStringLiteralLike,
  isVariableDeclaration,
  ScriptTarget,
  SyntaxKind
} from 'typescript';

import { isEnvVariableOff } from './env-toggle.ts';
import {
  execFromRoot,
  getRootFolder
} from './root.ts';

/**
 * The off switch. The check is no npm script, so its switch cannot be derived from a script name, but the name follows
 * the same pattern.
 */
const ENV_EXAMPLE_ENV_VARIABLE = 'ENV_EXAMPLE';

const ENV_FILE_NAME = '.env';
const ENV_EXAMPLE_FILE_NAME = '.env.example';

/**
 * Separates the paths in `git ls-files -z` output.
 */
const NUL_SEPARATOR = '\0';

const GIT_CHECK_IGNORE_NO_MATCH_EXIT_CODE = 1;

/**
 * Variables the shell, the operating system, CI, the package manager or a build tool sets. Nobody puts one in a `.env`.
 */
const AMBIENT_KEYS: ReadonlySet<string> = new Set([
  'ALLUSERSPROFILE',
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'APPDATA',
  'BUILD',
  'BULK_CORES',
  'CI',
  'COMSPEC',
  'DEBUG',
  'FORCE_COLOR',
  'GH_REPO',
  'GH_TOKEN',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'LANG',
  'LOCALAPPDATA',
  'NO_COLOR',
  'PATH',
  'PATHEXT',
  'PROCESSOR_ARCHITECTURE',
  'ROLLUP_WATCH',
  'SHELL',
  'TEMP',
  'TERM',
  'TMP',
  'TMPDIR',
  'USER',
  'USERNAME',
  'USERPROFILE',
  'WINDIR'
]);

const AMBIENT_KEY_PREFIX_REG_EXP = /^(?:ACTIONS|GITHUB|INPUT|NODE|NPM|PROGRAMFILES|RUNNER|VITEST|XDG)(?:_|$)/;

const KEY_REG_EXP = /^[A-Z][A-Z0-9_]*$/;

/**
 * A line of an env file that names a key, set or commented out.
 */
const KEY_LINE_REG_EXP = /^\s*(?:#\s*)?(?:export\s+)?(?<key>[A-Z][A-Z0-9_]*)=/;

const COMMENT_LINE_REG_EXP = /^\s*#\s*\S/;

const SOURCE_FILE_REG_EXP = /\.[cm]?[jt]sx?$/;

/**
 * Code that never reads the project's own configuration: what a workflow runs, build output, and what the project ships
 * as a template or fixture for another one.
 */
const IGNORED_FOLDER_REG_EXP = /(?:^|\/)(?:\.github|dist|node_modules|templates|test-fixtures)\//;

/**
 * A unit test sets its variables itself; an integration test does read them.
 */
const TEST_FILE_REG_EXP = /\.(?:spec|test)\.\w+$/;
const INTEGRATION_TEST_FILE_REG_EXP = /\.integration\.(?:spec|test)\.\w+$/;

/**
 * A workflow of the repository, seen from the project's folder, which can be below the repository's top.
 */
const WORKFLOW_FILE_REG_EXP = /^(?:\.\.\/)*\.github\/workflows\/[^/]+\.ya?ml$/;

const WORKFLOW_KEY_REG_EXP = /^\s+(?<key>[A-Z][A-Z0-9_]*):/gm;

/**
 * One line of `git check-ignore --verbose`: the ignore file, the line in it and the pattern that decided.
 */
const IGNORE_MATCH_LINE_REG_EXP = /^(?<source>.*):\d+:(?<pattern>.*)\t/;

const GITIGNORE_SOURCE_REG_EXP = /(?:^|\/)\.gitignore$/;

/**
 * Options for {@link assertEnvExample}.
 */
export interface AssertEnvExampleOptions extends EnvExampleOptions {
  /**
   * The folder to resolve the project root from. Defaults to the current one.
   */
  readonly cwd?: string | undefined;
}

/**
 * What a caller adds to the `.env.example` check.
 */
export interface EnvExampleOptions {
  /**
   * Keys `.env.example` must name although no code of the project reads them, each mapped to where it is read. For a
   * package built on this one whose own commands read a key: `{ MY_FOLDER: 'read by the development build' }`.
   */
  readonly additionalKeys?: Readonly<Record<string, string>> | undefined;

  /**
   * Globs, matched against paths relative to the project root, of files whose reads do not count, such as another
   * project's code kept in the repository. They add to the built-in ones.
   */
  readonly ignoredPaths?: readonly string[] | undefined;
}

interface EnvKeyUsages {
  readonly assignedKeys: ReadonlySet<string>;
  readonly readKeys: ReadonlySet<string>;
}

interface GetRequiredKeysParams extends EnvExampleOptions {
  readonly rootFolder: string;
  readonly trackedFiles: readonly string[];
}

/**
 * Throws when the project's `.env` is not gitignored or is tracked, or when its `.env.example` misses a key the code
 * reads or a comment above a key. The error lists every problem.
 *
 * A key counts as read when a tracked JavaScript or TypeScript file names it in `process.env.KEY`, `process.env['KEY']`,
 * `env['KEY']` or `const { KEY } = process.env`. Left out are a key the shell, CI or a build tool sets, one the code
 * assigns or only deletes, one a workflow sets, and reads in unit tests, templates and fixtures.
 *
 * Outside a git repository there is nothing to judge, so it warns and passes. `ENV_EXAMPLE=0` switches it off.
 *
 * @param options - The {@link AssertEnvExampleOptions}.
 * @returns A {@link Promise} that resolves when nothing is wrong.
 */
export async function assertEnvExample(options: AssertEnvExampleOptions = {}): Promise<void> {
  if (isEnvVariableOff(ENV_EXAMPLE_ENV_VARIABLE)) {
    return;
  }

  const { additionalKeys, cwd, ignoredPaths } = options;
  const rootFolder = getRootFolder(cwd);
  const trackedFiles = rootFolder === null ? null : await getTrackedFiles(rootFolder);
  if (rootFolder === null || trackedFiles === null) {
    console.warn('WARNING: the .env.example check was skipped, because git could not list the files of this project.');
    return;
  }

  const problems: string[] = [];
  if (trackedFiles.includes(ENV_FILE_NAME)) {
    problems.push('`.env` is tracked by git. Remove it with `git rm --cached .env` and replace every secret it held.');
  }
  if (!await isEnvFileGitignored(rootFolder)) {
    problems.push('`.gitignore` does not cover `.env`.');
  }

  const requiredKeys = await getRequiredKeys({ additionalKeys, ignoredPaths, rootFolder, trackedFiles });
  if (trackedFiles.includes(ENV_EXAMPLE_FILE_NAME)) {
    problems.push(...findEnvExampleProblems(await readTextFile(join(rootFolder, ENV_EXAMPLE_FILE_NAME)), requiredKeys));
  } else if (requiredKeys.size > 0) {
    problems.push(
      '`.env.example` is not tracked by git. It must name, each under a comment saying what it is:',
      ...[...requiredKeys].map(([key, origin]) => `  \`${key}\` (${origin})`)
    );
  }

  if (problems.length > 0) {
    throw new Error([
      'This project loads a `.env` file, so git must ignore that file and `.env.example` must document its keys:',
      ...problems.map((problem) => `  ${problem}`),
      `To skip this check, set ${ENV_EXAMPLE_ENV_VARIABLE}=0.`
    ].join('\n'));
  }
}

function findEnvExampleProblems(exampleText: string, requiredKeys: ReadonlyMap<string, string>): string[] {
  const uncommentedKeyProblems: string[] = [];
  const documentedKeys = new Set<string>();
  let previousLine = '';
  for (const line of exampleText.split('\n')) {
    const key = readKey(line);
    if (key !== null) {
      documentedKeys.add(key);
      // A line that is itself a commented-out key explains nothing.
      if (!COMMENT_LINE_REG_EXP.test(previousLine) || readKey(previousLine) !== null) {
        uncommentedKeyProblems.push(`\`${key}\` in \`.env.example\` has no comment above it.`);
      }
    }
    previousLine = line;
  }

  const missingKeys = [...requiredKeys].filter(([key]) => !documentedKeys.has(key));
  return [...missingKeys.map(([key, origin]) => `\`.env.example\` does not name \`${key}\` (${origin}).`), ...uncommentedKeyProblems];
}

/**
 * Finds the keys a source file reads from the environment and the ones it assigns there.
 *
 * @param path - The path of the file, whose extension selects the syntax.
 * @param sourceText - The source text.
 * @returns The keys read and the keys assigned.
 */
function findEnvKeyUsages(path: string, sourceText: string): EnvKeyUsages {
  const assignedKeys = new Set<string>();
  const readKeys = new Set<string>();
  visit(createSourceFile(path, sourceText, ScriptTarget.Latest));
  return { assignedKeys, readKeys };

  function visit(node: Node): void {
    if (isDeleteExpression(node) && getEnvKey(node.expression) !== null) {
      return;
    }

    if (isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken) {
      const assignedKey = getEnvKey(node.left);
      if (assignedKey !== null) {
        assignedKeys.add(assignedKey);
        visit(node.right);
        return;
      }
    }

    for (const key of [getEnvKey(node), ...getDestructuredEnvKeys(node)]) {
      if (key !== null && KEY_REG_EXP.test(key)) {
        readKeys.add(key);
      }
    }
    forEachChild(node, visit);
  }
}

function getDestructuredEnvKeys(node: Node): string[] {
  if (!isVariableDeclaration(node) || !isObjectBindingPattern(node.name) || !node.initializer || !isProcessEnv(node.initializer)) {
    return [];
  }

  const keys: string[] = [];
  for (const { dotDotDotToken, name, propertyName = name } of node.name.elements) {
    if (dotDotDotToken === undefined && (isIdentifier(propertyName) || isStringLiteralLike(propertyName))) {
      keys.push(propertyName.text);
    }
  }
  return keys;
}

function getEnvKey(node: Node): null | string {
  if (isPropertyAccessExpression(node)) {
    return isProcessEnv(node.expression) ? node.name.text : null;
  }

  if (!isElementAccessExpression(node) || !isStringLiteralLike(node.argumentExpression)) {
    return null;
  }

  // `env.KEY` is not taken for a read, because `env` is also what other hosts call their bindings object.
  const isEnvIdentifier = isIdentifier(node.expression) && node.expression.text === 'env';
  return isEnvIdentifier || isProcessEnv(node.expression) ? node.argumentExpression.text : null;
}

/**
 * Collects the keys `.env.example` must name, each mapped to where it is read.
 *
 * @param params - The {@link GetRequiredKeysParams}.
 * @returns A {@link Promise} that resolves with the keys.
 */
async function getRequiredKeys(params: GetRequiredKeysParams): Promise<Map<string, string>> {
  const { additionalKeys = {}, ignoredPaths = [], rootFolder, trackedFiles } = params;
  const keysSetElsewhere = new Set<string>();
  const origins = new Map<string, string>();

  for (const path of trackedFiles) {
    if (WORKFLOW_FILE_REG_EXP.test(path)) {
      const workflowText = await readTextFile(join(rootFolder, path));
      for (const match of workflowText.matchAll(WORKFLOW_KEY_REG_EXP)) {
        keysSetElsewhere.add(getMandatoryNamedGroup(match, 'key'));
      }
      continue;
    }

    if (!isOwnSourceFile(path) || ignoredPaths.some((glob) => matchesGlob(path, glob))) {
      continue;
    }

    const sourceText = await readTextFile(join(rootFolder, path));
    if (!sourceText.includes('env')) {
      continue;
    }

    const { assignedKeys, readKeys } = findEnvKeyUsages(path, sourceText);
    for (const key of assignedKeys) {
      keysSetElsewhere.add(key);
    }
    for (const key of readKeys) {
      if (!origins.has(key)) {
        origins.set(key, `read in ${path}`);
      }
    }
  }

  const ownKeys = [...origins].filter(([key]) => !keysSetElsewhere.has(key) && !AMBIENT_KEYS.has(key) && !AMBIENT_KEY_PREFIX_REG_EXP.test(key));
  return new Map([...Object.entries(additionalKeys), ...ownKeys]);
}

/**
 * Lists the files git tracks under the project's folder, and the workflows at the top of its repository.
 *
 * @param rootFolder - The project's folder.
 * @returns A {@link Promise} that resolves with the paths relative to the project's folder, or with `null` when git
 * cannot answer: it is not installed, or the folder is in no git repository.
 */
async function getTrackedFiles(rootFolder: string): Promise<null | string[]> {
  try {
    const stdout = await execFromRoot(['git', 'ls-files', '--cached', '-z', '--', '.', ':/.github/workflows'], { cwd: rootFolder, isQuiet: true });
    return stdout.split(NUL_SEPARATOR).filter((path) => path !== '');
  } catch {
    return null;
  }
}

/**
 * Checks whether a `.gitignore` file ignores `.env`. The last matching pattern decides, and it can be a negated one or
 * come from a developer's private excludes, neither of which ignores the file in a fresh clone.
 *
 * @param rootFolder - The project's folder.
 * @returns A {@link Promise} that resolves with whether `.env` is gitignored.
 */
async function isEnvFileGitignored(rootFolder: string): Promise<boolean> {
  const result = await execFromRoot(['git', 'check-ignore', '--no-index', '--verbose', ENV_FILE_NAME], {
    cwd: rootFolder,
    isQuiet: true,
    shouldIgnoreExitCode: true,
    shouldIncludeDetails: true
  });
  if (result.exitCode === GIT_CHECK_IGNORE_NO_MATCH_EXIT_CODE) {
    return false;
  }
  if (result.exitCode !== 0) {
    throw new Error(`Could not ask git whether it ignores \`.env\`:\n${result.stderr}`);
  }

  const match = IGNORE_MATCH_LINE_REG_EXP.exec(result.stdout);
  return match !== null
    && GITIGNORE_SOURCE_REG_EXP.test(getMandatoryNamedGroup(match, 'source'))
    && !getMandatoryNamedGroup(match, 'pattern').startsWith('!');
}

function isOwnSourceFile(path: string): boolean {
  return SOURCE_FILE_REG_EXP.test(path)
    && !IGNORED_FOLDER_REG_EXP.test(path)
    && (!TEST_FILE_REG_EXP.test(path) || INTEGRATION_TEST_FILE_REG_EXP.test(path));
}

function isProcessEnv(expression: Expression): boolean {
  if (!isPropertyAccessExpression(expression) || expression.name.text !== 'env') {
    return false;
  }

  const owner = expression.expression;
  return (isIdentifier(owner) && owner.text === 'process') || (isPropertyAccessExpression(owner) && owner.name.text === 'process');
}

function readKey(line: string): null | string {
  const match = KEY_LINE_REG_EXP.exec(line);
  return match && getMandatoryNamedGroup(match, 'key');
}

/**
 * Reads a tracked file, which is absent when its deletion is not staged yet.
 *
 * @param path - The path of the file.
 * @returns A {@link Promise} that resolves with its text, or with an empty string when it is absent.
 */
async function readTextFile(path: string): Promise<string> {
  return existsSync(path) ? await readFile(path, 'utf-8') : '';
}
