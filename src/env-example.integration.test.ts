import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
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
  it
} from 'vitest';

import { assertEnvExample } from './env-example.ts';

let repositoryFolder = '';

beforeEach(() => {
  repositoryFolder = mkdtempSync(join(tmpdir(), 'env-example-fixture-'));
  runGit(['init', '--quiet']);
  write('package.json', '{}');
  write('.gitignore', '.env\n');
  write('src/a.ts', 'console.log(process.env.MY_KEY);\n');
});

afterEach(() => {
  rmSync(repositoryFolder, { force: true, recursive: true });
});

describe('assertEnvExample against a real git', () => {
  it('should pass once the example is tracked, whatever the local `.env` holds', async () => {
    write('.env', 'LOCAL_KEY=1\n');
    write('.env.example', '# What it is.\nMY_KEY=\n');
    runGit(['add', 'src', '.gitignore', 'package.json']);
    await expect(assertEnvExample({ cwd: repositoryFolder })).rejects.toThrow('`.env.example` is not tracked by git');
    runGit(['add', '.env.example']);
    await expect(assertEnvExample({ cwd: repositoryFolder })).resolves.toBeUndefined();
  });

  it('should fail a tracked `.env` and an ignore pattern only this clone has', async () => {
    write('.gitignore', 'node_modules\n');
    write('.git/info/exclude', '.env\n');
    write('.env', 'MY_KEY=1\n');
    runGit(['add', '--force', '.']);
    const promise = assertEnvExample({ cwd: repositoryFolder });
    await expect(promise).rejects.toThrow('`.env` is tracked by git');
    await expect(promise).rejects.toThrow('`.gitignore` does not cover `.env`');
  });

  it('should fail a repository where nothing ignores `.env`', async () => {
    write('.gitignore', 'node_modules\n');
    runGit(['add', 'package.json']);
    await expect(assertEnvExample({ cwd: repositoryFolder })).rejects.toThrow('`.gitignore` does not cover `.env`');
  });

  it('should check a package below the top of the repository, with the workflows and ignore file above it', async () => {
    write('.github/workflows/ci.yml', 'env:\n  CHANNEL: public\n');
    write('packages/one/package.json', '{}');
    write('packages/one/src/b.ts', 'console.log(process.env.CHANNEL);\n');
    runGit(['add', '.']);
    const packageFolder = join(repositoryFolder, 'packages/one');
    await expect(assertEnvExample({ cwd: packageFolder })).resolves.toBeUndefined();
    write('packages/one/src/b.ts', 'console.log(process.env.PACKAGE_KEY);\n');
    const promise = assertEnvExample({ cwd: packageFolder });
    await expect(promise).rejects.toThrow('`PACKAGE_KEY` (read in src/b.ts)');
    await expect(promise).rejects.not.toThrow('MY_KEY');
  });
});

function runGit($arguments: readonly string[]): void {
  const result = spawnSync('git', ['-C', repositoryFolder, ...$arguments], { encoding: 'utf-8', windowsHide: true });
  if (result.status !== 0) {
    throw new Error(result.stderr);
  }
}

function write(path: string, text: string): void {
  mkdirSync(dirname(join(repositoryFolder, path)), { recursive: true });
  writeFileSync(join(repositoryFolder, path), text);
}
