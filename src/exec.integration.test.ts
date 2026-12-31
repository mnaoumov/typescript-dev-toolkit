import {
  mkdtempSync,
  rmdirSync,
  symlinkSync,
  unlinkSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  basename,
  dirname,
  join,
  resolve
} from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  describe,
  expect,
  it
} from 'vitest';

import { exec } from './exec.ts';

const STDIN_SIZE_IN_BYTES = 16 * 1024 * 1024;
const ATTEMPT_COUNT = 5;
const ECHO_ARGS = resolve(dirname(fileURLToPath(import.meta.url)), '../scripts/helpers/echo-args.mjs');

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

  it.each([
    'with space',
    'with space & (parentheses)^',
    'with space %OS%',
    'without-space&(parentheses)'
  ])('should run a program from a folder named `%s` and pass its arguments through', async (folderName) => {
    const root = mkdtempSync(join(tmpdir(), 'exec-'));
    const folder = join(root, folderName);
    // A junction needs no privilege on Windows, and it saves a copy of the whole `node` binary.
    symlinkSync(dirname(process.execPath), folder, 'junction');
    try {
      const $arguments = ['plain', 'a & b', '100%OS%', '(c)', 'say "hi" & bye'];
      const output = await exec([join(folder, basename(process.execPath)), ECHO_ARGS, ...$arguments], { isQuiet: true });
      expect(JSON.parse(output)).toEqual($arguments);
    } finally {
      // Not a recursive delete: the junction leads to the real folder of the running `node`.
      unlinkSync(folder);
      rmdirSync(root);
    }
  });
});
