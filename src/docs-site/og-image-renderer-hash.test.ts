import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { RenderOgImageOptions } from './og-image.ts';

import { computeOgRendererHash } from './og-image.ts';

const { renderSvg } = vi.hoisted(() => ({ renderSvg: vi.fn<() => Promise<string>>() }));

vi.mock('satori', () => ({ default: renderSvg }));

const OPTIONS: RenderOgImageOptions = {
  brandText: 'Brand',
  fonts: [{ data: Buffer.from('font'), name: 'Inter' }],
  logoDataUri: null
};

function createSvg(color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="${color}"/></svg>`;
}

describe('computeOgRendererHash', () => {
  it('changes when the renderer draws the same card differently', async () => {
    renderSvg.mockResolvedValue(createSvg('#ff0000'));
    const hash = await computeOgRendererHash(OPTIONS);
    expect(await computeOgRendererHash(OPTIONS)).toBe(hash);

    renderSvg.mockResolvedValue(createSvg('#00ff00'));
    expect(await computeOgRendererHash(OPTIONS)).not.toBe(hash);
  });

  it('changes with the brand text, a font or the logo, even where the sample card looks the same', async () => {
    renderSvg.mockResolvedValue(createSvg('#ff0000'));
    const hash = await computeOgRendererHash(OPTIONS);

    expect(await computeOgRendererHash({ ...OPTIONS, brandText: 'Other' })).not.toBe(hash);
    expect(await computeOgRendererHash({ ...OPTIONS, fonts: [{ data: Buffer.from('other'), name: 'Inter' }] })).not.toBe(hash);
    expect(await computeOgRendererHash({ ...OPTIONS, logoDataUri: 'data:image/png;base64,AA==' })).not.toBe(hash);
  });
});
