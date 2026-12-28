/* eslint-disable typescript-dev-toolkit/no-judging-words -- The fixtures are the words themselves. */

import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  JUDGING_WORD_MESSAGE_ID,
  noJudgingWords
} from './no-judging-words.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({
  languageOptions: {
    parserOptions: {
      ecmaFeatures: { jsx: true }
    }
  },
  linterOptions: { reportUnusedDisableDirectives: false }
});

interface ExpectedError {
  readonly column: number;
  readonly line: number;
  readonly messageId: string;
}

function createErrors(...columns: readonly number[]): ExpectedError[] {
  return columns.map((column) => ({ column, line: 1, messageId: JUDGING_WORD_MESSAGE_ID }));
}

ruleTester.run('no-judging-words', toRuleTesterModule(noJudgingWords), {
  invalid: [
    // Declared names, each reported once.
    { code: 'const dummyPath = 1; use(dummyPath);', errors: createErrors(7) },
    { code: 'let isWhitelisted: boolean;', errors: createErrors(7) },
    { code: 'function sanityCheck(paranoid: boolean) {}', errors: createErrors(10, 22) },
    { code: 'class Dummy {}', errors: createErrors(7) },
    { code: 'class A { lazyValue = 1; dummy() {} }', errors: createErrors(11, 26) },
    { code: 'interface A { whitelist: string[]; crazy(): void }', errors: createErrors(15, 36) },
    { code: 'enum A { Slave }', errors: createErrors(10) },
    { code: 'enum A { "a slave" = 1 }', errors: createErrors(13) },
    { code: 'type Dummy = 1;', errors: createErrors(6) },
    { code: 'import { x as lazy } from "y";', errors: createErrors(15) },
    { code: 'const { x: lazy } = y;', errors: createErrors(12) },
    // Comments.
    { code: '// A sanity check of `x`.', errors: createErrors(6) },
    { code: '/** Read lazily. */', errors: createErrors(10) },
    { code: '/* eslint-enable no-undef -- A dummy value. */', errors: createErrors(32) },
    // Prose strings.
    { code: 'log("the whitelist is empty");', errors: createErrors(10) },
    // eslint-disable-next-line no-template-curly-in-string -- The code under test is a template literal with an expression.
    { code: 'log(`the whitelist of ${name} is a blacklist`);', errors: createErrors(10, 36) },
    // Options.
    {
      code: 'const dummy = 1; const foo = 2;',
      errors: createErrors(24),
      options: [{ terms: { foo: 'bar' } }]
    }
  ],
  valid: [
    // Names this file does not give.
    'React.lazy(load);',
    'import { lazy } from "react"; lazy(load);',
    'const { lazy } = zod;',
    'const { lazy = 1 } = zod;',
    'create({ whitelist: [] });',
    'create({ "the whitelist": [] });',
    'function f(x: LazyValue) {}',
    'import { "dummy" as x } from "y";',
    'class A extends B { override lazy() {} }',
    // Values, not texts.
    'image.loading = "lazy";',
    'const x = <img loading="lazy" />;',
    'const x = `lazy`;',
    'const x = 1; const y = /lazy/;',
    // Somebody else's words.
    '// The `--whitelist` flag of the tool.',
    '// They called it "dummy".',
    'log("the `whitelist` key is gone");',
    {
      code: '/* eslint-enable no-undef */',
      options: [{ terms: { undef: 'defined' } }]
    },
    '// A lazy quantifier.',
    'const master = 1;',
    {
      code: 'const lazyLine = 1; // A lazy line.',
      options: [{ ignore: ['lazy line'] }]
    }
  ]
});

/* eslint-enable typescript-dev-toolkit/no-judging-words -- The fixtures end here. */
