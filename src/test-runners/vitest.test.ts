import { noop } from '@mnaoumov/typescript-lib/function';
import {
  existsSync,
  writeFileSync
} from 'node:fs';
import { dirname } from 'node:path';
import process from 'node:process';
import {
  afterEach,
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
import {
  test,
  testCoverage,
  testWatch
} from './vitest.ts';

const { mockExec, mockResolveConfig } = vi.hoisted(() => ({
  mockExec: vi.fn<(command: string[], options: ExecOptions) => Promise<string>>(),
  mockResolveConfig: vi.fn<() => Promise<unknown>>()
}));

vi.mock('../root.ts', () => ({ execFromRoot: mockExec, resolvePathFromRootSafe: (): string => '/root' }));
vi.mock('vitest/node', () => ({ resolveConfig: mockResolveConfig }));
vi.mock('node:os', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:os')>()), availableParallelism: (): number => 6 }));

const TRACE_FILE_VARIABLE = 'TYPESCRIPT_DEV_TOOLKIT_VITEST_TRACE_FILE';
const RUN_COMMAND = [process.execPath, getSharedConfigFilePath(SharedConfigFile.VitestLauncher), 'run'];

function getWorkerEnvironments(): NodeJS.ProcessEnv[] {
  return mockExec.mock.calls.map(([, { env = {} }]) => {
    const { [TRACE_FILE_VARIABLE]: _traceFile, ...workerEnvironment } = env;
    return workerEnvironment;
  });
}

/**
 * Stands in for a `vitest` process that exits with `0`.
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
  vi.clearAllMocks();
  vi.stubEnv('BULK_CORES', undefined);
  vi.stubEnv('VITEST_MAX_WORKERS', undefined);
  mockResolveConfig.mockResolvedValue({ test: { resolvedProjects: [] } });
  mockRun('completed');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Vitest wrappers', () => {
  it.each([undefined, '', ' ', '0', '-2', '1.5', '2x', 'Infinity', '9007199254740992'])('leaves ordinary invocations alone for budget %s', async (budget) => {
    vi.stubEnv('BULK_CORES', budget);
    await test();
    expect(mockExec.mock.calls.map(([command]) => command)).toEqual([RUN_COMMAND]);
    expect(getWorkerEnvironments()).toEqual([{}]);
    expect(mockResolveConfig).not.toHaveBeenCalled();
  });

  it.each([test, testCoverage, testWatch])('caps each wrapper and preserves project selection', async (run) => {
    vi.stubEnv('BULK_CORES', ' 2 ');
    await run({ projects: ['unit-tests'] });
    expect(mockExec.mock.calls[0]?.[0]).toContain('--project=unit-tests:*');
    expect(getWorkerEnvironments()).toEqual([{ VITEST_MAX_WORKERS: '2' }]);
    expect(mockResolveConfig).toHaveBeenCalledWith({ project: ['unit-tests', 'unit-tests:*'], root: '/root', watch: run === testWatch });
  });

  it('keeps coverage thresholds', async () => {
    await testCoverage({ minCoverageInPercents: 90 });
    expect(mockExec.mock.calls[0]?.[0]).toEqual([...RUN_COMMAND, '--coverage', '--coverage.thresholds.lines=90', '--coverage.thresholds.functions=90', '--coverage.thresholds.branches=90', '--coverage.thresholds.statements=90']);
  });

  it('defaults to the full coverage gate', async () => {
    await testCoverage();
    expect(mockExec.mock.calls[0]?.[0]).toEqual([...RUN_COMMAND, '--coverage', '--coverage.thresholds.lines=100', '--coverage.thresholds.functions=100', '--coverage.thresholds.branches=100', '--coverage.thresholds.statements=100']);
  });

  it.each([
    { maxWorkers: 1 },
    { resolvedProjects: [{ projectConfig: { maxWorkers: 1 } }] }
  ])('preserves a narrower configured limit %j', async (config) => {
    vi.stubEnv('BULK_CORES', '2');
    mockResolveConfig.mockResolvedValue({ test: { resolvedProjects: [], ...config } });
    await test();
    expect(getWorkerEnvironments()).toEqual([{ VITEST_MAX_WORKERS: '1' }]);
  });

  it.each([['1', '1'], ['8', '2'], ['bad', '2'], ['0', '2']])('caps inherited worker setting %s', async (inherited, expected) => {
    vi.stubEnv('BULK_CORES', '2');
    vi.stubEnv('VITEST_MAX_WORKERS', inherited);
    mockResolveConfig.mockImplementation(() => {
      expect(process.env['VITEST_MAX_WORKERS']).toBeUndefined();
      return Promise.resolve({ test: { resolvedProjects: [] } });
    });
    await test();
    expect(getWorkerEnvironments()).toEqual([{ VITEST_MAX_WORKERS: expected }]);
    expect(process.env['VITEST_MAX_WORKERS']).toBe(inherited);
  });

  it('restores the environment when configuration resolution fails', async () => {
    vi.stubEnv('BULK_CORES', '2');
    vi.stubEnv('VITEST_MAX_WORKERS', '1');
    mockResolveConfig.mockRejectedValueOnce(new Error('broken config'));
    await expect(test()).rejects.toThrow('broken config');
    expect(process.env['VITEST_MAX_WORKERS']).toBe('1');
    expect(mockExec).not.toHaveBeenCalled();
  });

  it('preserves an inherited narrow cap when wrappers are called together', async () => {
    vi.stubEnv('BULK_CORES', '2');
    vi.stubEnv('VITEST_MAX_WORKERS', '1');
    let releaseResolution = noop;
    const resolution = new Promise<void>((resolve) => {
      releaseResolution = resolve;
    });
    mockResolveConfig.mockImplementation(async () => {
      await resolution;
      return { test: { resolvedProjects: [] } };
    });
    const runs = [test(), testCoverage()];
    await vi.waitFor(() => {
      expect(mockResolveConfig).toHaveBeenCalled();
    });
    releaseResolution();
    await Promise.all(runs);
    expect(getWorkerEnvironments()).toEqual([
      { VITEST_MAX_WORKERS: '1' },
      { VITEST_MAX_WORKERS: '1' }
    ]);
    expect(process.env['VITEST_MAX_WORKERS']).toBe('1');
  });

  it('ignores worker limits of projects excluded by the selection', async () => {
    vi.stubEnv('BULK_CORES', '2');
    mockResolveConfig.mockResolvedValue({ test: { resolvedProjects: [{ hidden: true, projectConfig: { maxWorkers: 1 } }] } });
    await test();
    expect(getWorkerEnvironments()).toEqual([{ VITEST_MAX_WORKERS: '2' }]);
  });

  it.each([[test, '5'], [testWatch, '3']])('does not raise the ordinary worker default', async (run, expected) => {
    vi.stubEnv('BULK_CORES', '20');
    await run();
    expect(getWorkerEnvironments()).toEqual([{ VITEST_MAX_WORKERS: expected }]);
  });

  it.each([test, testCoverage, testWatch])('appends forwarded filters and options after its own', async (run) => {
    await run({ additionalArguments: ['src/a.test.ts', '--maxWorkers=2', '-t', 'adds'], projects: ['unit-tests'] });
    expect(mockExec.mock.calls[0]?.[0].slice(-4)).toEqual(['src/a.test.ts', '--maxWorkers=2', '-t', 'adds']);
    expect(mockExec.mock.calls[0]?.[0]).toContain('--project=unit-tests');
  });

  it.each(['--project=other', '--project', '--coverage', '--no-coverage', '--coverage.thresholds.lines=0', '--watch', '-w', '--run'])(
    'refuses forwarded option %s the wrapper owns',
    async (argument) => {
      vi.stubEnv('BULK_CORES', '2');
      await expect(testCoverage({ additionalArguments: [argument] })).rejects.toThrow(`vitest wrapper sets these options itself, so they cannot be forwarded: ${argument}`);
      expect(mockExec).not.toHaveBeenCalled();
      expect(mockResolveConfig).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['started', 'it was ended from outside'],
    ['drained', 'Its event loop ran out of work'],
    ['exited', 'called `process.exit()`'],
    ['failed', 'the process then lost its exit code'],
    [undefined, 'was ended before it started to run']
  ])('fails a run that exited with 0 and left the trace %s', async (trace, cause) => {
    mockRun(trace);
    const message = '`vitest run --project=unit-tests --project=unit-tests:*` exited with code 0, but the run did not complete successfully';
    await expect(test({ projects: ['unit-tests'] })).rejects.toThrow(message);
    await expect(test()).rejects.toThrow(cause);
    await expect(testCoverage()).rejects.toThrow(cause);
  });

  it.each([true, false])('removes the trace folder when the run passes: %s', async (isPassing) => {
    if (!isPassing) {
      mockExec.mockRejectedValue(new Error('Command failed with exit code 1'));
    }

    const [result] = await Promise.allSettled([test()]);
    expect(result.status).toBe(isPassing ? 'fulfilled' : 'rejected');
    const traceFile = mockExec.mock.calls[0]?.[1].env?.[TRACE_FILE_VARIABLE] ?? '';
    expect(traceFile).not.toBe('');
    expect(existsSync(dirname(traceFile))).toBe(false);
  });

  it('leaves the watch mode on the plain command, with no trace', async () => {
    mockRun();
    await testWatch();
    expect(mockExec.mock.calls).toEqual([[['vitest'], { env: {} }]]);
  });
});
