import { fromArrayBuffer } from 'geotiff';
import { describe, expect, it } from 'vitest';
import { asWhole, classNames, epsgOf, NO_DATA, tiffSize, withoutGaps, writeTiff } from '../src/lib/geotiff';
import type { Grid } from '../src/lib/grid';
import { crc32, zip } from '../src/lib/zip';

const grid: Grid = { zone: 47, south: false, x0: 836_120, y1: 90_340, res: 10, w: 300, h: 250 }, pixels = grid.w * grid.h;
const open = async (d: Uint8Array<ArrayBuffer>) => { const t = await fromArrayBuffer(d.buffer), img = await t.getImage(); return { img, bands: (await img.readRasters()) as unknown as ArrayLike<number>[] }; };

describe('GeoTIFF', () => {
  it('keeps decimals, position, zone, pixel size and no data', async () => {
    const v = Float32Array.from({ length: pixels }, (_, i) => (i % 7 ? Math.sin(i) : NaN)), { img, bands } = await open(writeTiff({ grid, bands: [withoutGaps(v)], empty: NO_DATA, about: 'Test – ü', rights: 'CC' }));
    expect([img.getWidth(), img.getHeight()]).toEqual([300, 250]);
    expect(img.getOrigin().slice(0, 2)).toEqual([836_120, 90_340]);
    expect(img.getResolution().slice(0, 2)).toEqual([10, -10]);
    expect(img.getGeoKeys()!.ProjectedCSTypeGeoKey).toBe(32647);
    expect(img.getGDALNoData()).toBe(-9999);
    expect(bands[0][0]).toBe(-9999); expect(bands[0][1]).toBe(v[1]); expect(bands[0][pixels - 1]).toBe(v[pixels - 1]);
  });
  it('keeps four bands of whole numbers apart', async () => {
    const b = [1, 2, 3, 4].map((k) => Uint16Array.from({ length: pixels }, (_, i) => (i + k * 1000) % 65536)), { img, bands } = await open(writeTiff({ grid, bands: b, empty: 0, bandNames: ['B04 red', 'B03', 'B02', 'B08 <near-infrared>'] }));
    expect(img.getSamplesPerPixel()).toBe(4);
    b.forEach((x, k) => expect([bands[k][0], bands[k][12_345], bands[k][pixels - 1]]).toEqual([x[0], x[12_345], x[pixels - 1]]));
  });
  it('keeps classes', async () => {
    const v = Uint8Array.from({ length: pixels }, (_, i) => i % 12), { bands } = await open(writeTiff({ grid, bands: [v], empty: 0, colours: new Map([[2, [47, 122, 67]]]) }));
    expect(Array.from(bands[0]).slice(0, 13)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0]);
  });
  it('knows the zone numbers of north and south', () => { expect(epsgOf({ zone: 33, south: false })).toBe(32633); expect(epsgOf({ zone: 49, south: true })).toBe(32749); });
  it('stores reflectance times 10,000, with 0 only for no data', () => expect([...asWhole(Float32Array.from([0.1234, NaN, 0, 1.5]))]).toEqual([1234, 0, 1, 15000]));
  it('refuses bands of another size', () => expect(() => writeTiff({ grid, bands: [new Float32Array(3)], empty: 0 })).toThrow());
  it('tells the size before writing', () => { const d = writeTiff({ grid, bands: [new Float32Array(pixels)], empty: 0 }); expect(Math.abs(d.length - tiffSize(grid, 4))).toBeLessThan(2000); });
  it('names classes by their number', () => expect(classNames(new Map([[2, 'Trees'], [1, 'Water']])).match(/<Category>.*?<\/Category>/g)).toEqual(['<Category></Category>', '<Category>Water</Category>', '<Category>Trees</Category>']));
});

describe('zip', () => {
  it('knows the check number', () => expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926));
  it('lists every file at the right place', () => {
    const parts = zip([{ name: 'a.txt', data: new Uint8Array([1, 2, 3]) }, { name: 'ü.tif', data: new Uint8Array([4]) }]), all = Uint8Array.from(parts.flatMap((p) => [...p])), v = new DataView(all.buffer), end = all.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50); expect(v.getUint16(end + 10, true)).toBe(2);
    const first = v.getUint32(end + 16, true), second = first + 46 + 5;
    expect(v.getUint32(first, true)).toBe(0x02014b50); expect(v.getUint32(second, true)).toBe(0x02014b50);
    expect(v.getUint32(v.getUint32(second + 42, true), true)).toBe(0x04034b50);
  });
});
