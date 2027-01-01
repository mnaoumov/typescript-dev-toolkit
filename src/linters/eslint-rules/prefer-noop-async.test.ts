import { RuleTester } from '@typescript-eslint/rule-tester';
import { Linter } from 'eslint';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  join,
  parse
} from 'node:path';
import {
  afterAll,
  describe,
  expect,
  it
} from 'vitest';

import {
  MESSAGE_ID,
  preferNoopAsync
} from './prefer-noop-async.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

const NOOP_ASYNC_IMPORT = 'import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\n';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'prefer-noop-async-'));
const dependentFolder = join(fixtureRoot, 'dependent');
const independentFolder = join(fixtureRoot, 'independent');
const malformedFolder = join(fixtureRoot, 'malformed');
const nullFolder = join(fixtureRoot, 'null');
const stringFieldFolder = join(fixtureRoot, 'string-field');
const publishedFolder = join(fixtureRoot, 'published');
const publishedWithExportsFolder = join(fixtureRoot, 'published-with-exports');
const publishedRuntimeFolder = join(fixtureRoot, 'published-runtime');
const privateFolder = join(fixtureRoot, 'private');
const bundledFolder = join(fixtureRoot, 'bundled');
for (
  const folder of [
    dependentFolder,
    independentFolder,
    malformedFolder,
    nullFolder,
    stringFieldFolder,
    publishedFolder,
    publishedWithExportsFolder,
    publishedRuntimeFolder,
    privateFolder,
    bundledFolder
  ]
) {
  mkdirSync(folder, { recursive: true });
}
writeFileSync(join(dependentFolder, 'package.json'), '{ "devDependencies": { "@mnaoumov/typescript-lib": "^4.0.0" } }');
writeFileSync(join(independentFolder, 'package.json'), '{ "dependencies": { "@mnaoumov/typescript-dev-toolkit": "^15.0.0" } }');
writeFileSync(join(malformedFolder, 'package.json'), '{ not json');
writeFileSync(join(nullFolder, 'package.json'), 'null');
writeFileSync(join(stringFieldFolder, 'package.json'), '{ "dependencies": "@mnaoumov/typescript-lib" }');
writeFileSync(join(publishedFolder, 'package.json'), '{ "devDependencies": { "@mnaoumov/typescript-lib": "^1.0.0" }, "files": ["dist/"] }');
writeFileSync(join(publishedWithExportsFolder, 'package.json'), '{ "devDependencies": { "@mnaoumov/typescript-lib": "^1.0.0" }, "exports": "./dist/index.mjs" }');
writeFileSync(join(publishedRuntimeFolder, 'package.json'), '{ "files": ["dist/"], "peerDependencies": { "@mnaoumov/typescript-lib": "^1.0.0" } }');
writeFileSync(join(privateFolder, 'package.json'), '{ "devDependencies": { "@mnaoumov/typescript-lib": "^1.0.0" }, "files": ["dist/"], "private": true }');
writeFileSync(join(bundledFolder, 'package.json'), '{ "devDependencies": { "@mnaoumov/typescript-lib": "^1.0.0" }, "main": "main.js" }');

afterAll(() => {
  rmSync(fixtureRoot, { force: true, recursive: true });
});

ruleTester.run('prefer-noop-async', toRuleTesterModule(preferNoopAsync), {
  invalid: [
    ...([
      [publishedRuntimeFolder, ['src', 'file.ts'], 'shipped source of a published package with a peer dependency'],
      [publishedFolder, ['src', 'file.test.ts'], 'a test of a published package with a dev dependency'],
      [publishedFolder, ['src', 'test-helpers', 'file.ts'], 'a test helper of a published package with a dev dependency'],
      [publishedFolder, ['scripts', 'file.ts'], 'a script of a published package with a dev dependency'],
      [publishedFolder, ['vitest.config.ts'], 'a root config file of a published package with a dev dependency'],
      [privateFolder, ['src', 'file.ts'], 'the source of a private package with a dev dependency'],
      [bundledFolder, ['src', 'file.ts'], 'the source of a package that only ships a bundle, with a dev dependency']
    ] as const).map(([folder, path, name]) => ({
      code: 'await Promise.resolve();',
      errors: [{ messageId: MESSAGE_ID }],
      filename: join(folder, ...path),
      name,
      output: `${NOOP_ASYNC_IMPORT}await noopAsync();`
    })),
    ...([
      [
        '\'use client\'; await Promise.resolve();',
        '\'use client\'; import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nawait noopAsync();'
      ],
      [
        'import { noopAsync } from \'@mnaoumov/typescript-lib/function\'; await Promise.resolve();',
        'import { noopAsync } from \'@mnaoumov/typescript-lib/function\'; await noopAsync();'
      ],
      [
        'import { noopAsync as pause } from \'@mnaoumov/typescript-lib/function\'; await Promise.resolve();',
        'import { noopAsync as pause } from \'@mnaoumov/typescript-lib/function\'; await pause();'
      ],
      [
        'const noopAsync = 42; const noopAsync1 = 1; await Promise.resolve();',
        'import { noopAsync as noopAsync2 } from \'@mnaoumov/typescript-lib/function\';\nconst noopAsync = 42; const noopAsync1 = 1; await noopAsync2();'
      ],
      [
        'import { noopAsync } from \'@mnaoumov/typescript-lib/function\'; function f(noopAsync) { return Promise.resolve(); }',
        'import { noopAsync as noopAsync1 } from \'@mnaoumov/typescript-lib/function\';\nimport { noopAsync } from \'@mnaoumov/typescript-lib/function\'; function f(noopAsync) { return noopAsync1(); }'
      ],
      [
        'import type { noopAsync } from \'@mnaoumov/typescript-lib/function\'; await Promise.resolve();',
        'import { noopAsync as noopAsync1 } from \'@mnaoumov/typescript-lib/function\';\nimport type { noopAsync } from \'@mnaoumov/typescript-lib/function\'; await noopAsync1();'
      ],
      [
        'import { type noopAsync } from \'@mnaoumov/typescript-lib/function\'; await Promise.resolve();',
        'import { noopAsync as noopAsync1 } from \'@mnaoumov/typescript-lib/function\';\nimport { type noopAsync } from \'@mnaoumov/typescript-lib/function\'; await noopAsync1();'
      ],
      [
        'import { noopAsync } from \'other\'; await Promise.resolve();',
        'import { noopAsync as noopAsync1 } from \'@mnaoumov/typescript-lib/function\';\nimport { noopAsync } from \'other\'; await noopAsync1();'
      ],
      [
        'import other from \'@mnaoumov/typescript-lib/function\'; await Promise.resolve();',
        'import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nimport other from \'@mnaoumov/typescript-lib/function\'; await noopAsync();'
      ],
      [
        'import { identity } from \'@mnaoumov/typescript-lib/function\'; await Promise.resolve();',
        'import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nimport { identity } from \'@mnaoumov/typescript-lib/function\'; await noopAsync();'
      ],
      [
        'import { \'noopAsync\' as pause } from \'@mnaoumov/typescript-lib/function\'; await Promise.resolve();',
        'import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nimport { \'noopAsync\' as pause } from \'@mnaoumov/typescript-lib/function\'; await noopAsync();'
      ],
      [
        'noopAsync(); await Promise.resolve();',
        'import { noopAsync as noopAsync1 } from \'@mnaoumov/typescript-lib/function\';\nnoopAsync(); await noopAsync1();'
      ],
      [
        '#!/usr/bin/env node\nawait Promise.resolve();',
        '#!/usr/bin/env node\nimport { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nawait noopAsync();'
      ]
    ] as const).map(([code, output]) => ({ code, errors: [{ messageId: MESSAGE_ID }], output })),
    {
      code: 'Promise.resolve();',
      errors: [{ messageId: MESSAGE_ID }],
      languageOptions: { parserOptions: { sourceType: 'script' } },
      name: 'script cannot safely receive an ESM import',
      output: null
    },
    {
      code: 'await Promise.resolve();',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'await Promise.resolve() should be noopAsync()',
      output: 'import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nawait noopAsync();'
    },
    {
      code: 'const p = Promise.resolve();',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'Promise.resolve() assigned to variable',
      output: 'import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nconst p = noopAsync();'
    },
    {
      code: 'interface Promise<T> { extra: T } await Promise.resolve();',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'a type-only Promise declaration leaves the global value',
      output: 'import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\ninterface Promise<T> { extra: T } await noopAsync();'
    },
    {
      code: 'await Promise.resolve();',
      errors: [{ messageId: MESSAGE_ID }],
      filename: join(dependentFolder, 'src', 'nested', 'file.ts'),
      name: 'the nearest package.json above the file declares @mnaoumov/typescript-lib',
      output: 'import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nawait noopAsync();'
    },
    {
      code: 'import { noopAsync } from \'@mnaoumov/typescript-lib/function\'; await Promise.resolve();',
      errors: [{ messageId: MESSAGE_ID }],
      filename: join(independentFolder, 'file.ts'),
      name: 'a visible import is reused even where package.json does not declare the package',
      output: 'import { noopAsync } from \'@mnaoumov/typescript-lib/function\'; await noopAsync();'
    },
    {
      code: 'return Promise.resolve();',
      errors: [{ messageId: MESSAGE_ID }],
      name: 'Promise.resolve() as return value',
      output: 'import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nreturn noopAsync();'
    },
    ...([
      [
        'async function f() { await Promise.resolve(); }',
        'async function f() { await noopAsync(); }',
        'a function outside any call'
      ],
      [
        '[async () => Promise.resolve()].evalInObsidian();',
        '[async () => noopAsync()].evalInObsidian();',
        'a function inside the callee of an ignored call'
      ],
      [
        'helpers[\'evalInObsidian\'](async () => Promise.resolve());',
        'helpers[\'evalInObsidian\'](async () => noopAsync());',
        'a computed member callee'
      ],
      [
        'factory()(async () => Promise.resolve());',
        'factory()(async () => noopAsync());',
        'a callee with no name'
      ],
      [
        'await evalInObsidian(Promise.resolve());',
        'await evalInObsidian(noopAsync());',
        'an argument outside any function runs in the calling process'
      ]
    ] as const).map(([code, output, name]) => ({
      code,
      errors: [{ messageId: MESSAGE_ID }],
      name,
      options: [{ ignoreInsideCallsTo: ['evalInObsidian'] }] as const,
      output: `${NOOP_ASYNC_IMPORT}${output}`
    }))
  ],
  valid: [
    ...([
      [publishedFolder, 'the shipped source of a published package with a dev dependency only'],
      [publishedWithExportsFolder, 'the shipped source of a package published through exports, with a dev dependency only']
    ] as const).map(([folder, name]) => ({
      code: 'await Promise.resolve();',
      filename: join(folder, 'src', 'nested', 'file.ts'),
      name
    })),
    {
      code: 'await noopAsync();',
      name: 'already using noopAsync()'
    },
    {
      code: 'Promise.resolve(42);',
      name: 'Promise.resolve with argument (not a no-op)'
    },
    {
      code: 'Promise.resolve("hello");',
      name: 'Promise.resolve with string argument'
    },
    {
      code: 'Promise.all([]);',
      name: 'Promise.all (not Promise.resolve, has arguments)'
    },
    {
      code: 'Promise.reject();',
      name: 'Promise.reject (not resolve)'
    },
    {
      code: 'MyPromise.resolve();',
      name: 'non-standard Promise.resolve (different identifier)'
    },
    {
      code: 'const Promise = { resolve() { return 42; } }; const value = Promise.resolve();',
      name: 'locally declared Promise'
    },
    {
      code: 'function f(Promise) { return Promise.resolve(); }',
      name: 'Promise parameter'
    },
    {
      code: 'import Promise from \'bluebird\'; await Promise.resolve();',
      name: 'imported Promise'
    },
    {
      code: 'const Promise = { resolve() { return 42; } }; function f() { return Promise.resolve(); }',
      name: 'Promise declared in an enclosing scope'
    },
    {
      code: 'await Promise.resolve();',
      filename: join(independentFolder, 'file.ts'),
      name: 'a project that does not depend on @mnaoumov/typescript-lib is not reported'
    },
    {
      code: 'await Promise.resolve();',
      filename: join(independentFolder, 'other.ts'),
      name: 'the cached answer for a folder is reused'
    },
    {
      code: 'await Promise.resolve();',
      filename: join(malformedFolder, 'file.ts'),
      name: 'a malformed package.json declares nothing'
    },
    {
      code: 'await Promise.resolve();',
      filename: join(nullFolder, 'file.ts'),
      name: 'a package.json that is not an object declares nothing'
    },
    {
      code: 'await Promise.resolve();',
      filename: join(stringFieldFolder, 'file.ts'),
      name: 'a dependency field that is not an object declares nothing'
    },
    {
      code: 'await Promise.resolve();',
      // A missing folder right under the file system root: the search finds no `package.json` and stops at the root.
      filename: join(parse(fixtureRoot).root, 'prefer-noop-async-missing', 'file.ts'),
      name: 'no package.json up to the root declares nothing'
    },
    ...[
      ['await evalInObsidian({ async callback() { await Promise.resolve(); } });', 'a method callback of an ignored call'],
      ['await evalInObsidian(async () => Promise.resolve());', 'an arrow callback of an ignored call'],
      ['await evalInObsidian({ fn: async function () { await Promise.resolve(); } });', 'a function expression callback'],
      ['await pollInObsidian(async () => { async function g() { await Promise.resolve(); } await g(); });', 'a function nested in a callback'],
      ['await obsidian.evalInObsidian(async () => Promise.resolve());', 'a member callee'],
      ['await evalInObsidian(async () => other(Promise.resolve()));', 'a call nested in a callback']
    ].map(([code = '', name = '']) => ({ code, name, options: [{ ignoreInsideCallsTo: ['evalInObsidian', 'pollInObsidian'] }] }))
  ]
});

it('fixes multiple calls with one import and leaves no unresolved bindings', () => {
  const linter = new Linter();
  const config = {
    languageOptions: { globals: { Promise: 'readonly' as const } },
    plugins: { toolkit: { rules: { 'prefer-noop-async': preferNoopAsync } } },
    rules: { 'no-undef': 'error' as const, 'toolkit/prefer-noop-async': 'error' as const }
  };
  const result = linter.verifyAndFix('await Promise.resolve(); await Promise.resolve();', config);
  expect(result.output).toBe('import { noopAsync } from \'@mnaoumov/typescript-lib/function\';\nawait noopAsync(); await noopAsync();');
  expect(result.messages).toEqual([]);
  expect(linter.verifyAndFix(result.output, config).fixed).toBe(false);
});

it('reports a global Promise that resolves to no variable', () => {
  const linter = new Linter();
  // ES5 declares no `Promise` global, so the reference stays unresolved.
  const messages = linter.verify('Promise.resolve();', {
    languageOptions: { ecmaVersion: 5, sourceType: 'script' },
    plugins: { toolkit: { rules: { 'prefer-noop-async': preferNoopAsync } } },
    rules: { 'toolkit/prefer-noop-async': 'error' }
  });
  expect(messages.map((message) => message.messageId)).toEqual([MESSAGE_ID]);
});
