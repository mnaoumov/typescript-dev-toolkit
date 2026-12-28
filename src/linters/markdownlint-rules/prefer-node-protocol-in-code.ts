/**
 * @file
 *
 * markdownlint rule: `prefer-node-protocol-in-code`.
 *
 * Reports a built-in Node.js module that a code block names without its `node:` prefix: `import fs from 'fs'`,
 * `import('fs/promises')`, `require('path')`. It is the documentation half of `unicorn/prefer-node-protocol`, which the
 * shared ESLint configuration keeps on for source files and which never sees a Markdown file. A reader copies an example
 * as it stands, so an example that names `fs` teaches the spelling the linter then reports.
 *
 * Every code block is read, whatever its info string says. A shell block holding `node -e "require('fs')"` and an
 * Obsidian `code-button` block are examples too, and the patterns are JavaScript's own, so they match nothing in another
 * language. Prose and inline code are left alone, because they often name the bare spelling in order to discuss it.
 *
 * A member call such as `window.require('fs')` is reported too, as `typescript-dev-toolkit/prefer-node-protocol-in-member-require`
 * does in source files.
 *
 * A block that has to show the bare spelling is wrapped in `markdownlint-disable` / `markdownlint-enable` comments.
 */

import type {
  MicromarkToken,
  Rule,
  RuleOnError,
  RuleParams
} from 'markdownlint';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { isBuiltin } from 'node:module';

/**
 * The rule's name, as it is spelled in a `markdownlint-cli2` configuration.
 */
export const PREFER_NODE_PROTOCOL_IN_CODE_RULE_NAME = 'prefer-node-protocol-in-code';

/**
 * The micromark token type that holds one line of a fenced or an indented code block, without the block's own indent or
 * blockquote markers.
 */
const CODE_LINE_TOKEN_TYPE = 'codeFlowValue';

/**
 * Matches everything up to and including the quote that opens a module name, and looks ahead for the name. A match
 * therefore ends exactly where the prefix belongs.
 *
 * `from` counts only after a closing brace or an `import` / `export` on the same line, because a bare `from "events"` is
 * also SQL.
 */
const MODULE_REFERENCE_REG_EXP = /(?:\}\s*from|\b(?:import|export)\s[^'"]*\bfrom|(?<![\w$.])import|(?<![\w$.])import\s*\(|(?<![\w$])require(?:\.resolve)?\s*(?:\?\.\s*)?\()\s*['"](?=(?<moduleName>[\w/]+)['"])/g;

/**
 * The prefix the rule asks for.
 */
const NODE_PROTOCOL = 'node:';

/**
 * Walks the tokens and reports each bare built-in module on the code lines among them.
 *
 * @param tokens - The tokens to walk.
 * @param onError - The markdownlint callback that records a finding.
 */
function reportBareBuiltins(tokens: readonly MicromarkToken[], onError: RuleOnError): void {
  for (const token of tokens) {
    reportBareBuiltins(token.children, onError);

    if (token.type !== CODE_LINE_TOKEN_TYPE) {
      continue;
    }

    for (const match of token.text.matchAll(MODULE_REFERENCE_REG_EXP)) {
      const moduleName = ensureNonNullable(match.groups?.['moduleName']);
      if (!isBuiltin(moduleName)) {
        continue;
      }

      const editColumn = token.startColumn + match.index + match[0].length;
      onError({
        context: moduleName,
        detail: `Write '${NODE_PROTOCOL}${moduleName}'`,
        fixInfo: {
          editColumn,
          insertText: NODE_PROTOCOL
        },
        lineNumber: token.startLine,
        range: [editColumn, moduleName.length]
      });
    }
  }
}

/**
 * A markdownlint rule requiring the `node:` prefix on every built-in Node.js module a code block imports.
 */
export const preferNodeProtocolInCodeRule: Rule = {
  description: 'Built-in Node.js module is named without the `node:` prefix in a code block',
  function: (params: RuleParams, onError: RuleOnError): void => {
    reportBareBuiltins(params.parsers.micromark.tokens, onError);
  },
  names: [PREFER_NODE_PROTOCOL_IN_CODE_RULE_NAME],
  parser: 'micromark',
  tags: ['code']
};
