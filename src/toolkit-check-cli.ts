/**
 * @file
 *
 * The `check-toolkits` command: the part of the release preflight that needs neither a version nor git, on its own.
 *
 * A release dispatched to CI runs its preflight only after the test suites, so a toolkit published since the last
 * dependency update turned the whole run red at its end. This asks the same question in seconds, before the dispatch.
 */

import process from 'node:process';

import { getToolingProblems } from './release-preflight.ts';

const HELP_ARGUMENTS: ReadonlySet<string> = new Set(['--help', '-h']);
const USAGE = `Usage: check-toolkits

Checks, as the release preflight does, that node_modules matches package-lock.json and that every declared
@mnaoumov/*-toolkit package is the newest version the project can take. Run it before dispatching a release to CI.

  --help, -h         print this help and exit`;

/**
 * Runs the `check-toolkits` command in the project of the working directory.
 *
 * @param cliArguments - The arguments after the command name.
 * @returns The exit code: `1` when an argument is unknown, a toolkit is outdated or not installed, `node_modules`
 * differs from `package-lock.json`, or the check could not be made, `0` otherwise. With `--help` or `-h` it prints its
 * usage, checks nothing and returns `0`, whatever else is passed.
 */
export async function runCheckToolkitsCli(cliArguments: readonly string[]): Promise<number> {
  if (cliArguments.some((argument) => HELP_ARGUMENTS.has(argument))) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }

  if (cliArguments.length > 0) {
    process.stderr.write(`check-toolkits: unknown argument ${cliArguments.map((argument) => `"${argument}"`).join(', ')}. It takes none but --help.\n`);
    return 1;
  }

  try {
    const problems = await getToolingProblems();
    if (problems.length === 0) {
      process.stdout.write('check-toolkits: the release preflight would accept the installed toolkits.\n');
      return 0;
    }

    const lines = problems.map((problem, index) => `${String(index + 1)}. ${problem.problem} Fix: ${problem.fix}`);
    process.stderr.write(`check-toolkits: the release preflight would refuse this project: ${String(problems.length)} problem(s).\n${lines.join('\n')}\n`);
    return 1;
  } catch (error) {
    // A folder with no readable `package.json` is the user's to fix, so it gets its message rather than a stack trace.
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
