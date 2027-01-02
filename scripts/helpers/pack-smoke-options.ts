/**
 * @file
 *
 * What the pack smoke accepts of this package. `scripts/smoke-pack.ts` reads it against the installed tarball, and
 * `pack-smoke-options.test.ts` against the sources.
 */

import type { SmokePackOptions } from '../../src/pack-smoke.ts';

/**
 * The options of this package's pack smoke.
 */
export const PACK_SMOKE_OPTIONS: SmokePackOptions = {
  installedOptionalPeers: [
    {
      name: 'yaml',
      reason: 'cspell-config-lib and eslint-plugin-unicorn, both dependencies, depend on it'
    }
  ],
  // These documentation-site modules need optional peers (Astro, ts-morph, resvg...), and both barrels re-export them,
  // which is why a consumer imports a subpath. Name each one, never `docs-site/**`: a glob hid that
  // `docs-site-commands` needed ts-morph, so `docs:preview` failed in every project without it.
  peerBoundModules: [
    '.',
    'docs-site',
    'docs-site/api-doc-jsdoc',
    'docs-site/api-doc-source-processing',
    'docs-site/api-docs',
    'docs-site/astro-config',
    'docs-site/og-image',
    'docs-site/og-images'
  ]
};
