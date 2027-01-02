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
} from './test-runners/vitest.ts';

// Real vitest whose main process ends with `0` before the run does. A reporter runs in that process, so it can end it
// in the middle of a test file. `process.reallyExit` skips every exit handler, as a process terminated from outside
// does, and lets the test pick the exit code `0` that Windows reports for some of those.
const REPOSITORY_NODE_MODULES = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules');
const TERMINATE_IN_TEST_FILE = '{ onTestCaseReady() { process.reallyExit(0); } }';
const EXIT_IN_TEST_FILE = '{ onTestCaseReady() { process.exit(0); } }';
const DRAIN = '{ onTestRunStart() { return new Promise(() => {}); } }';
const TERMINATE_BEFORE_COVERAGE_REPORT = '{ onTestRunEnd() { process.reallyExit(0); } }';
const LOSE_EXIT_CODE = '{ onInit() { process.on("exit", () => { process.reallyExit(0); }); } }';
let fixtureFolder = '';
let originalCwd = '';

function writeConfig(reporters: string, extraOptions = ''): void {
  writeFileSync(
    join(fixtureFolder, 'vitest.config.js'),
    `export default { test: { coverage: { include: ['src/value.js'], provider: 'v8' }, include: ['src/*.test.js'], reporters: [${reporters}], ${extraOptions} } };\n`
  );
}

beforeAll(() => {
  originalCwd = process.cwd();
  fixtureFolder = mkdtempSync(join(tmpdir(), 'vitest-early-stop-'));
  symlinkSync(REPOSITORY_NODE_MODULES, join(fixtureFolder, 'node_modules'), 'junction');
  writeFileSync(join(fixtureFolder, 'package.json'), JSON.stringify({ name: 'vitest-early-stop-fixture', type: 'module' }));
  mkdirSync(join(fixtureFolder, 'src'));
  writeFileSync(join(fixtureFolder, 'src/value.js'), 'export const value = 1;\nexport function unused() {\n  return 2;\n}\n');
  writeFileSync(
    join(fixtureFolder, 'src/value.test.js'),
    `
import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { value } from './value.js';
it('first', () => { expect(value).toBe(1); });
it('second', async () => {
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
  writeFileSync('second-test-ended.txt', '');
});
it('does not see the trace file', () => {
  expect(Object.keys(process.env).filter((name) => name.includes('TRACE_FILE'))).toEqual([]);
});
`
  );
  process.chdir(fixtureFolder);
});

beforeEach(() => {
  rmSync(join(fixtureFolder, 'second-test-ended.txt'), { force: true });
});

afterAll(() => {
  process.chdir(originalCwd);
  unlinkSync(join(fixtureFolder, 'node_modules'));
  rmSync(fixtureFolder, { force: true, maxRetries: 10, recursive: true });
});

describe('a vitest run that exits with 0 before its end', () => {
  it('passes without the guard', async () => {
    writeConfig(TERMINATE_IN_TEST_FILE);
    await expect(execFromRoot([process.execPath, join(REPOSITORY_NODE_MODULES, 'vitest/vitest.mjs'), 'run'])).resolves.toBeTypeOf('string');
    expect(existsSync(join(fixtureFolder, 'second-test-ended.txt'))).toBe(false);
  });

  it.each([
    ['ended from outside in the middle of a file', TERMINATE_IN_TEST_FILE, 'so it was ended from outside'],
    ['ended by process.exit in the middle of a file', EXIT_IN_TEST_FILE, 'called `process.exit()`'],
    ['ended by a drained event loop', DRAIN, 'Its event loop ran out of work']
  ])('fails when it was %s', async (_name, reporter, cause) => {
    writeConfig(reporter);
    await expect(test()).rejects.toThrow(cause);
    expect(existsSync(join(fixtureFolder, 'second-test-ended.txt'))).toBe(false);
  });

  it('fails when it ended after the tests and before the coverage thresholds', async () => {
    writeConfig(TERMINATE_BEFORE_COVERAGE_REPORT);
    await expect(testCoverage()).rejects.toThrow('so it was ended from outside');
  });
});

describe('a vitest run that reaches its end', () => {
  it('fails when it missed a threshold and then lost its exit code', async () => {
    writeConfig(LOSE_EXIT_CODE);
    await expect(testCoverage()).rejects.toThrow('the process then lost its exit code');
    await expect(testCoverage({ minCoverageInPercents: 0 })).resolves.toBeUndefined();
  });

  it.each(['\'default\'', '\'json\'', '{}'])('passes with the reporter %s', async (reporter) => {
    writeConfig(reporter);
    await expect(test()).resolves.toBeUndefined();
  });

  it('passes with no test files under passWithNoTests', async () => {
    writeConfig('\'default\'', 'passWithNoTests: true');
    await expect(test({ additionalArguments: ['no-such-file'] })).resolves.toBeUndefined();
  });

  it('keeps the exit code of a missed coverage threshold', async () => {
    writeConfig('\'default\'');
    await expect(testCoverage()).rejects.toThrow(/Command failed with exit code 1[\s\S]*Coverage for functions/u);
  });
});
