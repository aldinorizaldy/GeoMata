import { describe, expect, it } from 'vitest';
import { candidateTiles, corners, makeGrid, parseLatLon, tileAt, tileInZone, tileKey, toLonLat, toUtm, withRes } from '../src/lib/grid';
import { colorAt, darkBlue, isHazy, masked, normDiff, RAMPS, share, stats } from '../src/lib/indices';
import { classShares } from '../src/lib/landcover';
import { isHidden, isHiddenOrSnow, maskFrom, monthsBetween, parsePrefixes, parseScene } from '../src/lib/scenes';
import { decode, slopeAndShade } from '../src/lib/terrain';
import { periods } from '../src/lib/trend';

describe('grid', () => {
  it('finds the Sentinel-2 tile', () => expect(tileKey(tileAt(106.5, -6))).toBe('48/M/XU'));
  it('names squares the same way as the mgrs library', () => {
    for (const [lon, lat] of [[106.5, -6], [13.4, 52.5], [-74, 40.7], [151.2, -33.9], [116.7, -0.97], [36.8, -1.3], [-179, -17], [100, 60]]) {
      const t = tileAt(lon, lat);
      expect(tileInZone(t.zone, t.band, lon, lat)).toEqual(t);
    }
  });
  it('offers the neighbouring zone for places on a zone edge', () =>
    expect(candidateTiles({ lon: 102.05, lat: 0.79, size: 2000 }).some((t) => t.zone === 47)).toBe(true));
  it('round-trips UTM on both hemispheres', () => {
    for (const [lon, lat, z, s] of [[106.8, -6.1, 48, true], [13.4, 52.5, 33, false]] as const) {
      const [x, y] = toUtm(z, s, lon, lat), [lo, la] = toLonLat(z, s, x, y);
      expect(lo).toBeCloseTo(lon, 7); expect(la).toBeCloseTo(lat, 7);
    }
  });
  it('picks a tile that contains the whole square, even beside a tile edge', () => {
    const [lon, lat] = toLonLat(48, true, 600_300, 9_350_000);
    const aoi = { lon, lat, size: 2000 };
    const g = makeGrid(aoi, candidateTiles(aoi)[0], 10);
    expect(tileKey(candidateTiles(aoi)[0])).toBe('48/M/WU');
    expect(g.x0).toBeGreaterThanOrEqual(500_000);
    expect(g.x0 + g.w * g.res).toBeLessThanOrEqual(609_800);
  });
  it('never offers a tile from the other hemisphere', () =>
    expect(candidateTiles({ lon: 102, lat: 0.5, size: 1000 }).every((t) => t.band >= 'N')).toBe(true));
  it('snaps to 20 m and centres on the point', () => {
    const aoi = { lon: 106.83, lat: -6.12, size: 2000 }, g = makeGrid(aoi, tileAt(106.83, -6.12), 10);
    expect([g.w, g.h, g.x0 % 20, g.y1 % 20]).toEqual([200, 200, 0, 0]);
    const c = corners(g);
    expect((c[0][0] + c[2][0]) / 2).toBeCloseTo(106.83, 3);
    expect(withRes(g, 40).w).toBe(50);
  });
  it('reads typed coordinates', () => {
    expect(parseLatLon('-6.2, 106.8')).toEqual({ lat: -6.2, lon: 106.8 });
    expect(parseLatLon('6.2 S 106.8 E')).toEqual({ lat: -6.2, lon: 106.8 });
    expect(parseLatLon('Jakarta')).toBeNull();
    expect(parseLatLon('95, 10')).toBeNull();
  });
});

describe('scenes', () => {
  const p = 'sentinel-s2-l2a-cogs/48/M/XU/2024/8/S2B_48MXU_20240811_1_L2A/';
  it('parses listings', () => {
    expect(parsePrefixes(`<a><CommonPrefixes><Prefix>${p}</Prefix></CommonPrefixes></a>`)).toEqual([p]);
    expect(parseScene(p)).toMatchObject({ id: 'S2B_48MXU_20240811_1_L2A', date: '2024-08-11', seq: 1 });
    expect(parseScene('x/other/')).toBeNull();
  });
  it('spans year ends', () => expect(monthsBetween('2023-11-20', '2024-02-01')).toEqual(['2023/11', '2023/12', '2024/1', '2024/2']));
  it('treats snow as hiding plants in the trend only', () => {
    expect([...maskFrom([4, 11, 9])]).toEqual([1, 1, 0]);
    expect([...maskFrom([4, 11, 9], isHiddenOrSnow)]).toEqual([1, 0, 0]);
  });
  it('hides cloud and shadow but keeps snow', () => expect([0, 3, 4, 6, 8, 9, 10, 11].map(isHidden)).toEqual([true, true, false, false, true, true, true, false]));
});

describe('indices', () => {
  it('computes, masks and summarises', () => {
    const v = normDiff(Float32Array.of(0.4, 0.3), Float32Array.of(0.1, 0.3));
    expect(v[0]).toBeCloseTo(0.6); expect(v[1]).toBe(0);
    const m = masked(v, Uint8Array.of(1, 0));
    expect(stats(m)).toMatchObject({ n: 1 });
    expect(share(m, (x) => x > 0.4)).toBe(1);
    expect(stats([NaN])).toBeNull();
  });
  it('spots haze over plants, but not bright desert', () => {
    const f = (v: number) => new Float32Array(20).fill(v), all = new Uint8Array(20).fill(1);
    expect(isHazy(f(0.03), f(0.04), f(0.35), all)).toBe(false);
    expect(isHazy(f(0.09), f(0.1), f(0.26), all)).toBe(true);
    expect(isHazy(f(0.12), f(0.3), f(0.35), all)).toBe(false);
    expect(darkBlue(f(0.03), all)).toBeCloseTo(0.03);
  });
  it('clamps colours to the ramp', () => {
    expect(colorAt(RAMPS.ndvi, -5)).toEqual(RAMPS.ndvi.stops[0]);
    expect(colorAt(RAMPS.ndvi, 5)).toEqual(RAMPS.ndvi.stops.at(-1));
  });
  it('leaves cloud and no data out of class shares', () => expect(classShares([0, 10, 2, 2, 5, 5])).toEqual(new Map([[2, 0.5], [5, 0.5]])));
});

describe('terrain', () => {
  it('decodes terrarium', () => expect(decode(128, 10, 128)).toBe(10.5));
  const plane = (f: (c: number, r: number) => number) => Float32Array.from({ length: 25 }, (_, i) => f(i % 5, Math.floor(i / 5)));
  it('measures a 45 degree slope', () => expect(slopeAndShade(plane((c) => c * 30), 3, 3, 30).slope[4]).toBeCloseTo(45, 4));
  it('lights slopes that face north-west', () => {
    const nw = slopeAndShade(plane((c, r) => (c + r) * 10), 3, 3, 30).shade[4];
    const se = slopeAndShade(plane((c, r) => -(c + r) * 10), 3, 3, 30).shade[4];
    expect(nw).toBeGreaterThan(se);
  });
});

describe('trend', () => {
  it('ends with the chosen month', () => expect(periods('2026-12-22', 3, 1)).toEqual([['2026-10-01', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-31']]));
  it('can use two-month steps', () => expect(periods('2026-01-05', 4, 2)).toEqual([['2025-10-01', '2025-11-30'], ['2025-12-01', '2026-01-31']]));
});
