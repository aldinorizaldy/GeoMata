import { describe, expect, it } from 'vitest';
import { seriesOf } from '../src/lib/radar';
import { bandsFor, megabytesPerDate, needsPhotos, spread } from '../src/lib/series';

const none = { plants: false, fire: false }, grid = { zone: 47, south: false, x0: 600_000, y1: 100_000, res: 10, w: 300, h: 300 };
describe('a report of many dates', () => {
  it('reads photos only when a ticked layer needs them', () => {
    expect(needsPhotos({ ...none, maps: [] })).toBe(false);
    expect(needsPhotos({ ...none, maps: ['radar'] })).toBe(false);
    expect(needsPhotos({ ...none, maps: ['infrared'] })).toBe(true);
    expect(megabytesPerDate(grid, { ...none, maps: [] })).toBe(0);
    expect(megabytesPerDate(grid, { ...none, maps: ['ndvi'], fine: true })).toBeGreaterThan(megabytesPerDate(grid, { ...none, maps: ['ndvi'] }));
    expect(bandsFor({ ...none, maps: ['ndvi', 'infrared', 'photo'] }).sort()).toEqual(['B03', 'B04', 'B08']);
  });
  it('takes one radar path, the nearest image to each date, and none twice', () => {
    const seen = [['2026-08-01', 5], ['2026-08-13', 5], ['2026-08-25', 5], ['2026-08-07', 9]].map(([day, track]) => ({ day: day as string, track: track as number, wide: true }));
    expect(seriesOf(seen, ['2026-08-02', '2026-08-07', '2026-08-12', '2026-08-26'])).toEqual([1, 13, 25].map((d) => ({ day: `2026-08-${String(d).padStart(2, '0')}`, track: 5 })));
    expect(seriesOf(seen, ['2026-10-02'])).toEqual([]);
    expect(seriesOf([], ['2026-10-02'])).toEqual([]);
  });
  it('spreads pictures over the period, with both ends', () => {
    const s = spread(Array.from({ length: 40 }, (_, i) => i));
    expect(s).toHaveLength(12); expect(s[0]).toBe(0); expect(s.at(-1)).toBe(39);
  });
});
