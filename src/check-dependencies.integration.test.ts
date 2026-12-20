/**
 * @file
 *
 * Integration tests for how the dependency check finds its packages, against a real `git`, in a repository whose only
 * lockfiles sit in sub-folders and which has no `package.json` at its top, and for how it reads install warnings,
 * against a real `npm`, without running the package's own `prepare` script.
 */

import { toPosixPath } from '@mnaoumov/typescript-lib/path';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import {
  findDependencyCheckRoot,
  findPackageLockFolders,
  readInstallWarnings
} from './check-dependencies.ts';
import { exec } from './exec.ts';

describe('a repository with only nested lockfiles', () => {
  let repo: string;

  beforeAll(() => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), 'check-dependencies-nested-')));
    const git = spawnSync('git', ['init', '--quiet'], { cwd: repo });
    expect(git.status).toBe(0);
    for (const folder of ['.code', 'tools/scripts', 'ignored']) {
      mkdirSync(join(repo, folder), { recursive: true });
      writeFileSync(join(repo, folder, 'package.json'), '{}');
      writeFileSync(join(repo, folder, 'package-lock.json'), '{}');
    }
    writeFileSync(join(repo, '.gitignore'), 'ignored/\n');
  });

  afterAll(() => {
    rmSync(repo, { force: true, recursive: true });
  });

  it('should run from the top of the git repository, from its top and from a folder with no package.json', async () => {
    const expected = toPosixPath(repo);
    expect(toPosixPath(await findDependencyCheckRoot(repo) ?? '')).toBe(expected);
    mkdirSync(join(repo, 'notes'), { recursive: true });
    expect(toPosixPath(await findDependencyCheckRoot(join(repo, 'notes')) ?? '')).toBe(expected);
  });

  it('should list every nested lockfile folder git does not ignore, at any depth', async () => {
    await expect(findPackageLockFolders(repo)).resolves.toEqual(['.code', 'tools/scripts']);
  });

  it('should find nothing outside a package and outside git', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'check-dependencies-outside-'));
    try {
      await expect(findDependencyCheckRoot(outside)).resolves.toBeNull();
    } finally {
      rmSync(outside, { force: true, recursive: true });
    }
  });
});

describe('the install warnings of a package with a prepare script and a dependency with an install script', () => {
  const DEPENDENCY_NAME = 'dependency-with-script';
  const MARKER_FILE_NAME = 'prepare-ran.txt';
  let project: string;

  function writeProjectPackageJson(scripts: Record<string, string>): void {
    writeFileSync(
      join(project, 'package.json'),
      JSON.stringify({
        dependencies: { [DEPENDENCY_NAME]: `file:./${DEPENDENCY_NAME}` },
        name: 'probe',
        private: true,
        scripts,
        version: '1.0.0'
      })
    );
  }

  beforeAll(async () => {
    project = realpathSync(mkdtempSync(join(tmpdir(), 'check-dependencies-scripts-')));
    mkdirSync(join(project, DEPENDENCY_NAME));
    writeFileSync(
      join(project, DEPENDENCY_NAME, 'package.json'),
      JSON.stringify({
        name: DEPENDENCY_NAME,
        scripts: { postinstall: 'node -e "process.exit(0)"' },
        version: '1.0.0'
      })
    );
    writeProjectPackageJson({ prepare: `node -e "require('node:fs').writeFileSync('${MARKER_FILE_NAME}', 'x')"` });
    await exec(['npm', 'install', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: project, isQuiet: true });
  });

  afterAll(() => {
    rmSync(project, { force: true, recursive: true });
  });

  it('should not run the prepare script, and still report the blocked install script', async () => {
    const report = await readInstallWarnings(project);
    expect(existsSync(join(project, MARKER_FILE_NAME))).toBe(false);
    expect(report.installScriptsNotCheckedReason).toBeNull();
    expect(report.warnings).toEqual([expect.stringMatching(/^install-scripts 1 package has install scripts blocked[^\n]*\ninstall-scripts {3}dependency-with-script@1\.0\.0 \(postinstall: /)]);
  });

  it('should read the blocked install script from the lockfile with the plain dry run when the package has no install script of its own', async () => {
    writeProjectPackageJson({ build: 'node -e "process.exit(0)"' });
    rmSync(join(project, 'node_modules'), { force: true, recursive: true });
    const report = await readInstallWarnings(project);
    expect(report.installScriptsNotCheckedReason).toBeNull();
    expect(report.warnings).toEqual([expect.stringMatching(/^install-scripts 1 package had install scripts blocked[^\n]*\ninstall-scripts {3}dependency-with-script@1\.0\.0 \(postinstall: /)]);
  });
});
