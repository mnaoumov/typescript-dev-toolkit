/**
 * @file
 *
 * Records in a trace file how far a test runner's process got. The launchers beside this file import it before they
 * load the runner, because a runner that stops in the middle can still exit with `0`.
 */

import { writeFileSync } from 'node:fs';
import process from 'node:process';

// The wrappers read these, so `src/test-runners/run-to-completion.ts` holds the same texts.
const TRACE_FILE_VARIABLE = 'TYPESCRIPT_DEV_TOOLKIT_RUN_TRACE_FILE';
const RunTrace = {
  Completed: 'completed',
  Drained: 'drained',
  Exited: 'exited',
  Failed: 'failed',
  Started: 'started'
};

const traceFile = process.env[TRACE_FILE_VARIABLE];
// A test may start a test runner of its own, which must not write this run's trace.
delete process.env[TRACE_FILE_VARIABLE];

let isEnded = false;
let isDrained = false;

record(RunTrace.Started);

process.on('beforeExit', () => {
  isDrained = true;
});

// A process ended from outside runs no handler, so its trace still says `started`.
process.on('exit', () => {
  if (!isEnded) {
    record(isDrained ? RunTrace.Drained : RunTrace.Exited);
  }
});

/**
 * Records that the run reached its end. Call it once the runner has set the exit code: a runner reports a failed test
 * or threshold through that code alone, and a process ended from outside before it exits by itself loses it.
 */
export function recordEnd() {
  isEnded = true;
  record(process.exitCode ? RunTrace.Failed : RunTrace.Completed);
}

function record(trace) {
  writeFileSync(traceFile, trace);
}
