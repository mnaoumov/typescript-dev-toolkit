/**
 * @file
 *
 * Runs the `vitest` command line of the project in the current folder, and records in a trace file how far it got.
 * `test` and `testCoverage` need that, because a `vitest` process that stops in the middle can still exit with `0`.
 */

import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { recordEnd } from './run-trace.mjs';

// No top-level `await`: with one, Node.js ends a drained process with code 13, and the caller would report that bare
// code in place of the cause.
void run();

async function run() {
  // The project's own `vitest`, not one installed beside this package.
  const vitestNodePath = createRequire(join(process.cwd(), 'package.json')).resolve('vitest/node');
  const { createCLI } = await import(pathToFileURL(vitestNodePath).href);

  // What the `vitest` command does, except that the promise of the command is kept. It settles once the tests, the
  // reporters, the coverage thresholds and the teardown are done, whatever their result.
  const cli = createCLI();
  cli.parse(process.argv, { run: false });
  await cli.runMatchedCommand();
  recordEnd(process.exitCode);
}
