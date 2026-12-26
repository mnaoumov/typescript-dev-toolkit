import {
  describe,
  expect,
  it
} from 'vitest';

import { parseIssueReferenceLine } from './commit-issue-references.ts';

describe('parseIssueReferenceLine', () => {
  it('should read every reference of a reference line', () => {
    expect(parseIssueReferenceLine('Refs #1, owner/repo#2 and https://github.com/owner/repo/pull/3')?.map(({ rendered }) => rendered)).toEqual([
      '#1',
      '<https://github.com/owner/repo/issues/2>',
      '<https://github.com/owner/repo/issues/3>'
    ]);
  });

  it.each(['Fixes the parser of #1', 'the parser', ''])('should read %j as no reference line', (line) => {
    expect(parseIssueReferenceLine(line)).toBeNull();
  });
});
