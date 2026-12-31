/**
 * @file
 *
 * Finds out whether a program name leads to a Windows batch file.
 */

import { statSync } from 'node:fs';
import {
  extname,
  resolve
} from 'node:path';

/**
 * Parameters for {@link isBatchFile}.
 */
export interface IsBatchFileParams {
  /**
   * The folder the command runs in.
   */
  readonly cwd: string;

  /**
   * The environment the command runs with.
   */
  readonly env: NodeJS.ProcessEnv;

  /**
   * The program: a bare name such as `npm`, or a path, with or without its extension.
   */
  readonly program: string;
}

/**
 * The extensions of the files that `cmd.exe` runs as batch files.
 */
const BATCH_FILE_EXTENSIONS: ReadonlySet<string> = new Set(['.bat', '.cmd']);

/**
 * The extensions `cmd.exe` tries when `PATHEXT` is not set.
 */
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';

/**
 * Checks whether `cmd.exe` would run a program as a batch file.
 *
 * The program is looked up the way `cmd.exe` does it. A path is taken from the working folder. A bare name is looked for in the
 * working folder, unless `NoDefaultCurrentDirectoryInExePath` is set, and then in every `PATH` folder. In each folder, the name
 * itself counts only when it has an extension, which is how `node_modules/.bin/<tool>.cmd` wins over the shell script `<tool>` beside
 * it, and then come the `PATHEXT` extensions in their order.
 *
 * @param params - The program and the surroundings it is looked up in.
 * @returns Whether the program is a `.bat` or `.cmd` file. A program that is not found is not one.
 */
export function isBatchFile(params: IsBatchFileParams): boolean {
  const { cwd, env, program } = params;
  const pathExtensions = splitList(getEnvValue(env, 'PATHEXT') ?? DEFAULT_PATHEXT);
  const fileNames = [
    ...(extname(program) === '' ? [] : [program]),
    ...pathExtensions.map((extension) => program + extension)
  ];

  for (const folder of getSearchFolders(params)) {
    for (const fileName of fileNames) {
      const path = resolve(cwd, folder, fileName);
      if (isExistingFile(path)) {
        return BATCH_FILE_EXTENSIONS.has(extname(path).toLowerCase());
      }
    }
  }

  return false;
}

/**
 * Reads an environment variable by its case-insensitive name. When the names of several entries differ only by case, the first one
 * in the sorted order wins, as it does when Node passes the environment to a child on Windows.
 *
 * @param env - The environment.
 * @param name - The name of the variable.
 * @returns The value, or `null` when the variable is not set.
 */
function getEnvValue(env: NodeJS.ProcessEnv, name: string): null | string {
  const key = Object.keys(env).sort().find((candidate) => candidate.toUpperCase() === name.toUpperCase());
  return key === undefined ? null : env[key] ?? null;
}

/**
 * Lists the folders a program is looked for in, in the order of the search.
 *
 * @param params - The program and the surroundings it is looked up in.
 * @returns The folders, absolute or relative to the working folder.
 */
function getSearchFolders(params: IsBatchFileParams): string[] {
  const { cwd, env, program } = params;
  if (/[\\/:]/.test(program)) {
    return [cwd];
  }

  const isWorkingFolderSearched = getEnvValue(env, 'NoDefaultCurrentDirectoryInExePath') === null;
  return [
    ...(isWorkingFolderSearched ? [cwd] : []),
    ...splitList(getEnvValue(env, 'PATH') ?? '')
  ];
}

/**
 * Checks whether a path leads to a file. A junction to a folder does not, and `cmd.exe` passes over it.
 *
 * Not `existsSync`: it answers `false` for an app execution alias (`%LOCALAPPDATA%/Microsoft/WindowsApps/<name>.exe`), which
 * `cmd.exe` does run, so the search would go on to a batch file of the same name. Reading such an alias fails with `EACCES`.
 *
 * @param path - The path to check.
 * @returns Whether a file is there. A path that cannot be read for another reason, such as one on an unreachable share, has none.
 */
function isExistingFile(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() === false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EACCES';
  }
}

/**
 * Splits a `;`-separated list, such as the value of `PATH`, leaving out its quotes and its empty entries.
 *
 * @param list - The list to split.
 * @returns The entries.
 */
function splitList(list: string): string[] {
  return list.replaceAll('"', '').split(';').filter((entry) => entry !== '');
}
