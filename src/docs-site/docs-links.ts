/**
 * @file
 *
 * Validates the links emitted by a built documentation site.
 *
 * Internal links are resolved offline against the build output; external links are validated over the network,
 * deduplicated so each unique URL is fetched at most once. See {@link ./link-check.ts} for the decision logic. The
 * `LINK_CHECK_SKIP` environment variable leaves external links out for one run, as it does for the markdown link check
 * (see {@link ../link-check-skip.ts}); each skipped link prints a warning.
 *
 * It also fails on a GitHub alert that reached a page as a plain blockquote (see {@link ./unrendered-alerts.ts}),
 * since nothing else notices when the conversion stops, and on a page that prints a path of the checkout it was built
 * from (see {@link ./checkout-paths.ts}).
 */

import {
  readdir,
  readFile
} from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';

import type {
  DocumentationPage,
  ExternalLinkProbeResult,
  LinkCheckFileSystem
} from './link-check.ts';

import { getBulkConcurrency } from '../bulk-concurrency.ts';
import { readLinkCheckSkipEntries } from '../link-check-skip.ts';
import {
  collectCheckoutPaths,
  formatCheckoutPaths
} from './checkout-paths.ts';
import {
  applyLinkCheckSkip,
  collectBrokenExternalLinks,
  collectBrokenLinks,
  collectExternalTargets,
  extractIds,
  formatBrokenLinks,
  NETWORK_FAILURE_STATUS,
  parseRetryAfterInMilliseconds,
  resolveWithinRoot
} from './link-check.ts';
import {
  collectUnrenderedAlerts,
  formatUnrenderedAlerts
} from './unrendered-alerts.ts';

/**
 * Options for {@link assertDocsLinksResolve}.
 */
export interface AssertDocsLinksResolveParams {
  /**
   * The root folder of the checkout the site was built from. No page may print a path inside it. A relative path is
   * resolved against `process.cwd()`.
   *
   * @default `process.cwd()`
   */
  readonly checkoutDirectory?: string | undefined;

  /**
   * The build output folder, normally `<docs>/dist`.
   */
  readonly outputDirectory: string;

  /**
   * The absolute URL the site is served from, with a trailing slash, e.g. `https://mnaoumov.dev/typescript-lib/`.
   */
  readonly siteBaseUrl: string;
}

const HTTP_FORBIDDEN_STATUS = 403;
const EXTERNAL_LINK_TIMEOUT_IN_MILLISECONDS = 10_000;
const EXTERNAL_LINK_CONCURRENCY = 20;
const HTML_FILE_EXTENSION = '.html';
const NPM_PACKAGE_URL_PREFIX = 'https://www.npmjs.com/package/';
const NPM_REGISTRY_URL_PREFIX = 'https://registry.npmjs.org/';

// The host serves this page as the fallback for any missing path (with a 404 status), so it is not a
// real navigable route: Starlight gives it a self-`rel="canonical"` of `/404/` that inherently cannot
// resolve, and its body links (nav, logo) are identical to every real page we already validate.
const FALLBACK_PAGE_RELATIVE_PATH = '404.html';

interface CreateFileSystemParams {
  readonly allFiles: Set<string>;
  readonly outputDirectory: string;
  readonly pages: DocumentationPage[];
}

/**
 * Checks every link of the built site, that every GitHub alert rendered as an aside, and that no page prints a path of
 * the checkout.
 *
 * @param options - The options.
 * @throws If an alert rendered as a plain blockquote, a page prints a path of the checkout, or a link does not resolve.
 */
export async function assertDocsLinksResolve(options: AssertDocsLinksResolveParams): Promise<void> {
  const outputDirectory = resolve(options.outputDirectory).replaceAll('\\', '/');
  const allFiles = await getAllFiles(outputDirectory);
  const pages = await readPages(outputDirectory, allFiles);

  // These two are offline and quick, so they run before the network half and fail first.
  const unrenderedAlerts = collectUnrenderedAlerts(pages);
  if (unrenderedAlerts.length > 0) {
    throw new Error(
      `Detected ${String(unrenderedAlerts.length)} GitHub alert(s) rendered as a plain blockquote instead of an aside:\n${formatUnrenderedAlerts(unrenderedAlerts)}`
    );
  }

  // The check needs an absolute path with no trailing separator, and the caller may pass neither.
  const checkoutPaths = collectCheckoutPaths(pages, resolve(options.checkoutDirectory ?? process.cwd()));
  if (checkoutPaths.length > 0) {
    throw new Error(
      `Detected ${String(checkoutPaths.length)} path(s) of the checkout the site was built from:\n${formatCheckoutPaths(checkoutPaths)}`
    );
  }

  const internalBrokenLinks = collectBrokenLinks(pages, createFileSystem({ allFiles, outputDirectory, pages }), options.siteBaseUrl);

  const skip = applyLinkCheckSkip(collectExternalTargets(pages, options.siteBaseUrl), readLinkCheckSkipEntries());
  for (const warning of skip.warnings) {
    console.warn(warning);
  }

  const externalTargets = skip.targets;
  const externalBrokenLinks = await collectBrokenExternalLinks(externalTargets, fetchUrlStatus, getBulkConcurrency(EXTERNAL_LINK_CONCURRENCY));

  const brokenLinks = [...internalBrokenLinks, ...externalBrokenLinks];
  if (brokenLinks.length > 0) {
    throw new Error(`Detected ${String(brokenLinks.length)} broken documentation link(s):\n${formatBrokenLinks(brokenLinks)}`);
  }
}

function createFileSystem(params: CreateFileSystemParams): LinkCheckFileSystem {
  const { allFiles, outputDirectory, pages } = params;
  const htmlByRelativePath = new Map(pages.map((page) => [page.relativePath, page.html]));
  const idsCache = new Map<string, Set<string>>();

  return {
    readIds: (pageKey): Set<string> => {
      let ids = idsCache.get(pageKey);
      if (ids === undefined) {
        const html = htmlByRelativePath.get(pageKey);
        ids = html === undefined ? new Set<string>() : extractIds(html);
        idsCache.set(pageKey, ids);
      }

      return ids;
    },
    resolveExistingPage: (outputRelativePath): null | string => {
      if (resolveWithinRoot(outputDirectory, outputRelativePath) === null) {
        return null;
      }

      const trimmed = outputRelativePath.replace(/\/$/u, '');
      const candidates = trimmed === '' ? ['index.html'] : [trimmed, `${trimmed}/index.html`];
      return candidates.find((candidate) => allFiles.has(candidate)) ?? null;
    }
  };
}

async function fetchUrlStatus(url: string): Promise<ExternalLinkProbeResult> {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => {
    controller.abort();
  }, EXTERNAL_LINK_TIMEOUT_IN_MILLISECONDS);

  try {
    const response = await fetch(toCheckableUrl(url), { signal: controller.signal });
    // Cancel the unread body so undici releases the connection immediately.
    // Without this the per-host connection pool stalls and same-host requests
    // serialize, turning a ~3s run into minutes.
    await response.body?.cancel();
    return {
      // Cloudflare marks an answer it gave in the site's place this way. The markdown link check skips it too, in linkinator.
      isBotChallenge: response.status === HTTP_FORBIDDEN_STATUS && response.headers.has('cf-mitigated'),
      retryAfterInMilliseconds: parseRetryAfterInMilliseconds(response.headers.get('retry-after'), Date.now()) ?? undefined,
      status: response.status
    };
  } catch {
    return { status: NETWORK_FAILURE_STATUS };
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

async function getAllFiles(outputRootPath: string): Promise<Set<string>> {
  const entries = await readdir(outputRootPath, { recursive: true, withFileTypes: true });
  const files = new Set<string>();
  for (const entry of entries) {
    if (!entry.isFile()) {
      continue;
    }

    const absolutePath = resolve(entry.parentPath, entry.name).replaceAll('\\', '/');
    files.add(absolutePath.slice(`${outputRootPath}/`.length));
  }

  return files;
}

async function readPages(outputRootPath: string, allFiles: Set<string>): Promise<DocumentationPage[]> {
  const pages: DocumentationPage[] = [];
  for (const relativePath of allFiles) {
    if (!relativePath.endsWith(HTML_FILE_EXTENSION) || relativePath === FALLBACK_PAGE_RELATIVE_PATH) {
      continue;
    }

    const html = await readFile(resolve(outputRootPath, relativePath), 'utf-8');
    pages.push({ html, relativePath });
  }

  return pages;
}

// The npmjs site answers an unattended `fetch` of a package page with 403, so the package is probed on the registry
// instead, the rewrite the markdown link check gives linkinator.
function toCheckableUrl(url: string): string {
  return url.startsWith(NPM_PACKAGE_URL_PREFIX) ? NPM_REGISTRY_URL_PREFIX + url.slice(NPM_PACKAGE_URL_PREFIX.length) : url;
}
