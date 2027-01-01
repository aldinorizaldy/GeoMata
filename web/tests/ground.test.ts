import { describe, expect, it } from 'vitest';
import { hectares, percent } from '../src/format';
import { toLonLat, toUtm, type Grid } from '../src/lib/grid';
import { colorAt, masked, RAMPS } from '../src/lib/indices';
import { classShares, placesIn } from '../src/lib/landcover';
import { area, openWater, sampleOn, SLOPES } from '../src/lib/surface';
import { decode, slopeAndShade } from '../src/lib/terrain';

const grid = (res: number, n: number): Grid => ({ zone: 50, south: true, x0: 0, y1: 0, res, w: n, h: n });

describe('terrain', () => {
  const plane = (f: (c: number, r: number) => number) => Float32Array.from({ length: 25 }, (_, i) => f(i % 5, Math.floor(i / 5)));
  it('decodes heights', () => expect(decode(128, 10, 128)).toBe(10.5));
  it('measures a 45 degree slope', () => expect(slopeAndShade(plane((c) => c * 30), 3, 3, 30).slope[4]).toBeCloseTo(45, 4));
  it('lights slopes that face north-west', () => {
    const shade = (k: number) => slopeAndShade(plane((c, r) => k * (c + r) * 10), 3, 3, 30).shade[4];
    expect(shade(1)).toBeGreaterThan(shade(-1));
  });
  it('has slope classes without gaps', () => SLOPES.slice(1).forEach((s, i) => expect(s.from).toBe(SLOPES[i].to)));
});

describe('surface', () => {
  it('counts water only where all three tests agree', () => {
    const ndwi = Float32Array.of(0.3, 0.3, 0.3, -0.1, NaN), scl = [6, 5, 6, 6, 6], slope = [1, 1, 30, 1, 1];
    expect([...openWater(ndwi, scl, slope)]).toEqual([1, 0, 0, 0, NaN]); // water, wet tarmac, shadow, land, cloud
  });
  it('turns pixels into hectares and leaves hidden ones out', () => {
    const v = new Float32Array(200).fill(0.8); v.fill(NaN, 100); v.fill(0.1, 50, 100);
    expect(area(v, 10, (x) => x > 0.4)).toEqual({ ha: 0.5, share: 0.5 });
    expect(area(masked(v, new Uint8Array(200)), 10, () => true).share).toBeNaN();
  });
  it('looks values up between pixel sizes', () => {
    expect([...sampleOn(grid(10, 4), grid(20, 2), [1, 2, 3, 4])]).toEqual([1, 1, 2, 2, 1, 1, 2, 2, 3, 3, 4, 4, 3, 3, 4, 4]);
  });
  it('leaves cloud and no data out of class shares', () => expect(classShares([0, 10, 2, 2, 5, 5])).toEqual(new Map([[2, 0.5], [5, 0.5]])));
  it('clamps colours to the ramp', () => {
    expect(colorAt(RAMPS.ndvi, -5)).toEqual(RAMPS.ndvi.stops[0]);
    expect(colorAt(RAMPS.ndvi, 5)).toEqual(RAMPS.ndvi.stops.at(-1));
  });
});

describe('wording', () => {
  it('never rounds to none or all', () => {
    expect([0, 0.004, 0.5, 0.996, 1, NaN].map(percent)).toEqual(['0%', 'under 1%', '50%', '99%', '100%', 'no data']);
    expect([0, 0.04, 3.14, 1234.5].map(hectares)).toEqual(['0 ha', '0.04 ha', '3.1 ha', '1,235 ha']);
  });
});

describe('land cover from the next zone', () => {
  it('finds the same places as the exact way', () => {
    for (const [res, n] of [[10, 1000], [20, 500]]) {
      const g = { zone: 47, south: false, x0: 834_000, y1: 92_400, res, w: n, h: n }, at = placesIn(g, { zone: 48, south: false });
      for (let i = 0; i < 400; i++) {
        const c = (i * 37) % n, r = (i * 101) % n, [x, y] = toUtm(48, false, ...toLonLat(47, false, g.x0 + (c + 0.5) * res, g.y1 - (r + 0.5) * res)), [a, b] = at(c, r);
        expect(Math.hypot(a - x, b - y)).toBeLessThan(0.01);
      }
    }
  });
});
