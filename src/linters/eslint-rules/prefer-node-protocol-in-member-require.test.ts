import type { TestCaseError } from '@typescript-eslint/rule-tester';

import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  BARE_BUILTIN_IN_MEMBER_REQUIRE_MESSAGE_ID,
  preferNodeProtocolInMemberRequire
} from './prefer-node-protocol-in-member-require.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

function errorsFor(moduleName: string): readonly TestCaseError<string>[] {
  return [{ data: { moduleName }, messageId: BARE_BUILTIN_IN_MEMBER_REQUIRE_MESSAGE_ID }];
}

ruleTester.run('prefer-node-protocol-in-member-require', toRuleTesterModule(preferNodeProtocolInMemberRequire), {
  invalid: [
    { code: 'window.require(\'fs\');', errors: errorsFor('fs'), output: 'window.require(\'node:fs\');' },
    { code: 'window.require("fs/promises");', errors: errorsFor('fs/promises'), output: 'window.require("node:fs/promises");' },
    { code: 'window.require(`path`);', errors: errorsFor('path'), output: 'window.require(`node:path`);' },
    { code: 'electron.remote.require(\'vm\') as Vm;', errors: errorsFor('vm'), output: 'electron.remote.require(\'node:vm\') as Vm;' },
    { code: 'this.remote.require(\'vm\');', errors: errorsFor('vm'), output: 'this.remote.require(\'node:vm\');' },
    { code: 'window.require?.(\'fs\');', errors: errorsFor('fs'), output: 'window.require?.(\'node:fs\');' },
    { code: 'window?.require(\'fs\');', errors: errorsFor('fs'), output: 'window?.require(\'node:fs\');' },
    { code: 'window.require!(\'fs\');', errors: errorsFor('fs'), output: 'window.require!(\'node:fs\');' },
    { code: 'window[\'require\'](\'fs\');', errors: errorsFor('fs'), output: 'window[\'require\'](\'node:fs\');' }
  ],
  valid: [
    'window.require(\'node:fs\');',
    'electron.remote.require(\'node:vm\');',
    'window.require(\'electron\');',
    'window.require(\'./fs\');',
    // eslint-disable-next-line no-template-curly-in-string -- The code under test is a template literal with an expression.
    'window.require(`${name}`);',
    'window.require(name);',
    'window.require(1);',
    'window.require();',
    'window[name](\'fs\');',
    'window.load(\'fs\');',
    'class Loader { #require = load; run(): void { this.#require(\'fs\'); } }',
    // A plain call belongs to `unicorn/prefer-node-protocol`.
    'require(\'fs\');',
    // The text of a bundle is data, and has to be able to name a module as the bundle does.
    'loadBundle(\'"use strict"; window.require("fs");\');',
    'const bundle = `window.require(\'fs\');`;'
  ]
});
