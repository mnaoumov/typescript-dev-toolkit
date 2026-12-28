/* eslint-disable typescript-dev-toolkit/no-judging-words -- The fixtures are the words themselves. */

import {
  describe,
  expect,
  it
} from 'vitest';

import {
  blankQuotedText,
  findJudgingWords
} from './judging-words.ts';

function findWords(text: string, options?: Parameters<typeof findJudgingWords>[1]): string[] {
  return findJudgingWords(text, options).map((match) => match.word);
}

describe('findJudgingWords', () => {
  it.each([
    ['whitelist', 'whitelist'],
    ['white-listed hosts', 'white-listed'],
    ['isWhiteListed', 'WhiteListed'],
    ['BLACK_LIST', 'BLACK_LIST'],
    ['blacklistedHTMLTags', 'blacklisted'],
    ['DUMMY_PATH', 'DUMMY'],
    ['lazyLoad', 'lazy'],
    ['Loaded LAZILY, on first use', 'LAZILY'],
    ['paranoiaLevel', 'paranoia'],
    ['a sanity check', 'sanity check'],
    ['sanityCheck', 'sanityCheck'],
    [' * a sanity\n   * check', 'sanity\n   * check'],
    ['master/slave', 'slave'],
    ['a grandfathered name', 'grandfathered'],
    ['man-in-the-middle proxy', 'man-in-the-middle'],
    ['a crippled build', 'crippled']
  ])('should find the listed word in %j', (text, word) => {
    expect(findWords(text)).toEqual([word]);
  });

  it.each([
    'the master branch',
    'an idiomatic call',
    'glazy',
    'white, list',
    'white\n\nlist',
    'sanity of the data',
    'the allowlist',
    ''
  ])('should find nothing in %j', (text) => {
    expect(findWords(text)).toEqual([]);
  });

  it('should give the offsets and the replacement, in the order the words stand', () => {
    expect(findJudgingWords('x whitelist, dummy')).toEqual([
      { end: 11, replacement: 'allowlist, or allowed...', start: 2, word: 'whitelist' },
      { end: 18, replacement: 'placeholder, sample, stub', start: 13, word: 'dummy' }
    ]);
  });

  it('should leave alone the terms a specification fixes', () => {
    expect(findWords('A lazy quantifier, a lazyContinuation, a lazy getter')).toEqual(['lazy']);
  });

  it('should leave alone an ignored phrase only, or an ignored word everywhere', () => {
    const text = 'The Dummy Plugin holds a dummy';
    expect(findWords(text, { ignore: ['dummy plugin'] })).toEqual(['dummy']);
    expect(findWords(text, { ignore: ['dummy'] })).toEqual([]);
  });

  it('should use another list in place of its own', () => {
    expect(findWords('dummy foo bars', { terms: { 'foo bars?': 'baz' } })).toEqual(['foo bars']);
  });
});

describe('blankQuotedText', () => {
  it.each([
    ['call `lazy` now', 'call        now'],
    ['call ``a ` lazy`` now', 'call              now'],
    ['see https://example.com/lazy now', 'see                          now'],
    ['he said "so lazy" today', 'he said           today'],
    ['he said “so lazy” today', 'he said           today'],
    ['an unclosed ` and "', 'an unclosed ` and "']
  ])('should blank %j in place', (text, blanked) => {
    expect(blankQuotedText(text)).toBe(blanked);
  });
});

/* eslint-enable typescript-dev-toolkit/no-judging-words -- The fixtures end here. */
