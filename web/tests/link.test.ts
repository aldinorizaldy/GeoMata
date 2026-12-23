import { describe, expect, it } from 'vitest';
import { fromHash, toHash, type View } from '../src/link';

const view: View = { lat: -0.982, lon: 116.685, zoom: 12.5, now: { day: '2026-04-21' }, layer: 'photo' };

describe('link', () => {
  it('keeps place, zoom and an exact date', () => expect(fromHash(toHash(view))).toMatchObject(view));
  it('keeps the comparison, how each date was chosen, the map, the year and the box', () => {
    const v: View = { ...view, now: { day: '2026-08-07', near: '2026-08-10' }, then: { day: '2023-07-24', near: '2023-08-07' }, layer: 'cover', year: 2019, box: { lat: -0.98, lon: 116.7, size: 2900 } };
    expect(fromHash(toHash(v))).toEqual(v);
  });
  it('reads a view whose date is still to be found', () => expect(fromHash('#at=1,2&near=2026-05-01')).toMatchObject({ zoom: 12, now: { near: '2026-05-01' } }));
  it('opens links of the first version on the image they showed', () => {
    const v = fromHash('#at=-0.98200,116.68500&km=5&date=2026-04-25&image=S2B_50MMD_20260421_0_L2A&compare=2019-03-01&with=S2B_50MMD_20190227_0_L2A&layer=change')!;
    expect(v).toMatchObject({ lat: -0.982, lon: 116.685, now: { day: '2026-04-21', near: '2026-04-25' }, then: { day: '2019-02-27', near: '2019-03-01' }, layer: 'change', box: { size: 5000 } });
    expect(v.zoom).toBeGreaterThan(11); expect(v.zoom).toBeLessThan(13);
  });
  it('opens links of the first version without an image', () => {
    expect(fromHash('#at=0.79,102.05&km=2&date=2026-08-07')).toMatchObject({ now: { near: '2026-08-07' }, box: { size: 2000 } });
  });
  it('ignores odd values and other links', () => {
    const v = fromHash('#at=1,2&zoom=99&date=2099-01-01&layer=<b>&box=1,2,70')!;
    expect(v).toMatchObject({ zoom: 12, layer: 'photo' }); expect(v.now.day).toBeUndefined(); expect(v.box).toBeUndefined();
    expect(fromHash('#at=1,2&km=70')!.box!.size).toBe(2000);
    expect(fromHash('#about')).toBeNull();
  });
  it('keeps a formula with all its signs, its colours and the value for hectares', () => {
    const v: View = { ...view, layer: 'custom', formula: '2.5 * (B08 - B04) / (B08 + 6 * B04 - 7.5 * B02 + 1)', range: [-0.13, 0.69], above: 0 };
    expect(fromHash(toHash(v))).toEqual(v);
    expect(toHash(v)).not.toMatch(/[ +]/);
  });
  it('keeps a formula out of links to other maps', () => expect(toHash({ ...view, layer: 'ndvi', formula: 'B08', range: [0, 1] })).not.toContain('B08'));
  it('ignores odd colours, and a custom map without a formula', () => {
    expect(fromHash('#at=1,2&layer=custom')).toMatchObject({ layer: 'photo' });
    for (const r of ['1,0', 'a,b', '1', ',', '0,Infinity']) expect(fromHash(`#at=1,2&layer=custom&formula=B08&range=${r}`)!.range, r).toBeUndefined();
  });
});
