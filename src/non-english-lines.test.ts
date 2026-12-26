// The Ukrainian samples are not in the dictionary.
// cspell:ignoreRegExp /[\u0400-\u04FF]+/g

import {
  describe,
  expect,
  it
} from 'vitest';

import { findNonEnglishLines } from './non-english-lines.ts';

describe('findNonEnglishLines', () => {
  it.each([
    '- 如果在深色模式下报错是白色的，看不清字 ([#4](https://github.com/owner/repo/issues/4))',
    '[BUG] 如果在深色模式下报错是白色的，看不清字',
    'fix(commands): 无法保存',
    '- **settings-import:** 无法保存',
    'виправити експорт порожньої таблиці',
    '"无法保存"',
    '`无法保存`'
  ])('should report %s', (line) => {
    expect(findNonEnglishLines(line)).toEqual([line]);
  });

  it.each([
    '',
    '---',
    'fix: re #4',
    '[BUG] Error text is white in dark mode and cannot be read',
    'fix(search): find the cases of the Мінюст by their short name',
    'docs: add «Про судовий збір»',
    'fix: accept `無法保存`',
    'feat: a naïve café'
  ])('should accept %s', (line) => {
    expect(findNonEnglishLines(line)).toEqual([]);
  });

  it('should accept a wrapped line of names inside an English paragraph', () => {
    expect(findNonEnglishLines('Courts are grouped by instance\n(Верховний Суд, апеляційні, for the renamed\nones, as the register does it.')).toEqual([]);
  });

  it('should report a paragraph in another script that has some English words', () => {
    const text = 'Після оновлення plugin не відкривається\nі показує error замість нотатки';
    expect(findNonEnglishLines(text)).toEqual(text.split('\n'));
  });

  it.each(['[BUG] ', '- ', ''])('should report a foreign title beside English ones, with the prefix "%s"', (prefix) => {
    const title = `${prefix}看不清字，无法保存`;
    expect(findNonEnglishLines(`${prefix}Export fails on an empty table with many rows\n${title}\n${prefix}Another English title that is long`)).toEqual([title]);
  });

  it('should report only the offending lines, whatever the line endings', () => {
    expect(findNonEnglishLines('fix: re #4\r\n\r\n[BUG] 看不清字\r\nPlain words')).toEqual(['[BUG] 看不清字']);
  });
});
