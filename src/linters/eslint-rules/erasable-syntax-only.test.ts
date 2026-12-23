import type { TestCaseError } from '@typescript-eslint/rule-tester';

import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  erasableSyntaxOnly,
  NON_ERASABLE_SYNTAX_MESSAGE_ID
} from './erasable-syntax-only.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

const ERRORS: readonly TestCaseError<string>[] = [{ messageId: NON_ERASABLE_SYNTAX_MESSAGE_ID }];

ruleTester.run('erasable-syntax-only', toRuleTesterModule(erasableSyntaxOnly), {
  invalid: [
    { code: 'enum Color { Red }', errors: ERRORS },
    { code: 'export enum Color { Red = \'red\' }', errors: ERRORS },
    { code: 'const enum Color { Red }', errors: ERRORS },
    { code: 'class Sample { constructor(private readonly name: string) {} }', errors: ERRORS },
    { code: 'class Sample { constructor(readonly name = \'a\') {} }', errors: ERRORS },
    { code: 'namespace Space { export const value = 1; }', errors: ERRORS },
    { code: 'export namespace Space { export function run(): void {} }', errors: ERRORS },
    { code: 'namespace Space { const value = 1; export { value }; }', errors: ERRORS },
    { code: 'namespace Outer { export namespace Inner { export const value = 1; } }', errors: ERRORS },
    { code: 'import fs = require(\'node:fs\');', errors: ERRORS },
    { code: 'const value = 1; export = value;', errors: ERRORS }
  ],
  valid: [
    'export const Color = { Red: \'red\' } as const; export type Color = (typeof Color)[keyof typeof Color];',
    'class Sample { private readonly name: string; constructor(name: string) { this.name = name; } }',
    'declare enum Color { Red }',
    'declare module \'package\';',
    'declare namespace Space { const value: number; enum Color { Red } }',
    'declare module \'package\' { export enum Color { Red } const value: number; export = value; }',
    'namespace Space { export interface Shape { readonly size: number; } export type Name = string; }',
    'namespace Space { type Name = string; export type { Name }; }',
    'namespace Outer { export namespace Inner { export type Name = string; } }',
    'namespace Space { export declare const value: number; }',
    'import type fs = require(\'node:fs\');',
    { code: 'export enum Color { Red }', filename: 'file.d.ts' }
  ]
});
