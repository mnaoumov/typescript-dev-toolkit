import {
  mkdir,
  mkdtemp,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  dirname,
  join
} from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it
} from 'vitest';

import { findJitiUsages } from './jiti-usage.ts';

describe('findJitiUsages', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'jiti-usage-'));
  });

  afterEach(async () => {
    await rm(folder, { force: true, recursive: true });
  });

  async function write(path: string, text: string): Promise<void> {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }

  it('should name every npm script, config file and workflow that runs jiti', async () => {
    await write(
      'package.json',
      JSON.stringify({
        scripts: {
          build: 'jiti scripts/build.ts',
          lint: 'node scripts/lint.ts',
          test: 'cross-env A=1 npx -y jiti@^2.7.0 scripts/test.ts'
        }
      })
    );
    await write('.nano-staged.mjs', 'import { createJiti } from \'jiti\';\n');
    await write('eslint.config.cjs', 'const { createJiti } = require("jiti");\n');
    await write('.github/workflows/ci.yml', 'steps:\n  - run: npx -y jiti scripts/check.ts\n');

    expect(await findJitiUsages(folder)).toEqual([
      'package.json scripts build, test',
      '.nano-staged.mjs',
      'eslint.config.cjs',
      '.github/workflows/ci.yml'
    ]);
  });

  it('should find nothing in a package that runs its scripts with Node', async () => {
    await write(
      'package.json',
      JSON.stringify({
        devDependencies: { jiti: '^2.7.0' },
        scripts: { 'build': 'node scripts/build.ts', 'test:jiti': 'node scripts/test-jiti.ts', 'wrong': 1 }
      })
    );
    await write('.nano-staged.mjs', '// No jiti here.\nexport { config as default } from \'./scripts/nano-staged-config.ts\';\n');
    await write('.github/workflows/ci.yml', 'steps:\n  # It was npx jiti scripts/check.ts once.\n  - run: node scripts/check.ts\n');

    expect(await findJitiUsages(folder)).toEqual([]);
  });

  it.each(['null', '{}', 'not JSON'])('should find nothing in a package.json holding %s', async (text) => {
    await write('package.json', text);

    expect(await findJitiUsages(folder)).toEqual([]);
  });

  it('should find nothing in a missing folder', async () => {
    expect(await findJitiUsages(join(folder, 'missing'))).toEqual([]);
  });
});
