import { ESLint } from 'eslint';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import { defineEslintConfigs } from './linters/eslint-config.ts';
import {
  getSharedConfigFilePath,
  SharedConfigFile
} from './shared-config-files.ts';

// The real ESLint runs here with the real formatter: the deprecated-rule list comes from ESLint's own results.
const REPOSITORY_ROOT = join(import.meta.dirname, '..');
const ESLINT_BIN_PATH = join(REPOSITORY_ROOT, 'node_modules/eslint/bin/eslint.js');
const HEADING = 'The ESLint configuration turns on deprecated rules:';

let projectFolder: string;

beforeAll(() => {
  // Inside the repository, so the fixture configuration resolves the plugins.
  projectFolder = mkdtempSync(join(REPOSITORY_ROOT, 'node_modules/.deprecated-rules-'));
  writeFileSync(join(projectFolder, 'clean.js'), 'const a = 1;\n');
});

afterAll(() => {
  rmSync(projectFolder, { force: true, recursive: true });
});

describe('shared ESLint formatter', () => {
  it('should list the deprecated rules the configuration turns on, with their replacements', () => {
    const { exitCode, stdout } = runEslint({
      '@stylistic/object-curly-newline': 'error',
      '@stylistic/quotes': ['error', 'single'],
      'import-x/imports-first': 'error'
    });

    expect(stdout).toContain([
      HEADING,
      '  @stylistic/object-curly-newline, replaced by list-style',
      '  import-x/imports-first, replaced by first'
    ].join('\n'));
    expect(stdout).not.toContain('@stylistic/quotes');
    expect(exitCode).toBe(0);
  });

  it('should print nothing when every rule is current and the code is clean', () => {
    expect(runEslint({ '@stylistic/quotes': ['error', 'single'], 'import-x/imports-first': 'off' })).toEqual({ exitCode: 0, stdout: '' });
  });

  it('should print the findings as `stylish` does', () => {
    const { exitCode, stdout } = runEslint({ 'no-unused-vars': 'error' });
    expect(stdout).toContain('clean.js');
    expect(stdout).toContain('no-unused-vars');
    expect(stdout).not.toContain(HEADING);
    expect(exitCode).toBe(1);
  });

  it('should print the heading `lint` looks for', () => {
    expect(readFileSync(join(import.meta.dirname, 'linters/eslint.ts'), 'utf-8')).toContain(`'${HEADING}'`);
  });
});

describe('shared ESLint configuration', () => {
  it.each(['src/module.ts', 'src/module.test.ts', 'scripts/build.ts', 'eslint.config.mts'])('should turn on no deprecated rule for %s', async (fileName) => {
    const eslint = new ESLint({
      cwd: REPOSITORY_ROOT,
      overrideConfig: defineEslintConfigs(),
      overrideConfigFile: true,
      ruleFilter: (): boolean => false
    });
    const [result] = await eslint.lintText('', { filePath: join(REPOSITORY_ROOT, fileName) });
    expect(result?.usedDeprecatedRules).toEqual([]);
  });
});

interface EslintRun {
  readonly exitCode: null | number;
  readonly stdout: string;
}

function runEslint(rules: Readonly<Record<string, unknown>>): EslintRun {
  const configPath = join(projectFolder, 'eslint.config.mjs');
  writeFileSync(
    configPath,
    `import stylistic from '@stylistic/eslint-plugin';
import { importX } from 'eslint-plugin-import-x';
export default [{ plugins: { '@stylistic': stylistic, 'import-x': importX }, rules: ${JSON.stringify(rules)} }];
`
  );
  const result = spawnSync(
    process.execPath,
    [ESLINT_BIN_PATH, '--no-ignore', '--config', configPath, '--format', getSharedConfigFilePath(SharedConfigFile.EslintFormatter), 'clean.js'],
    { cwd: projectFolder, encoding: 'utf-8' }
  );
  return { exitCode: result.status, stdout: result.stdout };
}
