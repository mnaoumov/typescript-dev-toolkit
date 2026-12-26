import {
  describe,
  expect,
  it
} from 'vitest';

import {
  hasBreakingChangeFooter,
  readBreakingChangeNotes,
  splitBreakingChangeFooters
} from './breaking-change-footers.ts';
import { renderGroupedChangelogSection } from './changelog-grouping.ts';
import {
  toChangelogCommitEntry,
  toChangelogCommitMessages,
  withCarriedBreakingChangeFooters
} from './version.ts';

function renderBreakingChanges(...messages: readonly string[]): string {
  return renderGroupedChangelogSection(messages.map((message) => toChangelogCommitEntry(message))).split('### Breaking changes\n\n', 2).slice(1).join('');
}

describe('hasBreakingChangeFooter', () => {
  it.each([
    ['fix: x\n\nBREAKING CHANGE: y', true],
    ['fix: x\n\nBREAKING-CHANGE: y', true],
    ['fix: x\n\nNo BREAKING CHANGE: y', false]
  ])('should read %j as %j', (message, expected) => {
    expect(hasBreakingChangeFooter(message)).toBe(expected);
  });
});

describe('readBreakingChangeNotes', () => {
  it.each([
    ['a blank line', ''],
    ['a reference line', 'Refs #1'],
    ['a trailer', 'Co-Authored-By: Somebody']
  ])('should end a footer at %s', (_label, line) => {
    expect(readBreakingChangeNotes(`fix: x\n\nBREAKING CHANGE: one\ntwo\n${line}\nthree`)).toEqual([{ items: [], text: 'one two' }]);
  });

  it('should keep a wrapped line that only looks like a trailer', () => {
    expect(readBreakingChangeNotes('fix: x\n\nBREAKING CHANGE: a config with\ntype: "a" must\nFormat: b')).toEqual([{ items: [], text: 'a config with type: "a" must Format: b' }]);
  });

  it('should keep the items of a list apart, unwrapping each', () => {
    expect(readBreakingChangeNotes('fix: x\r\n\r\nBREAKING CHANGE: renamed:\r\n- a ->\r\n  b\r\n* c -> d\r\n')).toEqual([{ items: ['a -> b', 'c -> d'], text: 'renamed:' }]);
  });

  it('should read a list after a blank line only when the footer opens it with a colon', () => {
    expect(readBreakingChangeNotes('fix: x\n\nBREAKING CHANGE: renamed:\n\n- a')).toEqual([{ items: ['a'], text: 'renamed:' }]);
    expect(readBreakingChangeNotes('fix: x\n\nBREAKING CHANGE:\n\n- a')).toEqual([{ items: ['a'], text: '' }]);
    expect(readBreakingChangeNotes('fix: x\n\nBREAKING CHANGE: renamed\n\n- a')).toEqual([{ items: [], text: 'renamed' }]);
    expect(readBreakingChangeNotes('fix: x\n\nBREAKING CHANGE: renamed:\n\nProse')).toEqual([{ items: [], text: 'renamed:' }]);
  });

  it('should read several footers and leave out an empty one', () => {
    expect(readBreakingChangeNotes('fix: x\n\nBREAKING CHANGE: one\nBREAKING-CHANGE: two\nBREAKING CHANGE:')).toEqual([{ items: [], text: 'one' }, { items: [], text: 'two' }]);
  });
});

describe('splitBreakingChangeFooters', () => {
  it('should leave an empty line in place of every footer line', () => {
    expect(splitBreakingChangeFooters('fix: x\n\nWhy.\nBREAKING CHANGE: one\ntwo\n\nMore.')).toEqual({
      footers: [['BREAKING CHANGE: one', 'two']],
      otherLines: ['', 'Why.', '', '', '', 'More.']
    });
  });
});

describe('the changelog entry of a breaking commit', () => {
  it('should list a multi-line footer unwrapped under its bullet, bare URLs autolinked', () => {
    expect(renderBreakingChanges('feat(deps)!: bundle version 14\n\nWhy.\n\nBREAKING CHANGE: two modules are gone, and\ntheir code moved (https://example.com/moved).\nDrop them.\n\nCo-Authored-By: Somebody'))
      .toBe('- **deps:** bundle version 14\n  - two modules are gone, and their code moved (<https://example.com/moved>). Drop them.');
  });

  it('should nest the list of a footer under its text, bare URLs autolinked', () => {
    expect(renderBreakingChanges('feat!: rename\n\nBREAKING CHANGE: renamed:\n- a, see https://example.com/a\n- b'))
      .toBe('- rename\n  - renamed:\n    - a, see <https://example.com/a>\n    - b');
  });

  it('should list a BREAKING-CHANGE footer', () => {
    expect(renderBreakingChanges('fix: drop it\n\nBREAKING-CHANGE: it is gone')).toBe('- drop it\n  - it is gone');
  });

  it('should list a marked commit with no footer by its subject alone', () => {
    expect(renderBreakingChanges('feat!: drop it\n\nWhy.')).toBe('- drop it');
  });

  it('should list the footer of an issue-closing merge under the issue title', () => {
    expect(renderBreakingChanges('feat!: re #12\n\nStart faster\n\nBREAKING CHANGE: the cache\nis gone')).toBe('- Start faster (#12)\n  - the cache is gone');
  });

  it('should never take a wrapped footer line for the issue title', () => {
    expect(renderBreakingChanges('feat!: re #12\n\nBREAKING CHANGE: the cache\nis gone')).toBe('- re #12\n  - the cache is gone');
  });
});

describe('withCarriedBreakingChangeFooters', () => {
  const CARRIED = ['test: cover it', 'feat!: drop the cache\n\nBREAKING CHANGE: the cache\nis gone\n\nRefs #1'];

  it('should give a breaking merge the footers of its branch', () => {
    const [message = '', ...others] = toChangelogCommitMessages('feat!: re #12\n\nStart faster\n', CARRIED);
    expect(others).toEqual([]);
    expect(renderBreakingChanges(message)).toBe('- Start faster (#12)\n  - the cache is gone');
  });

  it.each(['feat!: x\n\nBREAKING CHANGE: own text', 'feat: x\n'])('should keep %j as it is', (message) => {
    expect(withCarriedBreakingChangeFooters(message, CARRIED)).toBe(message);
  });
});
