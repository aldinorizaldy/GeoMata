import { describe, expect, it } from 'vitest';
import { blocksOf, firesCsv, firesGeoJson, megabytesPerDate, monthsBack, monthsIn, pictured, qualityOf, seriesCsv, visibleShare, type Day, type Fire } from '../src/lib/series';
import { crc32, zip } from '../src/lib/zip';

const day = (date: string, more: Partial<Day> = {}): Day => ({ id: `S2A_49MHT_${date.replaceAll('-', '')}_0_L2A`, date, clear: 1, visible: 1, haze: 0, hazy: false, sure: true, quality: 'clear', ndvi: null, cover: null, fires: null, burned: null, total: 0, ...more });
const fire: Fire = { lat: -2.2341234, lon: 114.3828, hectares: 2.32, pixels: 58, date: '2026-08-12', sure: true, doubt: '' };

describe('dates of a series', () => {
  it('goes back whole months, also from the end of a long one', () => {
    expect(monthsBack('2026-12-23', 6)).toBe('2026-06-23');
    expect(monthsBack('2026-05-31', 3)).toBe('2026-02-28');
    expect(monthsBack('2026-01-15', 3)).toBe('2025-10-15');
    expect(monthsBack('2026-12-01', -1)).toBe('2027-01-01');
  });
  it('lists every month, also over new year', () => {
    expect(monthsIn('2025-11-20', '2026-02-01')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(monthsIn('2026-07-01', '2026-07-31')).toEqual(['2026-07']);
  });
  it('labels smoke apart from cloud', () => {
    expect(qualityOf(1, 1, false)).toBe('clear');
    expect(qualityOf(1, 1, true)).toBe('smoke');
    // 9 August at the test fire: the cloud map says 0% clear, but the ground can be seen.
    expect(qualityOf(0, 0.98, false)).toBe('smoke');
    expect(qualityOf(0, 0.1, false)).toBe('hidden');
    expect(qualityOf(0.6, 0.65, false)).toBe('part');
    // Thick smoke that the cloud map takes for bare ground.
    expect(qualityOf(1, 0.05, false)).toBe('hidden');
  });
  it('counts ground that can be seen', () => {
    // Forest, thick smoke, bright sand, cloud shadow, snow, no data.
    expect(visibleShare([0.04, 0.3, 0.25, 0.03, 0.6, 0], [0.04, 0.3, 0.4, 0.03, 0.6, 0], [4, 5, 5, 3, 11, 0])).toBeCloseTo(3 / 6);
  });
  it('pictures at most twelve dates, spread over the period, and keeps the telling ones', () => {
    const days = Array.from({ length: 44 }, (_, i) => day(`2026-${String(7 + Math.floor(i / 25)).padStart(2, '0')}-${String(1 + (i % 25)).padStart(2, '0')}`, { quality: i % 3 ? 'hidden' : 'clear' }));
    days[14] = { ...days[14], quality: 'smoke', fires: [fire] };
    const p = pictured(days);
    expect(p).toHaveLength(12);
    expect(p).toContain(days[14]);
    expect([...p].sort((a, b) => a.date.localeCompare(b.date))).toEqual(p);
    expect(p.every((d) => d.quality !== 'hidden')).toBe(true);
    expect(pictured(days.slice(0, 5))).toHaveLength(5);
  });
});

describe('size of a series', () => {
  const grid = (x0: number, y1: number, size: number, res = 10) => ({ zone: 49, south: true, res, w: size / res, h: size / res, x0, y1 });
  it('counts the blocks a square touches', () => {
    expect(blocksOf(grid(800_000, 9_800_000, 4000))).toBe(1);
    expect(blocksOf(grid(808_000, 9_800_000, 4000))).toBe(2);
    expect(blocksOf(grid(808_000, 9_792_000, 4000))).toBe(4);
  });
  it('reads less when less is asked', () => {
    const g = grid(800_000, 9_800_000, 4000), all = megabytesPerDate(g, { plants: true, fire: true });
    expect(megabytesPerDate(g, { plants: true, fire: false })).toBeLessThan(all);
    expect(megabytesPerDate(g, { plants: false, fire: false })).toBeLessThan(megabytesPerDate(g, { plants: true, fire: false }));
  });
});

describe('files of a series', () => {
  it('writes one line per date, and leaves unknown numbers empty', () => {
    const [head, a, b] = seriesCsv([day('2026-08-07', { ndvi: { mean: 0.61234, p10: 0.5, p90: 0.7 }, cover: { green: 12.345, water: 0, snow: 0 } }), day('2026-08-12', { fires: [fire, { ...fire, sure: false }], burned: 305.52, total: 305.52 })], [['Note', 'x']]).replace('\ufeff', '').split('\r\n').map((l) => l.split(','));
    const at = (row: string[], k: string) => row[head.indexOf(k)];
    expect(at(a, 'average_ndvi')).toBe('0.6123');
    expect(at(a, 'green_vegetation_ha')).toBe('12.35');
    expect(at(a, 'open_water_ha')).toBe('0');
    expect(at(b, 'open_water_ha')).toBe('');
    expect(at(a, 'possible_active_fires')).toBe('');
    expect(at(b, 'possible_active_fires')).toBe('1');
    expect(at(b, 'uncertain_hot_places')).toBe('1');
    expect(at(b, 'possibly_burned_since_last_clear_date_ha')).toBe('305.52');
    expect(a[head.length - 1]).toBe('S2A_49MHT_20260807_0_L2A');
  });
  it('writes fires as a table and as a map file', () => {
    expect(firesCsv([fire], ['n']).split('\r\n')[1]).toBe('2026-08-12,-2.23412,114.3828,2.32,58,possible active fire,,n');
    const g = JSON.parse(firesGeoJson([fire], ['n']));
    expect(g.features[0].geometry.coordinates).toEqual([114.3828, -2.234123]);
  });
  it('zips files that the browser keeps aside like any other', async () => {
    const data = new TextEncoder().encode('hello') as Uint8Array<ArrayBuffer>, when = new Date(2026, 0, 1);
    const bytes = async (p: BlobPart[]) => [...new Uint8Array(await new Blob(p).arrayBuffer())];
    expect(await bytes(zip([{ name: 'a.txt', data: new Blob([data]), crc: crc32(data) }], when))).toEqual(await bytes(zip([{ name: 'a.txt', data }], when)));
  });
});
