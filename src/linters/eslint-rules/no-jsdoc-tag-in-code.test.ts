import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  JSDOC_TAG_IN_CODE_MESSAGE_ID,
  noJsdocTagInCode
} from './no-jsdoc-tag-in-code.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const messageId = JSDOC_TAG_IN_CODE_MESSAGE_ID;
const ruleTester = new RuleTester();

ruleTester.run('no-jsdoc-tag-in-code', toRuleTesterModule(noJsdocTagInCode), {
  invalid: [
    {
      code: `
/**
 * Appends the credits: \`- keep the height ([#18](<url>), thanks @login)\`. A reference is replaced.
 *
 * @param line - The line.
 */
export function append(line: string): void {}
`,
      errors: [{ column: 66, data: { tag: '@login' }, endColumn: 72, line: 3, messageId }],
      name: 'the sample link that went live'
    },
    {
      code: '/** Run `npm install @scope/name` first, then `npx a @b`. */\nexport const value = 1;',
      errors: [
        { data: { tag: '@scope' }, messageId },
        { data: { tag: '@b' }, messageId }
      ],
      name: 'each cut code span is reported'
    },
    {
      code: '/** Run ``a ` @b @c`` first. */\nexport const value = 1;',
      errors: [{ data: { tag: '@b' }, messageId }],
      name: 'one report per code span, whatever its delimiter'
    },
    {
      code: '/**\n * Sample `a\n * b @c` here.\n */\nexport const value = 1;',
      errors: [{ line: 3, messageId }],
      name: 'a code span that wraps'
    },
    {
      code: '/**\r\n * Sample.\r\n *\r\n * ```ts\r\n * @Decorator() class A {}\r\n * ```\r\n */\r\nexport const value = 1;',
      errors: [{ data: { tag: '@Decorator' }, line: 5, messageId }],
      name: 'a fenced block, with CRLF line endings'
    },
    {
      code: '/**\n * Sample.\n *\n * @example\n * ~~~sh\n * npm install @scope/name\n * ~~~\n */\nexport const value = 1;',
      errors: [{ data: { tag: '@scope' }, messageId }],
      name: 'a fenced block in an example'
    },
    {
      code: 'export const value = {\n  /** Sample `a @b`. */\n  member: 1\n};',
      errors: [{ column: 17, line: 2, messageId }],
      name: 'a comment on a nested member'
    }
  ],
  valid: [
    {
      code: '/** Appends `(@login)`, `@login` and `[@login](<url>)`. */\nexport const value = 1;',
      name: 'an at-sign with no space before it'
    },
    {
      code: '/**\n * Sample.\n *\n * @param line - Appends `thanks @login` to it.\n * @returns The `thanks @login` line.\n */\nexport function append(line: string): string { return line; }',
      name: 'a code span in the text of a tag, which the parser keeps'
    },
    {
      code: '/**\n * A stray ` backtick.\n * @param line - The `line`.\n */\nexport function append(line: string): void {}',
      name: 'a real tag below a stray backtick'
    },
    {
      code: '/**\n * A stray ` backtick.\n *\n * And thanks @login for the `line`.\n */\nexport const value = 1;',
      name: 'a code span does not cross a blank line'
    },
    {
      code: '/** An escaped \\` backtick, thanks @login for the \\` one. */\nexport const value = 1;',
      name: 'escaped backticks open no code span'
    },
    {
      code: '/**\n * Sample.\n *\n * ```ts\n * append(line);\n * ```\n *\n * @param line - The line.\n */\nexport function append(line: string): void {}',
      name: 'a tag after a fenced block'
    },
    {
      code: '/* Sample `a @b`. */\n// Sample `a @b`.\n/** No code, thanks @login. */\nexport const value = 1;',
      name: 'comments that are not JSDoc, or hold no code'
    }
  ]
});
