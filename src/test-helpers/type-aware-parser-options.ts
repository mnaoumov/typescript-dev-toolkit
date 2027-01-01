/**
 * @file
 *
 * The parser options of the lint rule tests that need type information.
 */

import { join } from 'node:path';

/**
 * Parser options that give each rule test case a small type-aware program of its own.
 *
 * The root folder is a folder without a `tsconfig.json`. TypeScript's project service looks for one from the linted
 * file up to that folder, so with the repository root there, the first case of every test file loaded the whole
 * repository's project before it fell back to the default project.
 */
export const TYPE_AWARE_PARSER_OPTIONS = {
  projectService: {
    allowDefaultProject: ['*.ts'],
    defaultProject: 'tsconfig.eslint-test.json'
  },
  // eslint-disable-next-line unicorn/name-replacements -- The parser's own option name.
  tsconfigRootDir: join(import.meta.dirname, 'type-aware-root')
};
