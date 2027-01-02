/**
 * @file
 *
 * markdownlint rule: `agents-file-shape`.
 *
 * Holds an `AGENTS.md` to a size a coding agent can load whole into every session. The file keeps what every edit needs,
 * and each topic stands in a file of its own under `docs/agents/` or `.agents/docs/`, with a line in `AGENTS.md` that
 * says when to read it. Two findings:
 *
 * - the file has more than `maxCharacters` characters, {@link DEFAULT_MAX_CHARACTERS} by default;
 * - it does not name a topic file that stands beside it, so no session would ever read that file.
 *
 * A topic file counts as named when `AGENTS.md` holds its file name, with or without `.md`, so a list of names needs no
 * full path for each. A link to a topic file that does not exist is `relative-links`'s to report.
 *
 * Every `AGENTS.md` is read, a nested one included, and its topic folders are looked up in its own folder. No autofix:
 * which text is a topic needs judgement.
 */

import type {
  Rule,
  RuleOnError,
  RuleParams
} from 'markdownlint';

import {
  existsSync,
  readdirSync
} from 'node:fs';
import {
  basename,
  dirname,
  join,
  resolve
} from 'node:path';

/**
 * The rule's name, as it is spelled in a `markdownlint-cli2` configuration.
 */
export const AGENTS_FILE_SHAPE_RULE_NAME = 'agents-file-shape';

/**
 * The most characters an `AGENTS.md` may have by default. Claude Code warns about an instruction file from this size on.
 */
export const DEFAULT_MAX_CHARACTERS = 40_000;

/**
 * The folders whose Markdown files are topic files by default, as paths from the folder of the `AGENTS.md`.
 */
export const DEFAULT_TOPIC_FOLDERS: readonly string[] = ['.agents/docs', 'docs/agents'];

/**
 * The options of the rule.
 */
export interface AgentsFileShapeRuleOptions {
  /**
   * The most characters an `AGENTS.md` may have, {@link DEFAULT_MAX_CHARACTERS} by default.
   */
  readonly maxCharacters?: number;

  /**
   * The folders whose Markdown files are topic files, as paths from the folder of the `AGENTS.md`, instead of
   * {@link DEFAULT_TOPIC_FOLDERS}.
   */
  readonly topicFolders?: readonly string[];
}

const AGENTS_FILE_NAME = 'AGENTS.md';

const MARKDOWN_EXTENSION = '.md';

/**
 * A file name or a bare name, read whole, so `release` is not found inside `release-notes.md`.
 */
const NAME_REG_EXP = /[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*/gu;

/**
 * A markdownlint rule holding an `AGENTS.md` to its size, and to naming every topic file.
 */
export const agentsFileShapeRule: Rule = {
  description: 'AGENTS.md is short enough to load into every session and names every topic file',
  function: (params: RuleParams, onError: RuleOnError): void => {
    if (basename(params.name) !== AGENTS_FILE_NAME) {
      return;
    }

    // The markdownlint engine hands an enabled rule its configuration object, or an empty one when the rule is merely `true`.
    const options = params.config as AgentsFileShapeRuleOptions;
    const maxCharacters = options.maxCharacters ?? DEFAULT_MAX_CHARACTERS;
    const topicFolders = options.topicFolders ?? DEFAULT_TOPIC_FOLDERS;

    const text = [...params.frontMatterLines, ...params.lines].join('\n');
    if (text.length > maxCharacters) {
      onError({
        detail: `The file has ${String(text.length)} characters, over ${String(maxCharacters)}: move topic text into a topic file, such as \`docs/agents/<topic>.md\`, with a line here that says when to read it`,
        lineNumber: 1
      });
    }

    const names = new Set(text.match(NAME_REG_EXP));
    for (const topicPath of findTopicPaths(dirname(resolve(params.name)), topicFolders)) {
      const fileName = basename(topicPath);
      if (!names.has(fileName) && !names.has(basename(fileName, MARKDOWN_EXTENSION))) {
        onError({
          context: topicPath,
          detail: 'Add a line that names this topic file and says when to read it',
          lineNumber: 1
        });
      }
    }
  },
  names: [AGENTS_FILE_SHAPE_RULE_NAME],
  parser: 'none',
  tags: ['agents']
};

function findTopicPaths(folder: string, topicFolders: readonly string[]): string[] {
  return topicFolders
    .filter((topicFolder) => existsSync(join(folder, topicFolder)))
    .flatMap((topicFolder) =>
      readdirSync(join(folder, topicFolder), { encoding: 'utf-8', recursive: true })
        .filter((path) => path.endsWith(MARKDOWN_EXTENSION))
        .map((path) => `${topicFolder}/${path.replaceAll('\\', '/')}`)
    )
    .sort();
}
