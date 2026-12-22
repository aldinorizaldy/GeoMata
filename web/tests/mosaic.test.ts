import { describe, expect, it } from 'vitest';
import { undoSteps } from '../src/lib/blocks';
import { tileKey, toUtm } from '../src/lib/grid';
import { boxAround, boxOf, inside, latOf, levelFor, lonOf, mesh, metresPerPixel, needed, squaresFor, xOf, yOf, type Ring } from '../src/lib/mosaic';

const keys = (lon: number, lat: number, size = 100) => squaresFor(boxAround(lon, lat, size)).map(tileKey);

describe('web map boxes', () => {
  it('turns positions into degrees and back', () => {
    for (const [lon, lat] of [[116.685, -0.982], [13.4, 52.47], [-179.9, -75]]) {
      expect(lonOf(xOf(lon))).toBeCloseTo(lon, 9);
      expect(latOf(yOf(lat))).toBeCloseTo(lat, 9);
    }
  });
  it('has pixels of about 10 m at level 14 on the equator', () => expect(metresPerPixel(boxOf(14, 0, 8192), 256)).toBeCloseTo(9.55, 1));
  it('makes boxes of the asked size', () => expect(metresPerPixel(boxAround(13.4, 52.5, 10_000), 100)).toBeCloseTo(100, 0));
});

it('picks the closest copy in the file', () => {
  const sizes = [10, 20, 40, 80, 160];
  expect([5.8, 9.5, 11.6, 13.3, 19, 38, 76, 153, 600].map((r) => sizes[levelFor(sizes, r)])).toEqual([10, 10, 20, 20, 20, 40, 80, 160, 160]);
});

describe('Sentinel-2 squares', () => {
  it('puts the own square first', () => {
    expect(keys(116.685, -0.982)[0]).toBe('50/M/MD');
    expect(keys(113.92, -2.21)[0]).toBe('49/M/HT');
    expect(keys(13.4015, 52.4731)[0]).toBe('33/U/UU');
  });
  it('adds the next zone near an edge', () => expect(keys(102.05, 0.79)).toContain('47/N/RA'));
  it('stays in one zone far from an edge', () => expect(new Set(keys(117, -1.5).map((k) => k.split('/')[0])).size).toBe(1));
  it('covers both sides of the equator', () => {
    const k = keys(116.685, 0, 30_000);
    expect(k).toContain('50/M/ME');
    expect(k).toContain('50/N/MF');
  });
});

it('places points between mesh points within half a pixel', () => {
  // The largest piece the map asks for, far north where the bend is strongest.
  const b = boxOf(10, 550, 250), m = mesh(b, 33, false), u = 1.5 / 8;
  const mid = [m.x, m.y].map((a) => (a[10] + a[11] + a[19] + a[20]) / 4);
  const [x, y] = toUtm(33, false, lonOf(b.x0 + (b.x1 - b.x0) * u), latOf(b.y0 + (b.y1 - b.y0) * u));
  expect(Math.hypot(mid[0] - x, mid[1] - y)).toBeLessThan(5);
});

it('undoes the stored steps row by row, wrapping around', () => {
  expect([...undoSteps(Uint16Array.of(5, 1, 65535, 7, 0, 3), 3)]).toEqual([5, 6, 5, 7, 7, 10]);
});

describe('file outlines', () => {
  const box = (w: number, e: number): Ring[] => [[[w, 0], [e, 0], [e, 1], [w, 1], [w, 0]]];
  it('knows what lies inside, also across the 180° line', () => {
    expect(inside(box(10, 11), 10.5, 0.5)).toBe(true);
    expect(inside(box(10, 11), 11.5, 0.5)).toBe(false);
    expect(inside(box(179, 181), -179.5, 0.5)).toBe(true);
    expect(inside(undefined, 0, 0)).toBe(true);
  });
  it('loads a second file only where the first has nothing', () => {
    const a = { outline: box(0, 2) }, b = { outline: box(1, 4) }, c = { outline: box(0, 4) };
    expect(needed([a, b, c], [[0.5, 0.5], [1.5, 0.5]])).toEqual([a]);
    expect(needed([a, b, c], [[0.5, 0.5], [3, 0.5]])).toEqual([a, b]);
    expect(needed([a, b, c], [[9, 0.5]])).toEqual([]);
  });
});
