import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  dirname,
  join,
  resolve
} from 'node:path';
import process from 'node:process';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { assertDocsLinksResolve } from './docs-links.ts';

const SITE_BASE_URL = 'https://mnaoumov.dev/typescript-lib/';
const CHECKOUT_DIRECTORY = resolve('/home/runner/work/lib/lib');
const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

const roots: string[] = [];

// The skip is read from the environment, and a developer's own .env must not reach these tests.
vi.mock('../env-toggle.ts', () => ({
  loadEnvFileIfExists: vi.fn()
}));

beforeEach(() => {
  vi.stubEnv('LINK_CHECK_SKIP', undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

function createSite(files: Readonly<Partial<Record<string, string>>>): string {
  const root = mkdtempSync(join(tmpdir(), 'docs-links-'));
  roots.push(root);
  for (const [path, content = ''] of Object.entries(files)) {
    const fullPath = join(root, path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content);
  }
  return root;
}

// Fires every timer at once: the fetch timeout, and every retry wait of a transient failure.
function fireTimersAtOnce(): void {
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(castTo<typeof setTimeout>((callback: () => void) => {
    callback();
    return 0;
  }));
}

function stubFetch(statusByUrl: ReadonlyMap<string, 'throw' | number>): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((url: string) => {
    const status = statusByUrl.get(url) ?? HTTP_OK;
    if (status === 'throw') {
      return Promise.reject(new Error('offline'));
    }
    return Promise.resolve({ body: status === HTTP_OK ? { cancel: vi.fn(() => noopAsync()) } : null, headers: new Headers(), status });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('assertDocsLinksResolve', () => {
  it('passes a site whose links all resolve, fetching each external URL once', async () => {
    const fetchMock = stubFetch(new Map());
    const root = createSite({
      '404.html': '<a href="/nowhere/">x</a>',
      'api/index.html': '<h2 id="top">Top</h2><a href="https://example.com/a">a</a>',
      'index.html': '<a href="./api/#top">api</a><a href="/typescript-lib/">home</a><a href="https://example.com/a">a</a><img src="logo.png">',
      'logo.png': ''
    });

    await expect(assertDocsLinksResolve({ outputDirectory: root, siteBaseUrl: SITE_BASE_URL })).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('reports missing pages, missing fragments and failing external links', async () => {
    fireTimersAtOnce();
    stubFetch(new Map<string, 'throw' | number>([['https://example.com/gone', HTTP_NOT_FOUND], ['https://example.com/offline', 'throw']]));
    const root = createSite({
      'index.html': [
        '<a href="./missing/">m</a>',
        '<a href="./other/#nope">f</a>',
        '<a href="./other/#yes">y</a>',
        '<a href="./logo.png#x">u</a>',
        '<a href="./a%2F..%2F..%2F..%2Fx/">e</a>',
        '<a href="../../outside/">o</a>',
        '<a href="https://example.com/gone">g</a>',
        '<a href="https://example.com/offline">o</a>'
      ].join(''),
      'logo.png': '',
      'other/index.html': '<p id="yes"></p>'
    });

    await expect(assertDocsLinksResolve({ outputDirectory: root, siteBaseUrl: SITE_BASE_URL })).rejects.toThrow(/Detected \d+ broken documentation link\(s\)/);
  });

  it.each([
    { headers: { 'cf-mitigated': 'challenge' }, isBroken: false, status: HTTP_FORBIDDEN },
    { headers: {}, isBroken: true, status: HTTP_FORBIDDEN },
    { headers: { 'cf-mitigated': 'challenge' }, isBroken: true, status: HTTP_NOT_FOUND }
  ])('takes only a 403 with a cf-mitigated header for a bot challenge: $status, $headers', async ({ headers, isBroken, status }) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ body: null, headers: new Headers(headers), status })));
    const root = createSite({ 'index.html': '<a href="https://json-schema.org/">s</a>' });
    const resultPromise = assertDocsLinksResolve({ outputDirectory: root, siteBaseUrl: SITE_BASE_URL });

    if (isBroken) {
      await expect(resultPromise).rejects.toThrow(`returned HTTP ${String(status)}.`);
      expect(warn).not.toHaveBeenCalled();
    } else {
      await expect(resultPromise).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('a bot challenge'));
    }
  });

  it('probes an npmjs package page on the registry, which answers an unattended request', async () => {
    const fetchMock = stubFetch(new Map([['https://www.npmjs.com/package/@scope/name', HTTP_NOT_FOUND]]));
    const root = createSite({ 'index.html': '<a href="https://www.npmjs.com/package/@scope/name">p</a>' });

    await expect(assertDocsLinksResolve({ outputDirectory: root, siteBaseUrl: SITE_BASE_URL })).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith('https://registry.npmjs.org/@scope/name', expect.anything());
  });

  it('fails first on a GitHub alert rendered as a plain blockquote', async () => {
    const fetchMock = stubFetch(new Map());
    const root = createSite({ 'index.html': '<blockquote><p>[!NOTE] text</p></blockquote>' });

    await expect(assertDocsLinksResolve({ outputDirectory: root, siteBaseUrl: SITE_BASE_URL })).rejects.toThrow('rendered as a plain blockquote');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { checkoutDirectory: CHECKOUT_DIRECTORY, printedRoot: CHECKOUT_DIRECTORY },
    { checkoutDirectory: `${CHECKOUT_DIRECTORY}/`, printedRoot: CHECKOUT_DIRECTORY },
    { checkoutDirectory: '.', printedRoot: process.cwd() },
    { checkoutDirectory: undefined, printedRoot: process.cwd() }
  ])('fails first on a page that prints a path of the checkout: $checkoutDirectory', async ({ checkoutDirectory, printedRoot }) => {
    const fetchMock = stubFetch(new Map());
    const root = createSite({ 'index.html': `<code>import("${printedRoot}/src/events").Events</code>` });

    await expect(assertDocsLinksResolve({ checkoutDirectory, outputDirectory: root, siteBaseUrl: SITE_BASE_URL })).rejects.toThrow('path(s) of the checkout');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts a relative import in a code sample when the checkout directory is relative', async () => {
    const root = createSite({ 'index.html': '<code>import { b } from "./b.ts";</code>' });

    await expect(assertDocsLinksResolve({ checkoutDirectory: '.', outputDirectory: root, siteBaseUrl: SITE_BASE_URL })).resolves.toBeUndefined();
  });

  it('aborts an external request that takes too long', async () => {
    // The timeout fires at once, so the request starts already aborted.
    fireTimersAtOnce();
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => init.signal?.aborted ? Promise.reject(new Error('aborted')) : Promise.resolve({ body: null, status: HTTP_OK })));
    const root = createSite({ 'index.html': '<a href="https://example.com/slow">s</a>' });

    await expect(assertDocsLinksResolve({ outputDirectory: root, siteBaseUrl: SITE_BASE_URL })).rejects.toThrow('a network failure');
  });

  it('fails on a host this machine cannot reach while LINK_CHECK_SKIP is unset', async () => {
    fireTimersAtOnce();
    stubFetch(new Map<string, 'throw' | number>([['https://mail.tm/', 'throw']]));
    const root = createSite({ 'index.html': '<a href="https://mail.tm/">m</a>' });

    await expect(assertDocsLinksResolve({ outputDirectory: root, siteBaseUrl: SITE_BASE_URL })).rejects.toThrow('https://mail.tm/');
  });

  it('leaves out the links LINK_CHECK_SKIP names, never probing them, and warns about each', async () => {
    vi.stubEnv('LINK_CHECK_SKIP', 'mail.tm,https://example.com/unreleased/');
    const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
    const fetchMock = stubFetch(
      new Map<string, 'throw' | number>([
        ['https://example.com/unreleased/1.0.0', HTTP_NOT_FOUND],
        ['https://mail.tm/', 'throw'],
        ['https://mail.tm/en/faq/', 'throw']
      ])
    );
    const root = createSite({
      'index.html': [
        '<a href="https://mail.tm/">m</a>',
        '<a href="https://mail.tm/en/faq/">f</a>',
        '<a href="https://docs.mail.tm/">d</a>',
        '<a href="https://example.com/unreleased/1.0.0">u</a>'
      ].join('')
    });

    await expect(assertDocsLinksResolve({ outputDirectory: root, siteBaseUrl: SITE_BASE_URL })).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://docs.mail.tm/', expect.anything());
    expect(warn.mock.calls.flat()).toEqual([
      `WARNING: LINK_CHECK_SKIP skips https://mail.tm/ in ${SITE_BASE_URL} (entry mail.tm).`,
      `WARNING: LINK_CHECK_SKIP skips https://mail.tm/en/faq/ in ${SITE_BASE_URL} (entry mail.tm).`,
      `WARNING: LINK_CHECK_SKIP skips https://example.com/unreleased/1.0.0 in ${SITE_BASE_URL} (entry https://example.com/unreleased/).`,
      'WARNING: LINK_CHECK_SKIP is set. Set it for one command only, never in .env: a lasting skip lets links go stale unnoticed.'
    ]);
  });
});
