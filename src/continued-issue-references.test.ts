import {
  describe,
  expect,
  it
} from 'vitest';

import { expandContinuedIssueReferences } from './continued-issue-references.ts';

describe('expandContinuedIssueReferences', () => {
  it.each([
    ['owner/repo#1, #2', 'owner/repo#1, owner/repo#2'],
    ['owner/repo#1,#2', 'owner/repo#1,owner/repo#2'],
    ['owner/repo#1, #2, and #3', 'owner/repo#1, owner/repo#2, and owner/repo#3'],
    ['owner/repo#1 and #2', 'owner/repo#1 and owner/repo#2'],
    ['owner/repo#1 & #2 / #3', 'owner/repo#1 & owner/repo#2 / owner/repo#3'],
    ['owner/repo#1,\n#2', 'owner/repo#1,\nowner/repo#2'],
    ['a/b#1, #2, c.d/e-f#3, #4', 'a/b#1, a/b#2, c.d/e-f#3, c.d/e-f#4'],
    ['(webpack/webpack#24363, #24375)', '(webpack/webpack#24363, webpack/webpack#24375)']
  ])('should read %j as %j', (text, expected) => {
    expect(expandContinuedIssueReferences(text)).toBe(expected);
  });

  it.each([
    ['#1, #2'],
    ['#1, owner/repo#2'],
    ['repo#1, #2'],
    ['owner/repo#1, fixes #2'],
    ['owner/repo#1 (#2)'],
    ['owner/repo#1 #2'],
    ['owner/repo#1, #2a'],
    ['https://github.com/owner/repo/pull/1, #2']
  ])('should leave %j as it is', (text) => {
    expect(expandContinuedIssueReferences(text)).toBe(text);
  });
});
