/**
 * @file
 *
 * Finds where a package still runs TypeScript through `jiti`. Node strips the types of a `.ts` file itself, so
 * `node scripts/build.ts` needs no loader, and this package does not install `jiti`: a script that runs it works only
 * for as long as something else happens to bring it.
 */

import {
  readdir,
  readFile
} from 'node:fs/promises';
import { join } from 'node:path';

const PACKAGE_JSON_FILE_NAME = 'package.json';
const WORKFLOWS_FOLDER = '.github/workflows';

/**
 * The command at the start of a command line, or after `npx`, a shell operator, a quote or an environment variable.
 */
const JITI_COMMAND_REG_EXP = /(?:^|[\s"'&;|])jiti(?:@[\w.^~-]+)?\s+\S/m;
const JITI_IMPORT_REG_EXP = /(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*["']jiti(?:\/[^"']*)?["']/;
const CONFIG_FILE_REG_EXP = /\.[cm]?[jt]s$/;
const WORKFLOW_FILE_REG_EXP = /\.ya?ml$/;
const YAML_COMMENT_REG_EXP = /^\s*#.*$/gm;

interface PackageJsonScriptsJson {
  readonly scripts?: unknown;
}

/**
 * Finds the npm scripts, the GitHub workflows and the config files at the top of a package that run `jiti`.
 *
 * @param folder - The folder holding the `package.json`.
 * @returns A {@link Promise} that resolves to what runs `jiti`, one description per file; empty when nothing does.
 */
export async function findJitiUsages(folder: string): Promise<string[]> {
  const usages: string[] = [];

  const scriptNames = findJitiScripts(await readText(join(folder, PACKAGE_JSON_FILE_NAME)));
  if (scriptNames.length > 0) {
    usages.push(`${PACKAGE_JSON_FILE_NAME} scripts ${scriptNames.join(', ')}`);
  }

  for (const name of await listFiles(folder, CONFIG_FILE_REG_EXP)) {
    if (JITI_IMPORT_REG_EXP.test(await readText(join(folder, name)))) {
      usages.push(name);
    }
  }

  for (const name of await listFiles(join(folder, WORKFLOWS_FOLDER), WORKFLOW_FILE_REG_EXP)) {
    const text = await readText(join(folder, WORKFLOWS_FOLDER, name));
    if (JITI_COMMAND_REG_EXP.test(text.replaceAll(YAML_COMMENT_REG_EXP, ''))) {
      usages.push(`${WORKFLOWS_FOLDER}/${name}`);
    }
  }

  return usages;
}

function findJitiScripts(packageJsonText: string): string[] {
  let scripts: unknown;
  try {
    scripts = (JSON.parse(packageJsonText) as null | PackageJsonScriptsJson)?.scripts;
  } catch {
    return [];
  }
  return Object.entries(scripts ?? {})
    .filter(([, command]) => typeof command === 'string' && JITI_COMMAND_REG_EXP.test(command))
    .map(([name]) => name);
}

async function listFiles(folder: string, regExp: RegExp): Promise<string[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return entries.filter((entry) => entry.isFile() && regExp.test(entry.name)).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf-8');
  } catch {
    return '';
  }
}
