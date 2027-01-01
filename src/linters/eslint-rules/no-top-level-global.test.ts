import type { TestCaseError } from '@typescript-eslint/rule-tester';

import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
// `node:path` builds native file names, backslashes on Windows, which is what ESLint hands the rule.
import {
  join,
  parse
} from 'node:path';
import { parser } from 'typescript-eslint';
import {
  afterAll,
  describe,
  expect,
  it
} from 'vitest';

import { TYPE_AWARE_PARSER_OPTIONS } from '../../test-helpers/type-aware-parser-options.ts';
import {
  noTopLevelGlobal,
  toGlobalNamespaceName,
  TOP_LEVEL_GLOBAL_MESSAGE_ID,
  TOP_LEVEL_GLOBAL_NO_NAMESPACE_MESSAGE_ID
} from './no-top-level-global.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

const fixtureRoot = mkdtempSync(join(tmpdir(), 'no-top-level-global-'));
afterAll(() => {
  rmSync(fixtureRoot, { force: true, recursive: true });
});

const namedPackageFolder = join(fixtureRoot, 'named');
const namelessPackageFolder = join(namedPackageFolder, 'nameless');
const malformedPackageFolder = join(namedPackageFolder, 'malformed');
const symbolOnlyPackageFolder = join(fixtureRoot, 'symbol-only');
mkdirSync(namelessPackageFolder, { recursive: true });
mkdirSync(malformedPackageFolder, { recursive: true });
mkdirSync(symbolOnlyPackageFolder, { recursive: true });
mkdirSync(join(namedPackageFolder, 'empty'), { recursive: true });
writeFileSync(join(namedPackageFolder, 'package.json'), '{ "name": "@scope/fixture-package" }');
writeFileSync(join(namelessPackageFolder, 'package.json'), '{ "type": "module" }');
writeFileSync(join(malformedPackageFolder, 'package.json'), '{ not json');
writeFileSync(join(symbolOnlyPackageFolder, 'package.json'), '{ "name": "---" }');

const OPTIONS = [{ namespaces: ['__myLib'] }];

function errorsFor(globalObjectName: string, property: string): readonly TestCaseError<string>[] {
  return [{ data: { namespaces: '`__myLib`', object: globalObjectName, property }, messageId: TOP_LEVEL_GLOBAL_MESSAGE_ID }];
}

describe('toGlobalNamespaceName', () => {
  it('should drop the scope and camelCase the name', () => {
    expect(toGlobalNamespaceName('@mnaoumov/obsidian-lib')).toBe('__obsidianLib');
    expect(toGlobalNamespaceName('obsidian-integration-testing')).toBe('__obsidianIntegrationTesting');
    expect(toGlobalNamespaceName('Some.Package_name2')).toBe('__somePackageName2');
  });

  it('should return null for a name with no letter or digit', () => {
    expect(toGlobalNamespaceName('@scope/---')).toBeNull();
  });
});

ruleTester.run('no-top-level-global', toRuleTesterModule(noTopLevelGlobal), {
  invalid: [
    { code: 'window.__fixture = 1;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: 'globalThis.__fixture ??= {};', errors: errorsFor('globalThis', '__fixture'), options: OPTIONS },
    { code: 'self.counter += 1;', errors: errorsFor('self', 'counter'), options: OPTIONS },
    { code: 'window.counter++;', errors: errorsFor('window', 'counter'), options: OPTIONS },
    { code: 'delete window.__fixture;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: 'delete window?.__fixture;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: 'window[\'__fixture\'] = 1;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: 'window[`__fixture`] = 1;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: 'window[0] = 1;', errors: errorsFor('window', '0'), options: OPTIONS },
    { code: 'const KEY = \'__fixture\'; window[KEY] = 1;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: '(window as any).__fixture = 1;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: '(globalThis as unknown as Record<string, unknown>)[\'__fixture\'] = 1;', errors: errorsFor('globalThis', '__fixture'), options: OPTIONS },
    { code: 'window!.__fixture = 1;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: '(<any>window).__fixture = 1;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: '(window satisfies object as any).__fixture = 1;', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: 'Reflect.deleteProperty(window, \'__fixture\');', errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: 'Reflect.set(globalThis, \'__fixture\', 1);', errors: errorsFor('globalThis', '__fixture'), options: OPTIONS },
    { code: 'Reflect.defineProperty(self, \'__fixture\', { value: 1 });', errors: errorsFor('self', '__fixture'), options: OPTIONS },
    { code: 'Object.defineProperty(window, \'location\', { value: fakeLocation });', errors: errorsFor('window', 'location'), options: OPTIONS },
    {
      code: 'Object.assign(window, { __a: 1 }, { ...rest, \'__b\': 2, [`__c`]: 3, [dynamic]: 4 });',
      errors: [...errorsFor('window', '__a'), ...errorsFor('window', '__b'), ...errorsFor('window', '__c')],
      options: OPTIONS
    },
    { code: 'Object.defineProperties(globalThis, { __a: { value: 1 } });', errors: errorsFor('globalThis', '__a'), options: OPTIONS },
    {
      code: 'window.__fixture = 1;',
      errors: [{ data: { namespaces: '`__fixturePackage`', object: 'window', property: '__fixture' }, messageId: TOP_LEVEL_GLOBAL_MESSAGE_ID }],
      filename: join(namedPackageFolder, 'file.ts')
    },
    {
      code: 'window.__fixture = 1;',
      errors: [{ data: { object: 'window', property: '__fixture' }, messageId: TOP_LEVEL_GLOBAL_NO_NAMESPACE_MESSAGE_ID }],
      filename: join(symbolOnlyPackageFolder, 'file.ts')
    },
    {
      // A missing folder right under the file system root: the search finds no `package.json` and stops at the root.
      code: 'window.__fixture = 1;',
      errors: [{ data: { object: 'window', property: '__fixture' }, messageId: TOP_LEVEL_GLOBAL_NO_NAMESPACE_MESSAGE_ID }],
      filename: join(parse(fixtureRoot).root, 'no-top-level-global-missing', 'file.ts')
    },
    {
      code: 'window.__myLib = {};',
      errors: [{ data: { object: 'window', property: '__myLib' }, messageId: TOP_LEVEL_GLOBAL_NO_NAMESPACE_MESSAGE_ID }],
      options: [{ namespaces: [] }]
    }
  ],
  valid: [
    { code: 'window.__myLib ??= {};', options: OPTIONS },
    { code: 'window.__myLib.registry = new Map();', options: OPTIONS },
    { code: 'delete globalThis.__myLib;', options: OPTIONS },
    { code: 'globalThis[\'__myLib\'] = {};', options: OPTIONS },
    { code: 'Reflect.deleteProperty(window, \'__myLib\');', options: OPTIONS },
    { code: 'Object.assign(window.__myLib, { registry });', options: OPTIONS },
    { code: 'Object.assign(window, { __myLib: {} });', options: OPTIONS },
    { code: 'Object.assign(window, source);', options: OPTIONS },
    { code: 'const value = window.app; const process = globalThis.process;', options: OPTIONS },
    { code: 'window.__myLib.counter++;', options: OPTIONS },
    { code: 'window[key] = 1;', options: OPTIONS },
    // eslint-disable-next-line no-template-curly-in-string -- The code under test is a template literal with an expression.
    { code: 'window[`__${name}`] = 1;', options: OPTIONS },
    { code: 'window[true] = 1;', options: OPTIONS },
    { code: 'let key = \'__fixture\'; window[key] = 1;', options: OPTIONS },
    { code: 'const KEY = other; window[KEY] = 1;', options: OPTIONS },
    { code: 'declare const KEY: string; window[KEY] = 1;', options: OPTIONS },
    { code: 'window[keys.name] = 1;', options: OPTIONS },
    { code: 'window.__fixturePackage = {};', filename: join(namedPackageFolder, 'empty', 'file.ts') },
    { code: 'function f(KEY) { window[KEY] = 1; }', options: OPTIONS },
    { code: 'const self = this; self.value = 1;', options: OPTIONS },
    { code: 'function f(window) { window.value = 1; }', options: OPTIONS },
    { code: 'const g = globalThis; g.__fixture = 1;', options: OPTIONS },
    { code: 'activeWindow.__fixture = 1;', options: OPTIONS },
    { code: 'value = 1;', options: OPTIONS },
    { code: 'delete record.key; typeof window.x; -window.x;', options: OPTIONS },
    { code: 'Reflect.set(target, \'__fixture\', 1);', options: OPTIONS },
    { code: 'Reflect.set(window);', options: OPTIONS },
    { code: 'Reflect.set(window, ...args);', options: OPTIONS },
    { code: 'Reflect.set(...args);', options: OPTIONS },
    { code: 'Reflect.get(window, \'__fixture\');', options: OPTIONS },
    { code: 'Object.keys(window);', options: OPTIONS },
    { code: 'Object.freeze(window, { __fixture: 1 });', options: OPTIONS },
    { code: 'Object[\'assign\'](window, { __fixture: 1 });', options: OPTIONS },
    { code: 'Other.assign(window, { __fixture: 1 });', options: OPTIONS },
    { code: 'const Object = custom; Object.assign(window, { __fixture: 1 });', options: OPTIONS },
    { code: 'run(window, { __fixture: 1 });', options: OPTIONS },
    { code: 'Object.defineProperties(window, other, { __fixture: { value: 1 } });', options: OPTIONS },
    { code: 'window.__fixturePackage = {};', filename: join(namedPackageFolder, 'file.ts') },
    { code: 'window.__fixturePackage = {};', filename: join(namelessPackageFolder, 'file.ts') },
    { code: 'window.__fixturePackage = {};', filename: join(malformedPackageFolder, 'file.ts') },
    { code: 'window.__fixturePackage = {};', filename: join(malformedPackageFolder, 'other.ts') }
  ]
});

const DOM_REFERENCE = '/// <reference lib="dom" />\n';
const NODE_REFERENCE = '/// <reference types="node" />\n';

// A dependency declaring global block-scoped variables, as `obsidian.d.ts` declares `activeWindow` and `activeDocument`.
const hostGlobalsFolder = join(fixtureRoot, 'node_modules', 'host-globals-fixture');
mkdirSync(hostGlobalsFolder, { recursive: true });
const hostGlobalsDeclarationPath = join(hostGlobalsFolder, 'index.d.ts');
writeFileSync(hostGlobalsDeclarationPath, 'export {};\ndeclare global {\n  let hostLetFixture: number;\n  const hostConstFixture: string;\n}\n');
const HOST_GLOBALS_REFERENCE = `/// <reference path="${hostGlobalsDeclarationPath.replaceAll('\\', '/')}" />\n`;

new RuleTester({
  languageOptions: {
    parser,
    parserOptions: TYPE_AWARE_PARSER_OPTIONS
  }
}).run('no-top-level-global with type information', toRuleTesterModule(noTopLevelGlobal), {
  invalid: [
    {
      // The project's own `declare global` adds the property, so writing it defines a new global.
      code: 'export {};\ndeclare global { interface Window { __fooFixture: number } }\nwindow.__fooFixture = 1;',
      errors: errorsFor('window', '__fooFixture'),
      options: OPTIONS
    },
    {
      code: 'export {};\ndeclare global { var __fooFixture: number; }\nglobalThis.__fooFixture = 1;',
      errors: errorsFor('globalThis', '__fooFixture'),
      options: OPTIONS
    },
    {
      // A global `let` the project declares itself is still the project's own global.
      code: 'export {};\ndeclare global { let __fooFixture: number; }\nglobalThis.__fooFixture = 1;',
      errors: errorsFor('globalThis', '__fooFixture'),
      options: OPTIONS
    },
    { code: `${DOM_REFERENCE}window.__fixture = 1;`, errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: `${DOM_REFERENCE}(window as any).__fixture = 1;`, errors: errorsFor('window', '__fixture'), options: OPTIONS },
    { code: `${DOM_REFERENCE}window[0] = window;`, errors: errorsFor('window', '0'), options: OPTIONS },
    { code: `${DOM_REFERENCE}Object.assign(window, { open, __fixture: 1 });`, errors: errorsFor('window', '__fixture'), options: OPTIONS }
  ],
  valid: [
    // Host globals: `lib.dom.d.ts` and `@types/node` declare them, so a stub or a reset defines nothing new.
    { code: `${DOM_REFERENCE}window.open = () => null;`, options: OPTIONS },
    { code: `${DOM_REFERENCE}delete (window as any).AudioContext;`, options: OPTIONS },
    { code: `${DOM_REFERENCE}self.IntersectionObserver = class {} as any;`, options: OPTIONS },
    { code: `${DOM_REFERENCE}Object.defineProperty(window, 'location', { value: {} });`, options: OPTIONS },
    { code: `${DOM_REFERENCE}Object.assign(window, { open });`, options: OPTIONS },
    { code: `${NODE_REFERENCE}globalThis.process = {} as typeof process;`, options: OPTIONS },
    { code: `${NODE_REFERENCE}Reflect.deleteProperty(globalThis, 'structuredClone');`, options: OPTIONS },
    { code: 'globalThis.parseInt = Number.parseInt;', options: OPTIONS },
    // A dependency's global `let` / `const` is never a property of `typeof globalThis`, yet the host owns it.
    { code: `${HOST_GLOBALS_REFERENCE}Object.assign(globalThis, { hostConstFixture: '', hostLetFixture: 1 });`, options: OPTIONS },
    { code: `${HOST_GLOBALS_REFERENCE}${DOM_REFERENCE}(window as any).hostLetFixture = 1;`, options: OPTIONS }
  ]
});
