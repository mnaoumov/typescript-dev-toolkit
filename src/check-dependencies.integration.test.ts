/**
 * @file
 *
 * Integration tests for how the dependency check finds its packages, against a real `git`, in a repository whose only
 * lockfiles sit in sub-folders and which has no `package.json` at its top.
 */

import { toPosixPath } from '@mnaoumov/typescript-lib/path';
import { spawnSync } from 'node:child_process';
import {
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
  findPackageLockFolders
} from './check-dependencies.ts';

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
