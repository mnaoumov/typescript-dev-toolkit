// The Ukrainian samples are not in the dictionary.
// cspell:ignore Мінюст

import {
  describe,
  expect,
  it
} from 'vitest';

import {
  ENGLISH_MESSAGE_RULE_NAME,
  englishMessagePlugin,
  englishMessageRule
} from './commitlint-english-message.ts';

type Commit = Parameters<typeof englishMessageRule>[0];

function makeCommit(parts: Partial<Pick<Commit, 'body' | 'footer' | 'header'>>): Commit {
  return {
    body: null,
    footer: null,
    header: null,
    ...parts
  } as Commit;
}

describe('englishMessageRule', () => {
  it('should accept an English message that names something in another script', () => {
    expect(englishMessageRule(makeCommit({ body: 'The Мінюст register is slow.', footer: 'Refs: #12', header: 'fix: thing' }))).toEqual([true]);
  });

  it.each(
    [
      ['header', { header: 'fix: 看不清字' }, 'fix: 看不清字'],
      ['body', { body: 'first line\n[BUG] 看不清字', header: 'fix: re #4' }, '[BUG] 看不清字'],
      ['footer', { footer: 'BREAKING CHANGE: 看不清字', header: 'fix: thing' }, 'BREAKING CHANGE: 看不清字']
    ] as const
  )('should refuse a line in another script in the %s, naming it', (_part, parts, line) => {
    const [isValid, message] = englishMessageRule(makeCommit(parts));
    expect(isValid).toBe(false);
    expect(message).toContain('must be in English');
    expect(message?.split('\n').slice(1)).toEqual([line]);
  });
});

describe('englishMessagePlugin', () => {
  it('should register the rule under its name', () => {
    expect(englishMessagePlugin.rules[ENGLISH_MESSAGE_RULE_NAME]).toBe(englishMessageRule);
  });
});
