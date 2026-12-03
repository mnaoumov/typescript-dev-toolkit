/**
 * @file
 *
 * The ESLint formatter `lint` passes. It prints what ESLint's own `stylish` formatter prints, then every deprecated
 * rule the configuration turns on. ESLint reports those rules on each result and its own formatter never shows them.
 */

import { ESLint } from 'eslint';

// The `lint` function looks for this line, so `src/linters/eslint.ts` holds the same text.
const DEPRECATED_RULES_HEADING = 'The ESLint configuration turns on deprecated rules:';

export default async function format(results, context) {
  const stylish = await new ESLint({ cwd: context.cwd, overrideConfigFile: true }).loadFormatter('stylish');
  const findings = await stylish.format(results, context);
  const lines = describeDeprecatedRules(results);
  return lines.length === 0 ? findings : [findings, DEPRECATED_RULES_HEADING, ...lines, ''].join('\n');
}

function describeDeprecatedRules(results) {
  const replacementsByRule = new Map();
  for (const { usedDeprecatedRules } of results) {
    for (const { info, replacedBy, ruleId } of usedDeprecatedRules) {
      replacementsByRule.set(ruleId, getReplacementNames(info, replacedBy));
    }
  }

  return [...replacementsByRule.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ruleId, replacements]) => replacements.length === 0 ? `  ${ruleId}` : `  ${ruleId}, replaced by ${replacements.join(', ')}`);
}

// A rule with the current `meta.deprecated` object names its replacements there. An older one lists rule names only.
function getReplacementNames(info, replacedBy) {
  return info?.replacedBy?.map(({ plugin, rule }) => rule?.name ?? plugin?.name).filter(Boolean) ?? replacedBy;
}
