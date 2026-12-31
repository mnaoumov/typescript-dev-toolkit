/**
 * @file
 *
 * Contains utility classes and functions for managing task results, including
 * success, exit codes, and chaining multiple tasks.
 */

import type { MaybeReturn } from '@mnaoumov/typescript-lib/type';
import type { Promisable } from 'type-fest';

import { enableLibraryDebuggers } from '@mnaoumov/typescript-lib/debug';
import { printError } from '@mnaoumov/typescript-lib/error';
import { noop } from '@mnaoumov/typescript-lib/function';
import { replaceAll } from '@mnaoumov/typescript-lib/string';
import process from 'node:process';

import { exitIfScriptDisabled } from './env-toggle.ts';

/**
 * Abstract class representing the result of a task. Includes methods for handling success,
 * exit codes, and chaining tasks.
 */
export abstract class CliTaskResult {
  /**
   * Chains multiple tasks together, executing them sequentially until one fails.
   *
   * @param tasks - An array of task functions that return a {@link CliTaskResult} or `void`.
   * @returns A {@link Promise} that resolves with the first failed {@link CliTaskResult} or a success result.
   */
  public static async chain(tasks: (() => Promisable<MaybeReturn<CliTaskResult>>)[]): Promise<CliTaskResult> {
    for (const task of tasks) {
      const result = await wrapResult(task);
      if (!result.isSuccessful()) {
        return result;
      }
    }

    return this.Success();
  }

  /**
   * Creates a {@link CliTaskResult} that does not exit the process.
   *
   * @returns A {@link CliTaskResult} that does not exit the process.
   */
  public static DoNotExit(): CliTaskResult {
    return new DoNotExitTaskResult();
  }

  /**
   * A failure result of a CLI task.
   *
   * @returns The failure result.
   */
  public static Failure(): CliTaskResult {
    return this.Success(false);
  }

  /**
   * Creates a {@link CliTaskResult} based on an exit code.
   *
   * @param exitCode - The exit code to represent.
   * @returns A {@link CliTaskResult} representing the exit code.
   */
  public static FromExitCode(exitCode: number): CliTaskResult {
    return new ExitCodeTaskResult(exitCode);
  }

  /**
   * Creates a CliTaskResult representing a successful task result.
   *
   * @param isSuccess - A boolean indicating whether the task was successful. Default is `true`.
   * @returns A CliTaskResult object representing a successful task result.
   */
  public static Success(isSuccess = true): CliTaskResult {
    return new SuccessTaskResult(isSuccess);
  }

  /**
   * Exits the process based on the task result.
   */
  public abstract exit(): void;

  /**
   * Throws an error if the task was not successful.
   */
  public throwOnFailure(): void {
    if (!this.isSuccessful()) {
      throw new Error('Task failed');
    }
  }

  /**
   * Determines if the task was successful.
   *
   * @returns `true` if the task was successful, otherwise `false`.
   */
  protected abstract isSuccessful(): boolean;
}

/**
 * A task result that does not exit the process.
 */
class DoNotExitTaskResult extends CliTaskResult {
  /**
   * Does not exit the process.
   */
  public override exit(): void {
    noop();
  }

  protected override isSuccessful(): boolean {
    return true;
  }
}

/**
 * A task result based on an exit code.
 */
class ExitCodeTaskResult extends CliTaskResult {
  private readonly exitCode: number;

  public constructor(exitCode: number) {
    super();
    this.exitCode = exitCode;
  }

  /**
   * Exits the process with the specified exit code.
   */
  public override exit(): void {
    process.exit(this.exitCode);
  }

  protected override isSuccessful(): boolean {
    return this.exitCode === 0;
  }
}

/**
 * A task result based on success or failure.
 */
class SuccessTaskResult extends CliTaskResult {
  private readonly _isSuccessful: boolean;

  public constructor(isSuccessful: boolean) {
    super();
    this._isSuccessful = isSuccessful;
  }

  /**
   * Exits the process based on the success of the task.
   */
  public override exit(): void {
    process.exit(this._isSuccessful ? 0 : 1);
  }

  protected override isSuccessful(): boolean {
    return this._isSuccessful;
  }
}

/**
 * Converts the arguments of a Windows batch file (`.bat` or `.cmd`, which every `node_modules/.bin` shim is) into a
 * single command-line string.
 *
 * A batch file that forwards its arguments through `%*` puts their bare text on a new line, which `cmd.exe` parses
 * a second time, after the escaping of {@link cmdEscapeCommandLine} is used up. There the `\"` inside an argument
 * toggles the quoted section, so an operator after it would run the rest of the argument as a command of its own.
 *
 * Therefore this differs from {@link toCommandLine} in two ways: an argument with a `cmd.exe` operator is quoted even
 * when it has no whitespace, and what the second parse reads outside its quoted sections is `^`-escaped for it. The
 * escaping covers one such parse: a batch file that forwards `%*` through another batch file, or with `call`, needs more.
 *
 * Apply {@link cmdEscapeCommandLine} on top, as with {@link toCommandLine}.
 *
 * @param $arguments - The array of arguments to convert, without the batch file itself.
 * @returns A string representing the arguments.
 */
export function toBatchFileArguments($arguments: string[]): string {
  return $arguments.map((argument) => batchFileQuote(argument)).join(' ');
}

/**
 * Converts an array of command-line arguments into a single command-line string
 * using the `CommandLineToArgvW` convention (the standard used by the
 * Microsoft C runtime and most Windows programs).
 *
 * Implements the ArgvQuote algorithm from
 * {@link https://learn.microsoft.com/archive/blogs/twistylittlepassagesallalike/everyone-quotes-command-line-arguments-the-wrong-way | Everyone quotes command line arguments the wrong way}:
 * backslashes before quotes and at the end of a quoted argument are doubled.
 *
 * This produces a shell-agnostic command line. Callers that route through
 * a specific shell (cmd.exe, PowerShell, sh) must apply shell-specific
 * escaping on top — see {@link cmdEscapeCommandLine}.
 *
 * @param $arguments - The array of command-line arguments to convert.
 * @returns A string representing the command-line invocation.
 */
export function toCommandLine($arguments: string[]): string {
  return $arguments.map((argument) => argvQuote(argument)).join(' ');
}

/**
 * Converts an array of command-line arguments into a single command-line string
 * quoted for a POSIX shell (`sh`, `bash`, `zsh`, ...).
 *
 * Each argument is wrapped in single quotes unless it consists solely of
 * characters that are safe unquoted, mirroring Python's `shlex.quote`. A literal
 * single quote inside an argument is emitted as the `'\''` idiom (close the
 * quoted span, add an escaped literal quote, reopen), so the shell reproduces the
 * argument verbatim — no variable expansion (`$`), command substitution
 * (`` ` ``), globbing (`*`, `?`, `[`), or word splitting.
 *
 * Use this on platforms where the command is executed through `sh -c`. On
 * Windows, use {@link toCommandLine} plus {@link cmdEscapeCommandLine} instead —
 * the two conventions are not interchangeable.
 *
 * @param $arguments - The array of command-line arguments to convert.
 * @returns A string representing the command-line invocation for a POSIX shell.
 */
export function toPosixCommandLine($arguments: string[]): string {
  return $arguments.map((argument) => posixQuote(argument)).join(' ');
}

/**
 * Matches an argument that is entirely composed of characters safe to pass to a
 * POSIX shell unquoted. Mirrors the safe set used by Python's `shlex.quote`.
 */
const POSIX_SAFE_ARG_RE = /^[\w@%+=:,./-]+$/;

/**
 * Matches a literal single quote, for replacing it with the `'\''` idiom.
 */
const SINGLE_QUOTE_RE = /'/g;

/**
 * The replacement for a literal single quote inside a single-quoted POSIX span:
 * close the span, add an escaped literal quote, reopen the span.
 */
const POSIX_ESCAPED_SINGLE_QUOTE = String.raw`'\''`;

/**
 * Matches the characters that `cmd.exe` acts on when it parses a line of a batch file outside a quoted section. `%` is
 * not one of them here: the text that `%*` expands to is not expanded again.
 */
const BATCH_FILE_OPERATOR_RE = /[()^<>&|]/;

/**
 * Matches every character that {@link BATCH_FILE_OPERATOR_RE} finds, for escaping them all.
 */
const BATCH_FILE_OPERATORS_RE = new RegExp(BATCH_FILE_OPERATOR_RE, 'g');

/**
 * Quotes a single argument so that `CommandLineToArgvW` will decode it
 * unchanged, leaving an argument that needs no quotes as it is.
 *
 * @param argument - The raw argument string.
 * @returns The quoted argument string.
 */
function argvQuote(argument: string): string {
  return argument.length > 0 && !/[\s\t\n\v"]/.test(argument) ? argument : argvQuoteAlways(argument);
}

/**
 * Quotes a single argument, whatever it holds, so that `CommandLineToArgvW` will decode it
 * unchanged. Implements the ArgvQuote algorithm from
 * {@link https://learn.microsoft.com/archive/blogs/twistylittlepassagesallalike/everyone-quotes-command-line-arguments-the-wrong-way | Everyone quotes command line arguments the wrong way}.
 *
 * @param argument - The raw argument string.
 * @returns The quoted argument string.
 */
function argvQuoteAlways(argument: string): string {
  const BACKSLASH_ESCAPE_FACTOR = 2;
  let result = '"';
  for (let index = 0; index < argument.length; index++) {
    let numberBackslashes = 0;
    while (index < argument.length && argument[index] === '\\') {
      index++;
      numberBackslashes++;
    }

    if (index === argument.length) {
      result += '\\'.repeat(numberBackslashes * BACKSLASH_ESCAPE_FACTOR);
      break;
    }

    const ch = argument.charAt(index);
    result += ch === '"' ? `${'\\'.repeat(numberBackslashes * BACKSLASH_ESCAPE_FACTOR + 1)}"` : '\\'.repeat(numberBackslashes) + ch;
  }

  result += '"';
  return result;
}

/**
 * Quotes a single argument of a batch file. See {@link toBatchFileArguments}.
 *
 * @param argument - The raw argument string.
 * @returns The quoted argument string.
 */
function batchFileQuote(argument: string): string {
  const quoted = BATCH_FILE_OPERATOR_RE.test(argument) ? argvQuoteAlways(argument) : argvQuote(argument);
  // Every quote toggles the quoted section of `cmd.exe`, `\"` included, so the parts at even indexes are outside one.
  const PARTS_PER_QUOTED_SECTION = 2;
  const parts = quoted.split('"').map((part, index) => index % PARTS_PER_QUOTED_SECTION === 0 ? part.replaceAll(BATCH_FILE_OPERATORS_RE, '^$&') : part);
  // An unpaired closing quote would open a section that swallows the arguments after it. It ends the text, so nothing follows it.
  return parts.length % PARTS_PER_QUOTED_SECTION === 1 ? parts.join('"') : `${parts.slice(0, -1).join('"')}^"`;
}

/**
 * Quotes a single argument for a POSIX shell so it is passed through verbatim.
 * An empty argument becomes `''`; an argument of only safe characters is
 * returned unchanged; anything else is single-quoted.
 *
 * @param argument - The raw argument string.
 * @returns The quoted argument string.
 */
function posixQuote(argument: string): string {
  return POSIX_SAFE_ARG_RE.test(argument) ? argument : `'${replaceAll({ $string: argument, replacer: POSIX_ESCAPED_SINGLE_QUOTE, searchValue: SINGLE_QUOTE_RE })}'`;
}

/**
 * Matches `cmd.exe` metacharacters that must be `^`-escaped.
 */
const CMD_META_RE = /[()%!^"<>&|]/g;

/**
 * Matches the quoted program that a command line starts with. A quote after leading whitespace is an argument:
 * callers cost a single argument as ` "<argument>"`.
 */
const QUOTED_PROGRAM_RE = /^"[^"]*"/;

/**
 * Escapes `cmd.exe` metacharacters with `^` so that `cmd.exe` passes them
 * through literally. This is necessary because `cmd.exe`'s `"` handling
 * differs from `CommandLineToArgvW` and cannot be relied upon.
 *
 * A quoted program at the start of the line keeps its quotes unescaped, because `cmd.exe` ends an unquoted
 * program name at the first space, and `^"` opens no quoted section. Inside real quotes every special character is
 * literal except `%`, which `^` escapes only outside them, so the quotes are closed around each `%`.
 *
 * Apply this to a command line string that will be executed via `cmd.exe`
 * (e.g., `spawn(cmd, [], { shell: true })` on Windows).
 *
 * @param commandLine - The already-quoted command line string.
 * @returns The string with all cmd metacharacters escaped.
 */
// eslint-disable-next-line unicorn/name-replacements -- `cmd` names Windows `cmd.exe`, not an abbreviation of `command`.
export function cmdEscapeCommandLine(commandLine: string): string {
  const quotedProgram = QUOTED_PROGRAM_RE.exec(commandLine)?.[0] ?? '';
  const escapedProgram = replaceAll({
    $string: quotedProgram,
    replacer: '"^%"',
    searchValue: '%'
  });
  const escapedRest = replaceAll({
    $string: commandLine.slice(quotedProgram.length),
    replacer: '^$&',
    searchValue: CMD_META_RE
  });
  return escapedProgram + escapedRest;
}

/**
 * Wraps a CLI task function to ensure it runs safely and handles its {@link CliTaskResult}.
 *
 * Honors the per-script off switch first: when the npm script currently running has been switched off —
 * `LINT_MD=0 npm run lint:md`, see {@link exitIfScriptDisabled} — the task is not executed and
 * the process exits successfully. Because every `scripts/*.ts` entry point already funnels through here, no
 * script has to opt in, and each `npm run` sub-step of a composite script (e.g. `build`) carries its own
 * switch.
 *
 * @param taskFunction - The task function to execute, which may return a {@link CliTaskResult} or `void`.
 * @returns A {@link Promise} that resolves when the task is completed and exits with the appropriate status.
 */
export async function wrapCliTask(taskFunction: () => Promisable<MaybeReturn<CliTaskResult>>): Promise<void> {
  exitIfScriptDisabled();

  enableLibraryDebuggers();
  const result = await wrapResult(taskFunction);
  result.exit();
}

/**
 * Safely executes a task function and returns a {@link CliTaskResult}. If the task function throws an error,
 * An error is caught, and a failure {@link CliTaskResult} is returned.
 *
 * A task that returns nothing ends with the `process.exitCode` it left behind, so the common Node shape — report
 * the findings, set `process.exitCode = 1`, return — still fails: {@link CliTaskResult.exit} calls `process.exit`,
 * whose argument would otherwise override it with `0`.
 *
 * @param taskFunction - The task function to execute.
 * @returns A {@link Promise} that resolves with a {@link CliTaskResult} representing the outcome of the task.
 */
async function wrapResult(taskFunction: () => Promisable<MaybeReturn<CliTaskResult>>): Promise<CliTaskResult> {
  try {
    return (await taskFunction()) as CliTaskResult | undefined ?? CliTaskResult.FromExitCode(Number(process.exitCode ?? 0));
  } catch (error) {
    printError(new Error('An error occurred during task execution', { cause: error }));
    return CliTaskResult.Failure();
  }
}
