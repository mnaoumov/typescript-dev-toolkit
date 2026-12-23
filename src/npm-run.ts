/**
 * @file
 *
 * NPM run utilities.
 */

import { getLibDebugger } from '@mnaoumov/typescript-lib/debug';

import type { ExecSimpleOptions } from './exec.ts';

import { readPackageJson } from './npm.ts';
import { getPackageManagerRunCommand } from './package-manager.ts';
import { execFromRoot } from './root.ts';

/**
 * The result of running an optional npm command.
 */
export const NpmRunOptionalResult = {
  /**
   * The command was skipped because it was not defined in the package.json scripts.
   */
  Skipped: 'skipped',

  /**
   * The command was found and run successfully.
   */
  Success: 'success'
} as const;

/**
 * Options for {@link npmRunOptional}: the same as {@link NpmRunOptions}.
 */
export type NpmRunOptionalOptions = NpmRunOptions;

/**
 * One of the values of the `NpmRunOptionalResult` object.
 */
export type NpmRunOptionalResult = (typeof NpmRunOptionalResult)[keyof typeof NpmRunOptionalResult];

/**
 * Options for {@link npmRun} and {@link npmRunOptional}.
 */
export interface NpmRunOptions {
  /**
   * Additional environment variables for the script, merged over the inherited environment.
   */
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Runs a command using npm checking if the command is overridden in the package.json.
 *
 * @param command - The command to run.
 * @param options - The {@link NpmRunOptions}.
 */
export async function npmRun(command: string, options?: NpmRunOptions): Promise<void> {
  const packageJson = await readPackageJson();
  const isKnownCommand = Object.keys(packageJson.scripts ?? {}).includes(command);
  if (isKnownCommand) {
    await execFromRoot([...getPackageManagerRunCommand(), command], toExecOptions(options));
  } else {
    throw new Error(`Command ${command} is not defined in the package.json`);
  }
}

/**
 * Runs a command using npm only if the command is defined in the package.json scripts.
 * If the command is not defined, it is silently skipped.
 *
 * @param command - The command to run.
 * @param options - The {@link NpmRunOptionalOptions}.
 * @returns A {@link Promise} that resolves to {@link NpmRunOptionalResult.Success} if the command was
 * found and run, or {@link NpmRunOptionalResult.Skipped} otherwise.
 */
export async function npmRunOptional(command: string, options?: NpmRunOptionalOptions): Promise<NpmRunOptionalResult> {
  const packageJson = await readPackageJson();
  const isKnownCommand = Object.keys(packageJson.scripts ?? {}).includes(command);
  if (isKnownCommand) {
    await execFromRoot([...getPackageManagerRunCommand(), command], toExecOptions(options));
    return NpmRunOptionalResult.Success;
  }
  getLibDebugger('npmRunOptional')(`Command ${command} is not defined in the package.json, skipping`);
  return NpmRunOptionalResult.Skipped;
}

function toExecOptions(options: NpmRunOptions | undefined): ExecSimpleOptions {
  return options?.env === undefined ? {} : { env: options.env };
}
