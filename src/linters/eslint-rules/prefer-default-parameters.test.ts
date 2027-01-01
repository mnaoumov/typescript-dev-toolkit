import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { RuleTester } from '@typescript-eslint/rule-tester';
import dedent from 'dedent';
import { Linter } from 'eslint';
import eslintPluginUnicorn from 'eslint-plugin-unicorn';
import { parser } from 'typescript-eslint';
import {
  afterAll,
  describe,
  expect,
  it
} from 'vitest';

import { TYPE_AWARE_PARSER_OPTIONS } from '../../test-helpers/type-aware-parser-options.ts';
import {
  preferDefaultParameters,
  SUGGESTION_MESSAGE_ID
} from './prefer-default-parameters.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const languageOptions = {
  parser,
  parserOptions: TYPE_AWARE_PARSER_OPTIONS
} satisfies Linter.LanguageOptions;

// The type leaves out the `null` that the parsed data holds.
const NULL_FALLBACK_CODE = dedent`
  interface Row { readonly commandLine: string; }
  function toCommandLine(row: Row): string { const { commandLine } = row; return commandLine ?? ''; }
`;

const NULL_FALLBACK_SUGGESTION = dedent`
  interface Row { readonly commandLine: string; }
  function toCommandLine(row: Row): string { const { commandLine = '' } = row; return commandLine; }
`;

new RuleTester({ languageOptions }).run('prefer-default-parameters', toRuleTesterModule(preferDefaultParameters), {
  invalid: [
    {
      code: NULL_FALLBACK_CODE,
      errors: [{
        messageId: 'preferDestructuringDefaultOverFallback',
        suggestions: [{ messageId: SUGGESTION_MESSAGE_ID, output: NULL_FALLBACK_SUGGESTION }]
      }],
      output: null
    }
  ],
  valid: [
    'interface Row { readonly commandLine?: string; } function toCommandLine(row: Row): string { const { commandLine = \'\' } = row; return commandLine; }',
    'interface Row { readonly commandLine: string; } function toCommandLine(row: Row): string { return row.commandLine ?? \'\'; }',
    // A declared null is not reported at all, so the type is where a null in the data belongs.
    'interface Row { readonly commandLine: string | null; } function toCommandLine(row: Row): string { const { commandLine } = row; return commandLine ?? \'\'; }'
  ]
});

new RuleTester().run('prefer-default-parameters without type information', toRuleTesterModule(preferDefaultParameters), {
  invalid: [{
    // Unicorn itself only suggests the edit here, and its suggestion is passed through.
    code: 'function toText(value) { return value ?? ""; }',
    errors: [{
      messageId: 'preferDefaultParameterOverFallback',
      suggestions: [{ messageId: 'moveDefaultToDeclaration', output: 'function toText(value = "") { return value; }' }]
    }],
    filename: 'file.js',
    output: null
  }],
  valid: [{ code: 'function toText(value = "") { return value; }', filename: 'file.js' }]
});

describe('prefer-default-parameters', () => {
  function fix(ruleName: string): Linter.FixReport {
    return new Linter().verifyAndFix(NULL_FALLBACK_CODE, {
      files: ['**/*.ts'],
      languageOptions,
      plugins: {
        toolkit: { rules: { 'prefer-default-parameters': preferDefaultParameters } },
        unicorn: eslintPluginUnicorn
      },
      rules: { [ruleName]: 'error' }
    }, { filename: 'default-parameters.ts' });
  }

  it('should report the fallback and leave the code alone under --fix', () => {
    const { fixed, messages, output } = fix('toolkit/prefer-default-parameters');
    expect(fixed).toBe(false);
    expect(output).toBe(NULL_FALLBACK_CODE);
    expect(messages).toHaveLength(1);
  });

  it('should still be needed: the unicorn rule drops the null fallback under --fix', () => {
    expect(fix('unicorn/prefer-default-parameters').output).toBe(NULL_FALLBACK_SUGGESTION);
  });

  it('should declare no fix', () => {
    expect(ensureNonNullable(preferDefaultParameters.meta).fixable).toBeUndefined();
  });
});
