import { describe, expect, it } from 'vitest';
import { periods, runs, type TrendPoint } from '../src/lib/trend';

describe('trend periods', () => {
  it('ends with the chosen month', () =>
    expect(periods('2026-12-22', 3, 1)).toEqual([['2026-10-01', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-31']]));
  it('spans a leap February', () => expect(periods('2024-02-10', 1, 1)).toEqual([['2024-02-01', '2024-02-29']]));
  it('covers five years in 30 steps without gaps', () => {
    const p = periods('2026-12-22', 60, 2);
    expect(p).toHaveLength(30);
    expect([p[0][0], p[29][1]]).toEqual(['2022-01-01', '2026-12-31']);
    p.slice(1).forEach(([from], i) => expect(Date.parse(from) - Date.parse(p[i][1])).toBe(864e5));
  });
  it('breaks the line where a period was skipped', () => {
    const at = (period: number): TrendPoint => ({ period, date: '', mean: 0, p10: 0, p90: 0 });
    expect(runs([0, 1, 4, 6, 7].map(at)).map((r) => r.map((p) => p.period))).toEqual([[0, 1], [4], [6, 7]]);
    expect(runs([])).toEqual([]);
  });
});
