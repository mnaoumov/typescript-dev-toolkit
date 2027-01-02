import { lint } from 'markdownlint/promise';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  dirname,
  join
} from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it
} from 'vitest';

import { obsidianDevUtilsConfig } from '../markdownlint-cli2-config.ts';
import {
  AGENTS_FILE_SHAPE_RULE_NAME,
  agentsFileShapeRule,
  DEFAULT_MAX_CHARACTERS
} from './agents-file-shape.ts';

let folder: string;

function addFile(path: string): void {
  const fullPath = join(folder, path);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, '# Topic\n');
}

async function lintFile(markdown: string, ruleConfig: unknown = true, path = 'AGENTS.md'): Promise<string[]> {
  const name = join(folder, path);
  const results = await lint({
    config: { [AGENTS_FILE_SHAPE_RULE_NAME]: ruleConfig, default: false },
    customRules: [agentsFileShapeRule],
    strings: { [name]: markdown }
  });
  return (results[name] ?? []).map((error) => `${String(error.lineNumber)}: ${String(error.errorContext ?? error.errorDetail)}`);
}

describe('agentsFileShapeRule', () => {
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'agents-file-shape-'));
  });

  afterEach(() => {
    rmSync(folder, { force: true, recursive: true });
  });

  it('should be on in the shared configuration', () => {
    expect(obsidianDevUtilsConfig.config).toHaveProperty(AGENTS_FILE_SHAPE_RULE_NAME, true);
    expect(obsidianDevUtilsConfig.customRules).toContain(agentsFileShapeRule);
  });

  it('should allow a file of exactly the default size and report one character more', async () => {
    expect(await lintFile('a'.repeat(DEFAULT_MAX_CHARACTERS))).toEqual([]);
    expect(await lintFile('a'.repeat(DEFAULT_MAX_CHARACTERS + 1))).toEqual([
      expect.stringMatching(/^1: The file has 40001 characters, over 40000: move topic text/)
    ]);
  });

  it('should take the size from the option', async () => {
    expect(await lintFile('12345\n', { maxCharacters: 6 })).toEqual([]);
    expect(await lintFile('12345\n', { maxCharacters: 5 })).toHaveLength(1);
  });

  it('should count the front matter', async () => {
    const markdown = '---\na: 1\n---\nbody\n';
    expect(await lintFile(markdown, { maxCharacters: markdown.length - 1 })).toHaveLength(1);
    expect(await lintFile(markdown, { maxCharacters: markdown.length })).toEqual([]);
  });

  it('should report every topic file the text does not name, and a long file beside them', async () => {
    addFile('docs/agents/build.md');
    addFile('docs/agents/release.md');
    addFile('docs/agents/scripts/deploy.md');
    addFile('.agents/docs/layout.md');
    const findings = await lintFile('Before a build: [build.md](./docs/agents/build.md).\n', { maxCharacters: 10 });
    expect(findings).toHaveLength(4);
    expect(findings).toEqual(expect.arrayContaining([
      expect.stringContaining('characters, over 10'),
      '1: .agents/docs/layout.md',
      '1: docs/agents/release.md',
      '1: docs/agents/scripts/deploy.md'
    ]));
  });

  it('should accept a topic file named without its extension, but not as a part of another name', async () => {
    addFile('docs/agents/release.md');
    expect(await lintFile('Topics: build, release.\n')).toEqual([]);
    expect(await lintFile('Read release-notes.md and pre-release.\n')).toEqual(['1: docs/agents/release.md']);
  });

  it('should read only the Markdown files of the topic folders', async () => {
    addFile('docs/agents/diagram.png');
    addFile('docs/guide.md');
    expect(await lintFile('# AGENTS.md\n')).toEqual([]);
  });

  it('should take the topic folders from the option', async () => {
    addFile('docs/agents/release.md');
    addFile('notes/build.md');
    expect(await lintFile('# AGENTS.md\n', { topicFolders: ['notes'] })).toEqual(['1: notes/build.md']);
  });

  it('should look beside a nested file', async () => {
    addFile('docs/agents/release.md');
    addFile('packages/one/docs/agents/build.md');
    expect(await lintFile('# AGENTS.md\n', true, 'packages/one/AGENTS.md')).toEqual(['1: docs/agents/build.md']);
  });

  it.each(['README.md', 'MY-AGENTS.md'])('should not read %s', async (path) => {
    addFile('docs/agents/release.md');
    expect(await lintFile('# Long\n', { maxCharacters: 1 }, path)).toEqual([]);
  });
});
