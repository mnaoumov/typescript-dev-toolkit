/**
 * @file
 *
 * Runs the `jest` command of the project in the current folder, and records in a trace file how far it got. `test` and
 * `testCoverage` need that, because a `jest` process that stops in the middle can still exit with `0`.
 */

import { createRequire } from 'node:module';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';

import { recordEnd } from './run-trace.mjs';

// `@jest/core` puts this mark on the performance timeline once the tests, the reporters, the coverage thresholds and
// the teardown are done. The promise of `run()` does not say so: `forceExit` ends the process before it settles.
const RUN_END_MARK = 'jest/runCLI:end';

// `jest` exits with `0` on these before it gets to a test, so there is no run to complete.
const OPTIONS_WITHOUT_RUN = new Set(['--clear-cache', '--clearCache', '--help', '--show-config', '--showConfig', '--version', '-h', '-v']);
const hasRun = !process.argv.some((argument) => OPTIONS_WITHOUT_RUN.has(argument));

process.on('exit', recordEndIfReached);

// Without `forceExit`, `jest` sets its exit code in an exit handler that it adds after the run, so this one moves
// behind it.
process.once('beforeExit', () => {
  process.off('exit', recordEndIfReached);
  process.on('exit', recordEndIfReached);
});

// The project's own `jest`, not one installed beside this package.
createRequire(join(process.cwd(), 'package.json'))('jest/bin/jest');

function recordEndIfReached() {
  if (!hasRun || performance.getEntriesByName(RUN_END_MARK).length > 0) {
    recordEnd();
  }
}
