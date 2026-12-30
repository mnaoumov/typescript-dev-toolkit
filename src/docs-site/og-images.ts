/**
 * @file
 *
 * Generates an Open Graph card for every documentation page, reusing the cards whose inputs did not change.
 */

import type { Font } from 'satori';

import { existsSync } from 'node:fs';
import {
  mkdir,
  readdir,
  readFile,
  writeFile
} from 'node:fs/promises';
import { dirname } from 'node:path/posix';
import { parse as parseYaml } from 'yaml';

import type { OgCardContent } from './og-image.ts';

import { getBulkConcurrency } from '../bulk-concurrency.ts';
import { getOgImagePageSlug } from './og-image-page.ts';
import {
  computeOgHash,
  computeOgRendererHash,
  loadFonts,
  loadLogoDataUri,
  renderOgImage
} from './og-image.ts';

/**
 * Options for {@link generateOgImages}.
 */
export interface GenerateOgImagesParams {
  /**
   * The text every card's footer carries, normally the package's name.
   */
  readonly brandText: string;

  /**
   * The documentation content root, normally `<docs>/src/content/docs`. Every `.md` / `.mdx` page under it with a
   * `title` gets a card.
   */
  readonly contentDocsDirectory: string;

  /**
   * The SVG logo drawn on every card. A missing file renders the cards without one.
   */
  readonly faviconPath: string;

  /**
   * The folder holding the fonts the cards are rendered with.
   */
  readonly fontsDirectory: string;

  /**
   * The folder the cards are written to, normally `<docs>/public/og`, served at `<base>/og/<slug>.png`.
   */
  readonly outputDirectory: string;
}

interface CacheManifest {
  // Each page's content hash, by slug.
  readonly cards: CardHashes;
  // The hash of what every card shares: the fonts, the logo, the brand text and the renderer. The page hashes cannot
  // see it, so a different one drops them all.
  readonly rendererHash: string;
}

type CardHashes = Partial<Record<string, string>>;

interface GenerateImagesWithPoolOptions {
  readonly brandText: string;
  readonly cards: CardHashes;
  readonly changedPages: PageEntry[];
  readonly fonts: Font[];
  readonly logoDataUri: null | string;
  readonly outputDirectory: string;
}

interface PageEntry {
  readonly hash: string;
  readonly params: OgCardContent;
  readonly slug: string;
}

const CONCURRENCY = 10;
const PROGRESS_LOG_INTERVAL = 100;
const MANIFEST_INDENT = 2;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
// The chunk that ends every PNG: a zero length, the type and its fixed checksum.
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex');

// Frontmatter is parsed here rather than with `gray-matter`. Its `lib/engines.js` binds js-yaml's
// `safeLoad`/`safeDump` at MODULE-LOAD time, and both were removed in js-yaml v4 — so merely
// IMPORTING `gray-matter` throws `Cannot read properties of undefined (reading 'bind')`, before an
// `engines` option could override the default. Only the frontmatter object is needed here.
const FRONT_MATTER_REG_EXP = /^---\r?\n(?<FrontMatter>[\s\S]*?)\r?\n---(?:\r?\n|$)/;

/**
 * Generates the Open Graph cards.
 *
 * A card is re-rendered only when its title, description, signature or badge changed, tracked by a hash manifest
 * beside the cards, or when its file is missing, empty or cut short. A different logo, font, brand text or renderer
 * re-renders every card. Missing content or fonts skip the step with a warning rather than failing the build.
 *
 * @param options - The options.
 */
export async function generateOgImages(options: GenerateOgImagesParams): Promise<void> {
  const { brandText, contentDocsDirectory, faviconPath, fontsDirectory, outputDirectory } = options;
  const manifestPath = `${outputDirectory}/.cache-manifest.json`;

  if (!existsSync(contentDocsDirectory)) {
    console.warn(`OG images: content dir not found (${contentDocsDirectory}); skipping.`);
    return;
  }

  // Load fonts first — satori cannot render without them.
  const fonts = await loadFonts(fontsDirectory);
  if (!fonts) {
    console.warn(`OG images: no fonts available in ${fontsDirectory}; skipping OG image generation.`);
    return;
  }

  const pages: PageEntry[] = [];
  await walkDirectory(contentDocsDirectory, contentDocsDirectory, pages);
  console.warn(`OG images: found ${String(pages.length)} pages`);

  // Rasterize the site logo once (shared across every card); degrade gracefully if absent.
  const logoDataUri = await loadLogoDataUri(faviconPath);
  const rendererHash = await computeOgRendererHash({ brandText, fonts, logoDataUri });
  const manifest = await loadCacheManifest(manifestPath);
  const cards = manifest?.rendererHash === rendererHash ? { ...manifest.cards } : {};
  const changedPages: PageEntry[] = [];
  for (const page of pages) {
    if (cards[page.slug] !== page.hash || !await isCompletePng(getCardPath(outputDirectory, page))) {
      changedPages.push(page);
    }
  }
  console.warn(`OG images: ${String(changedPages.length)} changed / ${String(pages.length)} total`);

  if (changedPages.length === 0) {
    console.warn('All OG images up to date.');
    return;
  }

  if (!logoDataUri) {
    console.warn(`OG images: favicon not found (${faviconPath}); rendering cards without a logo.`);
  }

  await generateImagesWithPool({ brandText, cards, changedPages, fonts, logoDataUri, outputDirectory });

  const newManifest: CacheManifest = { cards, rendererHash };
  await mkdir(dirname(manifestPath), { recursive: true });
  await writeFile(manifestPath, JSON.stringify(newManifest, null, MANIFEST_INDENT));
  console.warn(`OG images: done. Generated ${String(changedPages.length)} images.`);
}

async function generateImagesWithPool(options: GenerateImagesWithPoolOptions): Promise<void> {
  const { brandText, cards, changedPages, fonts, logoDataUri, outputDirectory } = options;
  let completed = 0;
  let index = 0;

  async function processNext(): Promise<void> {
    for (let page = changedPages[index++]; page !== undefined; page = changedPages[index++]) {
      const outputPath = getCardPath(outputDirectory, page);
      await mkdir(dirname(outputPath), { recursive: true });
      await writeFile(outputPath, await renderOgImage(page.params, { brandText, fonts, logoDataUri }));
      cards[page.slug] = page.hash;
      completed++;
      if (completed % PROGRESS_LOG_INTERVAL === 0) {
        console.warn(`  ${String(completed)}/${String(changedPages.length)} images generated...`);
      }
    }
  }

  await Promise.all(Array.from({ length: getBulkConcurrency(CONCURRENCY) }, async () => {
    await processNext();
  }));
}

function getCardPath(outputDirectory: string, page: PageEntry): string {
  return `${outputDirectory}/${page.slug}.png`;
}

// A write that was cut off, or a disk fault, leaves a file that is there but is no card.
async function isCompletePng(path: string): Promise<boolean> {
  if (!existsSync(path)) {
    return false;
  }
  const content = await readFile(path);
  return content.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) && content.subarray(-PNG_END.length).equals(PNG_END);
}

async function loadCacheManifest(manifestPath: string): Promise<CacheManifest | null> {
  if (!existsSync(manifestPath)) {
    return null;
  }
  // A manifest of another shape, such as one an older version wrote, re-renders every card once.
  const manifest = JSON.parse(await readFile(manifestPath, 'utf-8')) as Partial<CacheManifest>;
  return typeof manifest.rendererHash === 'string' && typeof manifest.cards === 'object'
    ? { cards: manifest.cards, rendererHash: manifest.rendererHash }
    : null;
}

function parseFrontMatter(content: string): Partial<Record<string, unknown>> {
  const frontMatter = FRONT_MATTER_REG_EXP.exec(content)?.groups?.['FrontMatter'];
  return frontMatter === undefined ? {} : (parseYaml(frontMatter) as null | Partial<Record<string, unknown>>) ?? {};
}

async function parsePage(filePath: string, contentDocsDirectory: string): Promise<null | PageEntry> {
  const data = parseFrontMatter(await readFile(filePath, 'utf-8'));

  const title = toOptionalString(data['title']);
  if (!title) {
    return null;
  }

  const badge = data['sidebar'] as Partial<Record<string, Partial<Record<string, unknown>>>> | undefined;
  const params: OgCardContent = {
    badge: toOptionalString(badge?.['badge']?.['text']) ?? undefined,
    description: toOptionalString(data['description']) ?? '',
    signature: toOptionalString(data['signature']) ?? '',
    title
  };

  return {
    hash: computeOgHash(params),
    params,
    slug: getOgImagePageSlug(data, filePath, contentDocsDirectory)
  };
}

function toOptionalString(value: unknown): null | string {
  return typeof value === 'string' ? value : null;
}

async function walkDirectory(directory: string, contentDocsDirectory: string, pages: PageEntry[]): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      await walkDirectory(fullPath, contentDocsDirectory, pages);
    } else if (entry.name.endsWith('.md') || entry.name.endsWith('.mdx')) {
      const page = await parsePage(fullPath, contentDocsDirectory);
      if (page) {
        pages.push(page);
      }
    }
  }
}
