import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  dirname,
  join
} from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it
} from 'vitest';

import { execFromRoot } from './root.ts';
import {
  test,
  testCoverage
} from './test-runners/jest.ts';

// Real jest whose main process ends with `0` before the run does. A reporter and `globalSetup` run in that process, so
// they can end it in the middle. `process.reallyExit` skips every exit handler, as a process terminated from outside
// does, and lets the test pick the exit code `0` that Windows reports for some of those.
const REPOSITORY_NODE_MODULES = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules');
const JEST_BIN = join(REPOSITORY_NODE_MODULES, 'jest/bin/jest.js');
const TERMINATE_IN_TEST_FILE = 'onTestFileStart() { process.reallyExit(0); }';
const EXIT_IN_TEST_FILE = 'onTestFileStart() { process.exit(0); }';
const TERMINATE_BEFORE_THRESHOLDS = 'onRunComplete() { process.reallyExit(0); }';
const LOSE_EXIT_CODE = 'onRunStart() { process.on("exit", () => { process.reallyExit(0); }); }';
const PENDING_SETUP = 'module.exports = () => new Promise(() => {});\n';
let fixtureFolder = '';
let originalCwd = '';

interface WriteConfigParams {
  readonly extraOptions?: Record<string, unknown>;
  readonly globalSetup?: string;
  readonly reporterBody?: string;
}

function writeConfig(params: WriteConfigParams = {}): void {
  const { extraOptions = {}, globalSetup = '', reporterBody = '' } = params;
  writeFileSync(join(fixtureFolder, 'reporter.cjs'), `module.exports = class { ${reporterBody} };\n`);
  writeFileSync(join(fixtureFolder, 'global-setup.cjs'), globalSetup || 'module.exports = () => {};\n');
  writeFileSync(
    join(fixtureFolder, 'jest.config.json'),
    JSON.stringify({
      collectCoverageFrom: ['src/value.js'],
      globalSetup: './global-setup.cjs',
      reporters: ['./reporter.cjs', 'default'],
      transform: {},
      ...extraOptions
    })
  );
}

beforeAll(() => {
  originalCwd = process.cwd();
  fixtureFolder = mkdtempSync(join(tmpdir(), 'jest-early-stop-'));
  symlinkSync(REPOSITORY_NODE_MODULES, join(fixtureFolder, 'node_modules'), 'junction');
  writeFileSync(join(fixtureFolder, 'package.json'), JSON.stringify({ name: 'jest-early-stop-fixture', private: true }));
  mkdirSync(join(fixtureFolder, 'src'));
  writeFileSync(join(fixtureFolder, 'src/value.js'), 'exports.value = 1;\nexports.unused = () => 2;\n');
  writeFileSync(
    join(fixtureFolder, 'src/value.test.js'),
    `
const { writeFileSync } = require('node:fs');
const { value } = require('./value.js');
it('first', () => { expect(value).toBe(1); });
it('does not see the trace file', () => {
  expect(Object.keys(process.env).filter((name) => name.includes('TRACE_FILE'))).toEqual([]);
  writeFileSync('tests-ended.txt', '');
});
`
  );
  // In band, a test shares `performance` with jest itself.
  writeFileSync(
    join(fixtureFolder, 'src/mocks-performance.js'),
    'it(\'mocks\', () => { performance.mark = jest.fn(); performance.getEntriesByName = jest.fn(); });\n'
  );
  writeFileSync(join(fixtureFolder, 'src/failing.js'), 'it(\'fails\', () => { expect(1).toBe(2); });\n');
  process.chdir(fixtureFolder);
});

beforeEach(() => {
  rmSync(join(fixtureFolder, 'tests-ended.txt'), { force: true });
});

afterAll(() => {
  process.chdir(originalCwd);
  unlinkSync(join(fixtureFolder, 'node_modules'));
  rmSync(fixtureFolder, { force: true, maxRetries: 10, recursive: true });
});

describe('a jest run that exits with 0 before its end', () => {
  it.each([
    ['a pending globalSetup', { globalSetup: PENDING_SETUP }],
    ['a process ended in the middle of a file', { reporterBody: TERMINATE_IN_TEST_FILE }]
  ])('passes without the guard with %s', async (_name, config) => {
    writeConfig(config);
    await expect(execFromRoot([process.execPath, JEST_BIN])).resolves.toBeTypeOf('string');
    expect(existsSync(join(fixtureFolder, 'tests-ended.txt'))).toBe(false);
  });

  it.each([
    ['ended from outside in the middle of a file', { reporterBody: TERMINATE_IN_TEST_FILE }, 'so it was ended from outside'],
    ['ended by process.exit in the middle of a file', { reporterBody: EXIT_IN_TEST_FILE }, 'called `process.exit()`'],
    ['ended by a drained event loop in globalSetup', { globalSetup: PENDING_SETUP }, 'Its event loop ran out of work'],
    ['ended by a drained event loop under forceExit', { extraOptions: { forceExit: true }, globalSetup: PENDING_SETUP }, 'Its event loop ran out of work']
  ])('fails when it was %s', async (_name, config, cause) => {
    writeConfig(config);
    await expect(test()).rejects.toThrow(cause);
    expect(existsSync(join(fixtureFolder, 'tests-ended.txt'))).toBe(false);
  });

  it('fails when it ended after the tests and before the coverage thresholds', async () => {
    writeConfig({ reporterBody: TERMINATE_BEFORE_THRESHOLDS });
    await expect(testCoverage()).rejects.toThrow('so it was ended from outside');
    expect(existsSync(join(fixtureFolder, 'tests-ended.txt'))).toBe(true);
  });
});

describe('a jest run that reaches its end', () => {
  it.each([
    ['the default options', {}],
    ['forceExit', { extraOptions: { forceExit: true } }]
  ])('passes with %s', async (_name, config) => {
    writeConfig(config);
    await expect(test()).resolves.toBeUndefined();
    expect(existsSync(join(fixtureFolder, 'tests-ended.txt'))).toBe(true);
  });

  it.each([
    ['the default options', {}],
    ['forceExit', { extraOptions: { forceExit: true } }]
  ])('keeps the exit code of a missed coverage threshold with %s', async (_name, config) => {
    writeConfig(config);
    await expect(testCoverage()).rejects.toThrow(/Command failed with exit code 1[\s\S]*Coverage for functions/u);
  });

  it('keeps the exit code of a failed test', async () => {
    writeConfig({ extraOptions: { testMatch: ['**/failing.js'] } });
    await expect(test()).rejects.toThrow('Command failed with exit code 1');
  });

  it('keeps a testFailureExitCode of 0', async () => {
    writeConfig({ extraOptions: { testFailureExitCode: 0, testMatch: ['**/failing.js'] } });
    await expect(test()).resolves.toBeUndefined();
  });

  it.each([false, true])('passes when a test leaves performance mocked, with forceExit %s', async (forceExit) => {
    writeConfig({ extraOptions: { forceExit, testMatch: ['**/mocks-performance.js'] } });
    await expect(test()).resolves.toBeUndefined();
  });

  it('fails when it missed a threshold and then lost its exit code', async () => {
    writeConfig({ reporterBody: LOSE_EXIT_CODE });
    await expect(testCoverage()).rejects.toThrow('the process then lost its exit code');
    await expect(testCoverage({ minCoverageInPercents: 0 })).resolves.toBeUndefined();
  });

  it('passes with no test files under passWithNoTests', async () => {
    writeConfig();
    await expect(test({ additionalArguments: ['--passWithNoTests', 'no-such-file'] })).resolves.toBeUndefined();
  });
});

describe('a jest command that runs no test', () => {
  it.each(['--clearCache', '--clearCache=true', '--help', '--listTests', '--showConfig', '--version'])('passes with %s', async (option) => {
    writeConfig({ extraOptions: { cacheDirectory: './jest-cache' } });
    await expect(test({ additionalArguments: [option] })).resolves.toBeUndefined();
    expect(existsSync(join(fixtureFolder, 'tests-ended.txt'))).toBe(false);
  });
});
