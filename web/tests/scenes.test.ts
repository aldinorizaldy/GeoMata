import { describe, expect, it } from 'vitest';
import { spread } from '../src/lib/raster';
import { isHazy, normDiff, paintRgb, stats, stretchFor } from '../src/lib/indices';
import { findWithin, bestPerDay, isGood, isHidden, isHiddenOrSnow, maskFrom, monthsBetween, parsePrefixes, parseScene, rate, cloudIn, sceneById, shiftFrom, withSnow, type Look, outlineIn, spanAround } from '../src/lib/scenes';

const p = 'sentinel-s2-l2a-cogs/48/M/XU/2024/8/S2B_48MXU_20240811_1_L2A/';
const look = (id: string, date: string, clear: number, more: Partial<Look> = {}): Look =>
  ({ scene: { id, date, platform: 'S2A', seq: 0, url: '', baseline: '05.12', offsetApplied: true, covers: 1 }, clear, hazy: false, sure: true, ...more });

describe('archive', () => {
  it('splits files over both addresses of the bucket', () => {
    const u = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/a';
    expect(new Set([spread(u), spread(`${u}a`)]).size).toBe(2);
    expect([spread(u), spread(`${u}a`)].some((x) => x.startsWith('https://s3.us-west-2.amazonaws.com/sentinel-cogs/a'))).toBe(true);
    expect(spread('https://example.com/ab')).toBe('https://example.com/ab');
  });
  it('parses listings', () => {
    expect(parsePrefixes(`<a><CommonPrefixes><Prefix>${p}</Prefix></CommonPrefixes></a>`)).toEqual([p]);
    expect(parseScene(p)).toMatchObject({ id: 'S2B_48MXU_20240811_1_L2A', date: '2024-08-11', seq: 1 });
    expect(parseScene('x/other/')).toBeNull();
  });
  it('spans year ends', () => expect(monthsBetween('2023-11-20', '2024-02-01')).toEqual(['2023/11', '2023/12', '2024/1', '2024/2']));
  it('rebuilds a scene from a shared id, but only on its own tile', () => {
    const tile = { zone: 48, band: 'M', square: 'XU' };
    expect(sceneById(tile, 'S2B_48MXU_20240811_1_L2A')).toEqual(parseScene(p));
    expect(sceneById({ ...tile, zone: 47 }, 'S2B_48MXU_20240811_1_L2A')).toBeNull();
  });
});

describe('cloud, snow and haze', () => {
  it('hides cloud and shadow but keeps snow, except in the trend', () => {
    expect([0, 3, 4, 6, 8, 9, 10, 11].map(isHidden)).toEqual([true, true, false, false, true, true, true, false]);
    expect([...maskFrom([4, 11, 9], isHiddenOrSnow)]).toEqual([1, 0, 0]);
  });
  it('reads the cloud figure from the cut-off start of a scene file', () => {
    expect(cloudIn('{"properties": {"eo:cloud_cover": 23.93261, "proj:ep')).toBe(23.93261);
    expect(cloudIn('{"properties":{"eo:cloud_cover":0,')).toBe(0);
    expect(cloudIn('{"type": "Fea')).toBe(90);
  });
  it('finds snow in shade that ESA labels as dark ground', () => {
    // shaded snow, dark soil, bright roof, cloud, lake, snow: medians measured near Zermatt, plus a roof
    const blue = Float32Array.of(0.43, 0.1, 0.3, 0.5, 0.22, 0.8), red = Float32Array.of(0.4, 0.12, 0.3, 0.5, 0.2, 0.8), nir = Float32Array.of(0.28, 0.16, 0.33, 0.5, 0.14, 0.75);
    expect([...withSnow(Uint16Array.of(2, 5, 5, 9, 6, 11), blue, red, nir)]).toEqual([11, 5, 5, 9, 6, 11]);
    // The same bright ground without any real snow around, such as concrete in the tropics.
    expect([...withSnow(Uint16Array.of(2, 5, 5, 9, 6, 5), blue, red, nir)]).toEqual([2, 5, 5, 9, 6, 5]);
  });
  it('spots haze over plants, but not bright desert', () => {
    const f = (v: number) => new Float32Array(20).fill(v), all = new Uint8Array(20).fill(1);
    expect(isHazy(f(0.03), f(0.04), f(0.35), all)).toBe(false);
    expect(isHazy(f(0.09), f(0.1), f(0.26), all)).toBe(true);
    expect(isHazy(f(0.12), f(0.3), f(0.35), all)).toBe(false);
  });
});

describe('brightness shift, on darkest values measured from real scenes', () => {
  it('finds it where it is there', () => {
    expect(shiftFrom([1166, 1136, 1116])).toBe(1000); // Merapi 2022-02-27
    expect(shiftFrom([1211, 1172, 1052])).toBe(1000); // Alps 2022-02-08
  });
  it('does not darken images that never had it', () => {
    expect(shiftFrom([295, 206, 80])).toBe(0); // Siak 2022-05-10
    expect(shiftFrom([877, 1789, 3898])).toBe(0); // Sahara 2022-10-14
    expect(shiftFrom([1453, 994, 265])).toBe(0); // Antarctic coast 2025-03-07
  });
  it('says so when it cannot tell', () => {
    expect(shiftFrom([1786, 4305, 6069])).toBeNull(); // Rub al Khali 2022-03-10
    expect(shiftFrom([1183, 1923, 2182])).toBeNull(); // Atacama 2025-02-21
  });
});

describe('choosing', () => {
  it('avoids haze, heavy cloud and unsure brightness', () => {
    expect(isGood(look('a', '2026-08-29', 1))).toBe(true);
    for (const bad of [look('a', '2026-08-29', 1, { hazy: true }), look('a', '2026-08-29', 0.5), look('a', '2026-08-29', 1, { sure: false })]) expect(isGood(bad)).toBe(false);
  });
  it('prefers a clear image two weeks away over a hazy one on the day', () =>
    expect(rate(look('a', '2026-08-14', 0.87), '2026-08-29')).toBeGreaterThan(rate(look('b', '2026-08-29', 1, { hazy: true }), '2026-08-29')));
  it('keeps one image per day, and always the one on show', () => {
    const l = [look('b', '2026-04-21', 0.5), look('a', '2026-04-21', 0.97), look('c', '2026-04-11', 0.2)];
    expect(bestPerDay(l).map((x) => x.scene.id)).toEqual(['c', 'a']);
    expect(bestPerDay(l, 'b').map((x) => x.scene.id)).toEqual(['c', 'b']);
  });
});

describe('numbers and colour', () => {
  it('computes an index and its statistics', () => {
    const v = normDiff(Float32Array.of(0.4, 0.3), Float32Array.of(0.1, 0.3));
    expect(v[0]).toBeCloseTo(0.6); expect(v[1]).toBe(0);
    expect(stats([NaN])).toBeNull();
  });
  it('leaves missing pixels see-through', () => {
    const b = [NaN, 0.1].map((v) => v), band = Float32Array.from(b);
    const px = paintRgb([band, band, band], stretchFor([band, band, band], Uint8Array.of(0, 1)));
    expect([px[3], px[7]]).toEqual([0, 255]);
  });
});

describe('scene file starts', () => {
  const poly = '{"type":"Polygon","coordinates":[[[110.1,-7.2],[110.0,-8.1],[110.3,-7.2],[110.1,-7.2]]]}';
  it('reads the outline', () => expect(outlineIn(`{"id":"x","geometry": ${poly},"bbox":[1,2]`)).toEqual([[[110.1, -7.2], [110, -8.1], [110.3, -7.2], [110.1, -7.2]]]));
  it('gives nothing when the outline is cut off', () => expect(outlineIn(`{"geometry":${poly.slice(0, 60)}`)).toBeUndefined());
  it('looks around a date but never past today', () => {
    expect(spanAround('2026-08-14', 12, '2026-12-22')).toEqual(['2026-08-02', '2026-08-26']);
    expect(spanAround('2026-12-20', 45, '2026-12-22')).toEqual(['2026-11-05', '2026-12-22']);
  });
});

describe('a limit for cloud', () => {
  it('passes by what a prepared list already rules out, and says so when nothing is left', async () => {
    const list = [{ scene: { id: 'a', date: '2026-08-29', seq: 0 } as never, cloud: 90, clear: 0.2 }];
    const help = { images: list, hazy: async () => null, expect: () => {} };
    expect(await findWithin({} as never, {} as never, '2026-08-29', '2026-12-24', 0.1, undefined, undefined, help)).toBeNull();
  });
});
