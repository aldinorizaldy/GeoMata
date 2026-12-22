import { describe, expect, it } from 'vitest';
import { boxGrid, boxRes, edges, fitSize, placeAt, pullCorner } from '../src/lib/box';
import { isSouth, makeGrid, tileAt, toUtm, type Aoi } from '../src/lib/grid';

const site: Aoi = { lat: -0.982, lon: 116.685, size: 5000 };
/** The corner that must not move, in metres: opposite of the one pulled. */
const corner = (a: Aoi, i: number) => {
  const t = tileAt(site.lon, site.lat), [x, y] = toUtm(t.zone, isSouth(t.band), a.lon, a.lat), h = a.size / 2;
  return [x + (i === 1 || i === 2 ? h : -h), y + (i < 2 ? h : -h)];
};

describe('the report box', () => {
  it('has the same pixels as the first version for the same place and size', () => {
    for (const size of [1000, 2000, 5000, 10_000]) expect(boxGrid({ ...site, size })).toEqual(makeGrid({ ...site, size }, tileAt(site.lon, site.lat), size > 5000 ? 20 : 10));
  });
  it('stays between 1 and 10 km in steps of 100 m', () => {
    expect([200, 1040, 4967, 99_000].map(fitSize)).toEqual([1000, 1000, 5000, 10_000]);
    expect([boxRes(5000), boxRes(5100)]).toEqual([10, 20]);
  });
  it('keeps the opposite corner in place while one is pulled', () => {
    const [w, s, e, n] = edges(site), far = [[w - 0.02, n + 0.02], [e + 0.02, n + 0.02], [e + 0.02, s - 0.02], [w - 0.02, s - 0.02]];
    far.forEach(([lon, lat], i) => {
      const b = pullCorner(site, i, lon, lat), was = corner(site, (i + 2) % 4), is = corner(b, (i + 2) % 4);
      expect(b.size).toBeGreaterThan(6500);
      expect(Math.hypot(is[0] - was[0], is[1] - was[1])).toBeLessThan(1);
    });
  });
  it('does not turn inside out when a corner is pulled past the other side', () => {
    expect(pullCorner(site, 1, site.lon - 1, site.lat - 1).size).toBe(1000);
  });
  it('wraps around the 180° line and stops near the poles', () => {
    expect(placeAt(site, 181, 85)).toMatchObject({ lon: -179, lat: 80 });
  });
});
