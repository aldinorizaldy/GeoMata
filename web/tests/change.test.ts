import { describe, expect, it } from 'vitest';
import { differentSeasons, ndviChange, seasonGap, yearsBefore } from '../src/lib/change';
import { stretchFor } from '../src/lib/indices';
import { fromHash, toHash } from '../src/link';

describe('change between two dates', () => {
  const side = (ndvi: number[], classes: number[], water: number[]) => ({ ndvi, classes, water });
  it('is later minus earlier, without cloud, snow or steady water', () => {
    //                       cleared, cloud then, snow now, water both, land to water
    const before = side([0.8, 0.8, 0.8, -0.2, 0.8], [4, 9, 4, 6, 4], [0, 0, 0, 1, 0]);
    const after = side([0.2, 0.8, 0.1, 0.1, -0.1], [5, 4, 11, 6, 6], [0, 0, 0, 1, 1]);
    const d = ndviChange(before, after);
    expect(d[0]).toBeCloseTo(-0.6); expect(d[4]).toBeCloseTo(-0.9);
    expect([d[1], d[2], d[3]]).toEqual([NaN, NaN, NaN]);
  });
  it('knows seasons across years', () => {
    expect(seasonGap('2019-02-27', '2026-04-21')).toBeCloseTo(53, -0.5);
    expect(differentSeasons('2019-02-27', '2026-04-21')).toBe(false);
    expect(differentSeasons('2024-01-10', '2025-07-10')).toBe(true);
    expect(seasonGap('2024-12-28', '2026-01-03')).toBeLessThan(8); // around New Year
  });
  it('goes back whole years', () => {
    expect(yearsBefore('2026-04-21', 5)).toBe('2021-04-21');
    expect(yearsBefore('2024-02-29', 1)).toBe('2023-03-01');
  });
  it('keeps the comparison in the link', () => {
    const v = { aoi: { lat: 1, lon: 2, size: 1000 }, date: '2026-04-21', compare: '2019-02-27', compareImage: 'S2B_50MMD_20190227_0_L2A', layer: 'change' as const };
    expect(fromHash(toHash(v))).toEqual(v);
  });
});

it('does not turn a square full of smoke plain white', () => {
  const smoke = Float32Array.from({ length: 300 }, (_, i) => 0.6 + i / 1000);
  expect(stretchFor([smoke, smoke, smoke], new Uint8Array(300)).hi).toBeGreaterThan(0.8);
});
