import {
  describe,
  expect,
  it
} from 'vitest';

import type { ExecResult } from '../exec.ts';

import {
  // eslint-disable-next-line import-x/no-deprecated -- The deprecated export is what is under test.
  BADGE_HOSTS,
  getToleratedLinksOnlyFailure,
  // eslint-disable-next-line import-x/no-deprecated -- The deprecated export is what is under test.
  getUnansweredBadgeLinksOnlyFailure
} from './linkinator-result.ts';

function failedWith(stderr: string): ExecResult {
  return { exitCode: 1, exitSignal: null, stderr, stdout: '' };
}

describe('getToleratedLinksOnlyFailure', () => {
  it('accepts a github.com 403 and an unanswered badge together', () => {
    expect(getToleratedLinksOnlyFailure(failedWith('[403] https://github.com/a/b\n[0] https://img.shields.io/x'))).toEqual([
      { status: '403', url: 'https://github.com/a/b' },
      { status: '0', url: 'https://img.shields.io/x' }
    ]);
  });

  it('refuses a github.com 404', () => {
    expect(getToleratedLinksOnlyFailure(failedWith('[404] https://github.com/a/b'))).toBeNull();
  });
});

describe('getUnansweredBadgeLinksOnlyFailure', () => {
  it('keeps its badge-only behavior', () => {
    // eslint-disable-next-line @typescript-eslint/no-deprecated, import-x/no-deprecated -- The deprecated export is what is under test.
    expect(BADGE_HOSTS.has('img.shields.io')).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-deprecated, import-x/no-deprecated -- The deprecated export is what is under test.
    expect(getUnansweredBadgeLinksOnlyFailure(failedWith('[0] https://img.shields.io/x'))).toEqual([{ status: '0', url: 'https://img.shields.io/x' }]);
    // eslint-disable-next-line @typescript-eslint/no-deprecated, import-x/no-deprecated -- The deprecated export is what is under test.
    expect(getUnansweredBadgeLinksOnlyFailure(failedWith('[403] https://github.com/a/b'))).toBeNull();
    // eslint-disable-next-line @typescript-eslint/no-deprecated, import-x/no-deprecated -- The deprecated export is what is under test.
    expect(getUnansweredBadgeLinksOnlyFailure(failedWith('[0] https://forum.obsidian.md/t/topic/1'))).toBeNull();
  });
});
