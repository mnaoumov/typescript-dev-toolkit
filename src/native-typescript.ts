/**
 * @file
 *
 * Resolves the native TypeScript compiler (TypeScript 7), which this package installs under the name
 * `@typescript/native` beside the `typescript` package (TypeScript 6).
 *
 * Type checking and declaration output run on the native compiler, which is several times faster. ESLint,
 * TypeDoc and every module here that reads the compiler API stay on TypeScript 6, whose API TypeScript 7 replaced.
 */

import { toPosixPath } from '@mnaoumov/typescript-lib/path';
import { createRequire } from 'node:module';
import {
  dirname,
  join
} from 'node:path';

/**
 * Builds the command parts that run the native TypeScript compiler.
 *
 * The compiler is resolved by path from this package's own dependencies, never through the `tsc` shim in
 * `node_modules/.bin`: `typescript` and `@typescript/native` both declare a `tsc` command, so which of the two
 * that shim runs depends on the package manager.
 *
 * @returns The command parts, e.g. `['node', '/project/node_modules/@typescript/native/bin/tsc']`.
 */
export function resolveNativeTscCommand(): string[] {
  const packageJsonPath = createRequire(import.meta.url).resolve('@typescript/native/package.json');
  return ['node', toPosixPath(join(dirname(packageJsonPath), 'bin', 'tsc'))];
}
