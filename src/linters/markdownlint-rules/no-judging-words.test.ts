/* eslint-disable typescript-dev-toolkit/no-judging-words -- The fixtures are the words themselves. */

import { lint } from 'markdownlint/promise';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { JudgingWordsOptions } from '../judging-words.ts';

import { obsidianDevUtilsConfig } from '../markdownlint-cli2-config.ts';
import {
  NO_JUDGING_WORDS_RULE_NAME,
  noJudgingWordsRule
} from './no-judging-words.ts';

async function findWords(markdown: string, options: JudgingWordsOptions = {}, fileName = 'README.md'): Promise<string[]> {
  const results = await lint({
    config: {
      default: false,
      [NO_JUDGING_WORDS_RULE_NAME]: { ...options }
    },
    customRules: [noJudgingWordsRule],
    strings: {
      [fileName]: markdown
    }
  });
  return (results[fileName] ?? []).map((error) => `${String(error.lineNumber)}:${String(error.errorRange?.[0])} ${String(error.errorContext)}`);
}

describe('noJudgingWordsRule', () => {
  it.each([
    ['a paragraph', 'Add it to the whitelist.\n', '1:15 whitelist'],
    ['a heading', '# Sanity check\n', '1:3 Sanity check'],
    ['a list item', '- One\n- A **dummy** note\n', '2:7 dummy'],
    ['a table cell', '| A | B |\n| - | - |\n| x | lazy |\n', '3:7 lazy'],
    ['the text of a link', 'See [the whitelist](x.md).\n', '1:10 whitelist'],
    ['a callout', '> [!NOTE]\n> A crazy idea.\n', '2:5 crazy'],
    ['a line after front matter', '---\ntitle: dummy\n---\n\nA dummy.\n', '5:3 dummy']
  ])('should report %s', async (_caseName, markdown, finding) => {
    await expect(findWords(markdown)).resolves.toEqual([finding]);
  });

  it.each([
    ['inline code', 'The `whitelist` key.\n'],
    ['a fenced block', '```js\nconst dummy = 1;\n```\n'],
    ['an indented block', 'Text:\n\n    const dummy = 1;\n'],
    ['the target of a link', 'See [this](whitelist.md).\n'],
    ['a link definition', '[this]: whitelist.md\n\nSee [this].\n'],
    ['a URL', 'See <https://example.com/dummy> and https://example.com/lazy now.\n'],
    ['raw HTML', '<img src="x.png" loading="lazy">\n\nText <img loading="lazy"> here.\n'],
    ['a quotation', 'He called it "a `x` dummy".\n'],
    ['a blockquote', '> What a crazy idea.\n'],
    ['a term a specification fixes', 'A lazy quantifier.\n']
  ])('should leave alone %s', async (_caseName, markdown) => {
    await expect(findWords(markdown)).resolves.toEqual([]);
  });

  it('should not read a changelog', async () => {
    await expect(findWords('- **x:** drop the whitelist\n', {}, 'docs/CHANGELOG.md')).resolves.toEqual([]);
  });

  it('should take its options', async () => {
    await expect(findWords('A dummy foo.\n', { ignore: ['dummy'] })).resolves.toEqual([]);
    await expect(findWords('A dummy foo.\n', { terms: { foo: 'bar' } })).resolves.toEqual(['1:9 foo']);
  });

  it('should be registered and on in the shared configuration', () => {
    expect(obsidianDevUtilsConfig.customRules).toContain(noJudgingWordsRule);
    expect(obsidianDevUtilsConfig.config?.[NO_JUDGING_WORDS_RULE_NAME]).toBe(true);
  });
});

/* eslint-enable typescript-dev-toolkit/no-judging-words -- The fixtures end here. */
