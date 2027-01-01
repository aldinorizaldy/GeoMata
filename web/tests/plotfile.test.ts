import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, it } from 'vitest';
import { EXAMPLE_PLOTS } from '../src/exampleplots';
import { toUtm } from '../src/lib/grid';
import { areaColumn, cleanName, MOST_PLOTS, nameColumn, partsOf, readPlots, sizeIn } from '../src/lib/plotfile';
import type { Pt, Shape } from '../src/lib/shape';
import { zip } from '../src/lib/zip';

const SIAK = EXAMPLE_PLOTS.slice(0, 6), text = (s: string) => new TextEncoder().encode(s);
const xml = (t: string) => new DOMParser({ onError: () => {} }).parseFromString(t, 'text/xml') as unknown as Document;
const read = (b: Uint8Array | string) => readPlots(typeof b === 'string' ? text(b) : b, xml);
const pack = (files: Record<string, Uint8Array | string>) => { const p = zip(Object.entries(files).map(([name, d]) => ({ name, data: (typeof d === 'string' ? text(d) : d) as Uint8Array<ArrayBuffer> }))), out = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of p) { out.set(x, at); at += x.length; } return out; };
const json = (items: { name: string; geometry: unknown }[], more = {}) => JSON.stringify({ type: 'FeatureCollection', ...more, features: items.map((i) => ({ type: 'Feature', properties: { name: i.name }, geometry: i.geometry })) });
const area = (s: Shape) => ({ type: 'MultiPolygon', coordinates: s });
const all = SIAK.map((p) => ({ name: p.name, geometry: area(p.shape) }));

function shp(shapes: Shape[], place = (p: Pt): Pt => p): Uint8Array {
  const records = shapes.map((s) => {
    const rings = s.flat().map((r) => r.map(place)), n = rings.reduce((k, r) => k + r.length, 0), b = new DataView(new ArrayBuffer(8 + 44 + rings.length * 4 + n * 16));
    b.setInt32(4, (b.byteLength - 8) / 2); b.setInt32(8, 5, true); b.setInt32(44, rings.length, true); b.setInt32(48, n, true);
    let at = 0;
    rings.forEach((r, i) => { b.setInt32(52 + i * 4, at, true); r.forEach(([x, y], k) => { const o = 52 + rings.length * 4 + (at + k) * 16; b.setFloat64(o, x, true); b.setFloat64(o + 8, y, true); }); at += r.length; });
    return new Uint8Array(b.buffer);
  });
  const out = new Uint8Array(100 + records.reduce((n, r) => n + r.length, 0)), h = new DataView(out.buffer);
  h.setInt32(0, 9994); h.setInt32(24, out.length / 2); h.setInt32(28, 1000, true); h.setInt32(32, 5, true);
  let at = 100; for (const r of records) { out.set(r, at); at += r.length; }
  return out;
}
function dbf(names: string[]): Uint8Array {
  const out = new Uint8Array(65 + names.length * 31 + 1), v = new DataView(out.buffer);
  out[0] = 3; v.setUint32(4, names.length, true); v.setUint16(8, 65, true); v.setUint16(10, 31, true);
  out.set(text('NAMA'), 32); out[43] = 67; out[48] = 30; out[64] = 13;
  names.forEach((n, i) => out.set(text(` ${n.padEnd(30)}`), 65 + i * 31));
  return out;
}
const WGS = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const UTM47 = `PROJCS["WGS_1984_UTM_Zone_47N",${WGS},PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",99.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]`;
const names = SIAK.map((p) => p.name);
const kml = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${SIAK.map((p) => `<Placemark><name>${p.name}</name><MultiGeometry>${p.shape.map(([o, ...h]) => `<Polygon><outerBoundaryIs><LinearRing><coordinates>${o.map((c) => `${c.join()},0`).join(' ')}</coordinates></LinearRing></outerBoundaryIs>${h.map((r) => `<innerBoundaryIs><LinearRing><coordinates>${r.map((c) => c.join()).join('\n')}</coordinates></LinearRing></innerBoundaryIs>`).join('')}</Polygon>`).join('')}</MultiGeometry></Placemark>`).join('')}</Document></kml>`;

describe('plot files', () => {
  it('give the same plots from every format, also from UTM', async () => {
    const files = { geojson: json(all), kml, kmz: pack({ 'doc.kml': kml }), shp: pack({ 'a.shp': shp(SIAK.map((p) => p.shape)), 'a.dbf': dbf(names), 'a.prj': WGS }), utm: pack({ 'folder/A.SHP': shp(SIAK.map((p) => p.shape), ([x, y]) => toUtm(47, false, x, y)), 'folder/A.DBF': dbf(names), 'folder/A.PRJ': UTM47 }) };
    for (const [kind, f] of Object.entries(files)) {
      const r = await read(f);
      expect(r.notes, kind).toEqual([]);
      expect(r.unclear, kind).toBe(false);
      expect(r.plots.map((p) => p.name), kind).toEqual(names);
      r.plots.forEach((p, i) => {
        expect(p.problem, kind).toBe('');
        expect(p.shape!.map((x) => x.length), kind).toEqual(SIAK[i].shape.map((x) => x.length));
        p.shape!.flat(2).forEach(([x, y], k) => { const [a, b] = SIAK[i].shape.flat(2)[k]; expect(Math.abs(x - a) + Math.abs(y - b), kind).toBeLessThan(1e-8); });
      });
    }
  });

  it('explain what is wrong with a file', async () => {
    const swapped = all.map((a) => ({ ...a, geometry: area((a.geometry.coordinates).map((p) => p.map((r) => r.map(([x, y]): Pt => [y, x])))) }));
    const cases: [Uint8Array | string, RegExp][] = [
      ['', /empty/], ['hello', /cannot be read/], ['{"type":', /damaged/], [json([]), /no plots/], [json(swapped), /swapped/],
      [json([{ name: 'm', geometry: { type: 'Polygon', coordinates: [[[839000, 87000], [840000, 87000], [840000, 88000], [839000, 87000]]] } }]), /does not say which coordinate system/],
      [json(all, { crs: { properties: { name: 'urn:ogc:def:crs:EPSG::23847' } } }), /not supported/],
      [pack({ 'a.shp': shp([SIAK[0].shape]), 'a.dbf': dbf(['x']) }), /no coordinate system.*\.prj/], [pack({ 'a.txt': 'x' }), /no map data/], [shp([SIAK[0].shape]), /several files/],
      ['<kml><Document>', /damaged/], ['<html></html>', /not a KML/],
    ];
    for (const [f, why] of cases) await expect(read(f), String(why)).rejects.toThrow(why);
  });

  it('keep the plots that do fit, and list the others with the reason', async () => {
    const r = await read(json([all[0], { name: 'Point', geometry: { type: 'Point', coordinates: [102, 1] } }, { name: 'Line', geometry: { type: 'LineString', coordinates: [[102, 1], [102.1, 1]] } }, { name: 'Bow', geometry: { type: 'Polygon', coordinates: [[[102, 1], [102.01, 1.01], [102.01, 1], [102, 1.01], [102, 1]]] } }]));
    expect(r.plots.map((p) => p.problem.slice(0, 16))).toEqual(['', '', 'Needs a boundary', 'The boundary cro']);
    expect(r.plots.slice(1, 3).map((p) => [p.point, p.spot])).toEqual([[[102, 1], undefined], [undefined, [102, 1]]]);
    const many = await read(json(Array.from({ length: 230 }, () => all[5])));
    expect(many.plots).toHaveLength(MOST_PLOTS);
    expect(many.notes[0]).toContain('230 plots');
  });

  it('say so when a boundary is closed for you, or the coordinate system is old', async () => {
    const open = await read(json([{ name: 'a', geometry: { type: 'Polygon', coordinates: [[[102, 1], [102.01, 1], [102.01, 1.01]]] } }]));
    expect(open.notes[0]).toContain('does not end where it starts');
    const old = await read(pack({ 'a.shp': shp([SIAK[0].shape]), 'a.prj': 'GEOGCS["GCS_Batavia",DATUM["D_Batavia",SPHEROID["Bessel_1841",6377397.155,299.1528128]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]' }));
    expect(old.notes.join()).toContain('older coordinate system');
  });

  it('read UTM from an older GeoJSON that names it', async () => {
    const r = await read(json([{ name: 'u', geometry: area(SIAK[0].shape.map((p) => p.map((q) => q.map(([x, y]) => toUtm(47, false, x, y))))) }], { crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::32647' } } }));
    expect(r.plots[0].shape![0][0][0][0]).toBeCloseTo(SIAK[0].shape[0][0][0][0], 8);
  });

  it('finds holes by where they lie, not by how they turn, with an island in a hole', () => {
    const box = (x: number, w: number): Pt[] => [[x, x], [x + w, x], [x + w, x + w], [x, x + w], [x, x]];
    expect(partsOf([box(3, 1), box(0, 10), box(1, 6), box(20, 2)]).map((p) => p.length).sort()).toEqual([1, 1, 2]);
  });

  it('pick the column with the name, and ask when it is not clear', () => {
    expect(nameColumn([{ NAMA: 'A', LUAS: 1 }, { NAMA: 'B', LUAS: 2 }])).toMatchObject({ column: 'NAMA', unclear: false });
    expect(nameColumn([{ desa: 'X', petani: 'A' }, { desa: 'Y', petani: 'B' }])).toMatchObject({ unclear: true });
    expect(nameColumn([{ name: 'Polygon', kode: 'A1' }, { name: 'Polygon', kode: 'A2' }, { name: 'Polygon', kode: 'A3' }])).toMatchObject({ column: 'kode', unclear: true });
    expect(nameColumn([{ no: 1, petani: 'A' }, { no: 2, petani: 'B' }])).toMatchObject({ column: 'petani', unclear: true });
    expect(nameColumn([{}])).toEqual({ columns: [], column: '', unclear: false });
  });
  it('clean names from outside', () => expect(cleanName(' a\n\tb\u202Ec\u0000 ')).toBe('a b c'));

  it('take every point as a plot of its own, but not a label next to an area, a line or nothing', async () => {
    const poly = { type: 'Polygon', coordinates: SIAK[0].shape[0] }, r = await read(json([
      { name: 'many', geometry: { type: 'MultiPoint', coordinates: [[102, 1], [102.1, 1.1]] } }, { name: 'label', geometry: { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [102, 1] }, poly] } },
      { name: 'empty', geometry: { type: 'Point', coordinates: [] } }, { name: 'none', geometry: null }, { name: 'mix', geometry: { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [102, 1] }, { type: 'LineString', coordinates: [[102, 1], [103, 1]] }] } }]));
    expect(r.plots.map((p) => [p.name, p.point, !!p.shape, !!p.problem])).toEqual([['many 1', [102, 1], false, false], ['many 2', [102.1, 1.1], false, false], ['label', undefined, true, false], ['empty', undefined, false, true], ['none', undefined, false, true], ['mix', undefined, false, true]]);
  });
  it('find the column with the size in hectares', () => {
    expect(areaColumn([{ nama: 'A', luas_ha: '1,5' }, { nama: 'B', luas_ha: '2 ha' }])).toBe('luas_ha');
    expect(areaColumn([{ LUAS: 1.2 }, { LUAS: 3 }])).toBe('LUAS');
    // Square metres, or no numbers.
    expect(areaColumn([{ luas: 12000 }, { luas: 30000 }])).toBe('');
    expect(areaColumn([{ area: 'north' }, { area: 'south' }])).toBe('');
    expect(areaColumn([{ umur: 3 }])).toBe('');
    expect([sizeIn('1,5 ha', 'luas'), sizeIn(20000, 'luas_m2'), sizeIn('', 'luas'), sizeIn('x', 'luas')]).toEqual([1.5, 2, NaN, NaN]);
  });
});
