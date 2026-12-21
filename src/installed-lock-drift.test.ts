import {
  mkdir,
  mkdtemp,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it
} from 'vitest';

import {
  findInstalledLockDrift,
  formatInstalledLockDrift
} from './installed-lock-drift.ts';

describe('findInstalledLockDrift', () => {
  let folder = '';

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'installed-lock-drift-'));
    await writeFile(join(folder, 'package.json'), '{"name":"fixture"}');
  });

  afterEach(async () => {
    await rm(folder, { force: true, recursive: true });
  });

  async function writeLock(packages: Record<string, object>): Promise<void> {
    await writeFile(join(folder, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
  }

  async function install(key: string, manifest: Readonly<Record<string, string>>): Promise<void> {
    await mkdir(join(folder, key), { recursive: true });
    await writeFile(join(folder, key, 'package.json'), JSON.stringify(manifest));
  }

  it('should find nothing in a project with no package-lock.json', async () => {
    await expect(findInstalledLockDrift(folder)).resolves.toEqual([]);
  });

  it('should find nothing when every locked package is installed at its locked version', async () => {
    await writeLock({
      '': { name: 'fixture' },
      'node_modules/@scope/a': { version: '1.0.0' },
      'node_modules/@scope/a/node_modules/b': { version: '2.0.0' }
    });
    await install('node_modules/@scope/a', { name: '@scope/a', version: '1.0.0' });
    await install('node_modules/@scope/a/node_modules/b', { name: 'b', version: '2.0.0' });
    await expect(findInstalledLockDrift(folder)).resolves.toEqual([]);
  });

  it('should find a package installed behind its lock, a nested one, and one that is missing', async () => {
    await writeLock({
      'node_modules/a': { version: '4.2.1' },
      'node_modules/a/node_modules/b': { version: '2.0.0' },
      'node_modules/c': { version: '1.0.0' },
      'node_modules/d': { version: '1.0.0' }
    });
    await install('node_modules/a', { name: 'a', version: '4.2.0' });
    await install('node_modules/a/node_modules/b', { name: 'b', version: '1.9.0' });
    await install('node_modules/d', { name: 'd' });
    await expect(findInstalledLockDrift(folder)).resolves.toEqual([
      { installedVersion: '4.2.0', isInstalled: true, key: 'node_modules/a', lockedVersion: '4.2.1' },
      { installedVersion: '1.9.0', isInstalled: true, key: 'node_modules/a/node_modules/b', lockedVersion: '2.0.0' },
      { installedVersion: null, isInstalled: false, key: 'node_modules/c', lockedVersion: '1.0.0' },
      { installedVersion: null, isInstalled: true, key: 'node_modules/d', lockedVersion: '1.0.0' }
    ]);
  });

  it('should skip links, workspace sources, bundled dependencies and entries without a version', async () => {
    await writeLock({
      'node_modules/a/node_modules/bundled': { inBundle: true, version: '1.0.0' },
      'node_modules/linked': { link: true, resolved: 'packages/linked' },
      'node_modules/no-version': {},
      'packages/linked': { version: '1.0.0' }
    });
    await expect(findInstalledLockDrift(folder)).resolves.toEqual([]);
  });

  it('should skip a missing optional package, and still compare an installed one', async () => {
    await writeLock({
      'node_modules/@esbuild/darwin-arm64': { optional: true, os: ['darwin'], version: '0.25.0' },
      'node_modules/@esbuild/linux-x64': { devOptional: true, os: ['linux'], version: '0.25.0' },
      'node_modules/@esbuild/win32-x64': { optional: true, os: ['win32'], version: '0.25.0' }
    });
    await install('node_modules/@esbuild/win32-x64', { name: '@esbuild/win32-x64', version: '0.24.0' });
    await expect(findInstalledLockDrift(folder)).resolves.toEqual([
      { installedVersion: '0.24.0', isInstalled: true, key: 'node_modules/@esbuild/win32-x64', lockedVersion: '0.25.0' }
    ]);
  });

  it('should treat a lock without packages as matching', async () => {
    await writeFile(join(folder, 'package-lock.json'), '{"lockfileVersion":3}');
    await expect(findInstalledLockDrift(folder)).resolves.toEqual([]);
  });
});

describe('formatInstalledLockDrift', () => {
  it('should name a top-level package without its node_modules prefix', () => {
    expect(formatInstalledLockDrift({ installedVersion: '4.2.0', isInstalled: true, key: 'node_modules/@scope/a', lockedVersion: '4.2.1' }))
      .toBe('@scope/a is installed at 4.2.0 but locked at 4.2.1');
  });

  it('should name a nested package by its path', () => {
    expect(formatInstalledLockDrift({ installedVersion: '1.9.0', isInstalled: true, key: 'node_modules/a/node_modules/b', lockedVersion: '2.0.0' }))
      .toBe('a/node_modules/b is installed at 1.9.0 but locked at 2.0.0');
  });

  it('should keep a key outside node_modules as it is', () => {
    expect(formatInstalledLockDrift({ installedVersion: '1.0.0', isInstalled: true, key: 'packages/x/node_modules/y', lockedVersion: '2.0.0' }))
      .toBe('packages/x/node_modules/y is installed at 1.0.0 but locked at 2.0.0');
  });

  it('should say when a package is missing, or has no version', () => {
    expect(formatInstalledLockDrift({ installedVersion: null, isInstalled: false, key: 'node_modules/c', lockedVersion: '1.0.0' }))
      .toBe('c is locked at 1.0.0 but not installed');
    expect(formatInstalledLockDrift({ installedVersion: null, isInstalled: true, key: 'node_modules/d', lockedVersion: '1.0.0' }))
      .toBe('d is installed with no version but locked at 1.0.0');
  });
});
