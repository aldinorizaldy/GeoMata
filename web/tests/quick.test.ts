import { describe, expect, it } from 'vitest';
import { fromColour, undoSteps, WHITE } from '../src/lib/blocks';
import { imagesIn } from '../src/lib/catalogue';
import { quickHaze } from '../src/lib/scenes';

describe('the colour file', () => {
  it('gives back the numbers of the bands', () => {
    // Pairs measured in a real scene: step in the colour file, range in the band.
    for (const [step, low, high] of [[4, 39, 39], [40, 384, 393], [148, 1447, 1456], [220, 2156, 2164]]) {
      expect(fromColour(step)).toBeGreaterThanOrEqual(low - 6);
      expect(fromColour(step)).toBeLessThanOrEqual(high + 1);
    }
    expect(fromColour(0)).toBe(0);
    expect(fromColour(1)).toBeGreaterThan(0);
    expect(fromColour(255)).toBeGreaterThanOrEqual(WHITE);
  });
  it('undoes steps for each colour on its own', () => {
    expect([...undoSteps(Uint8Array.from([1, 2, 3, 1, 1, 1, 9, 8, 7, 0, 1, 2]), 2, 3)]).toEqual([1, 2, 3, 2, 3, 4, 9, 8, 7, 9, 9, 9]);
  });
});

describe('the quick haze check', () => {
  const all = (blue: number, scl = 4) => [400, 600, blue, 3500, scl].map((v) => new Array(100).fill(v));
  it('decides clear cases', () => { expect(quickHaze(all(250))).toBe(false); expect(quickHaze(all(900))).toBe(true); });
  it('leaves close calls and snow to the full check', () => { expect(quickHaze(all(520))).toBeNull(); expect(quickHaze(all(250, 11))).toBeNull(); });
});

describe('the catalogue', () => {
  const ring = (w: number, e: number) => ({ type: 'Polygon', coordinates: [[[w, 0], [e, 0], [e, 1], [w, 1], [w, 0]]] });
  const f = (id: string, w: number, e: number) => ({ id, geometry: ring(w, e), properties: { 'eo:cloud_cover': 7, 's2:nodata_pixel_percentage': 20, 'earthsearch:boa_offset_applied': true, 's2:processing_baseline': '05.11' } });
  const features = [f('S2B_47NRA_20260807_0_L2A', 101, 103), f('S2A_47NRA_20260809_0_L2A', 103, 104), f('S2B_48NSF_20260812_0_L2A', 101, 103)];
  it('keeps images that hold the place, by square', () => {
    const c = imagesIn({ features, numberMatched: 3 }, 102, 0.5)!, [h] = c.in({ zone: 47, band: 'N', square: 'RA' });
    expect(c.days).toEqual(['2026-08-07', '2026-08-12']);
    expect(c.in({ zone: 47, band: 'N', square: 'RA' })).toHaveLength(1);
    expect(h).toMatchObject({ cloud: 7, scene: { date: '2026-08-07', platform: 'S2B' } });
    expect(h.scene.url).toMatch(/47\/N\/RA\/2026\/8\/S2B_47NRA_20260807_0_L2A\/$/);
  });
  it('does not trust an empty or cut answer', () => { expect(imagesIn({ features: [] }, 102, 0.5)).toBeNull(); expect(imagesIn({ features, numberMatched: 900 }, 102, 0.5)).toBeNull(); });
});
