import { describe, expect, it } from 'vitest';
import { BURNED, BurnSeries, HIDDEN, SEEN, WET_LAND, type BurnDay } from '../src/lib/burn';
import { FROM_BUILDINGS, groupsIn, hotPixels, isHot, judge, near, paintFire, SAME_PLACE } from '../src/lib/fire';

const f = (...v: number[]) => Float32Array.from(v);

describe('possible active fire', () => {
  it('follows both parts of the rule', () => {
    expect(isHot(0.1, 0.2, 0.3)).toBe(true); // B12 stands out
    expect(isHot(0.1, 0.25, 0.3)).toBe(false); // less than 1.4 x B11
    expect(isHot(0.25, 0.2, 0.3)).toBe(false); // less than 1.4 x B8A
    expect(isHot(0.05, 0.08, 0.14)).toBe(false); // too dark
    expect(isHot(0.3, 1.4, 1.5)).toBe(true); // so hot that B11 is bright too
    expect(isHot(0.8, 1.4, 1.5)).toBe(false);
    expect(isHot(NaN, 0.2, 0.3)).toBe(false);
    expect([...hotPixels(f(0.1, 0.25), f(0.2, 0.2), f(0.3, 0.3))]).toEqual([1, 0]);
  });

  it('joins pixels that touch at a corner, and leaves out single ones', () => {
    const on = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0], g = groupsIn(on, 4, 4);
    expect(g).toHaveLength(1);
    expect(g[0].cells.sort((a, b) => a - b)).toEqual([0, 5]);
    // The middle of the group, in pixels from the top left corner.
    expect([g[0].x, g[0].y]).toEqual([1, 1]);
    // The end of one row and the start of the next do not touch.
    expect(groupsIn([0, 0, 1, 1, 0, 0], 3, 2)).toHaveLength(0);
  });

  it('says why a group is in doubt', () => {
    const w = 40, n = w * 3, hot = new Uint8Array(n), mark = (x: number) => { const m = new Uint8Array(n); m[w + x] = 1; return m; };
    hot[w] = hot[w + 1] = 1;
    const doubt = (built: number | null, before: number | null) => judge(hot, w, 3, built === null ? null : mark(built), before === null ? null : mark(before))[0].doubt;
    expect(doubt(null, null)).toBe('');
    expect(doubt(1 + FROM_BUILDINGS, null)).toBe('built');
    expect(doubt(2 + FROM_BUILDINGS, null)).toBe('');
    expect(doubt(null, 1 + SAME_PLACE)).toBe('before');
    expect(doubt(null, 2 + SAME_PLACE)).toBe('');
    expect(near(judge(hot, w, 3, null, null)[0], mark(3), w, 3, 2)).toBe(true);
  });

  it('paints with fixed brightness, and keeps clouds', () => {
    const px = paintFire([f(0.5, 0.25, 0, 2), f(0.5, 0.25, 0.1, 2), f(0.25, 0.125, 0.1, 2)]);
    expect([...px.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(px[4]).toBe(128); expect(px[5]).toBe(128); expect(px[6]).toBe(128);
    expect(px[11]).toBe(0); // no data
    expect([...px.slice(12)]).toEqual([255, 255, 255, 255]);
  });
});

describe('newly burned land', () => {
  const N = 9, all = (v: number) => new Float32Array(N).fill(v);
  const day = (b02: number, b8a: number, b11: number, b12: number, scl = 4): BurnDay => ({ b02: all(b02), b8a: all(b8a), b11: all(b11), b12: all(b12), classes: new Uint8Array(N).fill(scl) });
  const green = day(0.04, 0.3, 0.16, 0.08), char = day(0.05, 0.12, 0.17, 0.15), run = (...d: BurnDay[]) => { const s = new BurnSeries(3, 3); return { s, out: d.map((x) => s.add(x)[4]) }; };

  it('counts a clear fall once', () => {
    const { s, out } = run(green, char, char);
    expect(out).toEqual([SEEN, BURNED, SEEN]);
    expect(s.ever.reduce((a, b) => a + b, 0)).toBe(9);
  });
  it('needs a clear date before', () => { expect(run(char, char).out).toEqual([SEEN, SEEN]); });
  it('waits behind cloud, then compares with the last clear date', () => { expect(run(green, day(0.4, 0.5, 0.4, 0.3, 9), char).out).toEqual([SEEN, HIDDEN, BURNED]); });
  it('sees through thin smoke that ESA calls cloud, but not through thick smoke', () => {
    expect(run(green, { ...char, b02: all(0.12), classes: new Uint8Array(N).fill(9) }).out[1]).toBe(BURNED);
    expect(run(green, { ...char, b02: all(0.2) }).out[1]).toBe(HIDDEN);
  });
  it('does not take a smoky date as the one to compare with', () => {
    const smoky = { ...day(0.13, 0.3, 0.2, 0.17), classes: new Uint8Array(N).fill(8) };
    expect(run(green, smoky, char).out[2]).toBe(BURNED);
  });
  it('never counts water or flooded land', () => {
    expect(run(green, day(0.05, 0.05, 0.04, 0.03)).out[1]).toBe(WET_LAND);
    expect(run(green, { ...char, classes: new Uint8Array(N).fill(6) }).out[1]).toBe(WET_LAND);
  });
  it('does not count dry straw or bright bare soil', () => {
    expect(run(green, day(0.08, 0.22, 0.34, 0.2)).out[1]).toBe(SEEN);
    expect(run(green, day(0.09, 0.32, 0.38, 0.33)).out[1]).toBe(SEEN);
  });
  it('can burn again after it turned green', () => { expect(run(green, char, green, char).out).toEqual([SEEN, BURNED, SEEN, BURNED]); });
  it('leaves out specks', () => {
    const s = new BurnSeries(3, 3), few: BurnDay = { b02: all(0.05), b8a: all(0.3), b11: all(0.16), b12: all(0.08), classes: green.classes };
    for (const i of [0, 1, 3, 4]) { few.b8a[i] = 0.12; few.b11[i] = 0.17; few.b12[i] = 0.15; }
    s.add(green);
    expect(Math.max(...s.add(few))).toBe(SEEN);
    // What was a speck can still grow into a burn.
    expect(s.add(char)[4]).toBe(BURNED);
  });
});
