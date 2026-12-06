import {
  describe,
  expect,
  it
} from 'vitest';

import { exec } from './exec.ts';

const STDIN_SIZE_IN_BYTES = 16 * 1024 * 1024;
const ATTEMPT_COUNT = 5;

describe('exec with a real child', () => {
  it('should survive a child that exits before reading a large stdin', async () => {
    // 16 MiB is far beyond any pipe buffer, so the write is still pending when `node -e ""` exits and the pipe closes, failing with
    // `EPIPE` (POSIX) or `EOF` (Windows) on every attempt.
    const stdin = 'x'.repeat(STDIN_SIZE_IN_BYTES);
    for (let attempt = 0; attempt < ATTEMPT_COUNT; attempt++) {
      await expect(exec(['node', '-e', ''], { isQuiet: true, stdin })).resolves.toBe('');
    }
  });

  it('should capture stderr while stdout stays on the terminal when isInteractive and shouldCaptureStderr are true', async () => {
    const result = await exec(['node', '-e', 'process.stdout.write("out\\n"); process.stderr.write("err\\n"); process.exitCode = 3'], {
      isInteractive: true,
      isQuiet: true,
      shouldCaptureStderr: true,
      shouldIgnoreExitCode: true,
      shouldIncludeDetails: true
    });
    expect(result).toEqual({
      exitCode: 3,
      exitSignal: null,
      stderr: 'err',
      stdout: ''
    });
  });
});
