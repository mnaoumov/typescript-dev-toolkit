import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { isBatchFile } from './batch-file.ts';

vi.mock('node:fs', async (importOriginal) => {
  const $module = await importOriginal<typeof import('node:fs')>();
  return {
    ...$module,
    statSync: vi.fn($module.statSync)
  };
});

// Lower case, because the tests also run on a file system that tells `tool.cmd` from `tool.CMD`.
const PATHEXT = '.exe;.bat;.cmd';

let root: string;
let first: string;
let second: string;

function touch(...paths: string[]): void {
  for (const path of paths) {
    writeFileSync(path, '');
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'batch-file-'));
  first = join(root, 'first');
  second = join(root, 'second');
  mkdirSync(first);
  mkdirSync(second);
});

afterEach(() => {
  rmSync(root, { recursive: true });
});

describe('isBatchFile', () => {
  it.each(['tool.cmd', 'tool.bat'])('should find %s by its bare name in a PATH folder', (fileName) => {
    touch(join(second, fileName));
    expect(isBatchFile({ cwd: root, env: { PATH: `${first};${second}`, PATHEXT }, program: 'tool' })).toBe(true);
  });

  it('should prefer the shim over the shell script without an extension beside it', () => {
    touch(join(first, 'tool'), join(first, 'tool.cmd'));
    expect(isBatchFile({ cwd: root, env: { PATH: first, PATHEXT }, program: 'tool' })).toBe(true);
  });

  it('should follow the order of PATHEXT within a folder', () => {
    touch(join(first, 'tool.cmd'), join(first, 'tool.exe'));
    expect(isBatchFile({ cwd: root, env: { PATH: first, PATHEXT }, program: 'tool' })).toBe(false);
    expect(isBatchFile({ cwd: root, env: { PATH: first, PATHEXT: '.cmd;.exe' }, program: 'tool' })).toBe(true);
  });

  it('should follow the order of PATH before the order of PATHEXT', () => {
    touch(join(first, 'tool.cmd'), join(second, 'tool.exe'));
    expect(isBatchFile({ cwd: root, env: { PATH: `${first};${second}`, PATHEXT }, program: 'tool' })).toBe(true);
    expect(isBatchFile({ cwd: root, env: { PATH: `${second};${first}`, PATHEXT }, program: 'tool' })).toBe(false);
  });

  it('should take a name with an extension as it is', () => {
    touch(join(first, 'tool.cmd'), join(first, 'tool.exe'));
    expect(isBatchFile({ cwd: root, env: { PATH: first, PATHEXT }, program: 'tool.cmd' })).toBe(true);
    expect(isBatchFile({ cwd: root, env: { PATH: first, PATHEXT }, program: 'tool.exe' })).toBe(false);
  });

  it('should try PATHEXT after a dot that is part of the name', () => {
    touch(join(first, 'tool.v2.cmd'));
    expect(isBatchFile({ cwd: root, env: { PATH: first, PATHEXT }, program: 'tool.v2' })).toBe(true);
  });

  it('should look for a bare name in the working folder first, unless the environment forbids it', () => {
    touch(join(root, 'tool.cmd'), join(first, 'tool.exe'));
    expect(isBatchFile({ cwd: root, env: { PATH: first, PATHEXT }, program: 'tool' })).toBe(true);
    expect(isBatchFile({ cwd: root, env: { NoDefaultCurrentDirectoryInExePath: '1', PATH: first, PATHEXT }, program: 'tool' })).toBe(false);
  });

  it('should take a path from the working folder and never from PATH', () => {
    touch(join(first, 'tool.cmd'));
    const env = { NoDefaultCurrentDirectoryInExePath: '1', PATH: first, PATHEXT };
    expect(isBatchFile({ cwd: root, env, program: 'first/tool' })).toBe(true);
    expect(isBatchFile({ cwd: second, env, program: './tool' })).toBe(false);
    expect(isBatchFile({ cwd: second, env, program: join(first, 'tool.cmd') })).toBe(true);
  });

  it('should read the variable that Node passes on when two names differ only by case', () => {
    touch(join(first, 'tool.cmd'), join(second, 'tool.exe'));
    expect(isBatchFile({ cwd: root, env: { Path: second, PATH: first, PATHEXT }, program: 'tool' })).toBe(true);
    expect(isBatchFile({ cwd: root, env: { Path: first, PATHEXT }, program: 'tool' })).toBe(true);
  });

  it('should skip quotes, empty entries and unreadable entries of PATH', () => {
    touch(join(first, 'tool.cmd'), join(root, 'other.cmd'));
    const env = { NoDefaultCurrentDirectoryInExePath: '1', PATH: `;\0;"${first}"`, PATHEXT };
    expect(isBatchFile({ cwd: root, env, program: 'tool' })).toBe(true);
    // An empty entry is not the working folder.
    expect(isBatchFile({ cwd: root, env, program: 'other' })).toBe(false);
  });

  it('should not take a folder for the program', () => {
    mkdirSync(join(first, 'tool.cmd'));
    expect(isBatchFile({ cwd: root, env: { PATH: first, PATHEXT }, program: 'tool' })).toBe(false);
  });

  it('should pass over a junction to a folder', () => {
    symlinkSync(second, join(first, 'tool.exe'), 'junction');
    touch(join(second, 'tool.cmd'));
    expect(isBatchFile({ cwd: root, env: { PATH: `${first};${second}`, PATHEXT }, program: 'tool' })).toBe(true);
  });

  it('should stop at an app execution alias, which cannot be read but runs', () => {
    touch(join(second, 'tool.cmd'));
    vi.mocked(statSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    });
    const env = { NoDefaultCurrentDirectoryInExePath: '1', PATH: `${first};${second}`, PATHEXT };
    expect(isBatchFile({ cwd: root, env, program: 'tool' })).toBe(false);
    expect(isBatchFile({ cwd: root, env, program: 'tool' })).toBe(true);
  });

  it('should answer false for a program that is not found, with no PATH and no PATHEXT', () => {
    expect(isBatchFile({ cwd: root, env: {}, program: 'tool' })).toBe(false);
  });

  it('should find a batch file with no PATHEXT', () => {
    touch(join(first, 'tool.CMD'));
    expect(isBatchFile({ cwd: root, env: { PATH: first }, program: 'tool' })).toBe(true);
    expect(isBatchFile({ cwd: root, env: { PATH: first, PATHEXT: undefined }, program: 'tool' })).toBe(true);
  });
});
