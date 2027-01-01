import { describe, expect, it } from 'vitest';
import pairs from './pairs.json';
import { CLEAR_CHANGE } from '../src/lib/change';
import { doubtOf, needsCheck, type Late } from '../src/lib/doubt';

/** Real pixels inside circles of 2 ha on two dates, as stored: a plot near Siak in the shadow of a cloud, land cleared near Siak, and a dry field near Merauke. */
const count = (k: keyof typeof pairs) => {
  const [a, b] = pairs[k], v = (x: number) => x / 10_000, out = { lost: 0, cloud: 0, shadow: 0 };
  b.scl.forEach((_, i) => {
    const ndvi = (d: typeof a) => (d.b08[i] - d.b04[i]) / (d.b08[i] + d.b04[i]), fall = ndvi(a) - ndvi(b);
    if (fall <= CLEAR_CHANGE) return;
    out.lost++;
    const why = doubtOf(fall, { blue: v(a.b02[i]), swir: v(a.b11[i]) }, { blue: v(b.b02[i]), red: v(b.b04[i]), nir: v(b.b08[i]), swir: v(b.b11[i]), swir2: v(b.b12[i]) });
    if (why) out[why]++;
  });
  return out;
};

describe('loss of green between two dates', () => {
  it('is not trusted in the shadow of a cloud', () => {
    const { lost, shadow } = count('shadow');
    expect(lost).toBeGreaterThan(40); // Enough for "Look closer", which was a false alarm.
    expect(shadow).toBe(lost);
  });
  it('stays where land was really cleared or is dry', () => {
    for (const k of ['clearing', 'field'] as const) {
      const { lost, cloud, shadow } = count(k);
      expect(lost).toBeGreaterThan(190);
      expect(cloud + shadow).toBe(0);
    }
  });
});

describe('the rule for one pixel', () => {
  const forest = { blue: 0.03, swir: 0.17 }, now = (v: Partial<Late>): Late => ({ blue: 0.03, red: 0.03, nir: 0.3, swir: 0.17, swir2: 0.08, ...v });
  it('knows thin cloud by more blue light without more B11', () => {
    expect(doubtOf(0.3, forest, now({ blue: 0.08, red: 0.08, swir: 0.18 }))).toBe('cloud');
    expect(doubtOf(0.3, forest, now({ blue: 0.08, red: 0.12, swir: 0.35, swir2: 0.25 }))).toBeNull();
    // Thin cloud cannot take away this much green.
    expect(doubtOf(0.6, forest, now({ blue: 0.08, red: 0.12, swir: 0.18 }))).toBeNull();
  });
  it('knows shadow by darkness in B08 and B11', () => {
    expect(doubtOf(0.3, forest, now({ nir: 0.1, swir: 0.06, swir2: 0.03 }))).toBe('shadow');
    expect(doubtOf(0.3, forest, now({ nir: 0.1, swir: 0.2, swir2: 0.1 }))).toBeNull();
  });
  it('keeps burned land', () => {
    expect(doubtOf(0.4, forest, now({ blue: 0.06, red: 0.07, nir: 0.1, swir: 0.11, swir2: 0.1 }))).toBeNull();
  });
  it('asks for more bands only where a loss could be false', () => {
    expect(needsCheck(0.1, 0.03, { blue: 0.1, nir: 0.1 })).toBe(false);
    expect(needsCheck(0.5, 0.03, { blue: 0.1, nir: 0.3 })).toBe(false);
    expect(needsCheck(0.3, 0.03, { blue: 0.06, nir: 0.3 })).toBe(true);
    expect(needsCheck(0.5, 0.03, { blue: 0.03, nir: 0.1 })).toBe(true);
  });
});
