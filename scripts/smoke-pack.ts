/**
 * @file
 *
 * Packs this package, installs the tarball into an empty project, loads every exported module as ESM and as CommonJS,
 * and runs the bins. Run it after `npm run build`; CI runs it after the gate.
 */

import { wrapCliTask } from '../src/cli-utils.ts';
import { smokePack } from '../src/pack-smoke.ts';
import { PACK_SMOKE_OPTIONS } from './helpers/pack-smoke-options.ts';

await wrapCliTask(() => smokePack(PACK_SMOKE_OPTIONS));
