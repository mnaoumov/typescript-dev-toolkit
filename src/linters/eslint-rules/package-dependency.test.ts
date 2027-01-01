import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  join,
  parse
} from 'node:path';
import {
  afterAll,
  describe,
  expect,
  it
} from 'vitest';

import {
  doesDependOnPackage,
  isInPublishedPackage
} from './package-dependency.ts';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'package-dependency-'));
let fixtureCount = 0;

afterAll(() => {
  rmSync(fixtureRoot, { force: true, recursive: true });
});

function createPackage(packageJson: string): string {
  fixtureCount++;
  const folder = join(fixtureRoot, String(fixtureCount));
  mkdirSync(folder);
  writeFileSync(join(folder, 'package.json'), packageJson);
  return folder;
}

describe('doesDependOnPackage', () => {
  it.each(['dependencies', 'optionalDependencies', 'peerDependencies'])('should count %s in the shipped source of a published package', (field) => {
    const folder = createPackage(JSON.stringify({ [field]: { foo: '1.0.0' }, files: ['dist/'] }));
    expect(doesDependOnPackage(join(folder, 'src', 'file.ts'), 'foo')).toBe(true);
    expect(doesDependOnPackage(join(folder, 'src', 'file.ts'), 'bar')).toBe(false);
  });

  it('should count a package declared as a peer and a dev dependency in the shipped source of a published package', () => {
    const folder = createPackage('{ "devDependencies": { "foo": "1.0.0" }, "files": ["dist/"], "peerDependencies": { "foo": "1.0.0" } }');
    expect(doesDependOnPackage(join(folder, 'src', 'file.ts'), 'foo')).toBe(true);
  });

  it.each([
    ['src/file.ts', false],
    ['src/nested/file.tsx', false],
    ['src/latest.ts', false],
    ['src/file.test.ts', true],
    ['src/file.spec.mts', true],
    ['src/__tests__/file.ts', true],
    ['src/nested/__mocks__/file.ts', true],
    ['src/test-helpers/file.ts', true],
    ['scripts/src/file.ts', true],
    ['eslint.config.mts', true]
  ])('should answer for a dev dependency in %s of a published package with %s', (path, isCounted) => {
    const folder = createPackage('{ "devDependencies": { "foo": "1.0.0" }, "files": ["dist/"] }');
    expect(doesDependOnPackage(join(folder, path), 'foo')).toBe(isCounted);
  });

  it('should count a dev dependency in the source of a package that is not published', () => {
    const folder = createPackage('{ "devDependencies": { "foo": "1.0.0" }, "main": "main.js" }');
    expect(doesDependOnPackage(join(folder, 'src', 'file.ts'), 'foo')).toBe(true);
  });

  it('should find nothing where no package.json exists up to the root', () => {
    expect(doesDependOnPackage(join(parse(fixtureRoot).root, 'file.ts'), 'foo')).toBe(false);
  });
});

describe('isInPublishedPackage', () => {
  it.each([
    ['{ "files": ["dist/"] }', true],
    ['{ "exports": "./dist/index.mjs" }', true],
    ['{ "files": ["dist/"], "private": false }', true],
    ['{ "files": ["dist/"], "private": true }', false],
    ['{ "main": "main.js" }', false],
    ['{ not json', false],
    ['null', false]
  ])('should answer for the package.json %s with %s', (packageJson, isPublished) => {
    expect(isInPublishedPackage(join(createPackage(packageJson), 'src'))).toBe(isPublished);
  });
});
