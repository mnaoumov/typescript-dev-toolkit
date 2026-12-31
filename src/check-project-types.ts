/**
 * @file
 *
 * Type-checks a set of TypeScript files with `skipLibCheck` disabled, but reports only the
 * diagnostics whose source file we own. This lets the general build run with `skipLibCheck: true`
 * (so it does not fail on broken upstream `.d.ts` files we do not control, such as a given
 * version's `obsidian.d.ts`) while still fully validating the declarations we author.
 *
 * When upstream types are fixed, the `Ignored N diagnostic(s)` count drops to `0`, signalling the
 * workaround is no longer doing anything.
 *
 * The check runs on the API of TypeScript 7 (`@typescript/native`), not on its `tsc` command: the command stops at the
 * first kind of diagnostic it finds, so a syntax error in a dependency would hide every type error of the project.
 * {@link parseTsConfig} stays on the `typescript` package, because the modules that build their own programs take its
 * options.
 */

import type {
  CompilerOptions,
  FormatDiagnosticsHost,
  ParseConfigFileHost
} from 'typescript';

import {
  API,
  formatDiagnosticsWithColorAndContext
} from '@typescript/native/sync';
import {
  dirname,
  resolve
} from 'node:path';
import process from 'node:process';
import {
  formatDiagnostic,
  formatDiagnostics,
  getParsedCommandLineOfConfigFile,
  sys
} from 'typescript';

/**
 * Parameters for {@link checkProjectTypes}.
 */
export interface CheckProjectTypesParams {
  /**
   * When `true`, the ignored diagnostics (those dropped by {@link CheckProjectTypesParams.shouldKeepFile})
   * are printed in full after the ignored count, so they can be inspected. When omitted or `false`, only
   * the count is printed.
   *
   * @default `false`
   */
  readonly isVerbose?: boolean;

  /**
   * Decides whether a diagnostic's source file is one we care about.
   *
   * @param fileName - The diagnostic's source file, already passed through {@link toCanonical}.
   * @returns `true` to report the diagnostic, `false` to ignore it.
   */
  readonly shouldKeepFile: (fileName: string) => boolean;

  /**
   * Path to the config file whose files are type-checked. Its `skipLibCheck` is always overridden with `false`,
   * and nothing is emitted.
   */
  readonly tsConfigPath: string;
}

/**
 * The resolved result of {@link parseTsConfig}.
 */
export interface ParsedTsConfig {
  /**
  The resolved list of files the config includes (absolute paths).
   */
  readonly fileNames: readonly string[];

  /**
  The resolved compiler options (with `extends` applied).
   */
  readonly options: CompilerOptions;
}

const FORMAT_HOST: FormatDiagnosticsHost = {
  getCanonicalFileName: (fileName) => fileName,
  getCurrentDirectory: () => sys.getCurrentDirectory(),
  getNewLine: () => sys.newLine
};

/**
 * Type-checks the files of a config with `skipLibCheck: false`, but reports only the diagnostics whose
 * source file passes `shouldKeepFile`. Diagnostics from files we do not control (e.g. broken
 * third-party `.d.ts` pulled in transitively) are dropped, while still being counted for
 * visibility. When `isVerbose` is set, the dropped diagnostics are also printed in full. A diagnostic that
 * belongs to no file is always reported.
 *
 * @param params - The config to check and the keep predicate.
 * @returns `true` when no diagnostic is reported, `false` otherwise.
 */
export function checkProjectTypes(params: CheckProjectTypesParams): boolean {
  const tsConfigPath = resolve(params.tsConfigPath);
  using api = new API({ cwd: dirname(tsConfigPath) });
  const { errors, fileNames, options } = api.parseConfigFile(tsConfigPath);
  const { operation } = api.createSnapshot({ createPrograms: [{ compilerOptions: { ...options, skipLibCheck: false }, rootFiles: fileNames }] });
  const [program] = operation.createdPrograms;

  const diagnostics = [
    ...errors,
    ...program.getProgramDiagnostics(),
    ...program.getSyntacticDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getSemanticDiagnostics(),
    ...(options.declaration || options.composite ? program.getDeclarationDiagnostics() : [])
  ];
  const keptDiagnostics = diagnostics.filter(({ fileName }) => fileName === undefined || params.shouldKeepFile(toCanonical(fileName)));
  const ignoredCount = diagnostics.length - keptDiagnostics.length;

  if (keptDiagnostics.length > 0) {
    process.stdout.write(formatDiagnosticsWithColorAndContext(keptDiagnostics, api));
  }

  process.stdout.write(`Ignored ${String(ignoredCount)} diagnostic(s) outside the validated set.\n`);

  if (params.isVerbose && ignoredCount > 0) {
    const ignoredDiagnostics = diagnostics.filter((diagnostic) => !keptDiagnostics.includes(diagnostic));
    process.stdout.write(formatDiagnosticsWithColorAndContext(ignoredDiagnostics, api));
  }

  return keptDiagnostics.length === 0;
}

/**
 * Parses a `tsconfig.json` (resolving `extends`, `include`, `exclude`) into the resolved file list
 * and compiler options.
 *
 * @param tsConfigPath - Absolute path to the config file.
 * @returns The resolved file names and options.
 * @throws If the config cannot be parsed or contains errors.
 */
export function parseTsConfig(tsConfigPath: string): ParsedTsConfig {
  const host: ParseConfigFileHost = {
    fileExists: (path) => sys.fileExists(path),
    getCurrentDirectory: () => sys.getCurrentDirectory(),
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(formatDiagnostic(diagnostic, FORMAT_HOST));
    },
    readDirectory: (rootDirectory, extensions, excludes, includes, depth) => sys.readDirectory(rootDirectory, extensions, excludes, includes, depth),
    readFile: (path) => sys.readFile(path),
    useCaseSensitiveFileNames: sys.useCaseSensitiveFileNames
  };

  const parsed = getParsedCommandLineOfConfigFile(tsConfigPath, undefined, host);

  if (!parsed) {
    throw new Error(`Failed to parse TypeScript config: ${tsConfigPath}`);
  }

  if (parsed.errors.length > 0) {
    throw new Error(`Errors while parsing TypeScript config ${tsConfigPath}:\n${formatDiagnostics(parsed.errors, FORMAT_HOST)}`);
  }

  return {
    fileNames: parsed.fileNames,
    options: parsed.options
  };
}

/**
 * Normalizes a file path for comparison: forward slashes everywhere, lower-cased on a
 * case-insensitive file system.
 *
 * @param fileName - The path to normalize.
 * @returns The canonical path.
 */
export function toCanonical(fileName: string): string {
  const normalized = fileName.replaceAll('\\', '/');
  return sys.useCaseSensitiveFileNames ? normalized : normalized.toLowerCase();
}
