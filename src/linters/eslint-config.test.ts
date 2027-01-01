import type { ESLint } from 'eslint';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { Linter } from 'eslint';
import {
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  join,
  resolve
} from 'node:path';
import { parser } from 'typescript-eslint';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  createDefaultEslintConfigContext,
  defineEslintConfigs,
  EslintConfigContext,
  getEslintCoreConfigs,
  getTypeScriptEslintConfigs
} from './eslint-config.ts';
import {
  IN_HOUSE_ESLINT_PLUGIN_NAME,
  inHouseEslintPlugin
} from './eslint-rules/in-house-plugin.ts';
import { CLAUDE_WORKTREES_IGNORE_GLOB } from './lint-ignores.ts';

function findRuleEntry(configs: Linter.Config[], ruleName: string): Linter.RuleEntry | null {
  let ruleEntry: Linter.RuleEntry | null = null;
  for (const config of configs) {
    ruleEntry = config.rules?.[ruleName] ?? ruleEntry;
  }
  return ruleEntry;
}

function getRegisteredPlugins(configs: Linter.Config[]): Record<string, ESLint.Plugin>[] {
  const pluginRecords: Record<string, ESLint.Plugin>[] = [];
  for (const config of configs) {
    if (config.plugins) {
      pluginRecords.push(config.plugins);
    }
  }
  return pluginRecords;
}

describe('EslintConfigContext', () => {
  it('should list every file set in allFiles', () => {
    const context = new EslintConfigContext();
    context.testFiles.push('test');
    context.scriptFiles.push('script');
    context.rootConfigFiles.push('root');
    context.sourceFiles.push('source');
    expect(context.allFiles()).toEqual(['test', 'script', 'root', 'source']);
  });
});

describe('createDefaultEslintConfigContext', () => {
  it('should describe a conventionally laid out project', () => {
    const context = createDefaultEslintConfigContext();
    expect(context.sourceFolders).toEqual(['src']);
    expect(context.rootConfigFiles).toEqual(['commitlint.config.ts', 'eslint.config.mts', 'vitest.config.ts']);
    expect(context.scriptFiles).toEqual(['scripts/**/*.ts']);
    expect(context.sourceFiles).toEqual(['src/**/*.ts', 'src/**/*.tsx']);
    expect(context.testFiles).toEqual(['__tests__/**/*.ts', 'src/test-helpers/**/*.ts', 'src/**/*.test.ts', 'scripts/**/*.test.ts']);
  });
});

describe('defineEslintConfigs', () => {
  it('should ignore Claude Code\'s worktree folder globally', () => {
    const configs = defineEslintConfigs();
    const isGlobalIgnore = configs.some((config) => config.files === undefined && (config.ignores?.includes(CLAUDE_WORKTREES_IGNORE_GLOB) ?? false));
    expect(isGlobalIgnore).toBe(true);
  });

  it('should register no Obsidian plugin and target no Obsidian file', () => {
    const configs = defineEslintConfigs();
    const pluginNames = getRegisteredPlugins(configs).flatMap((plugins) => Object.keys(plugins));
    expect(pluginNames).not.toContain('obsidianmd');
    const serialized = JSON.stringify(configs.map((config) => ({ files: config.files, ignores: config.ignores, rules: config.rules })));
    expect(serialized).not.toContain('obsidianmd');
    expect(serialized).not.toContain('manifest.json');
    expect(serialized).not.toContain('desktop-');
  });

  it('should register the generic in-house plugin under the in-house namespace', () => {
    const configs = defineEslintConfigs();
    const inHousePlugins = getRegisteredPlugins(configs).flatMap((plugins) => plugins[IN_HOUSE_ESLINT_PLUGIN_NAME] ?? []);
    expect(inHousePlugins.length).toBeGreaterThan(0);
    expect(inHousePlugins.every((plugin) => plugin === inHouseEslintPlugin)).toBe(true);
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/no-unused-params-members')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/no-jsdoc-tag-in-code')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/no-judging-words')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/no-keyword-identifiers')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/no-direct-dispose-call')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/no-muted-prompt')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/no-top-level-global')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/no-child-process-shell')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/no-undefined-return-type')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/prefer-default-parameters')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/prefer-node-protocol-in-member-require')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/prefer-spread')).toBe('error');
    expect(findRuleEntry(configs, 'typescript-dev-toolkit/require-interactive-commit-tool')).toBe('error');
    expect(findRuleEntry(configs, 'unicorn/prefer-default-parameters')).toBe('off');
    expect(findRuleEntry(configs, 'unicorn/prefer-spread')).toBe('off');
  });

  it('should require erasable syntax of the scripts Node runs, and of neither their tests nor the sources', () => {
    const { scriptFiles, testFiles } = createDefaultEslintConfigContext();
    const guards = defineEslintConfigs().filter((config) => config.rules?.['typescript-dev-toolkit/erasable-syntax-only'] !== undefined);
    expect(guards.map(({ files, ignores, rules }) => ({ files, ignores, rules }))).toEqual([
      { files: scriptFiles, ignores: testFiles, rules: { 'typescript-dev-toolkit/erasable-syntax-only': 'error' } }
    ]);
  });

  it('should let the context be edited and append the custom configurations last', () => {
    const editContext = vi.fn((context: EslintConfigContext) => {
      context.sourceFiles.push('lib/**/*.ts');
    });
    const customConfig: Linter.Config = { rules: { 'no-console': 'off' } };
    const customConfigs = vi.fn((context: EslintConfigContext): Linter.Config[] => {
      expect(context.sourceFiles).toContain('lib/**/*.ts');
      return [customConfig];
    });

    const configs = defineEslintConfigs({ customConfigs, editContext });

    expect(editContext).toHaveBeenCalledTimes(1);
    expect(customConfigs).toHaveBeenCalledTimes(1);
    expect(configs.at(-1)?.rules).toEqual(customConfig.rules);
  });

  it('should leave the Node version of the compatibility rules to the project\'s engines field', () => {
    const configs = defineEslintConfigs();
    expect(findRuleEntry(configs, 'n/no-unsupported-features/es-builtins')).toEqual(['error', {}]);
    expect(findRuleEntry(configs, 'n/no-unsupported-features/node-builtins')).toEqual(['error', { ignores: ['Blob', 'File'] }]);
  });

  it('should keep no-unsafe-class-instance-assignment for shipped code and turn it off for test files only', () => {
    const configs = defineEslintConfigs();
    expect(findRuleEntry(configs, '@typescript-eslint/no-unsafe-class-instance-assignment')).toBe('off');
    const ruleName = 'typescript-dev-toolkit/no-unsafe-class-instance-assignment';
    const testFilesKey = JSON.stringify(createDefaultEslintConfigContext().testFiles);
    const testFileConfigs = configs.filter((config) => JSON.stringify(config.files) === testFilesKey);
    const otherConfigs = configs.filter((config) => !testFileConfigs.includes(config));
    expect(findRuleEntry(testFileConfigs, ruleName)).toBe('off');
    expect(findRuleEntry(otherConfigs, ruleName)).toBe('error');
  });

  describe('unicorn/prefer-node-protocol', () => {
    const RULE_NAME = 'unicorn/prefer-node-protocol';

    /**
     * Fixes a snippet with the shared configuration's own entry of the rule, which comes from the plugin's recommended set.
     *
     * @param code - The code to fix.
     * @returns The fixed code.
     */
    function fixNodeImports(code: string): string {
      const configs = defineEslintConfigs();
      const plugins = ensureNonNullable(getRegisteredPlugins(configs).find((registeredPlugins) => 'unicorn' in registeredPlugins));
      const ruleEntry = ensureNonNullable(findRuleEntry(configs, RULE_NAME));
      return new Linter().verifyAndFix(code, { plugins, rules: { [RULE_NAME]: ruleEntry } }).output;
    }

    it('should be an error', () => {
      expect(findRuleEntry(defineEslintConfigs(), RULE_NAME)).toBe('error');
    });

    it.each([
      ['import fs from \'fs\';', 'import fs from \'node:fs\';'],
      ['export * from \'fs/promises\';', 'export * from \'node:fs/promises\';'],
      ['await import(\'path\');', 'await import(\'node:path\');'],
      ['const os = require(\'os\');', 'const os = require(\'node:os\');']
    ])('should fix %s', (code, fixedCode) => {
      expect(fixNodeImports(code)).toBe(fixedCode);
    });

    it.each([
      'import fs from \'node:fs\';',
      'import { App } from \'obsidian\';'
    ])('should keep %s', (code) => {
      expect(fixNodeImports(code)).toBe(code);
    });
  });

  describe('import-x/no-extraneous-dependencies', () => {
    const RULE_NAME = 'import-x/no-extraneous-dependencies';

    /**
     * Lints a file of this package, which is published, with the shared configuration's own entries of the rule.
     *
     * @param path - The file's path relative to the root of this package.
     * @param code - The code of the file.
     * @returns The messages of the rule.
     */
    function lintFile(path: string, code: string): string[] {
      const configs = defineEslintConfigs();
      const plugins = ensureNonNullable(getRegisteredPlugins(configs).find((registeredPlugins) => 'import-x' in registeredPlugins));
      const settings = ensureNonNullable(configs.find((config) => config.settings?.['import-x/resolver-next'] !== undefined)?.settings);
      const ruleConfigs = configs.flatMap(({ files = [], ignores = [], rules }): Linter.Config[] => {
        const ruleEntry = rules?.[RULE_NAME];
        return ruleEntry === undefined ? [] : [{ files, ignores, rules: { [RULE_NAME]: ruleEntry } }];
      });
      const messages = new Linter().verify(
        code,
        [{ files: ['**/*.ts', '**/*.tsx'], languageOptions: { parser }, plugins, settings }, ...ruleConfigs],
        { filename: resolve(path) }
      );
      return messages.map(({ message }) => message);
    }

    it.each(['src/probe.ts', 'src/probe.tsx', 'src/latest.ts'])('should report a dev dependency in the shipped source %s of a published package', (path) => {
      expect(lintFile(path, 'import dedent from \'dedent\';')).toEqual([
        '\'dedent\' should be listed in the project\'s dependencies, not devDependencies.'
      ]);
    });

    it.each([
      ['a dependency in the shipped source', 'src/probe.ts', 'import { Linter } from \'eslint\';'],
      ['a type of a dev dependency, which the build erases', 'src/probe.ts', 'import type dedent from \'dedent\';'],
      ['a dev dependency in a test', 'src/probe.test.ts', 'import dedent from \'dedent\';'],
      ['a dev dependency in a JSX test', 'src/probe.test.tsx', 'import dedent from \'dedent\';'],
      ['a dev dependency in a spec', 'src/nested/probe.spec.ts', 'import dedent from \'dedent\';'],
      ['a dev dependency in a nested test folder', 'src/nested/__tests__/probe.ts', 'import dedent from \'dedent\';'],
      ['a dev dependency in a nested mock folder', 'src/nested/__mocks__/probe.ts', 'import dedent from \'dedent\';'],
      ['a dev dependency in a nested folder of test helpers', 'src/nested/test-helpers/probe.ts', 'import dedent from \'dedent\';'],
      ['a dev dependency in a script', 'scripts/probe.ts', 'import dedent from \'dedent\';'],
      ['a dev dependency in a root configuration file', 'vitest.config.ts', 'import dedent from \'dedent\';']
    ])('should allow %s', (_name, path, code) => {
      expect(lintFile(path, code)).toEqual([]);
    });

    it('should allow dev dependencies everywhere in a project that ships a bundle', () => {
      const folder = mkdtempSync(join(tmpdir(), 'eslint-config-'));
      writeFileSync(join(folder, 'package.json'), '{ "devDependencies": { "dedent": "^1.0.0" }, "main": "main.js" }');
      const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(folder);
      try {
        expect(findRuleEntry(defineEslintConfigs(), RULE_NAME)).toBe('error');
      } finally {
        cwdSpy.mockRestore();
        rmSync(folder, { force: true, recursive: true });
      }
    });
  });

  describe('unicorn/prefer-https', () => {
    /**
     * Fixes a snippet with the shared configuration's own entry of the rule.
     *
     * @param code - The code to fix.
     * @returns The fixed code.
     */
    function fixHttpUrls(code: string): string {
      const ruleName = 'unicorn/prefer-https';
      const configs = defineEslintConfigs();
      const plugins = ensureNonNullable(getRegisteredPlugins(configs).find((registeredPlugins) => 'unicorn' in registeredPlugins));
      const ruleEntry = findRuleEntry(configs, ruleName) ?? 'error';
      const result = new Linter().verifyAndFix(code, { plugins, rules: { [ruleName]: ruleEntry } });
      expect(result.messages).toEqual([]);
      return result.output;
    }

    it.each([
      'http://ns.adobe.com/xap/1.0/',
      'http://purl.oclc.org/ooxml/officeDocument/relationships',
      'http://schemas.microsoft.com/win/2004/08/events/event',
      'http://schemas.openxmlformats.org',
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
      'http://schemas.xmlsoap.org/ws/2004/09/policy'
    ])('should keep the XML namespace %s', (namespace) => {
      const code = `const NAMESPACE = '${namespace}';`;
      expect(fixHttpUrls(code)).toBe(code);
    });

    it.each([
      'example.com/page',
      'ns.adobe.com.example.com/xap/1.0/',
      'purl.oclc.org/other',
      'www.openxmlformats.org/'
    ])('should still rewrite the ordinary link to %s', (address) => {
      expect(fixHttpUrls(`const LINK = 'http://${address}';`)).toBe(`const LINK = 'https://${address}';`);
    });
  });

  it('should pin the Node version of the compatibility rules when given one', () => {
    const configs = defineEslintConfigs({ minimumNodeVersion: '>=16.16.0' });
    expect(findRuleEntry(configs, 'n/no-unsupported-features/es-builtins')).toEqual(['error', { version: '>=16.16.0' }]);
    expect(findRuleEntry(configs, 'n/no-unsupported-features/node-builtins')).toEqual(['error', { ignores: ['Blob', 'File'], version: '>=16.16.0' }]);
  });
});

describe('getTypeScriptEslintConfigs', () => {
  it('should register the generic in-house plugin and pin the Node version it is given', () => {
    const configs = getTypeScriptEslintConfigs({
      context: createDefaultEslintConfigContext(),
      minimumNodeVersion: '>=16.16.0'
    });

    const inHousePlugins = getRegisteredPlugins(configs).flatMap((plugins) => plugins[IN_HOUSE_ESLINT_PLUGIN_NAME] ?? []);
    expect(inHousePlugins).toEqual([inHouseEslintPlugin]);
    expect(findRuleEntry(configs, 'n/no-unsupported-features/es-builtins')).toEqual(['error', { version: '>=16.16.0' }]);
    expect(findRuleEntry(configs, 'n/no-unsupported-features/node-builtins')).toEqual(['error', { ignores: ['Blob', 'File'], version: '>=16.16.0' }]);
  });
});

describe('getEslintCoreConfigs', () => {
  it('should set ESLint core rules only', () => {
    const ruleNames = getEslintCoreConfigs(createDefaultEslintConfigContext()).flatMap((config) => Object.keys(config.rules ?? {}));
    expect(ruleNames).toContain('no-console');
    expect(ruleNames.every((ruleName) => !ruleName.includes('/'))).toBe(true);
  });
});
