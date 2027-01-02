/**
 * @file
 *
 * Names the source modules a library build compiles, so the build and the checks that read the sources agree.
 */

import { join } from '@mnaoumov/typescript-lib/path';

import { readdirPosix } from './fs.ts';
import { RepoPaths } from './repo-paths.ts';

/**
 * Lists the modules under `src` that a library build compiles: every `.ts` file but the declarations, the tests and the
 * `test-helpers` folders.
 *
 * @param packageFolder - The package's folder. The current working folder when omitted.
 * @returns A {@link Promise} that resolves to the modules' paths from the package's folder, such as `src/a/b.ts`.
 */
export async function listLibrarySources(packageFolder = '.'): Promise<string[]> {
  const files = await readdirPosix(join(packageFolder, RepoPaths.Src), { recursive: true });
  return files.map((file) => join(RepoPaths.Src, file)).filter((file) =>
    file.endsWith(RepoPaths.TsExtension) && !file.endsWith(RepoPaths.DtsExtension) && !file.endsWith('.test.ts')
    && !file.includes(`/${RepoPaths.TestHelpers}/`)
  );
}
