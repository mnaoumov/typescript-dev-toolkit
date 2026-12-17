/**
 * @file
 *
 * Integration tests for the dry-run restore of {@link restoreWorkingTreeChanges} against a real `git`, in a scratch
 * repository whose `package.json` was already changed (an uncommitted `npm install`) before the release edited it.
 * Before the restore wrote such a file back from its snapshot, it kept the version bump.
 */

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it
} from 'vitest';

import {
  readWorkingTreeChanges,
  renderWorkingTreeDiff,
  restoreWorkingTreeChanges
} from './release-interrupt.ts';

const COMMITTED_PACKAGE_JSON = '{\n  "name": "fixture",\n  "version": "1.0.0"\n}\n';
const DIRTY_PACKAGE_JSON = '{\n  "name": "fixture",\n  "version": "1.0.0",\n  "dependencies": {\n    "a": "^1.0.0"\n  }\n}\n';
const COMMITTED_CHANGELOG = '# CHANGELOG\n';
const OWN_NOTES = 'own notes\n';

let fixtureFolder = '';
let originalCwd = '';

function git(...gitArguments: string[]): string {
  const result = spawnSync('git', gitArguments, { cwd: fixtureFolder, encoding: 'utf-8' });
  if (result.status !== 0) {
    throw new Error(`git ${gitArguments.join(' ')} failed: ${result.stderr}`);
  }
  return result.stdout;
}

function read(path: string): string {
  return readFileSync(join(fixtureFolder, path), 'utf-8');
}

function write(path: string, content: string): void {
  writeFileSync(join(fixtureFolder, path), content);
}

beforeEach(() => {
  originalCwd = process.cwd();
  fixtureFolder = mkdtempSync(join(tmpdir(), 'release-interrupt-'));
  git('init', '--quiet');
  git('config', 'core.autocrlf', 'false');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.com');
  write('package.json', COMMITTED_PACKAGE_JSON);
  write('CHANGELOG.md', COMMITTED_CHANGELOG);
  git('add', '--all');
  git('commit', '--quiet', '--message', 'chore: init');
  process.chdir(fixtureFolder);
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(fixtureFolder, { force: true, recursive: true });
});

describe('restoreWorkingTreeChanges against a real git', () => {
  it('should put an already changed package.json back to its content before the release, not keep the bump', async () => {
    write('package.json', DIRTY_PACKAGE_JSON);
    git('add', 'package.json');
    write('notes.txt', OWN_NOTES);
    const before = await readWorkingTreeChanges();

    write('package.json', DIRTY_PACKAGE_JSON.replace('1.0.0', '1.0.1'));
    write('CHANGELOG.md', `${COMMITTED_CHANGELOG}\n## 1.0.1\n`);
    write('versions.json', '{}\n');

    const diff = await renderWorkingTreeDiff(before);
    expect(diff).toContain('already changed before the release, diffed against its content then: package.json');
    expect(diff).toContain('-  "version": "1.0.0",');
    expect(diff).toContain('+  "version": "1.0.1",');
    expect(diff).not.toContain('-    "a": "^1.0.0"');
    expect(diff).toContain('+## 1.0.1');
    expect(diff).toContain('new file versions.json');

    await expect(restoreWorkingTreeChanges(before)).resolves.toEqual(['CHANGELOG.md', 'package.json', 'versions.json']);
    expect(read('package.json')).toBe(DIRTY_PACKAGE_JSON);
    expect(read('CHANGELOG.md')).toBe(COMMITTED_CHANGELOG);
    expect(read('notes.txt')).toBe(OWN_NOTES);
    expect(existsSync(join(fixtureFolder, 'versions.json'))).toBe(false);
    // The owner's staged edit is still staged: the write-back touches the working tree only.
    expect(git('diff', '--cached', '--name-only')).toBe('package.json\n');
    expect(git('status', '--porcelain')).toBe('M  package.json\n?? notes.txt\n');
  });

  it('should delete again a file the release recreated where the owner had deleted it', async () => {
    rmSync(join(fixtureFolder, 'CHANGELOG.md'));
    const before = await readWorkingTreeChanges();

    write('CHANGELOG.md', '## 1.0.1\n');

    await expect(restoreWorkingTreeChanges(before)).resolves.toEqual(['CHANGELOG.md']);
    expect(existsSync(join(fixtureFolder, 'CHANGELOG.md'))).toBe(false);
  });
});
