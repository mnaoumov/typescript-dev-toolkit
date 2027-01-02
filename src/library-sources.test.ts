import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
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

import { listLibrarySources } from './library-sources.ts';

let packageFolder = '';

beforeEach(() => {
  packageFolder = mkdtempSync(join(tmpdir(), 'library-sources-test-'));
  for (const path of ['a.d.ts', 'a.test.ts', 'a.ts', 'nested/b.ts', 'nested/style.css', 'test-helpers/fixture.ts']) {
    mkdirSync(dirname(join(packageFolder, 'src', path)), { recursive: true });
    writeFileSync(join(packageFolder, 'src', path), '');
  }
});

afterEach(() => {
  rmSync(packageFolder, { force: true, recursive: true });
});

describe('listLibrarySources', () => {
  it('should leave out the declarations, the tests, the test helpers and every other kind of file', async () => {
    const sources = await listLibrarySources(packageFolder);
    expect([...sources].sort()).toEqual(['src/a.ts', 'src/nested/b.ts']);
  });
});
