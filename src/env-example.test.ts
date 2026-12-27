import dedent from 'dedent';
import {
  mkdir,
  mkdtemp,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  dirname,
  join
} from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { EnvExampleOptions } from './env-example.ts';

import { assertEnvExample } from './env-example.ts';

const { mockExecFromRoot } = vi.hoisted(() => ({
  mockExecFromRoot: vi.fn()
}));

vi.mock('./root.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./root.ts')>()),
  execFromRoot: mockExecFromRoot
}));

const IGNORED_BY_GITIGNORE = '.gitignore:1:.env\t.env';
const EXAMPLE_OF_MY_KEY = '# What it is.\nMY_KEY=\n';

let folder = '';
let ignoreQueryResult = { exitCode: 0, stderr: '', stdout: '' };
let untrackedPaths: string[] = [];

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'env-example-'));
  ignoreQueryResult = { exitCode: 0, stderr: '', stdout: IGNORED_BY_GITIGNORE };
  untrackedPaths = [];
  vi.stubEnv('ENV_EXAMPLE', undefined);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  mockExecFromRoot.mockReset();
  await rm(folder, { force: true, recursive: true });
});

/**
 * Runs the check over a project of one source file and no `.env.example`.
 *
 * @param sourceText - The text of `src/a.ts`.
 * @returns A {@link Promise} that resolves with the keys the check asks for.
 */
async function getKeysAskedFor(sourceText: string): Promise<string[]> {
  await writeProject({ 'src/a.ts': sourceText });
  const problems = await getProblems();
  return problems.slice(1).map((line) => line.split('`', 2)[1] ?? '');
}

/**
 * Runs the check over the written project.
 *
 * @param options - What the caller adds to the check.
 * @returns A {@link Promise} that resolves with the problems, one per line; empty when the check passes.
 */
async function getProblems(options: EnvExampleOptions = {}): Promise<string[]> {
  try {
    await assertEnvExample({ ...options, cwd: folder });
    return [];
  } catch (error) {
    return (error as Error).message.split('\n').slice(1, -1).map((line) => line.trim());
  }
}

/**
 * Writes a project and has git report its files as tracked.
 *
 * @param files - The text of each file, keyed by its path. A `null` file is tracked and absent from the disk.
 */
async function writeProject(files: Record<string, null | string>): Promise<void> {
  const allFiles: Record<string, null | string> = { 'package.json': '{}', ...files };
  for (const [path, text] of Object.entries(allFiles)) {
    if (text === null) {
      continue;
    }

    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }

  mockExecFromRoot.mockImplementation((command: string[]) =>
    Promise.resolve(
      command[1] === 'ls-files'
        ? Object.keys(allFiles).filter((path) => !untrackedPaths.includes(path)).map((path) => `${path}\0`).join('')
        : ignoreQueryResult
    )
  );
}

describe('assertEnvExample', () => {
  it('should pass a project that ignores `.env` and reads no key', async () => {
    await writeProject({ 'src/a.ts': 'export {};' });
    expect(await getProblems()).toEqual([]);
  });

  it('should pass an example that names every key under a comment', async () => {
    await writeProject({
      '.env.example': '# Copy this file to `.env`.\r\n\r\n# One. Required.\r\nMY_KEY=\r\n\r\n# Two. Optional.\r\n# export OTHER_KEY=a=b\r\n',
      'src/a.ts': 'console.log(process.env.MY_KEY, process.env["OTHER_KEY"]);'
    });
    expect(await getProblems()).toEqual([]);
  });

  it('should list every problem, and the off switch', async () => {
    ignoreQueryResult = { exitCode: 1, stderr: '', stdout: '' };
    await writeProject({ '.env': 'MY_KEY=do-not-print', 'src/a.ts': 'process.env.MY_KEY; process.env.OTHER_KEY;' });
    const promise = assertEnvExample({ cwd: folder });
    await expect(promise).rejects.toThrow('ENV_EXAMPLE=0');
    await expect(promise).rejects.not.toThrow('do-not-print');
    expect(await getProblems()).toEqual([
      '`.env` is tracked by git. Remove it with `git rm --cached .env` and replace every secret it held.',
      '`.gitignore` does not cover `.env`.',
      '`.env.example` is not tracked by git. It must name, each under a comment saying what it is:',
      '`MY_KEY` (read in src/a.ts)',
      '`OTHER_KEY` (read in src/a.ts)'
    ]);
  });

  it('should count an example git does not track as missing, as CI would', async () => {
    untrackedPaths = ['.env.example'];
    await writeProject({ '.env.example': EXAMPLE_OF_MY_KEY, 'src/a.ts': 'process.env.MY_KEY;' });
    expect(await getProblems()).toEqual([
      '`.env.example` is not tracked by git. It must name, each under a comment saying what it is:',
      '`MY_KEY` (read in src/a.ts)'
    ]);
  });

  it('should never ask for a key only the local `.env` has', async () => {
    untrackedPaths = ['.env'];
    await writeProject({ '.env': 'LOCAL_KEY=1' });
    expect(await getProblems()).toEqual([]);
  });

  it('should fail a key the example does not name and one with no comment of its own', async () => {
    await writeProject({
      '.env.example': `${EXAMPLE_OF_MY_KEY}# SECOND_KEY=0\n\nTHIRD_KEY=\n`,
      'src/a.ts': 'process.env.MISSING_KEY;'
    });
    expect(await getProblems()).toEqual([
      '`.env.example` does not name `MISSING_KEY` (read in src/a.ts).',
      '`SECOND_KEY` in `.env.example` has no comment above it.',
      '`THIRD_KEY` in `.env.example` has no comment above it.'
    ]);
  });

  it('should fail an example whose first line is a key', async () => {
    await writeProject({ '.env.example': 'MY_KEY=\n' });
    expect(await getProblems()).toEqual(['`MY_KEY` in `.env.example` has no comment above it.']);
  });

  it('should read a tracked file that is gone from the disk as empty', async () => {
    await writeProject({ '.env.example': null, 'src/a.ts': 'process.env.MY_KEY;' });
    expect(await getProblems()).toEqual(['`.env.example` does not name `MY_KEY` (read in src/a.ts).']);
  });

  it('should ask for the keys the caller adds', async () => {
    const options = { additionalKeys: { BUILD_FOLDER: 'read by the development build' } };
    await writeProject({ '.env.example': EXAMPLE_OF_MY_KEY });
    expect(await getProblems(options)).toEqual(['`.env.example` does not name `BUILD_FOLDER` (read by the development build).']);
    await writeProject({ '.env.example': '# Where the build goes.\n# BUILD_FOLDER=path\n' });
    expect(await getProblems(options)).toEqual([]);
  });

  it('should leave out the paths the caller ignores', async () => {
    await writeProject({ 'vault/.plugins/other/main.js': 'process.env.OTHER_PROJECT_KEY;' });
    expect(await getProblems()).toHaveLength(2);
    expect(await getProblems({ ignoredPaths: ['**/.plugins/**'] })).toEqual([]);
  });
});

describe('the keys a project reads', () => {
  it('should be found in every form of access', async () => {
    expect(
      await getKeysAskedFor(dedent`
        const { A_KEY, B_KEY: renamed = 'default', 'C_KEY': quoted, ['D' + 'KEY']: computed, ...rest } = process.env;
        use(process.env.E_KEY, process.env['F_KEY'], env['G_KEY'], globalThis.process.env.H_KEY);
        process.env.I_KEY ??= process.env.J_KEY;
        if (process.env['K_KEY'] === '1') {}
      `)
    ).toEqual(['A_KEY', 'B_KEY', 'C_KEY', 'E_KEY', 'F_KEY', 'G_KEY', 'H_KEY', 'I_KEY', 'J_KEY', 'K_KEY']);
  });

  it('should not come from a comment, a string, a `delete`, an assignment or another object', async () => {
    expect(
      await getKeysAskedFor(dedent`
        // process.env.COMMENT_KEY
        const text = 'process.env.STRING_KEY';
        delete process.env.DELETED_KEY;
        delete cache.KEY;
        process.env['CHILD_KEY'] = process.env.SOURCE_KEY;
        use(process.env.CHILD_KEY, process.env[name], process.env.lowerCase);
        use(env.BINDING_KEY, worker.env['WORKER_KEY'], getOptions().env.CALL_KEY, map['MAP_KEY']);
        const { OPTION_KEY } = options.env;
        const { LATER_KEY } = later;
        const env = process.env;
        let uninitialized;
        variable = 'env';
      `)
    ).toEqual(['SOURCE_KEY']);
  });

  it('should leave out what the shell, CI and build tools set', async () => {
    expect(await getKeysAskedFor('use(process.env.CI, process.env.PATH, process.env.GITHUB_TOKEN, process.env.NODE, process.env.NODES);')).toEqual(['NODES']);
  });

  it('should leave out a key a workflow of the repository sets', async () => {
    await writeProject({
      '.github/workflows/ci.yml': 'steps:\n  - env:\n      CHANNEL: public\n',
      'src/a.ts': 'use(process.env.CHANNEL, process.env.MY_KEY);',
      'templates/.github/workflows/ci.yml': 'env:\n  MY_KEY: 1\n'
    });
    const [, ...keyProblems] = await getProblems();
    expect(keyProblems).toEqual(['`MY_KEY` (read in src/a.ts)']);
  });

  it('should come from integration tests, and from no unit test, template, fixture or build output', async () => {
    await writeProject({
      '.github/actions/a.js': 'process.env.ACTION_KEY;',
      'dist/a.js': 'process.env.DIST_KEY;',
      'docs/a.md': 'process.env.DOC_KEY',
      'src/a.integration.test.ts': 'process.env.INTEGRATION_KEY;',
      'src/a.spec.ts': 'process.env.SPEC_KEY;',
      'src/a.test.ts': 'process.env.TEST_KEY;',
      'src/test-fixtures/a.ts': 'process.env.FIXTURE_KEY;',
      'src/z.ts': 'process.env.INTEGRATION_KEY;',
      'templates/a.ts': 'process.env.TEMPLATE_KEY;'
    });
    const [, ...keyProblems] = await getProblems();
    expect(keyProblems).toEqual(['`INTEGRATION_KEY` (read in src/a.integration.test.ts)']);
  });
});

describe('whether git ignores `.env`', () => {
  it.each([
    ['../.gitignore:12:.env*\t.env', []],
    ['.gitignore:2:!.env\t.env', ['`.gitignore` does not cover `.env`.']],
    ['.git/info/exclude:7:.env\t.env', ['`.gitignore` does not cover `.env`.']],
    ['C:/Users/me/.config/git/ignore:1:.env\t.env', ['`.gitignore` does not cover `.env`.']],
    ['unexpected', ['`.gitignore` does not cover `.env`.']]
  ])('should be read from %j', async (stdout, problems) => {
    ignoreQueryResult = { exitCode: 0, stderr: '', stdout };
    await writeProject({});
    expect(await getProblems()).toEqual(problems);
  });

  it('should throw when git cannot tell, so a failure is never a pass', async () => {
    ignoreQueryResult = { exitCode: 128, stderr: 'fatal: broken', stdout: '' };
    await writeProject({});
    await expect(assertEnvExample({ cwd: folder })).rejects.toThrow('fatal: broken');
  });
});

describe('when there is nothing to check', () => {
  it('should do nothing when it is switched off', async () => {
    vi.stubEnv('ENV_EXAMPLE', '0');
    await writeProject({ '.env': '' });
    await assertEnvExample({ cwd: folder });
    expect(mockExecFromRoot).not.toHaveBeenCalled();
  });

  it('should warn and pass outside a git repository', async () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue(undefined);
    await writeProject({});
    mockExecFromRoot.mockRejectedValue(new Error('not a git repository'));
    await assertEnvExample({ cwd: folder });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('.env.example check was skipped'));
  });

  it('should warn and pass outside a package', async () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue(undefined);
    await assertEnvExample({ cwd: folder });
    expect(warn).toHaveBeenCalledOnce();
    expect(mockExecFromRoot).not.toHaveBeenCalled();
  });
});
