/**
 * @file
 *
 * This module provides functions for running tests using the Vitest framework.
 */

import {
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises';
import {
  availableParallelism,
  tmpdir
} from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import type { OwnedOption } from './forwarded-arguments.ts';

import { getBulkConcurrency } from '../bulk-concurrency.ts';
import {
  execFromRoot,
  resolvePathFromRootSafe
} from '../root.ts';
import {
  getSharedConfigFilePath,
  SharedConfigFile
} from '../shared-config-files.ts';
import { assertNoOwnedArguments } from './forwarded-arguments.ts';

const FULL_COVERAGE_IN_PERCENTS = 100;
const WATCH_WORKER_DIVISOR = 2;
const workerEnvironmentQueue = { pending: Promise.resolve<unknown>(undefined) };

// The launcher reads and writes these, so `assets/vitest-launcher.mjs` holds the same texts.
const TRACE_FILE_VARIABLE = 'TYPESCRIPT_DEV_TOOLKIT_VITEST_TRACE_FILE';
const COMPLETED_TRACE = 'completed';
const EARLY_STOP_CAUSES: ReadonlyMap<string, string> = new Map([
  ['drained', 'Its event loop ran out of work while a promise was still pending, so Node.js ended the process.'],
  ['exited', 'Something in the `vitest` process called `process.exit()`.'],
  ['failed', 'A test, a threshold or the teardown failed, and the process then lost its exit code.'],
  ['started', 'The `vitest` process ran none of its exit handlers, so it was ended from outside.']
]);
const NOT_STARTED_CAUSE = 'The `vitest` process was ended before it started to run.';

const PROJECT_OPTION: OwnedOption = { names: ['--project'], replacement: 'the `projects` option' };
const RUN_MODE_OPTION: OwnedOption = { names: ['--run', '--watch', '-w'], replacement: 'the `test`, `testCoverage` or `testWatch` wrapper' };
const COVERAGE_OPTION: OwnedOption = {
  names: ['--coverage', '--no-coverage'],
  prefixes: ['--coverage.'],
  replacement: 'the `testCoverage` wrapper and its `minCoverageInPercents` option'
};
const OWNED_OPTIONS: readonly OwnedOption[] = [PROJECT_OPTION, RUN_MODE_OPTION, COVERAGE_OPTION];

/**
 * Options for running tests with coverage.
 */
export interface TestCoverageOptions extends TestOptions {
  /**
   * Minimum coverage percentage required, for lines, functions, branches and statements alike. If the actual coverage
   * falls below this threshold, the process exits with a non-zero code. The default is the full gate, so a script that
   * leaves the option out cannot silently run with no gate at all; `0` turns the gate off.
   *
   * @default `100`
   */
  readonly minCoverageInPercents?: number;
}

/**
 * Options for running tests.
 */
export interface TestOptions {
  /**
   * Further vitest CLI arguments, appended after the wrapper's own: file filters, `-t`, `--maxWorkers`, `--reporter`.
   * An argument naming an option the wrapper sets itself (`--project`, `--coverage*`, `--run`, `--watch`) throws.
   */
  readonly additionalArguments?: readonly string[];

  /**
   * The projects to run.
   */
  readonly projects?: string[];
}

/**
 * Options for running tests in watch mode.
 */
export type TestWatchOptions = TestOptions;

/**
 * Runs the test suite.
 *
 * @param options - The options for the test.
 * @returns A {@link Promise} that resolves when the tests have completed.
 * @throws If a test fails, or if `vitest` exits with `0` before the run reached its end.
 */
export async function test(options: TestOptions = {}): Promise<void> {
  await runToCompletion([...buildProjectFlags(options.projects), ...getAdditionalArguments(options)], options);
}

/**
 * Runs the test suite with coverage.
 *
 * @param options - Optional coverage configuration.
 * @returns A {@link Promise} that resolves when the tests have completed.
 * @throws If a test or a threshold fails, or if `vitest` exits with `0` before the run reached its end.
 */
export async function testCoverage(options: TestCoverageOptions = {}): Promise<void> {
  const threshold = String(options.minCoverageInPercents ?? FULL_COVERAGE_IN_PERCENTS);
  await runToCompletion([
    ...buildProjectFlags(options.projects),
    '--coverage',
    `--coverage.thresholds.lines=${threshold}`,
    `--coverage.thresholds.functions=${threshold}`,
    `--coverage.thresholds.branches=${threshold}`,
    `--coverage.thresholds.statements=${threshold}`,
    ...getAdditionalArguments(options)
  ], options);
}

/**
 * Runs the test suite in watch mode.
 *
 * @param options - The options for the test.
 * @returns A {@link Promise} that resolves when the tests have completed.
 */
export async function testWatch(options: TestWatchOptions = {}): Promise<void> {
  await execFromRoot(['vitest', ...buildProjectFlags(options.projects), ...getAdditionalArguments(options)], {
    env: await getWorkerEnvironment(options, true)
  });
}

/**
 * Builds `--project` flags for the given project prefixes.
 * Each prefix expands to both `--project=prefix` (exact match)
 * and `--project=prefix:*` (sub-projects).
 *
 * @param projects - The project name prefixes.
 * @returns The `--project` flags array.
 */
function buildProjectFlags(projects: string[] = []): string[] {
  return projects.flatMap((project) => [`--project=${project}`, `--project=${project}:*`]);
}

/**
 * Checks the forwarded arguments against the options the wrappers set themselves.
 *
 * @param options - The options for the test.
 * @returns The forwarded arguments.
 */
function getAdditionalArguments(options: TestOptions): readonly string[] {
  const { additionalArguments = [] } = options;
  assertNoOwnedArguments({ forwardedArguments: additionalArguments, ownedOptions: OWNED_OPTIONS, runnerName: 'vitest' });
  return additionalArguments;
}

/**
 * Resolves the bulk cap without letting Vitest's environment override hide narrower project limits.
 * The narrowest limit applies to the whole invocation because CLI and environment limits replace project limits.
 *
 * @param options - The selected test projects.
 * @param isWatch - Whether this invocation watches for changes.
 * @returns Child environment overrides, empty outside bulk work.
 */
async function getWorkerEnvironment(options: TestOptions, isWatch = false): Promise<NodeJS.ProcessEnv> {
  const next = workerEnvironmentQueue.pending.then(() => resolveWorkerEnvironment(options, isWatch));
  workerEnvironmentQueue.pending = next.catch(() => undefined);
  return next;
}

/**
 * Resolves one invocation's worker environment while holding the configuration-resolution queue.
 *
 * @param options - The selected test projects.
 * @param isWatch - Whether this invocation watches for changes.
 * @returns Child environment overrides.
 */
async function resolveWorkerEnvironment(options: TestOptions, isWatch: boolean): Promise<NodeJS.ProcessEnv> {
  const budget = getBulkConcurrency(Infinity);
  if (!Number.isFinite(budget)) {
    return {};
  }

  // Optional peer: leave loading Vitest to the CLI outside bulk work.
  const { resolveConfig } = await import('vitest/node');
  const inheritedWorkers = process.env['VITEST_MAX_WORKERS'];
  delete process.env['VITEST_MAX_WORKERS'];
  let config;
  try {
    config = await resolveConfig({
      project: (options.projects ?? []).flatMap((project) => [project, `${project}:*`]),
      root: resolvePathFromRootSafe({ path: '.' }),
      watch: isWatch
    });
  } finally {
    if (inheritedWorkers !== undefined) {
      // eslint-disable-next-line require-atomic-updates -- Worker environment resolutions are serialized; restore the inherited value before the next invocation reads it.
      process.env['VITEST_MAX_WORKERS'] = inheritedWorkers;
    }
  }

  const ordinaryWorkers = Math.max(isWatch ? Math.floor(availableParallelism() / WATCH_WORKER_DIVISOR) : availableParallelism() - 1, 1);
  const inheritedLimit = Number.parseInt(inheritedWorkers ?? '', 10);
  let workers = Math.min(budget, ordinaryWorkers);
  if (Number.isSafeInteger(inheritedLimit) && inheritedLimit > 0) {
    workers = Math.min(workers, inheritedLimit);
  }

  const configs = [config.test, ...config.test.resolvedProjects.filter((entry) => !entry.hidden).map((entry) => entry.projectConfig)];
  for (const testConfig of configs) {
    if (testConfig.maxWorkers) {
      workers = Math.min(workers, testConfig.maxWorkers);
    }
  }

  return { VITEST_MAX_WORKERS: String(workers) };
}

/**
 * Runs `vitest run` and checks that the run reached its end. The exit code alone does not say so: a `vitest` process
 * whose event loop drains in the middle, or that is ended from outside, can exit with `0` too.
 *
 * @param runArguments - The arguments after `vitest run`.
 * @param options - The options for the test.
 * @returns A {@link Promise} that resolves when the run has completed.
 */
async function runToCompletion(runArguments: readonly string[], options: TestOptions): Promise<void> {
  const workerEnvironment = await getWorkerEnvironment(options);
  const traceFolder = await mkdtemp(join(tmpdir(), 'vitest-trace-'));
  try {
    const traceFile = join(traceFolder, 'trace.txt');
    await writeFile(traceFile, '');
    await execFromRoot([process.execPath, getSharedConfigFilePath(SharedConfigFile.VitestLauncher), 'run', ...runArguments], {
      env: { ...workerEnvironment, [TRACE_FILE_VARIABLE]: traceFile }
    });

    const trace = await readFile(traceFile, 'utf-8');
    if (trace !== COMPLETED_TRACE) {
      const command = ['vitest', 'run', ...runArguments].join(' ');
      throw new Error(`\`${command}\` exited with code 0, but the run did not complete successfully. ${EARLY_STOP_CAUSES.get(trace) ?? NOT_STARTED_CAUSE}`);
    }
  } finally {
    await rm(traceFolder, { force: true, recursive: true });
  }
}
