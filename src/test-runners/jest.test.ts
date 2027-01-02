import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { ExecOptions } from '../exec.ts';
import type { ResolvePathFromRootSafeParams } from '../root.ts';
import type { RunToCompletionParams } from './run-to-completion.ts';

import {
  hasJestConfig,
  test,
  testCoverage,
  testWatch
} from './jest.ts';

const {
  mockExecFromRoot,
  mockExistsSync,
  mockIsEsmPackage,
  mockReadPackageJson,
  mockRunToCompletion
} = vi.hoisted(() => ({
  mockExecFromRoot: vi.fn<(command: string[], options: ExecOptions) => Promise<string>>(),
  mockExistsSync: vi.fn<(path: string) => boolean>(),
  mockIsEsmPackage: vi.fn<() => boolean>(),
  mockReadPackageJson: vi.fn<() => Promise<Record<string, unknown>>>(),
  mockRunToCompletion: vi.fn<(params: RunToCompletionParams) => Promise<void>>()
}));

vi.mock('../root.ts', () => ({
  execFromRoot: mockExecFromRoot,
  resolvePathFromRootSafe: (params: ResolvePathFromRootSafeParams): string => `/root/${params.path}`
}));

vi.mock('../npm.ts', () => ({
  readPackageJson: mockReadPackageJson
}));

vi.mock('../package-manager.ts', () => ({
  resolveToolCommand: (): string[] => ['/root/node_modules/.bin/jest']
}));

vi.mock('./run-to-completion.ts', () => ({
  runToCompletion: mockRunToCompletion
}));

vi.mock('./jest-config.ts', () => ({
  isEsmPackage: mockIsEsmPackage
}));

vi.mock('node:fs', async (importOriginal) => {
  const $module = await importOriginal<typeof import('node:fs')>();
  return {
    ...$module,
    existsSync: mockExistsSync
  };
});

const JEST = '/root/node_modules/.bin/jest';

function expectRun(runArguments: string[], env: NodeJS.ProcessEnv = {}): void {
  expect(mockRunToCompletion).toHaveBeenCalledExactlyOnceWith({ env, launcher: 'jest-launcher.mjs', runArguments, runnerName: 'jest' });
  expect(mockExecFromRoot).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NODE_OPTIONS', undefined);
  mockExecFromRoot.mockResolvedValue('');
  mockExistsSync.mockReturnValue(false);
  mockIsEsmPackage.mockReturnValue(false);
  mockReadPackageJson.mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('hasJestConfig', () => {
  it('should find a jest configuration file', async () => {
    mockExistsSync.mockImplementation((path: string) => path === '/root/jest.config.ts');
    expect(await hasJestConfig()).toBe(true);
    expect(mockReadPackageJson).not.toHaveBeenCalled();
  });

  it('should find a jest key in package.json', async () => {
    mockExistsSync.mockImplementation((path: string) => path === '/root/package.json');
    mockReadPackageJson.mockResolvedValue({ jest: {} });
    expect(await hasJestConfig()).toBe(true);
  });

  it('should be false for a package.json without a jest key', async () => {
    mockExistsSync.mockImplementation((path: string) => path === '/root/package.json');
    expect(await hasJestConfig()).toBe(false);
  });

  it('should be false without a package.json', async () => {
    expect(await hasJestConfig()).toBe(false);
    expect(mockReadPackageJson).not.toHaveBeenCalled();
  });
});

describe('test', () => {
  it('should run jest without NODE_OPTIONS for a CommonJS package', async () => {
    await test();
    expectRun([]);
  });

  it('should add --experimental-vm-modules for an ESM package', async () => {
    mockIsEsmPackage.mockReturnValue(true);
    await test();
    expectRun([], { NODE_OPTIONS: '--experimental-vm-modules' });
  });

  it('should keep the inherited NODE_OPTIONS', async () => {
    vi.stubEnv('NODE_OPTIONS', ' --max-old-space-size=4096 ');
    await test({ esm: true });
    expectRun([], { NODE_OPTIONS: '--max-old-space-size=4096 --experimental-vm-modules' });
    expect(mockIsEsmPackage).not.toHaveBeenCalled();
  });

  it('should not add the flag twice', async () => {
    vi.stubEnv('NODE_OPTIONS', '--experimental-vm-modules');
    await test({ esm: true });
    expectRun([], { NODE_OPTIONS: '--experimental-vm-modules' });
  });

  it('should leave NODE_OPTIONS alone when esm is false', async () => {
    mockIsEsmPackage.mockReturnValue(true);
    await test({ esm: false });
    expectRun([]);
  });

  it('should select the projects', async () => {
    await test({ projects: ['unit', 'dom'] });
    expectRun(['--selectProjects', 'unit', 'dom']);
  });

  it('should pass no --selectProjects for an empty list', async () => {
    await test({ projects: [] });
    expectRun([]);
  });
});

describe('testCoverage', () => {
  it('should run with coverage and the full threshold by default', async () => {
    await testCoverage();
    expectRun([
      '--coverage',
      '--coverageThreshold={"global":{"branches":100,"functions":100,"lines":100,"statements":100}}'
    ]);
  });

  it('should turn the gate off for an explicit zero threshold', async () => {
    await testCoverage({ minCoverageInPercents: 0 });
    expectRun([
      '--coverage',
      '--coverageThreshold={"global":{"branches":0,"functions":0,"lines":0,"statements":0}}'
    ]);
  });

  it('should apply the threshold to all four metrics', async () => {
    await testCoverage({ minCoverageInPercents: 100, projects: ['unit'] });
    expectRun([
      '--coverage',
      '--coverageThreshold={"global":{"branches":100,"functions":100,"lines":100,"statements":100}}',
      '--selectProjects',
      'unit'
    ]);
  });
});

describe('a run that ended before its end', () => {
  it.each([test, testCoverage])('should fail', async (run) => {
    mockRunToCompletion.mockRejectedValue(new Error('the run did not complete successfully'));
    await expect(run()).rejects.toThrow('the run did not complete successfully');
  });
});

describe('testWatch', () => {
  it('should run jest --watch on the terminal', async () => {
    await testWatch();
    expect(mockExecFromRoot).toHaveBeenCalledWith([JEST, '--watch'], { env: {}, isInteractive: true });
    expect(mockRunToCompletion).not.toHaveBeenCalled();
  });
});

describe('forwarded arguments', () => {
  it('should append them after the wrapper arguments', async () => {
    await testCoverage({ additionalArguments: ['src/sum', '--maxWorkers=2'], projects: ['unit'] });
    expect(mockRunToCompletion.mock.calls[0]?.[0].runArguments.slice(-4)).toEqual(['--selectProjects', 'unit', 'src/sum', '--maxWorkers=2']);
  });

  it.each(['--selectProjects', '--select-projects=unit', '--watchAll', '--coverage=false', '--collectCoverage', '--coverageThreshold={}'])(
    'should refuse the wrapper-owned option %s',
    async (argument) => {
      await expect(test({ additionalArguments: [argument] })).rejects.toThrow(`jest wrapper sets these options itself, so they cannot be forwarded: ${argument}`);
      expect(mockRunToCompletion).not.toHaveBeenCalled();
    }
  );
});
