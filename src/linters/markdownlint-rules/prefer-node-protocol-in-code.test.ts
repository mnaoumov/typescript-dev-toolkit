import { applyFixes } from 'markdownlint';
import { lint } from 'markdownlint/promise';
import {
  describe,
  expect,
  it
} from 'vitest';

import { obsidianDevUtilsConfig } from '../markdownlint-cli2-config.ts';
import {
  PREFER_NODE_PROTOCOL_IN_CODE_RULE_NAME,
  preferNodeProtocolInCodeRule
} from './prefer-node-protocol-in-code.ts';

const FILE_NAME = 'README.md';

interface LintAndFixResult {
  readonly findings: readonly string[];
  readonly fixed: string;
}

async function lintAndFix(markdown: string): Promise<LintAndFixResult> {
  const results = await lint({
    config: {
      default: false,
      [PREFER_NODE_PROTOCOL_IN_CODE_RULE_NAME]: true
    },
    customRules: [preferNodeProtocolInCodeRule],
    strings: {
      [FILE_NAME]: markdown
    }
  });
  const errors = results[FILE_NAME] ?? [];

  return {
    findings: errors.map((error) => `${String(error.lineNumber)}: ${String(error.errorContext)}`),
    fixed: applyFixes(markdown, errors)
  };
}

function wrapInFence(code: string): string {
  return `\`\`\`ts\n${code}\n\`\`\`\n`;
}

describe('preferNodeProtocolInCodeRule', () => {
  describe('reports and fixes', () => {
    it.each([
      ['a default import', 'import fs from \'fs\';', 'import fs from \'node:fs\';'],
      ['a named import in double quotes', 'import { join } from "path";', 'import { join } from "node:path";'],
      ['a type-only import', 'import type { Stats } from \'fs\';', 'import type { Stats } from \'node:fs\';'],
      ['a subpath', 'import { readFile } from \'fs/promises\';', 'import { readFile } from \'node:fs/promises\';'],
      ['a side-effect import', 'import \'fs\';', 'import \'node:fs\';'],
      ['a re-export', 'export * from \'path\';', 'export * from \'node:path\';'],
      ['a dynamic import', 'const os = await import(\'os\');', 'const os = await import(\'node:os\');'],
      ['a require call', 'const os = require(\'os\');', 'const os = require(\'node:os\');'],
      ['a member call of require', 'electron.remote.require(\'vm\');', 'electron.remote.require(\'node:vm\');'],
      ['an optional member call of require', 'window.require?.(\'fs\');', 'window.require?.(\'node:fs\');'],
      ['a require.resolve call', 'require.resolve(\'os\');', 'require.resolve(\'node:os\');']
    ])('%s', async (_caseName: string, code: string, fixedCode: string) => {
      const { findings, fixed } = await lintAndFix(wrapInFence(code));
      expect(findings).toHaveLength(1);
      expect(fixed).toBe(wrapInFence(fixedCode));
    });

    it('the last line of an import that spans several lines', async () => {
      const { findings, fixed } = await lintAndFix(wrapInFence('import {\n  join\n} from \'path\';'));
      expect(findings).toEqual(['4: path']);
      expect(fixed).toBe(wrapInFence('import {\n  join\n} from \'node:path\';'));
    });

    it('two modules on one line', async () => {
      const { findings, fixed } = await lintAndFix(wrapInFence('use(require(\'fs\'), require(\'os\'));'));
      expect(findings).toEqual(['2: fs', '2: os']);
      expect(fixed).toBe(wrapInFence('use(require(\'node:fs\'), require(\'node:os\'));'));
    });

    it.each([
      ['a shell block', '```sh\nnode -e "require(\'fs\')"\n```\n', '```sh\nnode -e "require(\'node:fs\')"\n```\n'],
      ['a block with no info string', '```\nrequire(\'fs\');\n```\n', '```\nrequire(\'node:fs\');\n```\n'],
      ['an indented block', 'Text:\n\n    require(\'fs\');\n', 'Text:\n\n    require(\'node:fs\');\n'],
      ['a block in a list item', '- item\n\n  ```js\n  require(\'fs\');\n  ```\n', '- item\n\n  ```js\n  require(\'node:fs\');\n  ```\n'],
      ['a block in a blockquote', '> ```js\n> require(\'fs\');\n> ```\n', '> ```js\n> require(\'node:fs\');\n> ```\n'],
      ['a block after front matter', '---\na: 1\n---\n\n```js\nrequire(\'fs\');\n```\n', '---\na: 1\n---\n\n```js\nrequire(\'node:fs\');\n```\n']
    ])('%s', async (_caseName: string, markdown: string, fixedMarkdown: string) => {
      const { findings, fixed } = await lintAndFix(markdown);
      expect(findings).toHaveLength(1);
      expect(fixed).toBe(fixedMarkdown);
    });
  });

  describe('reports nothing for', () => {
    it.each([
      ['a prefixed module', wrapInFence('import fs from \'node:fs\';\nrequire(\'node:path\');')],
      ['a package', wrapInFence('import { App } from \'obsidian\';\nrequire(\'electron\');')],
      ['a relative module', wrapInFence('import { join } from \'./path\';')],
      ['a package with a built-in name in its path', wrapInFence('import x from \'@scope/fs\';')],
      ['a function whose name ends in `require`', wrapInFence('_require(\'fs\');')],
      ['a string that is no module', wrapInFence('const kind = \'fs\';')],
      ['SQL', '```sql\nselect * from "events";\n```\n'],
      ['prose', 'Write import fs from \'fs\' with the prefix.\n'],
      ['inline code', 'Not `require(\'fs\')`.\n'],
      [
        'a block that disables the rule',
        `<!-- markdownlint-disable ${PREFER_NODE_PROTOCOL_IN_CODE_RULE_NAME} -->\n\n${wrapInFence('require(\'fs\');')}`
      ]
    ])('%s', async (_caseName: string, markdown: string) => {
      await expect(lintAndFix(markdown)).resolves.toEqual({ findings: [], fixed: markdown });
    });
  });

  it('is registered and on in the shared configuration', () => {
    expect(obsidianDevUtilsConfig.customRules).toContain(preferNodeProtocolInCodeRule);
    expect(obsidianDevUtilsConfig.config?.[PREFER_NODE_PROTOCOL_IN_CODE_RULE_NAME]).toBe(true);
  });
});
