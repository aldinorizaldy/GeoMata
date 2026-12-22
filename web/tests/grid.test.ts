import { describe, expect, it } from 'vitest';
import { candidateTiles, corners, makeGrid, parseLatLon, tileAt, tileInZone, tileKey, toLonLat, toUtm, withRes } from '../src/lib/grid';
import { fromHash, toHash } from '../src/link';

describe('grid', () => {
  it('finds the Sentinel-2 tile', () => expect(tileKey(tileAt(106.5, -6))).toBe('48/M/XU'));
  it('names squares the same way as the mgrs library', () => {
    for (const [lon, lat] of [[106.5, -6], [13.4, 52.5], [-74, 40.7], [151.2, -33.9], [116.7, -0.97], [36.8, -1.3], [-179, -17], [100, 60]]) {
      const t = tileAt(lon, lat);
      expect(tileInZone(t.zone, t.band, lon, lat)).toEqual(t);
    }
  });
  it('offers the neighbouring zone for Siak, on a zone edge', () =>
    expect(candidateTiles({ lon: 102.05, lat: 0.79, size: 2000 }).some((t) => t.zone === 47)).toBe(true));
  it('round-trips UTM on both hemispheres', () => {
    for (const [lon, lat, z, s] of [[106.8, -6.1, 48, true], [13.4, 52.5, 33, false]] as const) {
      const [x, y] = toUtm(z, s, lon, lat), [lo, la] = toLonLat(z, s, x, y);
      expect(lo).toBeCloseTo(lon, 7); expect(la).toBeCloseTo(lat, 7);
    }
  });
  it('picks a tile that contains the whole square, even beside a tile edge', () => {
    const [lon, lat] = toLonLat(48, true, 600_300, 9_350_000);
    const aoi = { lon, lat, size: 2000 }, g = makeGrid(aoi, candidateTiles(aoi)[0], 10);
    expect(tileKey(candidateTiles(aoi)[0])).toBe('48/M/WU');
    expect(g.x0).toBeGreaterThanOrEqual(500_000);
    expect(g.x0 + g.w * g.res).toBeLessThanOrEqual(609_800);
  });
  it('never offers a tile from the other hemisphere', () =>
    expect(candidateTiles({ lon: 102, lat: 0.5, size: 1000 }).every((t) => t.band >= 'N')).toBe(true));
  it('snaps to 20 m and centres on the point', () => {
    const aoi = { lon: 106.83, lat: -6.12, size: 2000 }, g = makeGrid(aoi, tileAt(106.83, -6.12), 10), c = corners(g);
    expect([g.w, g.h, g.x0 % 20, g.y1 % 20]).toEqual([200, 200, 0, 0]);
    expect((c[0][0] + c[2][0]) / 2).toBeCloseTo(106.83, 3);
    expect(withRes(g, 40).w).toBe(50);
  });
  it('keeps a square on the 180 degree line in one piece', () => {
    for (const lon of [179.999, -179.999]) {
      const x = corners(makeGrid({ lon, lat: -17, size: 5000 }, tileAt(lon, -17), 10)).map((p) => p[0]);
      expect(Math.max(...x) - Math.min(...x)).toBeLessThan(0.1);
    }
  });
});

describe('typed coordinates', () => {
  const near = (text: string, lat: number, lon: number) => {
    const p = parseLatLon(text);
    expect(p, text).not.toBeNull();
    expect(p!.lat).toBeCloseTo(lat, 4); expect(p!.lon).toBeCloseTo(lon, 4);
  };
  it('reads decimals', () => {
    near('-6.2, 106.8', -6.2, 106.8); near('-6.2 106.8', -6.2, 106.8); near('6.2 S 106.8 E', -6.2, 106.8);
    near('106.8E 6.2S', -6.2, 106.8); near('S 6.2, E 106.8', -6.2, 106.8);
  });
  it('reads degrees, minutes and seconds', () => {
    near(`0°58'55.2"S 116°41'06"E`, -0.982, 116.685); near('0°58′55.2″S116°41′06″E', -0.982, 116.685);
    near(`0° 58.92' S, 116° 41.1' E`, -0.982, 116.685);
  });
  it('reads Indonesian compass letters', () => near(`0°58'55.2" LS, 116°41'06" BT`, -0.982, 116.685));
  it('reads Google Maps links, pin first', () => {
    near('https://www.google.com/maps/@-0.982,116.685,15z', -0.982, 116.685);
    near('https://www.google.com/maps/place/X/@1,2,15z/data=!3d-0.982!4d116.685', -0.982, 116.685);
  });
  it('leaves names and impossible values alone', () => {
    for (const t of ['Jakarta', 'Jalan Sudirman 12', '95, 10', '10, 190', '106.8', `6°75'S 106°E`, '5 E 6 E']) expect(parseLatLon(t), t).toBeNull();
  });
});

describe('link', () => {
  const aoi = { lat: -0.982, lon: 116.685, size: 5000 };
  it('round-trips a site, date and image', () => {
    const v = { aoi, date: '2026-04-21', image: 'S2B_50MMD_20260421_0_L2A' };
    expect(fromHash(toHash(v))).toEqual(v);
  });
  it('falls back on odd values and ignores other links', () => {
    const v = fromHash('#at=1,2&km=70&date=2099-01-01&image=<b>')!;
    expect(v.aoi.size).toBe(2000); expect(fromHash('#at=1,2&km=2.9')!.aoi.size).toBe(2900); expect(v.date <= '2090').toBe(true); expect(v.image).toBeUndefined();
    expect(fromHash('#about')).toBeNull();
  });
});
