import { describe, expect, it } from 'vitest';
import { detailOf, LONGEST, rangeOf, readFormula, READY, runFormula, titleOf, type Formula } from '../src/lib/formula';
import { normDiff } from '../src/lib/indices';

const ok = (text: string) => { const f = readFormula(text); if (typeof f === 'string') throw new Error(f); return f; };
/** Works out one pixel. */
const at = (text: string, px: Record<string, number> = {}) => { const f: Formula = ok(text); return runFormula(f, f.bands.map((b) => [px[b] ?? 0]))[0]; };

describe('formula', () => {
  it('knows a ready formula with or without spaces, and which are about plants', () => {
    expect(titleOf(ok('(B8A-B05)/(B8A+B05)'))).toMatchObject({ short: 'NDRE', plants: true });
    expect(READY.filter((r) => r.plants).map((r) => titleOf(ok(r.formula)).short)).toEqual(expect.arrayContaining(['NDRE', 'NDMI', 'EVI', 'SAVI']));
    expect(titleOf(ok('B04 / B03')).plants).toBe(false);
  });
  it('gives the same as the Vegetation map for NDVI', () => {
    const nir = Float32Array.from([0.41, 0.3, 0.02, NaN]), red = Float32Array.from([0.03, 0.12, 0.05, 0.1]);
    const a = runFormula(ok('(B08 - B04) / (B08 + B04)'), [nir, red]), b = normDiff(nir, red);
    a.forEach((v, i) => (Number.isNaN(b[i]) ? expect(v).toBeNaN() : expect(v).toBeCloseTo(b[i], 6)));
  });
  it('keeps the usual order of signs', () => {
    expect(at('B04 + 2 * 3 - 4 / 2', { B04: 1 })).toBe(5);
    expect(at('10 - 3 - B04', { B04: 2 })).toBe(5);
    expect(at('12 / 2 / B04', { B04: 3 })).toBe(2);
    expect(at('-B04 * -2', { B04: 3 })).toBe(6);
    expect(at('2 * (B04 + 1)', { B04: 3 })).toBe(8);
  });
  it('knows min, max, abs and sqrt', () => {
    expect(at('min(B04, B08, 3)', { B04: 5, B08: 4 })).toBe(3);
    expect(at('MAX(B04, B08)', { B04: 5, B08: 4 })).toBe(5);
    expect(at('abs(B04 - 5) + sqrt(4)', { B04: 2 })).toBe(5);
  });
  it('takes short band names and signs from phones', () => {
    expect(ok('(b8 − b4) ÷ (b8 + b4) × 2').bands).toEqual(['B08', 'B04']);
    expect(ok('b8a').bands).toEqual(['B8A']);
  });
  it('lists each band once, and nothing else', () => expect(ok(READY[3].formula).bands).toEqual(['B08', 'B04', 'B02']));
  it('gives no data for division by zero and roots of negative numbers', () => {
    expect(at('1 / B04')).toBeNaN();
    expect(at('1 / (1 / B04)')).toBeNaN();
    expect(at('sqrt(B04 - 1)')).toBeNaN();
  });
  it.each([
    ['', 'Type a formula'], ['B10 / B04', 'B10 is not available'], ['B99', 'B99 is not available'], ['NIR - B04', '"NIR" is not known'],
    ['(B08 - B04', 'closing ")"'], ['B08 - B04)', 'too many'], ['B08 -', 'missing after "-"'], ['* B08', 'missing before "*"'], ['()', 'missing before ")"'],
    ['2 (B08)', 'sign is missing between "2" and "("'], ['B08 B04', 'sign is missing'], ['B08 * 0,5', 'decimals with a point'], ['1 + 2', 'at least one band'],
    ['B08 ^ 2', '"^" cannot be used'], ['min(B08)', 'needs two values'], ['abs B08', 'with brackets'], ['abs(B08, B04)', 'before ","'], ['B08 = 1', '"=" cannot be used'], ['1.2.3 * B08', 'sign is missing'],
  ])('explains what is wrong with "%s"', (text, message) => expect(readFormula(text)).toContain(message));
  it('refuses code and very large formulas', () => {
    for (const t of ['alert(1)', 'constructor', '__proto__', 'B08; fetch("x")', 'B08.constructor', 'globalThis', 'toString', '`${B08}`']) expect(typeof readFormula(t), t).toBe('string');
    expect(readFormula(`B08${'+1'.repeat(LONGEST)}`)).toContain('too long');
    expect(readFormula(`${'('.repeat(100)}B08${')'.repeat(100)}`)).toContain('too many brackets');
  });
  it('has ready formulas that work', () => {
    const px = { B02: 0.02, B04: 0.03, B05: 0.07, B08: 0.4, B8A: 0.42, B11: 0.18, B12: 0.08 };
    expect(READY.map((r) => +at(r.formula, px).toFixed(3))).toEqual([0.714, 0.4, 0.68, 0.647, 0.597]);
  });
  it('picks round colour ends and ignores a few odd pixels', () => {
    expect(rangeOf([...Array.from({ length: 1000 }, (_, i) => i / 1000), 900, NaN])).toEqual([0.02, 0.99]);
    expect(rangeOf([NaN])).toBeNull();
    const [lo, hi] = rangeOf([0.5, 0.5])!; expect(hi).toBeGreaterThan(lo);
    const [a, b] = rangeOf([0, 0])!; expect(b).toBeGreaterThan(a);
  });
  it('says the real detail', () => { expect(detailOf(['B8A', 'B04', 'B01'])).toBe('B8A: 20 m detail. B01: 60 m detail.'); expect(detailOf(['B08'])).toBe(''); });
});
