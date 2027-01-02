/**
 * @file
 *
 * Locates the shared tool files (configurations, an ESLint formatter and the test runner launchers) this package ships under `assets/`.
 */

import { existsSync } from 'node:fs';
import {
  dirname,
  join
} from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A shared tool file this package ships under `assets/`.
 */
export const SharedConfigFile = {
  /**
   * The shared Biome configuration. A project's own `biome.json` extends it.
   */
  Biome: 'biome.json',

  /**
   * The ESLint formatter that also prints the deprecated rules the configuration turns on.
   */
  EslintFormatter: 'eslint-formatter.mjs',

  /**
   * The script that runs the project's `jest` and records whether the run reached its end.
   */
  JestLauncher: 'jest-launcher.mjs',

  /**
   * The shared Prettier configuration.
   */
  Prettier: 'prettier.json',

  /**
   * The script that runs the project's `vitest` and records whether the run reached its end.
   */
  VitestLauncher: 'vitest-launcher.mjs'
} as const;

/**
 * One of the values of the `SharedConfigFile` object.
 */
export type SharedConfigFile = (typeof SharedConfigFile)[keyof typeof SharedConfigFile];

const ASSETS_FOLDER = 'assets';

/**
 * Finds a shared configuration file. It walks up from the module, because it runs from `src` here and from
 * `dist/lib/<format>` once installed.
 *
 * @param file - The {@link SharedConfigFile} to find.
 * @param moduleUrl - The URL of a module of this package to start from.
 * @returns The file's absolute path.
 * @throws If no folder above the module holds the file.
 */
export function getSharedConfigFilePath(file: SharedConfigFile, moduleUrl: string = import.meta.url): string {
  let directory = dirname(fileURLToPath(moduleUrl));
  for (;;) {
    const candidate = join(directory, ASSETS_FOLDER, file);
    if (existsSync(candidate)) {
      return candidate;
    }

    const parent = dirname(directory);
    if (parent === directory) {
      throw new Error(`No ${ASSETS_FOLDER}/${file} above ${fileURLToPath(moduleUrl)}.`);
    }

    directory = parent;
  }
}
