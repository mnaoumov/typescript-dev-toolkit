import {
  existsSync,
  writeFileSync
} from 'node:fs';
import { dirname } from 'node:path';
import process from 'node:process';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { ExecOptions } from '../exec.ts';

import {
  getSharedConfigFilePath,
  SharedConfigFile
} from '../shared-config-files.ts';
import { runToCompletion } from './run-to-completion.ts';

const { mockExec } = vi.hoisted(() => ({
  mockExec: vi.fn<(command: string[], options: ExecOptions) => Promise<string>>()
}));

vi.mock('../root.ts', () => ({ execFromRoot: mockExec }));

const TRACE_FILE_VARIABLE = 'TYPESCRIPT_DEV_TOOLKIT_RUN_TRACE_FILE';
const PARAMS = { env: { SOME_VARIABLE: 'value' }, launcher: SharedConfigFile.JestLauncher, runArguments: ['--bail', 'src/a'], runnerName: 'jest' };

/**
 * Stands in for a test runner that exits with `0`.
 *
 * @param trace - What the launcher left in the trace file, if it got that far.
 */
function mockRun(trace?: string): void {
  mockExec.mockImplementation((_command, { env }) => {
    const traceFile = env?.[TRACE_FILE_VARIABLE];
    if (trace !== undefined && traceFile !== undefined) {
      writeFileSync(traceFile, trace);
    }

    return Promise.resolve('');
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockRun('completed');
});

describe('runToCompletion', () => {
  it('runs the launcher with the arguments and the environment', async () => {
    await runToCompletion(PARAMS);
    expect(mockExec).toHaveBeenCalledExactlyOnceWith(
      [process.execPath, getSharedConfigFilePath(SharedConfigFile.JestLauncher), '--bail', 'src/a'],
      { env: { SOME_VARIABLE: 'value', [TRACE_FILE_VARIABLE]: expect.stringMatching(/jest-trace-.*trace\.txt$/u) as string } }
    );
  });

  it.each([
    ['started', 'The `jest` process ran none of its exit handlers, so it was ended from outside.'],
    ['drained', 'Its event loop ran out of work while a promise was still pending, so Node.js ended the process.'],
    ['exited', 'Something in the `jest` process called `process.exit()`.'],
    ['failed', 'A test, a threshold or the teardown failed, and the process then lost its exit code.'],
    [undefined, 'The `jest` process was ended before it started to run.']
  ])('fails a run that exited with 0 and left the trace %s', async (trace, cause) => {
    mockRun(trace);
    await expect(runToCompletion(PARAMS)).rejects.toThrow(`\`jest --bail src/a\` exited with code 0, but the run did not complete successfully. ${cause}`);
  });

  it.each([true, false])('removes the trace folder when the run passes: %s', async (isPassing) => {
    if (!isPassing) {
      mockExec.mockRejectedValue(new Error('Command failed with exit code 1'));
    }

    const [result] = await Promise.allSettled([runToCompletion(PARAMS)]);
    expect(result.status).toBe(isPassing ? 'fulfilled' : 'rejected');
    const traceFile = mockExec.mock.calls[0]?.[1].env?.[TRACE_FILE_VARIABLE] ?? '';
    expect(traceFile).not.toBe('');
    expect(existsSync(dirname(traceFile))).toBe(false);
  });
});
