/**
 * @file
 *
 * ESLint rule: no-top-level-global
 *
 * Reports code that adds, changes or deletes a top-level property of `window`, `globalThis` or `self` other than the
 * project's own namespace object. Everything a project keeps on the global object lives under one namespace object it
 * owns (`window.__obsidianLib.registry`, never `window.__registry`): one name can collide instead of many, one reset
 * clears it, one `declare global` block types it, and DevTools lists it in one place.
 *
 * It reports an assignment (`=`, a compound or logical assignment), an update (`++`, `--`), a `delete`,
 * `Reflect.set` / `Reflect.defineProperty` / `Reflect.deleteProperty`, `Object.defineProperty`, and the keys of an
 * object literal passed to `Object.assign` / `Object.defineProperties`. Reading a global is never reported, and neither
 * is a write below the top level (`window.__obsidianLib.x = 1` writes a property of the namespace).
 *
 * The allowed names come from the `namespaces` option. Without it, the one allowed name is `__` plus the camelCase of
 * the nearest `package.json` `name`, scope dropped: `@mnaoumov/obsidian-lib` gives `__obsidianLib`.
 *
 * A property the host already owns is not reported, because overwriting or stubbing it defines nothing new
 * (`window.activeWindow`, `globalThis.app`, `window.open`). With type information, a property counts as host-owned when
 * the global object's type declares it in a default library file (`lib.dom.d.ts`) or in a dependency (`@types/node`,
 * `obsidian.d.ts`, any `declare global` under `node_modules`), or when such a file declares it as a global `let` or
 * `const` (`obsidian.d.ts`'s `activeWindow` and `activeDocument`), which TypeScript never makes a property of
 * `typeof globalThis`. A property only the project's own files declare (its own `declare global` block, `var` or `let`)
 * is still reported. Without type information every write is reported.
 *
 * Apart from that, the check is syntactic. A key is checked only when it is known statically: an identifier, a string or a template
 * literal without expressions, or a `const` initialized with one of those. A global object reached through another
 * variable (`const g = globalThis; g.x = 1`) is not followed, and neither is a local binding named `window`, `self` or
 * `globalThis`.
 */

import type {
  ParserServicesWithTypeInformation,
  TSESTree
} from '@typescript-eslint/utils';
import type {
  Rule,
  Scope
} from 'eslint';
import type { Declaration } from 'typescript';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { AST_NODE_TYPES } from '@typescript-eslint/utils';
import {
  existsSync,
  readFileSync
} from 'node:fs';
// `node:path`, not the POSIX helpers of `@mnaoumov/typescript-lib/path`: ESLint hands a Windows file name with
// backslashes, which those read as a relative path, and their `dirname` walks a drive root up to `.`.
import {
  dirname,
  join,
  resolve
} from 'node:path';
import { SymbolFlags } from 'typescript';

import { toTSESTreeNode } from './ts-estree-node.ts';

/**
 * Message ID reported for a top-level global, when the allowed namespaces are known.
 */
export const TOP_LEVEL_GLOBAL_MESSAGE_ID = 'topLevelGlobal';

/**
 * Message ID reported for a top-level global, when no namespace is allowed (no option and no `package.json` name).
 */
export const TOP_LEVEL_GLOBAL_NO_NAMESPACE_MESSAGE_ID = 'topLevelGlobalNoNamespace';

/**
 * The options of the `no-top-level-global` rule.
 */
export interface NoTopLevelGlobalOptions {
  /**
   * The top-level global names the project may define. When omitted, the one name derived from the nearest
   * `package.json` `name` by {@link toGlobalNamespaceName}.
   */
  readonly namespaces?: readonly string[];
}

const GLOBAL_OBJECT_NAMES = new Set(['globalThis', 'self', 'window']);
const REFLECT_KEYED_METHOD_NAMES = new Set(['defineProperty', 'deleteProperty', 'set']);
const OBJECT_KEYED_METHOD_NAMES = new Set(['defineProperty']);
const OBJECT_LITERAL_METHOD_NAMES = new Set(['assign', 'defineProperties']);

const WRAPPER_NODE_TYPES = new Set<AST_NODE_TYPES>([
  AST_NODE_TYPES.ChainExpression,
  AST_NODE_TYPES.TSAsExpression,
  AST_NODE_TYPES.TSNonNullExpression,
  AST_NODE_TYPES.TSSatisfiesExpression,
  AST_NODE_TYPES.TSTypeAssertion
]);

const packageNameCache = new Map<string, null | string>();

/**
 * ESLint rule reporting a top-level global outside the project's namespace object.
 */
export const noTopLevelGlobal: Rule.RuleModule = {
  create(context) {
    const options = (context.options[0] ?? {}) as NoTopLevelGlobalOptions;
    const namespaces = options.namespaces ?? getDefaultNamespaces(context.filename);
    const allowedNames = new Set(namespaces);
    const services = context.sourceCode.parserServices as Partial<ParserServicesWithTypeInformation>;

    return {
      AssignmentExpression(node: Rule.Node): void {
        reportMemberTarget((toTSESTreeNode(node) as TSESTree.AssignmentExpression).left);
      },
      CallExpression(node: Rule.Node): void {
        reportCall(toTSESTreeNode(node) as TSESTree.CallExpression);
      },
      UnaryExpression(node: Rule.Node): void {
        const unary = toTSESTreeNode(node) as TSESTree.UnaryExpression;
        if (unary.operator === 'delete') {
          reportMemberTarget(unary.argument);
        }
      },
      UpdateExpression(node: Rule.Node): void {
        reportMemberTarget((toTSESTreeNode(node) as TSESTree.UpdateExpression).argument);
      }
    };

    function reportCall(callNode: TSESTree.CallExpression): void {
      const callee = unwrap(callNode.callee);
      if (callee.type !== AST_NODE_TYPES.MemberExpression || callee.computed || callee.property.type !== AST_NODE_TYPES.Identifier) {
        return;
      }
      const ownerName = getGlobalBindingName(callee.object, ['Object', 'Reflect']);
      if (ownerName === null) {
        return;
      }
      const methodName = callee.property.name;
      const [target, ...rest] = callNode.arguments;
      if (target === undefined || target.type === AST_NODE_TYPES.SpreadElement) {
        return;
      }
      const globalObjectName = getGlobalBindingName(target, [...GLOBAL_OBJECT_NAMES]);
      if (globalObjectName === null) {
        return;
      }
      const globalObject = unwrap(target);
      const keyedMethodNames = ownerName === 'Reflect' ? REFLECT_KEYED_METHOD_NAMES : OBJECT_KEYED_METHOD_NAMES;
      if (keyedMethodNames.has(methodName)) {
        const [key] = rest;
        if (key !== undefined && key.type !== AST_NODE_TYPES.SpreadElement) {
          reportKey(globalObject, globalObjectName, getStaticValueKey(key), key);
        }
        return;
      }
      if (ownerName !== 'Object' || !OBJECT_LITERAL_METHOD_NAMES.has(methodName)) {
        return;
      }
      const sources = methodName === 'assign' ? rest : rest.slice(0, 1);
      for (const source of sources) {
        const objectLiteral = unwrap(source);
        if (objectLiteral.type !== AST_NODE_TYPES.ObjectExpression) {
          continue;
        }
        for (const property of objectLiteral.properties) {
          if (property.type === AST_NODE_TYPES.Property) {
            reportKey(globalObject, globalObjectName, getPropertyKey(property.key, property.computed), property.key);
          }
        }
      }
    }

    function reportKey(globalObject: TSESTree.Node, globalObjectName: string, key: null | string, reportNode: TSESTree.Node): void {
      if (key === null || allowedNames.has(key) || isHostOwnedProperty(globalObject, key)) {
        return;
      }
      if (namespaces.length === 0) {
        context.report({
          data: { object: globalObjectName, property: key },
          loc: reportNode.loc,
          messageId: TOP_LEVEL_GLOBAL_NO_NAMESPACE_MESSAGE_ID
        });
        return;
      }
      context.report({
        data: { namespaces: namespaces.map((name) => `\`${name}\``).join(', '), object: globalObjectName, property: key },
        loc: reportNode.loc,
        messageId: TOP_LEVEL_GLOBAL_MESSAGE_ID
      });
    }

    function reportMemberTarget(target: TSESTree.Node): void {
      const member = unwrap(target);
      if (member.type !== AST_NODE_TYPES.MemberExpression) {
        return;
      }
      const globalObjectName = getGlobalBindingName(member.object, [...GLOBAL_OBJECT_NAMES]);
      if (globalObjectName === null) {
        return;
      }
      reportKey(unwrap(member.object), globalObjectName, getPropertyKey(member.property, member.computed), member.property);
    }

    function isHostOwnedProperty(globalObject: TSESTree.Node, key: string): boolean {
      const { esTreeNodeToTSNodeMap, program } = services;
      if (!program || !esTreeNodeToTSNodeMap) {
        return false;
      }
      const checker = program.getTypeChecker();
      const globalObjectType = checker.getTypeAtLocation(esTreeNodeToTSNodeMap.get(globalObject));
      const declarations: Declaration[] = [...(checker.getPropertyOfType(globalObjectType, key)?.declarations ?? [])];
      // A global `let` / `const` (`declare global { let activeWindow: Window }` in `obsidian.d.ts`) is never a property
      // of `typeof globalThis`, so it is looked up as a name of the global scope: no location means no local binding.
      const globalBlockScopedVariable = checker.resolveName(key, undefined, SymbolFlags.BlockScopedVariable, false);
      declarations.push(...(globalBlockScopedVariable?.declarations ?? []));
      return declarations.some((declaration) => {
        const sourceFile = declaration.getSourceFile();
        return program.isSourceFileDefaultLibrary(sourceFile) || program.isSourceFileFromExternalLibrary(sourceFile)
          || sourceFile.fileName.replaceAll('\\', '/').includes('/node_modules/');
      });
    }

    function getPropertyKey(key: TSESTree.Node, isComputed: boolean): null | string {
      if (!isComputed) {
        return key.type === AST_NODE_TYPES.Identifier ? key.name : getStaticValueKey(key);
      }
      return getStaticValueKey(key);
    }

    function getStaticValueKey(node: TSESTree.Node): null | string {
      const value = unwrap(node);
      if (value.type === AST_NODE_TYPES.Literal) {
        return typeof value.value === 'string' || typeof value.value === 'number' ? String(value.value) : null;
      }
      if (value.type === AST_NODE_TYPES.TemplateLiteral) {
        return value.expressions.length === 0 ? value.quasis.map((quasi) => quasi.value.cooked).join('') : null;
      }
      if (value.type !== AST_NODE_TYPES.Identifier) {
        return null;
      }
      const variable = findVariable(value, value.name);
      const definition = variable?.defs[0];
      if (variable?.defs.length !== 1 || definition?.type !== 'Variable' || definition.parent.kind !== 'const') {
        return null;
      }
      const declarator = castTo<TSESTree.VariableDeclarator>(definition.node);
      return declarator.init === null || declarator.init.type === AST_NODE_TYPES.Identifier ? null : getStaticValueKey(declarator.init);
    }

    function getGlobalBindingName(node: TSESTree.Node, names: readonly string[]): null | string {
      const identifier = unwrap(node);
      if (identifier.type !== AST_NODE_TYPES.Identifier || !names.includes(identifier.name)) {
        return null;
      }
      const variable = findVariable(identifier, identifier.name);
      return variable === null || variable.defs.length === 0 ? identifier.name : null;
    }

    function findVariable(node: TSESTree.Node, name: string): null | Scope.Variable {
      for (let scope: null | Scope.Scope = context.sourceCode.getScope(castTo<Rule.Node>(node)); scope !== null; scope = scope.upper) {
        const variable = scope.set.get(name);
        if (variable !== undefined) {
          return variable;
        }
      }
      return null;
    }
  },
  meta: {
    docs: {
      description: 'Disallow adding a top-level property to `window`, `globalThis` or `self` outside the project\'s namespace object'
    },
    messages: {
      [TOP_LEVEL_GLOBAL_MESSAGE_ID]: '`{{object}}.{{property}}` is a top-level global. Keep the project\'s globals as properties of its namespace object ({{namespaces}}).',
      [TOP_LEVEL_GLOBAL_NO_NAMESPACE_MESSAGE_ID]: '`{{object}}.{{property}}` is a top-level global. Keep the project\'s globals under one namespace object, named in this rule\'s `namespaces` option, since no `package.json` name was found to derive it from.'
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          namespaces: {
            items: { type: 'string' },
            type: 'array',
            uniqueItems: true
          }
        },
        type: 'object'
      }
    ],
    type: 'problem'
  }
};

/**
 * Derives a project's global namespace name from its npm package name: `__` plus the camelCase of the name, scope
 * dropped.
 *
 * @param packageName - The npm package name, such as `@mnaoumov/obsidian-lib`.
 * @returns The namespace name, such as `__obsidianLib`, or `null` when the name holds no letter or digit.
 */
export function toGlobalNamespaceName(packageName: string): null | string {
  const unscopedName = packageName.replace(/^@[^/]*\//u, '');
  const words = unscopedName.split(/[^\dA-Za-z]+/u).filter((word) => word !== '');
  if (words.length === 0) {
    return null;
  }
  const camelCase = words.map((word, index) => {
    const first = index === 0 ? word.charAt(0).toLowerCase() : word.charAt(0).toUpperCase();
    return first + word.slice(1);
  }).join('');
  return `__${camelCase}`;
}

function findPackageName(folder: string): null | string {
  const cached = packageNameCache.get(folder);
  if (cached !== undefined) {
    return cached;
  }
  let name: null | string = null;
  const packageJsonPath = join(folder, 'package.json');
  if (existsSync(packageJsonPath)) {
    name = readPackageName(packageJsonPath);
  }
  if (name === null) {
    const parent = dirname(folder);
    name = parent === folder ? null : findPackageName(parent);
  }
  packageNameCache.set(folder, name);
  return name;
}

function getDefaultNamespaces(filename: string): string[] {
  const packageName = findPackageName(dirname(resolve(filename)));
  const namespace = packageName === null ? null : toGlobalNamespaceName(packageName);
  return namespace === null ? [] : [namespace];
}

function readPackageName(packageJsonPath: string): null | string {
  try {
    const packageJson: unknown = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
    if (typeof packageJson === 'object' && packageJson !== null && 'name' in packageJson && typeof packageJson.name === 'string') {
      return packageJson.name;
    }
  } catch {
    // An unreadable or malformed `package.json` names no package; the search goes on above it.
  }
  return null;
}

function unwrap(node: TSESTree.Node): TSESTree.Node {
  let current = node;
  while (WRAPPER_NODE_TYPES.has(current.type)) {
    type WrapperNode =
      | TSESTree.ChainExpression
      | TSESTree.TSAsExpression
      | TSESTree.TSNonNullExpression
      | TSESTree.TSSatisfiesExpression
      | TSESTree.TSTypeAssertion;
    current = (current as WrapperNode).expression;
  }
  return current;
}
