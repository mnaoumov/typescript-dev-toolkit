import {
  describe,
  expect,
  it
} from 'vitest';

import {
  findOutdatedReferences,
  formatOutdatedReferences
} from '../src/docs-site/outdated-references.ts';
import { exec } from '../src/exec.ts';
import { DOCS_SNIPPETS_PARAMS } from './docs-snippets-config.ts';

describe('this package', () => {
  it('should compile every snippet of its guides', async () => {
    // In a process of its own, because V8 coverage, which a worker of this run collects, makes the parse of the program
    // behind the check about five times as slow; see docs/agents/unit-tests.md.
    // A failure rejects with the problems the script printed.
    const check = exec([process.execPath, 'scripts/docs-check-snippets.ts'], { cwd: DOCS_SNIPPETS_PARAMS.rootDirectory, isQuiet: true });
    await expect(check).resolves.toBeTypeOf('string');
  });

  it('should hold no outdated reference', async () => {
    expect(formatOutdatedReferences(await findOutdatedReferences(DOCS_SNIPPETS_PARAMS.rootDirectory))).toBe('');
  });
});
