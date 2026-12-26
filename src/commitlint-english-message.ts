/**
 * @file
 *
 * A commitlint rule that refuses a commit message with a line written in a non-Latin script — in its header, its body
 * or its footer.
 *
 * The release refuses such a line in the changelog section it is about to publish, but by then the commit is pushed and
 * can only be worked around with hand-written notes. The commit-msg hook is the one point where it can still be fixed.
 */

import type {
  Plugin,
  RuleOutcome,
  SyncRule
} from '@commitlint/types';

import { findNonEnglishLines } from './non-english-lines.ts';

/**
 * The name the rule is registered under.
 */
export const ENGLISH_MESSAGE_RULE_NAME = 'typescript-dev-toolkit/english-message';

type Commit = Parameters<SyncRule>[0];

/**
 * Checks the whole commit message — header, body and footer — for lines written in a non-Latin script.
 *
 * Only the `always` condition is meaningful, so `never` is treated the same way rather than inverted.
 *
 * @param commit - The parsed commit.
 * @returns The rule outcome, naming each offending line.
 */
export function englishMessageRule(commit: Commit): RuleOutcome {
  const text = [commit.header, commit.body, commit.footer].filter((part) => part !== null).join('\n\n');
  const lines = findNonEnglishLines(text);
  if (lines.length === 0) {
    return [true];
  }

  return [
    false,
    `the commit message must be in English, because it ships in the changelog. Translate these lines (an issue title too), or quote the original inside an English sentence:\n${lines.join('\n')}`
  ];
}

/**
 * The commitlint plugin carrying {@link englishMessageRule}.
 */
export const englishMessagePlugin: Plugin = {
  rules: {
    [ENGLISH_MESSAGE_RULE_NAME]: englishMessageRule
  }
};
