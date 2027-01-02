import {
  describe,
  expect,
  it
} from 'vitest';

import { smokeSources } from '../../src/pack-smoke.ts';
import { PACK_SMOKE_OPTIONS } from './pack-smoke-options.ts';

describe('PACK_SMOKE_OPTIONS', () => {
  it('should fit the sources, so the pack smoke on CI accepts every module and bin', async () => {
    await expect(smokeSources(PACK_SMOKE_OPTIONS)).resolves.toBeUndefined();
  });
});
