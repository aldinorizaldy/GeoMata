import { describe, expect, it } from 'vitest';
import { readEcho } from '../src/lib/blocks';
import { toDecibels, toStored } from '../src/lib/echo';
import { nearestPass, trackOf } from '../src/lib/passes';
import { passesFrom, seenAt } from '../src/lib/radar';
import { fromHash, toHash } from '../src/link';

describe('radar', () => {
  it('keeps echo strength in steps too small to see', () => {
    expect(toStored(0)).toBe(0); expect(toStored(-32768)).toBe(0); expect(toStored(NaN)).toBe(0);
    for (const v of [1e-4, 0.01, 0.2, 1, 9]) expect(toDecibels(toStored(v))).toBeCloseTo(10 * Math.log10(v), 2);
    expect(toStored(1e-9)).toBe(1); expect(toStored(1e9)).toBe(65535);
  });
  it('undoes the storage trick for decimal numbers', () => {
    const rows = [[0.01, 0.5, 2], [1, 0, -32768]], w = 3, b = new Uint8Array(24);
    rows.forEach((row, y) => {
      row.forEach((v, x) => { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, v); for (let k = 0; k < 4; k++) b[y * 12 + k * w + x] = d.getUint8(k); });
      for (let i = 11; i > 0; i--) b[y * 12 + i] -= b[y * 12 + i - 1];
    });
    expect([...readEcho(b, w)]).toEqual(rows.flat().map(toStored));
  });
  it('compares images from the same path where there are any', () => {
    const p = [{ day: '2025-11-16', track: 143 }, { day: '2025-11-22', track: 62 }, { day: '2025-11-28', track: 62 }, { day: '2025-11-28', track: 143 }];
    expect(nearestPass(p, '2025-11-23', 143, '2025-11-28')).toEqual(p[0]);
    expect(nearestPass(p, '2025-11-23')).toEqual(p[1]);
    expect(nearestPass(p, '2025-11-23', 7)).toEqual(p[1]);
    expect(nearestPass([], '2025-11-23')).toBeUndefined();
    expect(trackOf(p, 143)).toBe(143); expect(trackOf(p, 5)).toBe(62); expect(trackOf([])).toBe(0);
  });
  it('reads the catalogue, also south of the equator, and leaves out what cannot be shown', () => {
    const item = (epsg: number, url = 'https://sentinel1euwestrtc.blob.core.windows.net/a.tiff') => ({ id: `s${epsg}`, geometry: { type: 'Polygon', coordinates: [[[1, 1], [2, 1], [2, 2], [1, 1]] as [number, number][]] }, properties: { datetime: '2025-11-28T11:42:06Z', 'sat:relative_orbit': 143, 'proj:epsg': epsg }, assets: { vv: { href: url } } });
    expect(passesFrom([item(32647), item(32750), item(3413), item(32648, 'https://elsewhere.example/a.tiff')]).map((p) => [p.day, p.track, p.zone, p.south])).toEqual([['2025-11-28', 143, 47, false], ['2025-11-28', 143, 50, true]]);
  });
  it('prefers an image that also shows the ground around', () => {
    const box = (day: string, track: number, w: number, s: number, e: number, n: number) => ({ id: day, day, track, url: '', zone: 47, south: false, outline: [[[w, s], [e, s], [e, n], [w, n], [w, s]] as [number, number][]] });
    const seen = seenAt([box('2025-01-01', 1, -1, 0, 1, 1), box('2025-01-01', 1, -1, -1, 1, 0), box('2025-01-03', 2, -0.02, -1, 1, 1), box('2025-01-04', 3, 0.5, -1, 1, 1)], 0.01, 0.01);
    expect(seen).toEqual([{ day: '2025-01-01', track: 1, wide: true }, { day: '2025-01-03', track: 2, wide: false }]);
    expect(nearestPass(seen, '2025-01-03')!.day).toBe('2025-01-01');
  });
  it('keeps the path in a link, for radar only', () => {
    const view = { lat: 5.1, lon: 97.45, zoom: 12, now: { day: '2025-11-28' }, then: { day: '2025-11-16' }, layer: 'radar' as const, track: 143 };
    expect(fromHash(toHash(view))).toMatchObject(view);
    expect(toHash({ ...view, layer: 'photo' })).not.toContain('track');
  });
});
