/**
 * @file
 *
 * ESLint rule: prefer-default-parameters
 *
 * `unicorn/prefer-default-parameters`, reporting only: its fix is offered as a suggestion.
 *
 * Unicorn fixes `const { a } = x; f(a ?? '');` to `const { a = '' } = x; f(a);`. `??` covers `null` and `undefined`, and
 * a default value covers `undefined` alone. Unicorn trusts the declared type to rule `null` out, but a type written for
 * parsed JSON, YAML or another program's output is a claim nothing checks, so where the data holds a `null` the type
 * leaves out, `lint:fix` lost the fallback with no type error. A person who knows the data applies the suggestion.
 */

import type { Rule } from 'eslint';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import eslintPluginUnicorn from 'eslint-plugin-unicorn';

/**
 * The message id of the suggestion that carries the edit unicorn would have applied as a fix.
 */
export const SUGGESTION_MESSAGE_ID = 'moveDefaultCoveringUndefinedOnly';

const unicornRule = ensureNonNullable(ensureNonNullable(eslintPluginUnicorn.rules)['prefer-default-parameters']) as Rule.RuleModule;
const { fixable: _fixable, ...unicornMeta } = ensureNonNullable(unicornRule.meta);

/**
 * ESLint rule reporting what `unicorn/prefer-default-parameters` reports, and never fixing it unasked.
 */
export const preferDefaultParameters: Rule.RuleModule = {
  create(context) {
    const reportingContext: Rule.RuleContext = Object.create(context, {
      report: {
        value(descriptor: Rule.ReportDescriptor): void {
          context.report(withFixAsSuggestion(descriptor));
        }
      }
    });

    return unicornRule.create(reportingContext);
  },
  meta: {
    ...unicornMeta,
    docs: {
      description: 'Prefer a default value in the declaration over a fallback or a reassignment, without fixing it unasked'
    },
    messages: {
      ...unicornMeta.messages,
      [SUGGESTION_MESSAGE_ID]: 'Move the default value to the declaration. It then covers undefined only, so check first that the value is never null at runtime, whatever its type says.'
    }
  }
};

function withFixAsSuggestion(descriptor: Rule.ReportDescriptor): Rule.ReportDescriptor {
  const { fix, ...rest } = descriptor;
  return fix ? { ...rest, suggest: [{ fix, messageId: SUGGESTION_MESSAGE_ID }] } : descriptor;
}
