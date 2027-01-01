import { describe, expect, it } from 'vitest';
import { boundsOf, cellsIn, circleAround, extent, hectaresOf, mistakeIn, type Bounds, type Pt, type Shape } from '../src/lib/shape';
import { blockOf, groupsOf, measure, squareOf, verdictOf, type Result, type Side } from '../src/lib/plots';
import { plotsCsv, plotsGeoJson, recordOf, type Saved } from '../src/lib/plotout';
import { answerNow, answerOf, cautionsOf } from '../src/lib/answer';
import { barLength, isCoarse, viewOf } from '../src/lib/crop';
import { farFromCutOff } from '../src/lib/cutoff';
import { toLonLat } from '../src/lib/grid';
import { partsOf, USUAL } from '../src/lib/parts';
import { withoutKinds } from '../src/search';
import { lossFile, lossIn, recentLoss } from '../src/lib/treeloss';
import { cellArea } from '../src/lib/shape';

const shown = { date: '2026-08-07', id: 'S2B_47NRA_20260807_0_L2A', platform: 'S2B', hazy: false, sure: true };
const loss = (ha: number) => [...new Array(20).fill(0.5), ha, 0, 0, 0, 0];
const result = (more: Partial<Result> = {}): Result => ({ now: shown, before: { ...shown, date: '2020-08-28' }, ndviNow: 0.7, ndviBefore: 0.8, less: { ha: 0, share: 0 }, more: { ha: 0, share: 0 }, hidden: 0, snow: 0, hazier: 0, cover: null, slope: null, loss: loss(0), pixels: 1000, ...more });
const box = (x: number, y: number, w: number): Pt[] => [[x, y], [x + w, y], [x + w, y + w], [x, y + w], [x, y]];

describe('the result of a plot', () => {
  const of = (r: Partial<Result>, ha = 10) => verdictOf(result(r), ha).kind;
  it('asks to look closer after a clear loss of green or of trees', () => {
    expect(of({ less: { ha: 2, share: 0.2 } })).toBe('look');
    expect(of({ loss: loss(2) })).toBe('look');
    expect(of({ less: { ha: 0.5, share: 0.05 } })).toBe('same');
    expect(of({ more: { ha: 5, share: 0.5 } })).toBe('same');
  });
  it('never says so because of haze, cloud, snow or an unsure image', () => {
    const less = { ha: 8, share: 0.8 };
    expect(of({ less, now: { ...shown, hazy: true } })).toBe('unclear');
    expect(of({ less, before: { ...shown, sure: false } })).toBe('unclear');
    expect(of({ less, hidden: 0.5 })).toBe('unclear');
    expect(of({ less, snow: 0.5 })).toBe('unclear');
    expect(of({ less: { ha: 0, share: NaN }, hidden: 1, ndviNow: null })).toBe('unclear');
  });
  it('does not trust less green when only a thin haze can explain it', () => {
    const less = { ha: 4, share: 0.4 };
    // Untouched forest near Kerinci, 4 December 2020 and 3 December 2026.
    expect(of({ less, hazier: 0.036, ndviBefore: 0.82, ndviNow: 0.65 })).toBe('unclear');
    expect(of({ less, hazier: 0.036, ndviBefore: 0.82, ndviNow: 0.4 })).toBe('look');
    expect(of({ less, hazier: 0.036, ndviBefore: 0.82, ndviNow: 0.65, loss: loss(3) })).toBe('look');
    expect(of({ less, hazier: -0.03, ndviBefore: 0.8, ndviNow: 0.65 })).toBe('look');
  });
  it('still works without tree loss, and with a plot smaller than a pixel', () => {
    expect(of({ loss: null })).toBe('same');
    expect(of({ pixels: 0 })).toBe('unclear');
  });
});

describe('measuring', () => {
  it('uses the pixels of the plot only, leaves water out of the average, and counts what is hidden', () => {
    const n = 16, cells = cellsIn([[box(0, 0, 2)]], (p) => p, 4, 4), of = (ndvi: number[], cls: number[], water: number[]): Side => ({ ndvi: Float32Array.from({ length: n }, (_, i) => ndvi[i] ?? 9), classes: Array.from({ length: n }, (_, i) => cls[i] ?? 4), water: Float32Array.from({ length: n }, (_, i) => water[i] ?? 0) });
    const now = of([0.2, NaN, 9, 9, 0.6, -0.5], [4, 9, 4, 4, 4, 6], [0, NaN, 0, 0, 0, 1]), before = of([0.8, 0.8, 9, 9, 0.6, -0.5], [], [0, 0, 0, 0, 0, 1]);
    const change = Float32Array.from({ length: n }, (_, i) => [-0.6, NaN, 9, 9, 0, NaN][i] ?? 9), r = measure(cells, 4, 10, before, now, change);
    expect(r).toMatchObject({ pixels: 4, hidden: 0.25, snow: 0, less: { ha: 0.01, share: 0.5 }, more: { ha: 0, share: 0 } });
    expect(r.ndviNow).toBeCloseTo(0.4, 5);
  });
});

describe('checking neighbours together', () => {
  const at = (x: number, y: number, w = 0.01): { bounds: Bounds } => ({ bounds: [x, y, x + w, y + w] });
  it('puts them in one square that fits in an image file', () => {
    const groups = groupsOf([at(102, 1), at(102.02, 1.01), at(102.5, 1), at(102.03, 1.02)]);
    expect(groups.map((g) => g.length).sort()).toEqual([1, 3]);
    const many = Array.from({ length: 100 }, (_, i) => at(102 + (i % 10) * 0.05, 1 + Math.floor(i / 10) * 0.05)), all = groupsOf(many);
    expect(all.flat()).toHaveLength(100);
    for (const g of all) { const b = [Math.min(...g.map((p) => p.bounds[0])), Math.min(...g.map((p) => p.bounds[1])), Math.max(...g.map((p) => p.bounds[2])), Math.max(...g.map((p) => p.bounds[3]))] as Bounds, s = squareOf(b).size; expect((b[2] - b[0]) * 111_320).toBeLessThan(s); expect(s).toBeLessThanOrEqual(10_000); }
  });
  it('keeps plots of different image blocks apart', () => {
    const t = { zone: 47, band: 'N', square: 'RA' }, a = at(102, 0.8), b = at(102.09, 0.8);
    expect(blockOf(t, a.bounds)).not.toBe(blockOf(t, b.bounds));
    expect(groupsOf([a, b], (p) => blockOf(t, p.bounds))).toHaveLength(2);
  });
});

describe('tree loss', () => {
  it('names its files after the top left corner', () => {
    expect(lossFile(110, 0)).toMatch(/_00N_110E\.tif$/);
    expect(lossFile(-60, -10)).toMatch(/_10S_060W\.tif$/);
  });
  it('counts pixels in the plot, with their true size at that latitude', () => {
    const year = new Uint8Array(100).fill(21), top = 60, left = 10, l = { x: (left + 180) / 0.00025, y: (90 - top) / 0.00025, w: 10, h: 10, year };
    year[0] = 5; year[1] = 0;
    const shape: Shape = [[box(left - 0.001, top - 0.0025 - 0.001, 0.01)]], years = lossIn(shape, l), one = cellArea(0.00025, 59.99875, 59.999) / 10_000;
    expect(recentLoss(years) / one).toBeCloseTo(98, 2);
    expect(years[4] / one).toBeCloseTo(1, 3);
    // Half the size it has at the equator.
    expect(one * 10_000).toBeLessThan(400);
  });
});

describe('downloads', () => {
  const plot = (more: Partial<Saved>): Saved => ({ name: 'A', hectares: 10, problem: '', shape: [[box(102, 1, 0.003)]], result: result({ less: { ha: 2, share: 0.2 } }), ...more });
  it('make names harmless for spreadsheets', () => {
    for (const name of ['=1+1', '+1', '-1', '@a', '  =1', '＝1']) expect(plotsCsv([plot({ name })]).split('\r\n')[1], name).toMatch(/^"?'/);
    expect(plotsCsv([plot({ name: 'a,"b"' })]).split('\r\n')[1]).toMatch(/^"a,""b""",/);
  });
  it('have one line per plot, with the note and no false claims', () => {
    const csv = plotsCsv([plot({}), plot({ name: 'B', result: undefined, problem: 'Needs a boundary.', shape: null })]);
    expect(csv.trim().split('\r\n')).toHaveLength(3);
    expect(csv).toContain('not a legal or compliance decision');
    expect(csv).not.toMatch(/\bcompliant|deforestation-free|EUDR/i);
  });
  it('leave unknown values empty instead of 0', () => {
    const r = recordOf(plot({ result: result({ hidden: 1, less: { ha: 0, share: NaN }, loss: null }) }));
    expect(r.less_green_ha).toBeUndefined();
    expect(r.tree_loss_2021_2025_ha).toBeUndefined();
  });
  it('keep the boundary and the values of the file in GeoJSON', () => {
    const p = plot({ values: { owner: 'x', hectares: 5 } }), g = JSON.parse(plotsGeoJson([p, plot({ shape: null, spot: [102, 1] })]));
    expect(g.features[0].geometry).toEqual({ type: 'Polygon', coordinates: p.shape![0] });
    expect(g.features[0].properties).toMatchObject({ name: 'A', owner: 'x', hectares: 5, geomata_hectares: 10, geomata_result: 'Look closer' });
    expect(g.features[1].geometry.type).toBe('Point');
  });
});

describe('a plot known by a point', () => {
  const p: Pt = [102.0408, 0.7604], plot = (more: Partial<Saved> = {}): Saved => ({ name: 'P', hectares: 2, problem: '', shape: circleAround(p, 2), point: p, result: result(), ...more });
  it('gets a circle of exactly that size around it, anywhere on earth', () => {
    for (const [at, ha] of [[p, 2], [p, 0.1], [[13.4, 52.5], 3.9], [[-60, -10], 1]] as [Pt, number][]) {
      const c = circleAround(at, ha), [w, s, e, n] = boundsOf(c.flat()), [wide, high] = extent([w, s, e, n]);
      expect(hectaresOf(c)).toBeCloseTo(ha, 4);
      expect(wide / high).toBeCloseTo(1, 1);
      expect((w + e) / 2).toBeCloseTo(at[0], 8); expect((s + n) / 2).toBeCloseTo(at[1], 8);
      expect(mistakeIn(c)).toBe('');
    }
  });
  it('is always labelled, and keeps the point', () => {
    const g = JSON.parse(plotsGeoJson([plot(), plot({ shape: null, result: undefined })]));
    expect(g.features[0].geometry.type).toBe('Polygon');
    expect(g.features[0].properties).toMatchObject({ geomata_original_point: p, geomata_area_note: 'Approximate area around a point, not the real boundary.' });
    expect(g.features[1].geometry).toEqual({ type: 'Point', coordinates: p });
    expect(plotsCsv([plot()])).toContain('Approximate area around a point, not the real boundary.');
    expect(recordOf(plot({ point: undefined })).area_note).toBeUndefined();
  });
});

describe('the plain sentence', () => {
  const end = { before: { ...shown, date: '2020-12-12' } }, of = (r: Partial<Result>, ha = 10) => answerOf(result({ ...end, ...r }), ha);
  it('follows the result, with the real dates', () => {
    expect(of({})).toBe('No clear sign of clearing between 12 December 2020 and 7 August 2026.');
    expect(of({ less: { ha: 2, share: 0.2 } })).toBe('Possible clearing or harvest between 12 December 2020 and 7 August 2026: 2.0 ha (20%) became less green.');
    expect(of({ less: { ha: 2, share: 0.2 }, loss: loss(2) })).toMatch(/^Possible clearing between .* trees were lost/);
    expect(of({ loss: loss(2) })).toMatch(/^Trees were lost here from 2021 to 2025 \(2\.0 ha\)/);
    expect(of({ hidden: 0.5 })).toMatch(/not clear enough to tell/);
    expect(of({ hidden: 0.5, loss: loss(3) })).toMatch(/not clear enough to compare, but tree loss/);
    expect(of({ loss: null })).toMatch(/Tree loss could not be checked/);
    expect(of({ pixels: 0 })).toMatch(/too small/);
  });
  it('never says "no sign" when a large part of a very small plot changed', () => {
    expect(of({ less: { ha: 0.2, share: 1 } }, 0.2)).toMatch(/too little to be sure/);
    expect(of({ loss: loss(0.1) }, 0.2)).toMatch(/small loss of trees/);
  });
  it('says what is there on one date, or that it cannot be told', () => {
    const one = { date: '2026-08-07', seen: 1, hazy: false, sure: true, pixels: 200, green: 0.85, cover: { id: 2, year: 2025 } };
    expect(answerNow(one)).toBe('On 7 August 2026, 85% of the land was green, and the land cover map of 2025 shows mainly trees.');
    expect(answerNow({ ...one, cover: null })).toBe('On 7 August 2026, 85% of the land was green.');
    for (const bad of [{ seen: 0.5 }, { hazy: true }, { sure: false }]) expect(answerNow({ ...one, ...bad })).toMatch(/not clear enough/);
  });
  it('warns when the image before is far from the end of 2020', () => {
    expect(['2020-12-12', '2020-11-01', '2021-03-01'].map(farFromCutOff)).toEqual([false, false, false]);
    expect(['2020-10-31', '2021-03-02', '2020-08-28'].map(farFromCutOff)).toEqual([true, true, true]);
    // Another year was chosen on purpose.
    expect(farFromCutOff('2023-06-01')).toBe(false);
    expect(cautionsOf(result(), 10, false).join(' ')).toContain('28 August 2020, 125 days from 31 December 2020. Clearing in between can be missed or wrongly flagged.');
    expect(cautionsOf(result(end), 10, true)[0]).toContain('Approximate area');
  });
});

describe('the pictures of a plot', () => {
  const grid = { zone: 47, south: false, x0: 720_000, y1: 90_000, res: 10, w: 200, h: 200 }, at = (x: number, y: number) => toLonLat(47, false, x, y) as Pt;
  const square = (m: number, x = 721_000, y = 89_000): Shape => [[[at(x, y), at(x + m, y), at(x + m, y + m), at(x, y + m), at(x, y)]]];
  it('are cut to the plot, in whole pixels, and never beyond the data', () => {
    for (const m of [30, 141, 560, 1500]) {
      const s = square(m, 720_300, 88_200), v = viewOf(grid, s);
      expect(v.w).toBe(v.h); expect(v.w % 1).toBe(0); expect(((v.x0 - grid.x0) / 10) % 1).toBe(0);
      expect(v.w * 10).toBeGreaterThan(m); if (m > 100) expect(m / (v.w * 10)).toBeGreaterThan(0.7);
      expect(v.x0).toBeGreaterThanOrEqual(grid.x0); expect(v.x0 + v.w * 10).toBeLessThanOrEqual(722_000);
      expect(v.x0).toBeLessThanOrEqual(720_300); expect(v.x0 + v.w * 10).toBeGreaterThanOrEqual(720_300 + m);
    }
    expect(viewOf(grid, null)).toBe(grid);
    expect(isCoarse(viewOf(grid, square(141)))).toBe(true); expect(isCoarse(viewOf(grid, square(900)))).toBe(false);
  });
  it('have a scale bar that fits', () => {
    for (const m of [40, 60, 180, 650, 2000, 9000]) { expect(barLength(m)).toBeLessThanOrEqual(m / 4); expect(barLength(m)).toBeGreaterThanOrEqual(m / 11); }
  });
});

describe('what a report starts with', () => {
  it('has the usual parts, and change only with two dates', () => {
    expect(partsOf(new Set(USUAL), 1, false)).toEqual(['photo', 'ndvi', 'cover', 'loss']);
    expect(partsOf(new Set(USUAL), 2, false)).toEqual(['photo', 'change', 'ndvi', 'cover', 'loss']);
  });
});

it('searches a place again without the words for its kind', () => {
  expect(withoutKinds('Desa Tualang, Siak')).toBe('Tualang, Siak');
  expect(withoutKinds('kelurahan Sungai Apit, Kec. Sungai Apit, Kabupaten Siak')).toBe('Sungai Apit, Sungai Apit, Siak');
  expect(withoutKinds('Desaku, Berlin')).toBe('Desaku, Berlin');
});
