/**
 * @file
 *
 * Packs this package, installs the tarball into an empty project, loads every exported module as ESM and as CommonJS,
 * and runs the bins. Run it after `npm run build`; CI runs it after the gate.
 */

import { wrapCliTask } from '../src/cli-utils.ts';
import { smokePack } from '../src/pack-smoke.ts';

await wrapCliTask(() =>
  smokePack({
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
  })
);
