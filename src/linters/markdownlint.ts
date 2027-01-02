/**
 * @file
 *
 * Lint markdown documentation using `markdownlint-cli2` and `linkinator`.
 */

import { toArray } from '@mnaoumov/typescript-lib/async';
import { getLibDebugger } from '@mnaoumov/typescript-lib/debug';
import { basename } from '@mnaoumov/typescript-lib/path';
import { existsSync } from 'node:fs';
import {
  cp,
  glob,
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  join,
  matchesGlob,
  relative,
  resolve
} from 'node:path';

import type { LinkCheckSkipEntry } from '../link-check-skip.ts';

import { getBulkConcurrency } from '../bulk-concurrency.ts';
import { getNonIgnoredFiles } from '../git.ts';
import {
  getLinkCheckSkipWarnings,
  mergeLinkinatorSkipConfig,
  readLinkCheckSkipEntries
} from '../link-check-skip.ts';
import { resolveToolCommand } from '../package-manager.ts';
import { RepoPaths } from '../repo-paths.ts';
import {
  execFromRoot,
  getRootFolder,
  resolvePathFromRootSafe
} from '../root.ts';
import { getToleratedLinksOnlyFailure } from './linkinator-result.ts';
import {
  checkIsInNodeModules,
  NODE_MODULES_IGNORE_GLOB
} from './markdownlint-ignores.ts';

/**
 * Parameters for the {@link lint} function.
 */
export interface LintOptions {
  /**
   * The configuration file copied to the project root when the project has none. Without it,
   * `markdownlint-cli2` runs with its own defaults.
   */
  readonly defaultConfigFilePath?: string | undefined;

  /**
   * Globs, relative to the root folder, of markdown files to leave out of the `linkinator` pass only;
   * `markdownlint-cli2` still lints them.
   *
   * For a documentation site whose pages link to each other base-absolutely (`/<site-base>/guides/...`): those
   * links resolve only against the BUILT site, so `linkinator` reports each one as a 404, and the site's own
   * build is what checks them.
   *
   * @example `['docs/**']`
   */
  readonly linkCheckExcludeGlobs?: readonly string[] | undefined;

  /**
   * Optional file paths to lint. If omitted, lints the entire project.
   */
  readonly paths?: string[] | undefined;

  /**
   * Whether to fix linting issues automatically.
   *
   * @default `false`
   */
  readonly shouldFix?: boolean | undefined;
}

/**
 * Lint markdown documentation using `markdownlint-cli2` and `linkinator`.
 *
 * @param options - The {@link LintOptions}.
 */
export async function lint(options: LintOptions = {}): Promise<void> {
  const { defaultConfigFilePath, linkCheckExcludeGlobs = [], paths, shouldFix = false } = options;
  const configFiles = [
    RepoPaths.MarkdownlintCli2ConfigJsonc,
    RepoPaths.MarkdownlintCli2ConfigYaml,
    RepoPaths.MarkdownlintCli2ConfigCjs,
    RepoPaths.MarkdownlintCli2ConfigMjs,
    RepoPaths.MarkdownlintConfigJsonc,
    RepoPaths.MarkdownlintConfigJson,
    RepoPaths.MarkdownlintConfigYaml,
    RepoPaths.MarkdownlintConfigYml,
    RepoPaths.MarkdownlintConfigCjs,
    RepoPaths.MarkdownlintConfigMjs
  ];

  const doesConfigFileExist = configFiles.some((configFile) => {
    const configFilePath = resolvePathFromRootSafe({ path: configFile });
    return existsSync(configFilePath);
  });

  if (!doesConfigFileExist && defaultConfigFilePath) {
    getLibDebugger('markdownlint:lint')('markdownlint configuration file not found. Creating default config...');
    await cp(defaultConfigFilePath, resolvePathFromRootSafe({ path: basename(defaultConfigFilePath) }));
  }

  const rootFolder = getRootFolder() ?? process.cwd();
  // An explicit path inside a `node_modules` folder is dropped, as the whole-repo walk drops it: the shared nano-staged
  // config hands every staged file over by path, so a tracked vendored package's README was rewritten by `--fix` and
  // then failed the commit on its own upstream links. A list that empties lints nothing, since no paths means the repo.
  const explicitFiles = (paths ?? [])
    .map((path) => ({ path, relativePath: relative(rootFolder, path).replaceAll('\\', '/') || path }))
    .filter(({ relativePath }) => !checkIsInNodeModules(relativePath));
  if (paths?.length && explicitFiles.length === 0) {
    return;
  }

  const targets = explicitFiles.length > 0 ? explicitFiles.map(({ path }) => path) : [RepoPaths.CurrentFolder];
  await execFromRoot([...resolveToolCommand({ tool: 'markdownlint-cli2' }), ...(shouldFix ? ['--fix'] : []), { batchedArguments: targets }]);

  const mdFiles = explicitFiles.length > 0
    ? explicitFiles.map(({ relativePath }) => relativePath)
    : await getMarkdownFiles();
  const linkCheckFiles = mdFiles.filter((mdFile) => linkCheckExcludeGlobs.every((excludeGlob) => !matchesGlob(mdFile, excludeGlob)));
  // `linkinator` with no LOCATION prints its usage and exits non-zero, so a list emptied by the exclusions has nothing to check.
  if (linkCheckFiles.length === 0) {
    return;
  }
  const skipEntries = readLinkCheckSkipEntries();
  const skipConfigFolder = skipEntries.length > 0 ? await writeSkipConfig(skipEntries, linkCheckFiles, rootFolder) : null;
  try {
    await runLinkinator(linkCheckFiles, skipConfigFolder, rootFolder);
  } finally {
    if (skipConfigFolder !== null) {
      await rm(skipConfigFolder, { force: true, recursive: true });
    }
  }
}

/**
 * The git pathspec matching every markdown file in the repository, at any depth.
 */
const MARKDOWN_PATHSPEC = '*.md';
const LINK_CHECK_CONCURRENCY = 100;
const LINK_CHECK_TIMEOUT_IN_MILLISECONDS = 30_000;
const LINKINATOR_CONFIG_FILE_NAME = 'linkinator.config.json';
/**
 * Cloudflare's own answers when it cannot get one from the origin: unknown error, origin down, connection timed out,
 * origin unreachable, and a timeout. Like a 502, none says anything about the link.
 */
const CLOUDFLARE_ORIGIN_FAILURE_STATUS_CODES = ['520', '521', '522', '523', '524'] as const;

function describeToleratedStatus(status: string): string {
  switch (status) {
    case '0': {
      return 'the host did not answer';
    }
    case '500': {
      return 'the host failed with a server error';
    }
    default: {
      return 'the host refused or throttled the request';
    }
  }
}

/**
 * Lists the markdown files to hand to `linkinator`.
 *
 * `linkinator` takes a file list rather than an ignore configuration, so the gitignored files have to be
 * dropped before it is invoked. Git itself answers that (nested ignore files, `!` negations and all); the
 * hand-maintained glob exclusions below are only the fallback for a checkout without git, and they are the
 * very lists this indirection exists to stop from drifting.
 *
 * The `node_modules` filter is applied to the git-derived list too, and deliberately so: git only skips
 * what the repository asked it to skip, and a repository can deliberately TRACK a vendored `node_modules`
 * tree. That is the one exclusion `.gitignore` cannot answer — see `markdownlint-ignores.ts`. Applying it
 * here keeps `linkinator` in step with the markdownlint half, which ignores the same paths by glob.
 *
 * @returns A {@link Promise} that resolves with the markdown file paths, relative to the root folder.
 */
async function getMarkdownFiles(): Promise<string[]> {
  const nonIgnoredFiles = await getNonIgnoredFiles({ patterns: [MARKDOWN_PATHSPEC] });
  return nonIgnoredFiles
    ? nonIgnoredFiles.filter((path) => !checkIsInNodeModules(path))
    : (await toArray(glob(['**/*.md'], {
      exclude: [
        '.git/**',
        'dist/**',
        NODE_MODULES_IGNORE_GLOB
      ]
    })));
}

/**
 * Resolves a path handed to the link check to the files it names, so they can be read.
 *
 * The nano-staged tasks write each whitespace or quote character of a staged path as `?`, which its tokenizer
 * can carry and which `markdownlint-cli2` and `linkinator` glob-expand back to the real file. Read literally,
 * `docs/04?Settings.md` names no file, so a path that does not exist as written is expanded the same way.
 *
 * @param path - The path, relative to the root folder.
 * @param rootFolder - The root folder.
 * @returns A {@link Promise} that resolves with the paths to read, relative to the root folder: the path itself when
 *   it exists or matches nothing, otherwise every file it matches as a glob.
 */
async function resolveSourcePaths(path: string, rootFolder: string): Promise<string[]> {
  if (!path.includes('?') || existsSync(resolve(rootFolder, path))) {
    return [path];
  }
  const matches = await toArray(glob(path, { cwd: rootFolder }));
  return matches.length > 0 ? matches.map((match) => match.replaceAll('\\', '/')) : [path];
}

async function runLinkinator(linkCheckFiles: string[], skipConfigFolder: null | string, rootFolder: string): Promise<void> {
  // The server root is always the root folder, and ABSOLUTE. Left to itself, linkinator serves a lone file's own
  // folder, so a single staged file (or a batch of one) 404s every `../` link above it. A relative `.` is no
  // answer either: linkinator 8.1.0 strips one leading segment per segment of the root, `.` included, so it
  // looked for `docs/write-up.md` as `write-up.md`.
  // Error retries use millisecond jitter. Omit --retry: its separate Retry-After mode can sleep for thousands
  // of seconds on a 429 we already accept as a warning. Request timeouts remain errors and keep their retries.
  // A 408 is the server's own timeout (shields.io answers it when its upstream is slow); --retry-errors never retries
  // it, so it is a warning like a 429 rather than a gate failure that says nothing about whether the link exists.
  // A 502, 503 or 504 is a gateway failing, not the link: --retry-errors retries it first, and only one that outlasts
  // the retries warns, because GitHub answering 504 for every repository failed releases with nothing wrong in them.
  // A 500 stays an error, since it is the target's own application failing and can be permanent. 520 to 524 are
  // Cloudflare failing to reach the origin (shields.io answered 520 while it was down), so they warn like a 502.
  // A status 0 (no answer at all) stays an error too, because a dead domain answers nothing either. A host listed in
  // TOLERATED_STATUSES_BY_HOST is the exception for both: `linkinator` cannot scope a status code to a host, so a run
  // whose only broken links are tolerated ones is read here.
  const result = await execFromRoot([
    ...resolveToolCommand({ tool: 'linkinator' }),
    '--server-root',
    resolve(rootFolder),
    '--concurrency',
    String(getBulkConcurrency(LINK_CHECK_CONCURRENCY)),
    '--timeout',
    String(LINK_CHECK_TIMEOUT_IN_MILLISECONDS),
    '--retry-errors',
    '--retry-errors-count',
    '3',
    '--retry-errors-jitter',
    '5000',
    '--status-code',
    '429:warn',
    '--status-code',
    '408:warn',
    '--status-code',
    '502:warn',
    '--status-code',
    '503:warn',
    '--status-code',
    '504:warn',
    ...CLOUDFLARE_ORIGIN_FAILURE_STATUS_CODES.flatMap((statusCode) => ['--status-code', `${statusCode}:warn`]),
    '--url-rewrite-search',
    String.raw`https://www\.npmjs\.com/package/`,
    '--url-rewrite-replace',
    'https://registry.npmjs.org/',
    ...(skipConfigFolder === null ? [] : ['--config', join(skipConfigFolder, LINKINATOR_CONFIG_FILE_NAME)]),
    { batchedArguments: linkCheckFiles }
  ], {
    shouldIgnoreExitCode: true,
    shouldIncludeDetails: true
  });
  if (result.exitCode === 0) {
    return;
  }
  const toleratedLinks = getToleratedLinksOnlyFailure(result);
  if (toleratedLinks === null) {
    const exitDescription = result.exitSignal === null ? `exit code ${String(result.exitCode)}` : `signal ${result.exitSignal}`;
    throw new Error(`linkinator failed with ${exitDescription}; its output above names the broken links.`);
  }
  for (const link of toleratedLinks) {
    console.warn(`WARNING: ${describeToleratedStatus(link.status)} for ${link.url} (status ${link.status}); not counted as a broken link.`);
  }
}

/**
 * Warns about every link the skip entries take out of the check, and writes the `linkinator` config that skips them.
 *
 * @param skipEntries - The skip entries.
 * @param linkCheckFiles - The markdown files handed to `linkinator`, relative to the root folder.
 * @param rootFolder - The root folder.
 * @returns A {@link Promise} that resolves with the temporary folder holding the config; the caller removes it.
 */
async function writeSkipConfig(skipEntries: readonly LinkCheckSkipEntry[], linkCheckFiles: readonly string[], rootFolder: string): Promise<string> {
  const resolvedSourcePaths = await Promise.all(linkCheckFiles.map(async (path) => await resolveSourcePaths(path, rootFolder)));
  const sourcePaths = resolvedSourcePaths.flat();
  const sourceFiles = await Promise.all(sourcePaths.map(async (path) => ({
    content: await readFile(resolve(rootFolder, path), 'utf-8'),
    path
  })));
  for (const warning of getLinkCheckSkipWarnings(skipEntries, sourceFiles)) {
    console.warn(warning);
  }

  const projectConfigPath = resolve(rootFolder, LINKINATOR_CONFIG_FILE_NAME);
  const projectConfig: unknown = existsSync(projectConfigPath) ? JSON.parse(await readFile(projectConfigPath, 'utf-8')) : undefined;
  const skipConfigFolder = await mkdtemp(join(tmpdir(), 'link-check-skip-'));
  await writeFile(join(skipConfigFolder, LINKINATOR_CONFIG_FILE_NAME), JSON.stringify(mergeLinkinatorSkipConfig(projectConfig, skipEntries)));
  return skipConfigFolder;
}
