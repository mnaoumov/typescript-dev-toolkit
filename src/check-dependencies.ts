/**
 * @file
 *
 * The dependency check: fails on an `npm audit` finding and on an `npm warn` from an install, in every npm package of
 * the repository, the nested ones included.
 *
 * Both used to be printed and ignored. A release went out over "1 critical severity vulnerability" and over install
 * scripts that npm had blocked, because nothing read either line. This check reads them.
 *
 * - **Advisories.** Each folder holding a `package-lock.json` that git lists is audited with `npm audit --json`.
 *   Every advisory fails the check, whatever its severity, unless a live exception covers it.
 * - **Install warnings.** Each of those folders runs `npm ci --dry-run`, which prints the warnings a real install
 *   would (blocked install scripts, overridden peer dependencies) and installs nothing. Every warning fails the check,
 *   unless a live exception covers it.
 * - **The dry run runs nothing of the repository's own.** `npm ci` runs the root package's install lifecycle scripts
 *   (`prepare` and the rest of {@link ROOT_INSTALL_LIFECYCLE_SCRIPTS}) even under `--dry-run`, so a folder that
 *   defines one gets `--ignore-scripts`. That flag also empties npm's blocked install-scripts warning, so for such a
 *   folder the blocked scripts are read from `npm install-scripts ls` instead, which reads `node_modules`: with no
 *   `node_modules` there, that half is reported as not checked, never as a pass.
 * - **Scripts run through `jiti`.** An npm script, a workflow or a config file that runs `jiti` fails the check, because
 *   Node runs TypeScript itself and this package brings no `jiti`. No exception covers it.
 * - **Exceptions are never silent.** An entry of {@link DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME} names one advisory id,
 *   or a piece of one warning's text, with the reason and an expiry date. An expired entry no longer covers anything,
 *   so its finding fails again, and a live entry that covers no finding fails too, so a stale one cannot linger after
 *   the fix ships.
 * - **An unreachable audit endpoint is "could not check".** It is reported as its own failure, never as a finding and
 *   never as a pass, because npm exits non-zero there too and the two are otherwise indistinguishable. The audit is
 *   asked twice before that, because npm retries no audit request itself.
 * - **A partial reading calls no exception unused.** While any audit or any folder's install warnings could not be read,
 *   an exception that covers nothing may cover a finding nobody saw, so none is reported as stale.
 *
 * Node deprecation warnings are the third kind the gate fails on, and `gate()` handles them: once a project defines
 * the {@link DEPENDENCY_CHECK_SCRIPT_NAME} script, the gate runs its steps under `--throw-deprecation`.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  dirname,
  join
} from 'node:path';
import process from 'node:process';

import { exec } from './exec.ts';
import { getNonIgnoredFiles } from './git.ts';
import { findJitiUsages } from './jiti-usage.ts';
import { getRootFolder } from './root.ts';

/**
 * The name of the file, at the repository root, that lists the findings the check lets through for now.
 */
export const DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME = 'dependency-check-exceptions.json';

/**
 * The name of the npm script a project defines to opt in to the dependency check. `gate()` runs it when present.
 */
export const DEPENDENCY_CHECK_SCRIPT_NAME = 'check:dependencies';

const GITHUB_ADVISORY_URL_REG_EXP = /\/(?<id>GHSA(?:-[0-9a-z]{4}){3})$/i;
const ISO_DATE_LENGTH = 10;
const ISO_DATE_REG_EXP = /^\d{4}-\d{2}-\d{2}$/;
const NPM_WARN_PREFIX = 'npm warn ';
const PACKAGE_LOCK_FILE_NAME = 'package-lock.json';
const PACKAGE_JSON_FILE_NAME = 'package.json';
const NODE_GYP_FILE_NAME = 'binding.gyp';
const INSTALL_SCRIPTS_BLOCKED_TEXT = 'install scripts blocked';

/**
 * The root package scripts `npm ci` runs, `--dry-run` or not (npm 12, `lib/commands/ci.js`). Only `--ignore-scripts`
 * skips them.
 */
export const ROOT_INSTALL_LIFECYCLE_SCRIPTS: readonly string[] = [
  'preinstall',
  'install',
  'postinstall',
  'prepublish',
  'preprepare',
  'prepare',
  'postprepare'
];

/**
 * A warning line that opens a new warning: an npm error code (`ERESOLVE ...`) or a one-line kind (`deprecated ...`).
 * Any other line continues the warning above it. `install-scripts` lines are handled apart, because npm repeats that
 * title on every line of one warning.
 */
const WARNING_START_REG_EXP = /^(?:E[A-Z0-9]+|deprecated|config|cli|old lockfile)\b/;
const INSTALL_SCRIPTS_TITLE = 'install-scripts';

/**
 * Options for {@link assertCleanDependencies}.
 */
export interface AssertCleanDependenciesOptions {
  /**
   * A folder inside the repository. Defaults to the current one.
   */
  readonly cwd?: string;

  /**
   * The date exceptions expire against. Defaults to now.
   */
  readonly today?: Date;
}

/**
 * One advisory `npm audit` reported against one package.
 */
export interface AuditAdvisory {
  /**
   * The advisory id: the GHSA id when the advisory links GitHub's database, otherwise `npm-<source>`.
   */
  readonly id: string;

  /**
   * The vulnerable package.
   */
  readonly packageName: string;

  /**
   * The severity npm gives the advisory.
   */
  readonly severity: string;

  /**
   * The advisory title.
   */
  readonly title: string;

  /**
   * The advisory URL.
   */
  readonly url: string;
}

/**
 * The reading of one `npm audit --json` run.
 */
export type AuditReport = AuditReportCouldNotCheck | AuditReportRead;

/**
 * An `npm audit` run that did not reach an answer, such as an unreachable endpoint.
 */
export interface AuditReportCouldNotCheck {
  /**
   * Discriminant.
   */
  readonly kind: 'could-not-check';

  /**
   * What npm said went wrong.
   */
  readonly reason: string;
}

/**
 * An `npm audit` run that answered.
 */
export interface AuditReportRead {
  /**
   * The advisories it reported, one per advisory and package.
   */
  readonly advisories: readonly AuditAdvisory[];

  /**
   * Discriminant.
   */
  readonly kind: 'read';
}

/**
 * An exception that covers one advisory.
 */
export interface DependencyCheckAdvisoryException extends DependencyCheckExceptionBase {
  /**
   * The advisory id it covers, as {@link AuditAdvisory.id} spells it, compared without regard to case.
   */
  readonly advisory: string;
}

/**
 * An advisory `npm audit` reported.
 */
export interface DependencyCheckAdvisoryFinding {
  /**
   * The advisory.
   */
  readonly advisory: AuditAdvisory;

  /**
   * The folder it was found in, `.` for the root.
   */
  readonly folder: string;
}

/**
 * One entry of {@link DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME}: it covers one advisory, or the install warnings that
 * contain a piece of text.
 */
export type DependencyCheckException = DependencyCheckAdvisoryException | DependencyCheckWarningException;

/**
 * What every {@link DependencyCheckException} holds.
 */
export interface DependencyCheckExceptionBase {
  /**
   * The last day it covers its finding, as `yyyy-MM-dd`.
   */
  readonly expires: string;

  /**
   * Why the finding is let through: usually that no fix exists yet.
   */
  readonly reason: string;
}

/**
 * One problem the check found: an advisory, or an install warning.
 */
export type DependencyCheckFinding = DependencyCheckAdvisoryFinding | DependencyCheckWarningFinding;

/**
 * An exception that covers every install warning containing a piece of text.
 */
export interface DependencyCheckWarningException extends DependencyCheckExceptionBase {
  /**
   * The text. Make it specific enough to name one warning.
   */
  readonly warning: string;
}

/**
 * A warning `npm ci --dry-run` printed.
 */
export interface DependencyCheckWarningFinding {
  /**
   * The folder it was found in, `.` for the root.
   */
  readonly folder: string;

  /**
   * The warning text, its lines joined with `\n`.
   */
  readonly warning: string;
}
/**
 * What {@link evaluateFindings} found.
 */
export interface EvaluatedFindings {
  /**
   * Findings that only an expired exception covers.
   */
  readonly expired: readonly DependencyCheckFinding[];

  /**
   * Findings no exception covers.
   */
  readonly uncovered: readonly DependencyCheckFinding[];

  /**
   * Live exceptions that cover no finding. Empty when {@link EvaluateFindingsParams.hasUnreadFindings} is set.
   */
  readonly unused: readonly DependencyCheckException[];
}

/**
 * Parameters for {@link evaluateFindings}.
 */
export interface EvaluateFindingsParams {
  /**
   * The exceptions.
   */
  readonly exceptions: readonly DependencyCheckException[];

  /**
   * Every finding, in every folder.
   */
  readonly findings: readonly DependencyCheckFinding[];

  /**
   * Whether something could not be read, so `findings` may miss some. No exception is then reported as unused. Defaults
   * to `false`.
   */
  readonly hasUnreadFindings?: boolean;

  /**
   * The date to expire exceptions against.
   */
  readonly today: Date;
}

/**
 * Parameters for {@link formatDependencyCheckProblems}.
 */
export interface FormatDependencyCheckProblemsParams {
  /**
   * The folders whose audit did not answer, with npm's reason.
   */
  readonly couldNotCheck: readonly string[];

  /**
   * The {@link EvaluatedFindings}.
   */
  readonly evaluated: EvaluatedFindings;

  /**
   * The folders whose blocked install scripts could not be read, with the reason.
   */
  readonly installScriptsNotChecked?: readonly string[];

  /**
   * What still runs `jiti`, one line per folder.
   */
  readonly jitiUsages?: readonly string[];
}

/**
 * What {@link readInstallWarnings} found in one folder.
 */
export interface InstallWarningsReport {
  /**
   * Why the blocked install scripts could not be read, or `null` when they were.
   */
  readonly installScriptsNotCheckedReason: null | string;

  /**
   * Whether every warning was read: no command failed, and the blocked install scripts were read.
   */
  readonly isComplete: boolean;

  /**
   * Each warning, as {@link parseNpmWarnings} returns it, and a line for each command that failed.
   */
  readonly warnings: readonly string[];
}

interface AuditJson {
  readonly error?: unknown;
  readonly message?: unknown;
  readonly vulnerabilities?: Record<string, AuditVulnerabilityJson>;
}

interface AuditViaJson {
  readonly name?: unknown;
  readonly severity?: unknown;
  readonly source?: unknown;
  readonly title?: unknown;
  readonly url?: unknown;
}

interface AuditVulnerabilityJson {
  readonly via?: readonly unknown[];
}

interface PackageJsonScriptsJson {
  readonly scripts?: unknown;
}

/**
 * Runs the dependency check over every npm package of the repository and throws one error that lists every problem.
 *
 * @param options - The {@link AssertCleanDependenciesOptions}.
 * @returns A {@link Promise} that resolves when nothing was found.
 */
export async function assertCleanDependencies(options: AssertCleanDependenciesOptions = {}): Promise<void> {
  const root = await findDependencyCheckRoot(options.cwd);
  if (root === null) {
    throw new Error('Could not find the project root: no package.json above the current folder, and it is not inside a git repository.');
  }

  const exceptionsPath = join(root, DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME);
  const exceptions = existsSync(exceptionsPath)
    ? parseDependencyCheckExceptions(await readFile(exceptionsPath, 'utf-8'), exceptionsPath)
    : [];

  const couldNotCheck: string[] = [];
  const installScriptsNotChecked: string[] = [];
  const jitiUsages: string[] = [];
  const findings: DependencyCheckFinding[] = [];
  let hasUnreadFindings = false;

  for (const folder of await findPackageLockFolders(root)) {
    const cwd = join(root, folder);

    const report = await readAuditReport(cwd);
    if (report.kind === 'could-not-check') {
      hasUnreadFindings = true;
      couldNotCheck.push(`${toFolderLabel(folder)}: ${report.reason}`);
    } else {
      findings.push(...report.advisories.map((advisory) => ({ advisory, folder })));
    }

    const folderJitiUsages = await findJitiUsages(cwd);
    if (folderJitiUsages.length > 0) {
      jitiUsages.push(`${toFolderLabel(folder)}: ${folderJitiUsages.join('; ')}`);
    }

    const installWarnings = await readInstallWarnings(cwd);
    findings.push(...installWarnings.warnings.map((warning) => ({ folder, warning })));
    if (!installWarnings.isComplete) {
      hasUnreadFindings = true;
    }
    if (installWarnings.installScriptsNotCheckedReason !== null) {
      installScriptsNotChecked.push(`${toFolderLabel(folder)}: ${installWarnings.installScriptsNotCheckedReason}`);
    }
  }

  const message = formatDependencyCheckProblems({
    couldNotCheck,
    evaluated: evaluateFindings({
      exceptions,
      findings,
      hasUnreadFindings,
      today: options.today ?? new Date()
    }),
    installScriptsNotChecked,
    jitiUsages
  });
  if (message !== '') {
    throw new Error(message);
  }
}

/**
 * Sorts the findings into the ones that fail the check, and finds the exceptions that are stale.
 *
 * @param params - The {@link EvaluateFindingsParams}.
 * @returns The {@link EvaluatedFindings}.
 */
export function evaluateFindings(params: EvaluateFindingsParams): EvaluatedFindings {
  const todayText = toIsoDate(params.today);
  const liveExceptions = params.exceptions.filter((exception) => exception.expires >= todayText);
  const expiredExceptions = params.exceptions.filter((exception) => exception.expires < todayText);

  const expired: DependencyCheckFinding[] = [];
  const uncovered: DependencyCheckFinding[] = [];
  const usedExceptions = new Set<DependencyCheckException>();
  for (const finding of params.findings) {
    const liveMatches = liveExceptions.filter((exception) => isCovered(finding, exception));
    if (liveMatches.length > 0) {
      for (const exception of liveMatches) {
        usedExceptions.add(exception);
      }
    } else if (expiredExceptions.some((exception) => isCovered(finding, exception))) {
      expired.push(finding);
    } else {
      uncovered.push(finding);
    }
  }

  return {
    expired,
    uncovered,
    unused: params.hasUnreadFindings ? [] : liveExceptions.filter((exception) => !usedExceptions.has(exception))
  };
}

/**
 * Finds the folder the check runs from: the nearest folder above `cwd` that holds a `package.json`, or, when there is
 * none, the top of the git repository `cwd` is in. The second is for a repository whose packages all sit in
 * sub-folders, with no `package.json` at its top.
 *
 * @param cwd - A folder inside the repository. Defaults to the current one.
 * @returns A {@link Promise} that resolves with the folder, or with `null` when there is neither.
 */
export async function findDependencyCheckRoot(cwd?: string): Promise<null | string> {
  const packageRoot = getRootFolder(cwd);
  if (packageRoot !== null) {
    return packageRoot;
  }

  const result = await exec(['git', 'rev-parse', '--show-toplevel'], {
    cwd: cwd ?? process.cwd(),
    isQuiet: true,
    shouldIgnoreExitCode: true,
    shouldIncludeDetails: true
  });
  const topLevel = result.stdout.trim();
  return result.exitCode === 0 && topLevel !== '' ? topLevel : null;
}

/**
 * Lists the folders, relative to the root and separated by `/`, that hold a `package-lock.json` git does not ignore.
 * The root is `.`. Outside a git repository only the root is checked.
 *
 * @param root - The repository root.
 * @returns A {@link Promise} that resolves with the folders, the root first.
 */
export async function findPackageLockFolders(root: string): Promise<string[]> {
  const files = await getNonIgnoredFiles({ cwd: root, patterns: [PACKAGE_LOCK_FILE_NAME, `*/${PACKAGE_LOCK_FILE_NAME}`] });
  if (files === null) {
    return existsSync(join(root, PACKAGE_LOCK_FILE_NAME)) ? ['.'] : [];
  }

  const folders = files
    .filter((file) => file === PACKAGE_LOCK_FILE_NAME || file.endsWith(`/${PACKAGE_LOCK_FILE_NAME}`))
    .map((file) => dirname(file));
  return [...new Set(folders)].sort((a, b) => {
    if (a === '.') {
      return -1;
    }
    if (b === '.') {
      return 1;
    }
    return a.localeCompare(b);
  });
}

/**
 * Builds the error message for every problem found, or `''` when there is none.
 *
 * @param params - The {@link FormatDependencyCheckProblemsParams}.
 * @returns The message.
 */
export function formatDependencyCheckProblems(params: FormatDependencyCheckProblemsParams): string {
  const { couldNotCheck, evaluated, installScriptsNotChecked = [], jitiUsages = [] } = params;
  const sections: string[] = [];

  const uncoveredAdvisories = evaluated.uncovered.filter((finding) => isAdvisoryFinding(finding));
  if (uncoveredAdvisories.length > 0) {
    sections.push([
      `npm audit found ${String(uncoveredAdvisories.length)} advisory finding(s):`,
      ...uncoveredAdvisories.map((finding) => formatFinding(finding)),
      'Fix each one: `npm update <package>` when the parent\'s range already admits the patched version, otherwise an',
      `\`overrides\` entry. Only when no patched release exists, add an exception to ${DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME}:`,
      '{ "advisory": "<id>", "reason": "<why>", "expires": "<yyyy-MM-dd>" }.'
    ].join('\n'));
  }

  const uncoveredWarnings = evaluated.uncovered.filter((finding) => !isAdvisoryFinding(finding));
  if (uncoveredWarnings.length > 0) {
    sections.push([
      `npm warns ${String(uncoveredWarnings.length)} time(s) during install:`,
      ...uncoveredWarnings.map((finding) => formatFinding(finding)),
      'Fix the cause of each warning. Decide blocked install scripts package by package with `npm install-scripts approve`',
      'or `npm install-scripts deny`. Only for a warning nothing on your side can fix, add an exception to',
      `${DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME}: { "warning": "<text of that one warning>", "reason": "<why>", "expires": "<yyyy-MM-dd>" }.`
    ].join('\n'));
  }

  if (evaluated.expired.length > 0) {
    sections.push([
      `${String(evaluated.expired.length)} finding(s) are covered only by an expired exception in ${DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME}:`,
      ...evaluated.expired.map((finding) => formatFinding(finding)),
      'Check whether a fix exists now. Apply it, or renew the exception with a new reason and expiry date.'
    ].join('\n'));
  }

  if (evaluated.unused.length > 0) {
    sections.push([
      `${String(evaluated.unused.length)} exception(s) in ${DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME} cover no finding any more. Remove them:`,
      ...evaluated.unused.map((exception) => `  ${'advisory' in exception ? exception.advisory : `warning "${exception.warning}"`} (expires ${exception.expires})`)
    ].join('\n'));
  }

  if (couldNotCheck.length > 0) {
    sections.push([
      'Could not check the advisories, so this is neither a finding nor a pass:',
      ...couldNotCheck.map((line) => `  ${line}`),
      'Run the check again once the npm audit endpoint answers.'
    ].join('\n'));
  }

  if (installScriptsNotChecked.length > 0) {
    sections.push([
      'Could not check the blocked install scripts, so this is neither a finding nor a pass:',
      ...installScriptsNotChecked.map((line) => `  ${line}`),
      'Run `npm ci` in each folder named, then run the check again.'
    ].join('\n'));
  }

  if (jitiUsages.length > 0) {
    sections.push([
      '`jiti` still runs TypeScript that Node runs itself:',
      ...jitiUsages.map((line) => `  ${line}`),
      'Write `node <file>.ts` instead of `jiti <file>.ts`, and import a `.ts` config directly instead of through `createJiti`.'
    ].join('\n'));
  }

  return sections.join('\n\n');
}

/**
 * Reads the output of `npm audit --json`.
 *
 * @param stdout - What the command printed to standard output.
 * @returns The {@link AuditReport}: the advisories, or why there is no answer.
 */
export function parseAuditReport(stdout: string): AuditReport {
  let json: AuditJson;
  try {
    json = JSON.parse(stdout) as AuditJson;
  } catch {
    return {
      kind: 'could-not-check',
      reason: `npm audit printed no JSON report${stdout.trim() === '' ? '' : `: ${lastLine(stdout)}`}`
    };
  }

  if (json.vulnerabilities === undefined || json.error !== undefined) {
    return {
      kind: 'could-not-check',
      reason: typeof json.message === 'string' && json.message !== '' ? json.message : 'npm audit returned an error with no message'
    };
  }

  const advisoriesByKey = new Map<string, AuditAdvisory>();
  for (const [packageName, vulnerability] of Object.entries(json.vulnerabilities)) {
    for (const via of vulnerability.via ?? []) {
      if (typeof via !== 'object' || via === null) {
        continue;
      }
      const advisory = toAuditAdvisory(via, packageName);
      advisoriesByKey.set(`${advisory.id}\0${advisory.packageName}`, advisory);
    }
  }
  return {
    advisories: [...advisoriesByKey.values()],
    kind: 'read'
  };
}

/**
 * Reads and validates the content of {@link DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME}.
 *
 * @param content - The file content.
 * @param path - The file path, for the error message.
 * @returns The exceptions.
 */
export function parseDependencyCheckExceptions(content: string, path: string): DependencyCheckException[] {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (error) {
    throw new Error(`${path} is not valid JSON.`, { cause: error });
  }

  if (!Array.isArray(json)) {
    throw new TypeError(`${path} must hold a JSON array of { "advisory" or "warning", "reason", "expires" } objects.`);
  }

  return json.map((entry, index) => {
    const record = (typeof entry === 'object' && entry !== null ? entry : {}) as Partial<Record<'advisory' | 'warning' | keyof DependencyCheckExceptionBase, unknown>>;
    const { advisory, expires, reason, warning } = record;
    const isAdvisory = typeof advisory === 'string' && advisory.trim() !== '';
    const isWarning = typeof warning === 'string' && warning.trim() !== '';
    if (isAdvisory === isWarning) {
      throw new Error(
        `${path}, entry ${String(index)}: name exactly one of "advisory" (an advisory id, such as GHSA-xxxx-xxxx-xxxx) and "warning" (a piece of one install warning's text).`
      );
    }
    const name = String(isAdvisory ? advisory : warning);
    if (typeof reason !== 'string' || reason.trim() === '') {
      throw new Error(`${path}, entry ${String(index)} (${name}): "reason" must say why the finding is let through.`);
    }
    if (typeof expires !== 'string' || !ISO_DATE_REG_EXP.test(expires) || Number.isNaN(Date.parse(expires))) {
      throw new Error(`${path}, entry ${String(index)} (${name}): "expires" must be a yyyy-MM-dd date.`);
    }
    return isAdvisory
      ? { advisory, expires, reason }
      : { expires, reason, warning: warning as string };
  });
}

/**
 * Reads the output of `npm install-scripts ls` as the one blocked install-scripts warning `npm ci` would print, each
 * line prefixed with `install-scripts` as {@link parseNpmWarnings} returns it, so the same exceptions cover it.
 *
 * @param stdout - What the command printed to standard output.
 * @returns The warning, or nothing when no install script is blocked.
 */
export function parseInstallScriptsList(stdout: string): string[] {
  if (!stdout.includes(INSTALL_SCRIPTS_BLOCKED_TEXT)) {
    return [];
  }
  const warningLines = stdout.split(/\r?\n/).map((line) => `${NPM_WARN_PREFIX}${INSTALL_SCRIPTS_TITLE} ${line}`.trimEnd());
  return parseNpmWarnings(warningLines.join('\n'));
}

/**
 * Picks the warnings out of npm's output. A warning that runs over several lines (an `ERESOLVE` report, the list of
 * blocked install scripts) is one warning.
 *
 * @param output - What npm printed.
 * @returns Each warning, its lines without the `npm warn ` prefix joined with `\n`, and without the blank lines.
 */
export function parseNpmWarnings(output: string): string[] {
  const warnings: string[][] = [];
  let previousTitle = '';
  for (const rawLine of output.split(/\r?\n/)) {
    if (!rawLine.startsWith(NPM_WARN_PREFIX)) {
      continue;
    }
    const line = rawLine.slice(NPM_WARN_PREFIX.length).trimEnd();
    const title = line.startsWith(INSTALL_SCRIPTS_TITLE) ? INSTALL_SCRIPTS_TITLE : '';
    const isNewWarning = warnings.length === 0
      || (title === INSTALL_SCRIPTS_TITLE ? previousTitle !== INSTALL_SCRIPTS_TITLE : WARNING_START_REG_EXP.test(line));
    previousTitle = title;
    if (line === title) {
      continue;
    }
    if (isNewWarning) {
      warnings.push([line]);
    } else {
      warnings.at(-1)?.push(line);
    }
  }
  return warnings.map((lines) => lines.join('\n'));
}

/**
 * Reads the install warnings of one npm package folder, without running any script of its own.
 *
 * A folder that defines one of {@link ROOT_INSTALL_LIFECYCLE_SCRIPTS}, or holds a `binding.gyp` (which npm builds as a
 * default `install` script), runs `npm ci --dry-run --ignore-scripts`, and its blocked install scripts are read from
 * `npm install-scripts ls`, because `--ignore-scripts` empties that warning. Any other folder runs the plain dry run,
 * which runs nothing of its own and reads the blocked install scripts from the lockfile.
 *
 * @param cwd - The folder.
 * @returns A {@link Promise} that resolves with the {@link InstallWarningsReport}.
 */
export async function readInstallWarnings(cwd: string): Promise<InstallWarningsReport> {
  const shouldIgnoreScripts = await hasRootInstallLifecycleScript(cwd);
  const dryRunResult = await exec(['npm', 'ci', '--dry-run', '--no-audit', '--no-fund', ...(shouldIgnoreScripts ? ['--ignore-scripts'] : [])], {
    cwd,
    isQuiet: true,
    shouldIgnoreExitCode: true,
    shouldIncludeDetails: true
  });
  const warnings = parseNpmWarnings(`${dryRunResult.stdout}\n${dryRunResult.stderr}`);
  if (dryRunResult.exitCode !== 0) {
    warnings.push(`\`npm ci --dry-run\` exited with ${String(dryRunResult.exitCode)}: ${lastLine(dryRunResult.stderr)}`);
  }

  if (!shouldIgnoreScripts) {
    return { installScriptsNotCheckedReason: null, isComplete: dryRunResult.exitCode === 0, warnings };
  }

  if (!existsSync(join(cwd, 'node_modules'))) {
    return {
      installScriptsNotCheckedReason: 'its package.json has an install lifecycle script, so the dry run ran with --ignore-scripts, '
        + 'which hides blocked install scripts, and there is no node_modules for `npm install-scripts ls` to read',
      isComplete: false,
      warnings
    };
  }

  const listResult = await exec(['npm', 'install-scripts', 'ls'], {
    cwd,
    isQuiet: true,
    shouldIgnoreExitCode: true,
    shouldIncludeDetails: true
  });
  if (listResult.exitCode === 0) {
    warnings.push(...parseInstallScriptsList(listResult.stdout));
  } else {
    warnings.push(`\`npm install-scripts ls\` exited with ${String(listResult.exitCode)}: ${lastLine(listResult.stderr)}`);
  }
  return { installScriptsNotCheckedReason: null, isComplete: dryRunResult.exitCode === 0 && listResult.exitCode === 0, warnings };
}

function formatFinding(finding: DependencyCheckFinding): string {
  const where = toFolderLabel(finding.folder);
  if (isAdvisoryFinding(finding)) {
    const { id, packageName, severity, title, url } = finding.advisory;
    return `  ${id} [${severity}] ${packageName} in ${where}: ${title} ${url}`;
  }
  return finding.warning.split('\n').map((line, index) => index === 0 ? `  ${where}: ${line}` : `    ${line}`).join('\n');
}

async function hasRootInstallLifecycleScript(cwd: string): Promise<boolean> {
  if (existsSync(join(cwd, NODE_GYP_FILE_NAME))) {
    return true;
  }
  let scripts: unknown;
  try {
    scripts = (JSON.parse(await readFile(join(cwd, PACKAGE_JSON_FILE_NAME), 'utf-8')) as PackageJsonScriptsJson).scripts;
  } catch {
    return false;
  }
  return typeof scripts === 'object' && scripts !== null && ROOT_INSTALL_LIFECYCLE_SCRIPTS.some((name) => Object.hasOwn(scripts, name));
}

function isAdvisoryFinding(finding: DependencyCheckFinding): finding is DependencyCheckAdvisoryFinding {
  return 'advisory' in finding;
}

function isCovered(finding: DependencyCheckFinding, exception: DependencyCheckException): boolean {
  return isAdvisoryFinding(finding) ? 'advisory' in exception && exception.advisory.toUpperCase() === finding.advisory.id.toUpperCase() : 'warning' in exception && finding.warning.includes(exception.warning);
}

function lastLine(text: string): string {
  return text.trim().replace(/^[\s\S]*\n/, '');
}

/**
 * Audits one npm package folder. An audit that gave no answer is run once more: the advisories are asked for with a
 * `POST`, which npm never retries itself (`make-fetch-happen`, `lib/remote.js`), so one dropped connection would
 * otherwise fail the whole gate.
 *
 * @param cwd - The folder.
 * @returns A {@link Promise} that resolves with the {@link AuditReport} of the last run.
 */
async function readAuditReport(cwd: string): Promise<AuditReport> {
  const report = await runAudit(cwd);
  return report.kind === 'could-not-check' ? await runAudit(cwd) : report;
}

async function runAudit(cwd: string): Promise<AuditReport> {
  const result = await exec(['npm', 'audit', '--json'], {
    cwd,
    isQuiet: true,
    shouldIgnoreExitCode: true,
    shouldIncludeDetails: true
  });
  return parseAuditReport(result.stdout);
}

function toAuditAdvisory(via: AuditViaJson, packageName: string): AuditAdvisory {
  const url = typeof via.url === 'string' ? via.url : '';
  const ghsaId = GITHUB_ADVISORY_URL_REG_EXP.exec(url)?.groups?.['id'];
  const source = typeof via.source === 'number' || typeof via.source === 'string' ? String(via.source) : 'unknown';
  return {
    id: ghsaId ?? `npm-${source}`,
    packageName: typeof via.name === 'string' ? via.name : packageName,
    severity: typeof via.severity === 'string' ? via.severity : 'unknown',
    title: typeof via.title === 'string' ? via.title : '',
    url
  };
}

function toFolderLabel(folder: string): string {
  return folder === '.' ? 'the root package' : folder;
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, ISO_DATE_LENGTH);
}
