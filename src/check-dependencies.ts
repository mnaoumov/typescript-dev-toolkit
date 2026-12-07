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
 * - **Exceptions are never silent.** An entry of {@link DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME} names one advisory id,
 *   or a piece of one warning's text, with the reason and an expiry date. An expired entry no longer covers anything,
 *   so its finding fails again, and a live entry that covers no finding fails too, so a stale one cannot linger after
 *   the fix ships.
 * - **An unreachable audit endpoint is "could not check".** It is reported as its own failure, never as a finding and
 *   never as a pass, because npm exits non-zero there too and the two are otherwise indistinguishable.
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
   * Live exceptions that cover no finding.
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
  const findings: DependencyCheckFinding[] = [];

  for (const folder of await findPackageLockFolders(root)) {
    const cwd = join(root, folder);

    const auditResult = await exec(['npm', 'audit', '--json'], {
      cwd,
      isQuiet: true,
      shouldIgnoreExitCode: true,
      shouldIncludeDetails: true
    });
    const report = parseAuditReport(auditResult.stdout);
    if (report.kind === 'could-not-check') {
      couldNotCheck.push(`${toFolderLabel(folder)}: ${report.reason}`);
    } else {
      findings.push(...report.advisories.map((advisory) => ({ advisory, folder })));
    }

    const dryRunResult = await exec(['npm', 'ci', '--dry-run', '--no-audit', '--no-fund'], {
      cwd,
      isQuiet: true,
      shouldIgnoreExitCode: true,
      shouldIncludeDetails: true
    });
    findings.push(...parseNpmWarnings(`${dryRunResult.stdout}\n${dryRunResult.stderr}`).map((warning) => ({ folder, warning })));
    if (dryRunResult.exitCode !== 0) {
      findings.push({ folder, warning: `\`npm ci --dry-run\` exited with ${String(dryRunResult.exitCode)}: ${lastLine(dryRunResult.stderr)}` });
    }
  }

  const message = formatDependencyCheckProblems({
    couldNotCheck,
    evaluated: evaluateFindings({
      exceptions,
      findings,
      today: options.today ?? new Date()
    })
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
    unused: liveExceptions.filter((exception) => !usedExceptions.has(exception))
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
  const { couldNotCheck, evaluated } = params;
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

  return json.map((entry: unknown, index) => {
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

function formatFinding(finding: DependencyCheckFinding): string {
  const where = toFolderLabel(finding.folder);
  if (isAdvisoryFinding(finding)) {
    const { id, packageName, severity, title, url } = finding.advisory;
    return `  ${id} [${severity}] ${packageName} in ${where}: ${title} ${url}`;
  }
  return finding.warning.split('\n').map((line, index) => index === 0 ? `  ${where}: ${line}` : `    ${line}`).join('\n');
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
