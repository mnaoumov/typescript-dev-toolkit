/**
 * @file
 *
 * ESLint rule: prefer-noop-async
 *
 * Reports `await Promise.resolve()` and suggests replacing it with
 * `await noopAsync()` for consistency and readability.
 *
 * The fix reuses a visible value import from `@mnaoumov/typescript-lib/function`,
 * or adds a collision-free import. Scripts without one retain the diagnostic only.
 *
 * A file with no such import is reported only when the nearest `package.json` declares
 * `@mnaoumov/typescript-lib`, because the added import would otherwise fail
 * `import-x/no-extraneous-dependencies` in a project that does not depend on it.
 */
import type { TSESTree } from '@typescript-eslint/utils';
import type {
  Rule,
  Scope
} from 'eslint';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  existsSync,
  readFileSync
} from 'node:fs';
// `node:path`, not the POSIX helpers of `@mnaoumov/typescript-lib/path`: ESLint hands a Windows file name with
// backslashes, which those read as a relative path.
import {
  dirname,
  join,
  resolve
} from 'node:path';

import {
  findVisibleImportName,
  getUnusedName,
  insertImport
} from './import-fix.ts';
import { toTSESTreeNode } from './ts-estree-node.ts';

const LIBRARY_PACKAGE = '@mnaoumov/typescript-lib';
const FUNCTION_MODULE = `${LIBRARY_PACKAGE}/function`;
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const libraryDependencyCache = new Map<string, boolean>();
/**
Message ID reported when `Promise.resolve()` is used for an async no-op instead of `noopAsync()`.
 */
export const MESSAGE_ID = 'preferNoopAsync';

/**
 * ESLint rule preferring `noopAsync()` over `Promise.resolve()` for an async no-op.
 */
export const preferNoopAsync: Rule.RuleModule = {
  create(context) {
    return {
      'CallExpression'(node: Rule.Node): void {
        const callNode = toTSESTreeNode(node) as TSESTree.CallExpression;

        if (!isPromiseResolveWithNoArguments(callNode) || isLocallyBoundPromise(context.sourceCode.getScope(node), callNode)) {
          return;
        }

        const sourceCode = context.sourceCode;
        const importedName = findVisibleImportName({ importedName: 'noopAsync', moduleName: FUNCTION_MODULE, node, sourceCode });
        if (importedName === null && !doesDependOnLibrary(dirname(resolve(context.filename)))) {
          return;
        }

        context.report({
          fix(fixer) {
            if (importedName !== null) {
              return fixer.replaceText(node, `${importedName}()`);
            }

            // A script cannot accept an ESM import. Leave its diagnostic for a manual edit.
            if (sourceCode.ast.sourceType !== 'module') {
              return null;
            }
            const name = getUnusedName(sourceCode, 'noopAsync');
            const binding = name === 'noopAsync' ? name : `noopAsync as ${name}`;
            return [
              insertImport(fixer, sourceCode, `import { ${binding} } from '${FUNCTION_MODULE}';`),
              fixer.replaceText(node, `${name}()`)
            ];
          },
          messageId: MESSAGE_ID,
          node
        });
      }
    };
  },
  meta: {
    docs: {
      description: 'Prefer `noopAsync()` over `Promise.resolve()`'
    },
    fixable: 'code',
    messages: {
      [MESSAGE_ID]: 'Use `noopAsync()` instead of `Promise.resolve()` for async no-ops.'
    },
    schema: [],
    type: 'suggestion'
  }
};

/**
 * Checks whether a `package.json` declares `@mnaoumov/typescript-lib` in any of its dependency fields.
 *
 * @param packageJsonPath - The path of the `package.json`.
 * @returns `true` if it declares the package; `false` if it does not or cannot be parsed.
 */
function doesDeclareLibrary(packageJsonPath: string): boolean {
  let packageJson: unknown;
  try {
    packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
  } catch {
    // An unreadable or malformed `package.json` declares nothing.
    return false;
  }
  if (typeof packageJson !== 'object' || packageJson === null) {
    return false;
  }
  const record = packageJson as Record<string, unknown>;
  return DEPENDENCY_FIELDS.some((field) => {
    const dependencies = record[field];
    return typeof dependencies === 'object' && dependencies !== null && Object.hasOwn(dependencies, LIBRARY_PACKAGE);
  });
}

/**
 * Checks whether the nearest `package.json` at or above a folder declares `@mnaoumov/typescript-lib`. The nearest
 * one decides, as it does for `import-x/no-extraneous-dependencies`.
 *
 * @param folder - The folder to start the search from.
 * @returns `true` if the nearest `package.json` declares the package; `false` if it does not, cannot be parsed,
 * or none exists.
 */
function doesDependOnLibrary(folder: string): boolean {
  const cached = libraryDependencyCache.get(folder);
  if (cached !== undefined) {
    return cached;
  }
  let doesDepend: boolean;
  const packageJsonPath = join(folder, 'package.json');
  if (existsSync(packageJsonPath)) {
    doesDepend = doesDeclareLibrary(packageJsonPath);
  } else {
    const parent = dirname(folder);
    doesDepend = parent !== folder && doesDependOnLibrary(parent);
  }
  libraryDependencyCache.set(folder, doesDepend);
  return doesDepend;
}

/**
 * Checks whether the `Promise` of a `Promise.resolve()` call resolves to a binding the code declares itself,
 * such as a local variable, a parameter or an import, rather than the global.
 *
 * @param scope - The scope enclosing the call.
 * @param node - The `Promise.resolve()` call expression.
 * @returns `true` if `Promise` is bound by a declaration in the code.
 */
function isLocallyBoundPromise(scope: Scope.Scope, node: TSESTree.CallExpression): boolean {
  const callee = node.callee as TSESTree.MemberExpression;
  const reference = ensureNonNullable(scope.references.find((candidate) => toTSESTreeNode(candidate.identifier) === callee.object));
  // A global `Promise` resolves to a variable without definitions, or to nothing when no globals are configured.
  return (reference.resolved?.defs.length ?? 0) > 0;
}

/**
 * Checks whether a call expression is `Promise.resolve()` with no arguments.
 *
 * @param node - The call expression node.
 * @returns `true` if the node is `Promise.resolve()` with no arguments.
 */
function isPromiseResolveWithNoArguments(node: TSESTree.CallExpression): boolean {
  const callee = node.callee;

  /* eslint-disable @typescript-eslint/no-unsafe-enum-comparison -- AST node type string literals match the TSESTree enum values. */
  return node.arguments.length === 0
    && callee.type === 'MemberExpression'
    && callee.object.type === 'Identifier' && callee.object.name === 'Promise'
    && callee.property.type === 'Identifier' && callee.property.name === 'resolve';
  /* eslint-enable @typescript-eslint/no-unsafe-enum-comparison -- AST node type string literals match the TSESTree enum values. */
}
