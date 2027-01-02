/**
 * @file
 *
 * Runs a test runner through its launcher and checks that the run reached its end.
 */

import {
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import type { SharedConfigFile } from '../shared-config-files.ts';

import { execFromRoot } from '../root.ts';
import { getSharedConfigFilePath } from '../shared-config-files.ts';

// The launchers read and write these, so `assets/run-trace.mjs` holds the same texts.
const TRACE_FILE_VARIABLE = 'TYPESCRIPT_DEV_TOOLKIT_RUN_TRACE_FILE';
const COMPLETED_TRACE = 'completed';

/**
 * Parameters for {@link runToCompletion}.
 */
export interface RunToCompletionParams {
  /**
   * The environment variables to add for the runner.
   */
  readonly env: NodeJS.ProcessEnv;

  /**
   * The launcher that runs the test runner and records how far it got.
   */
  readonly launcher: SharedConfigFile;

  /**
   * The arguments of the test runner.
   */
  readonly runArguments: readonly string[];

  /**
   * The command the launcher stands in for, as the error names it.
   */
  readonly runnerName: string;
}

/**
 * Runs a test runner and checks that the run reached its end. The exit code alone does not say so: a process whose
 * event loop drains in the middle, or that is ended from outside, can exit with `0` too.
 *
 * @param params - The {@link RunToCompletionParams}.
 * @returns A {@link Promise} that resolves when the run has completed.
 * @throws If the runner fails, or if it exits with `0` before the run reached its end.
 */
export async function runToCompletion(params: RunToCompletionParams): Promise<void> {
  const { env, launcher, runArguments, runnerName } = params;
  const traceFolder = await mkdtemp(join(tmpdir(), `${runnerName}-trace-`));
  try {
    const traceFile = join(traceFolder, 'trace.txt');
    await writeFile(traceFile, '');
    await execFromRoot([process.execPath, getSharedConfigFilePath(launcher), ...runArguments], {
      env: { ...env, [TRACE_FILE_VARIABLE]: traceFile }
    });

    const trace = await readFile(traceFile, 'utf-8');
    if (trace !== COMPLETED_TRACE) {
      const command = [runnerName, ...runArguments].join(' ');
      throw new Error(`\`${command}\` exited with code 0, but the run did not complete successfully. ${getEarlyStopCause(trace, runnerName)}`);
    }
  } finally {
    await rm(traceFolder, { force: true, recursive: true });
  }
}

/**
 * Says how a run that did not complete ended.
 *
 * @param trace - What the launcher left in the trace file.
 * @param runnerName - The name of the test runner.
 * @returns The cause, as a sentence.
 */
function getEarlyStopCause(trace: string, runnerName: string): string {
  switch (trace) {
    case 'drained': {
      return 'Its event loop ran out of work while a promise was still pending, so Node.js ended the process.';
    }
    case 'exited': {
      return `Something in the \`${runnerName}\` process called \`process.exit()\`.`;
    }
    case 'failed': {
      return 'A test, a threshold or the teardown failed, and the process then lost its exit code.';
    }
    case 'started': {
      return `The \`${runnerName}\` process ran none of its exit handlers, so it was ended from outside.`;
    }
    default: {
      return `The \`${runnerName}\` process was ended before it started to run.`;
    }
  }
}
