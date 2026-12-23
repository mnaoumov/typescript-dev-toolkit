/**
 * @file
 *
 * ESLint rule: erasable-syntax-only
 *
 * Reports TypeScript syntax that has to be compiled rather than erased: an `enum`, a constructor parameter property, a
 * `namespace` that holds a value, `import x = ...` and `export = ...`. Node runs a `.ts` file by blanking its types out,
 * so it refuses a script holding any of these with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`.
 *
 * The compiler option `erasableSyntaxOnly` reports the same syntax, but for a whole `tsconfig.json`, which usually
 * covers the bundled sources too. A rule can be scoped to the files Node itself runs. It is a rule of its own rather
 * than entries of `no-restricted-syntax`, because a project that sets its own list there replaces the shared one.
 */

import type { TSESTree } from '@typescript-eslint/utils';
import type { Rule } from 'eslint';

import { AST_NODE_TYPES } from '@typescript-eslint/utils';

import { toTSESTreeNode } from './ts-estree-node.ts';

/**
 * Message ID reported for syntax Node cannot erase.
 */
export const NON_ERASABLE_SYNTAX_MESSAGE_ID = 'nonErasableSyntax';

const ENUM_REMEDY = 'Use an `as const` object and a type of the same name.';
const EXPORT_ASSIGNMENT_REMEDY = 'Use an ES `export`.';
const IMPORT_EQUALS_REMEDY = 'Use an ES `import`.';
const NAMESPACE_REMEDY = 'Export the members from a module.';
const PARAMETER_PROPERTY_REMEDY = 'Declare the field and assign it in the constructor.';

/**
 * ESLint rule reporting TypeScript syntax that Node's type stripping does not support.
 */
export const erasableSyntaxOnly: Rule.RuleModule = {
  create(context) {
    if (/\.d\.[cm]?ts$/.test(context.filename)) {
      return {};
    }

    return {
      TSEnumDeclaration(node: Rule.Node): void {
        report(node, 'An `enum`', ENUM_REMEDY);
      },
      TSExportAssignment(node: Rule.Node): void {
        report(node, '`export =`', EXPORT_ASSIGNMENT_REMEDY);
      },
      TSImportEqualsDeclaration(node: Rule.Node): void {
        const importNode = toTSESTreeNode(node) as TSESTree.TSImportEqualsDeclaration;
        if (importNode.importKind !== 'type') {
          report(node, '`import =`', IMPORT_EQUALS_REMEDY);
        }
      },
      TSModuleDeclaration(node: Rule.Node): void {
        const moduleNode = toTSESTreeNode(node) as TSESTree.TSModuleDeclaration;
        // A nested namespace is reported once, on the outermost one.
        if (hasValue(moduleNode) && !isInsideNamespace(moduleNode)) {
          report(node, 'A `namespace` that holds a value', NAMESPACE_REMEDY);
        }
      },
      TSParameterProperty(node: Rule.Node): void {
        report(node, 'A parameter property', PARAMETER_PROPERTY_REMEDY);
      }
    };

    function report(node: Rule.Node, syntax: string, remedy: string): void {
      if (!isAmbient(toTSESTreeNode(node))) {
        context.report({ data: { remedy, syntax }, messageId: NON_ERASABLE_SYNTAX_MESSAGE_ID, node });
      }
    }
  },
  meta: {
    docs: {
      description: 'Disallow TypeScript syntax that Node cannot erase when it runs a `.ts` file itself'
    },
    messages: {
      [NON_ERASABLE_SYNTAX_MESSAGE_ID]: '{{syntax}} cannot be erased, so Node refuses to run this file. {{remedy}}'
    },
    schema: [],
    type: 'problem'
  }
};

/**
 * Says whether a namespace compiles to code: a namespace of types alone is erased as a whole.
 *
 * @param node - The namespace.
 * @returns Whether it holds anything but types and ambient declarations.
 */
function hasValue(node: TSESTree.TSModuleDeclaration): boolean {
  return (node.body?.body ?? []).some((statement) => isValueStatement(statement)) && !isDeclared(node);
}

function isAmbient(node: TSESTree.Node): boolean {
  for (let current: TSESTree.Node | undefined = node; current; current = current.parent) {
    if (isDeclared(current)) {
      return true;
    }
  }
  return false;
}

function isDeclared(node: TSESTree.Node): boolean {
  return 'declare' in node && node.declare;
}

function isInsideNamespace(node: TSESTree.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === AST_NODE_TYPES.TSModuleDeclaration) {
      return true;
    }
  }
  return false;
}

function isValueStatement(statement: TSESTree.Node): boolean {
  if (statement.type === AST_NODE_TYPES.ExportNamedDeclaration) {
    return statement.declaration ? isValueStatement(statement.declaration) : statement.exportKind !== 'type';
  }
  if (statement.type === AST_NODE_TYPES.TSModuleDeclaration) {
    return hasValue(statement);
  }
  return statement.type !== AST_NODE_TYPES.TSInterfaceDeclaration
    && statement.type !== AST_NODE_TYPES.TSTypeAliasDeclaration
    && !isDeclared(statement);
}
