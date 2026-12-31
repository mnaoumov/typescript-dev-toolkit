import {
  mkdtempSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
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

  it.skipIf(process.platform !== 'win32').each([
    ['a line of its own', (command: string): string => `@${command}\r\n`],
    // The shape of the older `node_modules/.bin` shims, where an unquoted `)` ends the block.
    ['a parenthesized block', (command: string): string => `@if exist "%~f0" (\r\n  ${command}\r\n) else (\r\n  exit /b 1\r\n)\r\n`]
  ])('should pass every argument whole through a batch file that forwards them on %s', async (_description, getContent) => {
    const root = mkdtempSync(join(tmpdir(), 'exec-'));
    try {
      writeFileSync(join(root, 'shim.cmd'), getContent(`"${process.execPath}" "${ECHO_ARGS}" %*`));
      const $arguments = [
        'say "hi" & bye',
        'say "hi & bye"',
        'q"x & y',
        'q"x | y > z < w',
        'a"',
        '"',
        'a & b',
        'a&b',
        'a^b',
        '(c)',
        '"(c)',
        '100%OS%',
        '%OS% "%OS% & %OS%',
        '!OS! "!OS!',
        String.raw`c:\d "e\" & f`,
        'c:\\d & e\\',
        'c:\\d&e\\',
        '',
        'last'
      ];
      const env = { PATH: `${root};${process.env['PATH'] ?? ''}` };
      for (const program of [join(root, 'shim.cmd'), join(root, 'shim'), 'shim']) {
        const output = await exec([program, ...$arguments], { cwd: tmpdir(), env, isQuiet: true });
        expect(JSON.parse(output)).toEqual($arguments);
      }
      const batchedOutput = await exec([join(root, 'shim.cmd'), { batchedArguments: $arguments }], { isQuiet: true });
      expect(JSON.parse(batchedOutput)).toEqual($arguments);
    } finally {
      rmSync(root, { recursive: true });
    }
  });
});
