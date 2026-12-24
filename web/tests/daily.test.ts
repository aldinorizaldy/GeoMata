import { expect, it } from 'vitest';
import { CELL, CELLS, clearIn, hazeIn, read, unpackLayout, packLayout, layoutOf, type Row } from '../src/lib/daily';
import { ranked, type Hint } from '../src/lib/scenes';

const x0 = 200_000, y1 = 100_000, grid = (col: number, row: number, cells: number) => ({ zone: 47, south: false, x0: x0 + col * CELL, y1: y1 - row * CELL, res: 20, w: (cells * CELL) / 20, h: (cells * CELL) / 20 });
// West half clear, east half cloud.
const half = Array.from({ length: CELLS * CELLS }, (_, i) => (i % CELLS < 20 ? 'k' : '0')).join('');
it('tells how clear a part is', () => { expect(clearIn(half, x0, y1, grid(2, 2, 4))).toBe(1); expect(clearIn(half, x0, y1, grid(18, 5, 4))).toBeCloseTo(0.5); expect(clearIn(half, x0, y1, grid(30, 5, 4))).toBe(0); });
it('tells how hazy a part is', () => { const all = (c: string) => c.repeat(CELLS * CELLS); expect(hazeIn(all('3'), x0, y1, grid(2, 2, 4))).toBeCloseTo(0.022); expect(hazeIn(all('k'), x0, y1, grid(2, 2, 4))).toBeCloseTo(0.09); expect(hazeIn(all('-'), x0, y1, grid(2, 2, 4))).toBe(0); });

const packed = [3558, ...Array.from({ length: 4 + 9 + 36 + 121 + 121 }, (_, i) => 100 + i)];
it('keeps the place of every piece', async () => {
  const c = unpackLayout('u', 'SCL', x0, y1, packed);
  expect(c.levels.map((l) => l.w)).toEqual([5490, 2745, 1373, 687, 344]);
  expect(await c.levels[4].find(1)).toEqual([3658, 101]);
  expect(await packLayout(c, 'SCL')).toEqual(packed);
  expect(await packLayout(c, 'TCI')).toBeUndefined();
});
it('reads a list', () => {
  const row: Row = { id: 'S2B_47NRA_20260807_0_L2A', cloud: 12.4, base: '05.12', off: true, covers: 1, ring: [], clear: half, SCL: packed };
  const t = read({ zone: 47, band: 'N', square: 'RA' }, { from: '2026-01-01', to: '2026-12-01', x0, y1, rows: [row] });
  expect(t.hints(grid(2, 2, 4))[0]).toMatchObject({ clear: 1, scene: { date: '2026-08-07', platform: 'S2B' } });
  expect(layoutOf(`${t.scenes[0].url}SCL.tif`)?.x0).toBe(x0);
});

const h = (date: string, clear?: number, haze = 0.02, cloud = 20): Hint => ({ scene: { id: date, date, platform: 'S2A', seq: 0, url: '' }, cloud, clear, haze });
const order = (l: Hint[]) => ranked(l, '2026-08-01').map((r) => r.scene.date);
it('puts a clear image near the date first, then clear before near', () => expect(order([h('2026-08-02', 0.5), h('2026-05-01', 1), h('2026-07-20', 0.97)])).toEqual(['2026-07-20', '2026-05-01', '2026-08-02']));
it('puts hazy images last and leaves out cloudy ones it knows little of', () => expect(order([h('2026-08-02', 1, 0.08), h('2026-06-01', 0.9), h('2026-08-01', undefined, 0, 80)])).toEqual(['2026-06-01', '2026-08-02']));
