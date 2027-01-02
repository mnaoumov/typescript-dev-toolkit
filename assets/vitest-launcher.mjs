/**
 * @file
 *
 * Runs the `vitest` command line of the project in the current folder, and records in a trace file how far it got.
 * `test` and `testCoverage` need that, because a `vitest` process that stops in the middle can still exit with `0`.
 */

import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

// The wrappers read these, so `src/test-runners/vitest.ts` holds the same texts.
const TRACE_FILE_VARIABLE = 'TYPESCRIPT_DEV_TOOLKIT_VITEST_TRACE_FILE';
const RunTrace = {
  Completed: 'completed',
  Drained: 'drained',
  Exited: 'exited',
  Failed: 'failed',
  Started: 'started'
};

const traceFile = process.env[TRACE_FILE_VARIABLE];
// A test may start a `vitest` of its own, which must not write this run's trace.
delete process.env[TRACE_FILE_VARIABLE];

let isCompleted = false;
let isDrained = false;

record(RunTrace.Started);

process.on('beforeExit', () => {
  isDrained = true;
});

// A process ended from outside runs no handler, so its trace still says `started`.
process.on('exit', () => {
  if (!isCompleted) {
    record(isDrained ? RunTrace.Drained : RunTrace.Exited);
  }
});

// No top-level `await`: with one, Node.js ends a drained process with code 13, and the caller would report that bare
// code in place of the cause.
void run();

function record(trace) {
  writeFileSync(traceFile, trace);
}

async function run() {
  // The project's own `vitest`, not one installed beside this package.
  const vitestNodePath = createRequire(join(process.cwd(), 'package.json')).resolve('vitest/node');
  const { createCLI } = await import(pathToFileURL(vitestNodePath).href);

  // What the `vitest` command does, except that the promise of the command is kept. It settles once the tests, the
  // reporters, the coverage thresholds and the teardown are done, whatever their result.
  const cli = createCLI();
  cli.parse(process.argv, { run: false });
  await cli.runMatchedCommand();
  isCompleted = true;
  // `vitest` reports a failed test or threshold through the exit code alone, and a process ended from outside before it
  // exits by itself loses that code.
  record(process.exitCode ? RunTrace.Failed : RunTrace.Completed);
}
