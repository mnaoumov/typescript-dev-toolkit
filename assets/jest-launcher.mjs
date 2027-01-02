/**
 * @file
 *
 * Runs the `jest` command of the project in the current folder, and records in a trace file how far it got. `test` and
 * `testCoverage` need that, because a `jest` process that stops in the middle can still exit with `0`.
 */

import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';

import { recordEnd } from './run-trace.mjs';

// `jest` exits with `0` on these before it gets to a test, so there is no run to complete.
const OPTIONS_WITHOUT_RUN = new Set(['--clear-cache', '--clearCache', '--help', '--show-config', '--showConfig', '--version', '-h', '-v']);

if (process.argv.some((argument) => OPTIONS_WITHOUT_RUN.has(argument.replace(/=true$/u, '')))) {
  process.on('exit', recordEnd);
}

// The project's own `jest`, not one installed beside this package.
const requireFromProject = createRequire(join(process.cwd(), 'package.json'));
recordEndOfRun(requireFromProject);
requireFromProject('jest/bin/jest');

/**
 * Wraps the `runCLI` that `jest-cli` takes from `@jest/core`. It settles once the tests, the reporters, the coverage
 * thresholds and the teardown are done, and `jest-cli` acts on `forceExit` only after that. The promise of `run()` of
 * `jest-cli` is too late, because `forceExit` ends the process before it settles.
 */
function recordEndOfRun(require) {
  const requireFromJest = createRequire(require.resolve('jest'));
  const requireFromJestCli = createRequire(requireFromJest.resolve('jest-cli'));
  const core = requireFromJestCli('@jest/core');

  async function runCLI(...parameters) {
    const result = await core.runCLI(...parameters);
    const { globalConfig, results } = result;
    // `jest-cli` turns the result into the exit code only when the process exits.
    recordEnd(process.exitCode || (results.success ? 0 : globalConfig.testFailureExitCode));
    return result;
  }

  // The exports of `@jest/core` are getters that cannot be replaced, so the cached module gets an object over them.
  requireFromJestCli.cache[requireFromJestCli.resolve('@jest/core')].exports = Object.create(core, {
    runCLI: { enumerable: true, value: runCLI }
  });
}
