import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { readCarriedCommitMessages } from './merged-branch-commits.ts';

describe('readCarriedCommitMessages', () => {
  it('should read the carried commits of each merge, in order, and nothing for a plain or root commit', async () => {
    const runGit = vi.fn((gitArguments: readonly string[]) => {
      const command = gitArguments.join(' ');
      if (command === 'log --format=P%P --first-parent 1.0.0..HEAD') {
        return Promise.resolve('Pa1\r\nPb1 b2\nPc1 c2 c3\nP');
      }
      if (command === 'log --format=%B --no-merges -z b2 --not b1') {
        return Promise.resolve('feat: x\n\0\n\0');
      }
      if (command === 'log --format=%B --no-merges -z c2 c3 --not c1') {
        return Promise.resolve('fix: y\n\0fix: z\n\0');
      }
      return Promise.reject(new Error(`unexpected git ${command}`));
    });

    await expect(readCarriedCommitMessages('1.0.0..HEAD', runGit)).resolves.toEqual([[], ['feat: x\n'], ['fix: y\n', 'fix: z\n'], []]);
  });

  it('should read nothing for an empty range', async () => {
    await expect(readCarriedCommitMessages('1.0.0..HEAD', () => Promise.resolve(''))).resolves.toEqual([]);
  });
});
