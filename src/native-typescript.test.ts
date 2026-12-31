import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import process from 'node:process';
import {
  describe,
  expect,
  it
} from 'vitest';

import { resolveNativeTscCommand } from './native-typescript.ts';

describe('resolveNativeTscCommand', () => {
  it('should run the compiler of @typescript/native with node, by its path', () => {
    const [command, compilerPath, ...rest] = resolveNativeTscCommand();

    expect(command).toBe('node');
    expect(compilerPath).toMatch(/\/node_modules\/@typescript\/native\/bin\/tsc$/);
    expect(existsSync(ensureNonNullable(compilerPath))).toBe(true);
    expect(rest).toEqual([]);
  });

  it('should be TypeScript 7', () => {
    const [, compilerPath] = resolveNativeTscCommand();

    expect(execFileSync(process.execPath, [ensureNonNullable(compilerPath), '--version'], { encoding: 'utf-8' })).toMatch(/^Version 7\./);
  });
});
