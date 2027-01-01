import { describe, expect, it } from 'vitest';
import pixels from './pixels.json';
import { hectares, percent } from '../src/format';
import { answerNow, answerOf } from '../src/lib/answer';
import { ndviChange } from '../src/lib/change';
import { masked, normDiff } from '../src/lib/indices';
import { measure, verdictOf, type Result, type Side } from '../src/lib/plots';
import { BRIGHT_BLUE, isMissedCloud, maskFrom, SNOW, WATER } from '../src/lib/scenes';

/** Real pixels inside circles of 2 ha, as stored: a plot near Siak (0.75, 102.05) on two dates, cleared land near Merauke under thin smoke, and Nusantara. */
const at = (k: keyof typeof pixels, fix = true) => {
  const p = pixels[k], of = (v: number[]) => Float32Array.from(v, (x) => x / 10_000), b02 = of(p.b02), b04 = of(p.b04), b08 = of(p.b08), b11 = of(p.b11);
  const classes = p.scl.map((c, i) => (fix && isMissedCloud(c, b02[i], b04[i], b08[i], b11[i]) ? 9 : c));
  return { classes, b02, side: { ndvi: masked(normDiff(b08, b04), maskFrom(classes)), water: new Float32Array(classes.length), classes } as Side };
};
const hiddenIn = (k: keyof typeof pixels) => { const all = maskFrom(at(k).classes); return 1 - all.reduce((n, v) => n + v, 0) / all.length; };
/** The result for the plot near Siak, with its mapped tree loss. */
const plot = (fix: boolean): Result => {
  const a = at('before', fix).side, b = at('cloud', fix).side, n = a.classes.length, shown = (date: string, id: string) => ({ date, id, platform: 'S2C', hazy: false, sure: true });
  const cells = { x: 0, y: 0, w: n, h: 1, on: new Uint8Array(n).fill(1), count: n }, loss = new Array(25).fill(0);
  loss[20] = 1.46;
  return { before: shown('2020-12-01', pixels.before.image), now: shown('2026-12-30', pixels.cloud.image), ...measure(cells, n, 10, a, b, ndviChange(a, b)), hazier: 0.01, cover: null, slope: null, loss };
};

describe('a plot under a cloud that ESA calls bare ground', () => {
  it('was a false alarm by the classes alone', () => {
    expect(new Set(pixels.cloud.scl)).toEqual(new Set([5]));
    expect(answerOf(plot(false), 2)).toContain('(100%) became less green');
  });
  it('is not clear enough, counts in no number, and its tree loss is told apart', () => {
    const r = plot(true);
    expect(r.hidden).toBe(1);
    expect(r.less.ha).toBe(0);
    expect(r.ndviNow).toBeNull();
    expect(verdictOf(r, 2)).toEqual({ kind: 'unclear', why: 'wCloud' });
    expect(answerOf(r, 2)).toBe('The images of 1 December 2020 and 30 December 2026 are not clear enough to compare, but tree loss was mapped here from 2021 to 2025 (1.5 ha).');
    expect(answerNow({ date: '2026-12-30', seen: 0, hazy: false, sure: true, pixels: 199, green: NaN, cover: null })).toContain('not clear enough');
  });
});

describe('bright ground', () => {
  it('stays in sight, also under thin smoke', () => {
    const blue = at('smoke').b02.filter((v) => v > BRIGHT_BLUE).length / pixels.smoke.b02.length;
    expect(blue).toBeGreaterThan(0.9); // Blue light alone would hide this clearing.
    expect(hiddenIn('smoke')).toBe(0);
    expect(hiddenIn('town')).toBeLessThan(0.03);
    expect(hiddenIn('before')).toBe(0);
  });
  it('keeps red sand, snow, water and what is already hidden as they are', () => {
    expect(isMissedCloud(5, 0.5, 0.45, 0.6, 0.5)).toBe(true);
    expect(isMissedCloud(5, 0.5, 0.62, 0.7, 0.5)).toBe(false);
    for (const c of [SNOW, WATER, 9, 3, 0]) expect(isMissedCloud(c, 0.5, 0.45, 0.6, 0.5)).toBe(false);
    expect(isMissedCloud(5, 0.1, 0.1, 0.3, 0.2)).toBe(false);
  });
});

it('gives two decimals under 1 ha, so a small area and its share agree', () => {
  expect([hectares(0.014), percent(0.007)]).toEqual(['0.01 ha', 'under 1%']);
  expect([0.004, 0.25, 0.994, 0.996, 9.94, 9.96, 12.4].map(hectares)).toEqual(['0.01 ha', '0.25 ha', '0.99 ha', '1.0 ha', '9.9 ha', '10.0 ha', '12 ha']);
});
