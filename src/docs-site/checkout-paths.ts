/**
 * @file
 *
 * Finds paths of the checkout a documentation site was built from in the built pages.
 */

import { escapeRegExp } from '@mnaoumov/typescript-lib/reg-exp';

import type { DocumentationPage } from './link-check.ts';

/**
 * A path of the checkout printed on a page.
 */
export interface CheckoutPath {
  /**
   * The path as it appears on the page.
   */
  readonly path: string;

  /**
   * The page's path relative to the output root.
   */
  readonly relativePath: string;
}

/**
 * Collects every path inside the checkout that a page prints, each once per page.
 *
 * The API reference strips the `import("…")` qualifiers the type printer puts before a type, and when a new compiler
 * prints them in another form nothing fails: the site builds and publishes the build machine's paths. Scanning the
 * output is the check that holds whatever the printer does.
 *
 * @param pages - The built pages.
 * @param checkoutDirectory - The absolute path of the checkout's root folder.
 * @returns The printed paths, in page order.
 */
export function collectCheckoutPaths(pages: readonly DocumentationPage[], checkoutDirectory: string): CheckoutPath[] {
  // A page can print either separator, and a doubled one inside a string.
  const root = checkoutDirectory.split(/[\\/]/).map((segment) => escapeRegExp(segment)).join(String.raw`[\\/]+`);
  // The lookbehind keeps out a URL, and a longer path, that only ends like the checkout's.
  const checkoutPathRegExp = new RegExp(String.raw`(?<![\w.-])${root}[\\/][^\s"'<>&)“”‘’]*`, 'gi');
  return pages.flatMap(({ html, relativePath }) => {
    const paths = new Set(Array.from(html.matchAll(checkoutPathRegExp), (match) => match[0]));
    return [...paths].map((path) => ({ path, relativePath }));
  });
}

/**
 * Formats printed checkout paths as one line each.
 *
 * @param checkoutPaths - The printed paths.
 * @returns The formatted report.
 */
export function formatCheckoutPaths(checkoutPaths: readonly CheckoutPath[]): string {
  return checkoutPaths.map((checkoutPath) => `  ${checkoutPath.relativePath}: ${checkoutPath.path}`).join('\n');
}
