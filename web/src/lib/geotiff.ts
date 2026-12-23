/**
 * Writes maps as GeoTIFF, for QGIS, ArcGIS and other map software. No I/O.
 * The geotiff package can write simple files, but no colour table, band names or licence.
 */
import type { Grid } from './grid';

export type Values = Float32Array | Uint16Array | Uint8Array;
export interface Tiff {
  grid: Grid;
  /** One list of pixels per band, all of the same kind. */
  bands: Values[];
  /** The number that means "no data". */
  empty: number;
  bandNames?: string[];
  /** What the file holds. */
  about?: string;
  rights?: string;
  /** Colours of class numbers. Only for one band of 8-bit numbers. */
  colours?: Map<number, [number, number, number]>;
}

/** Stands for "no data" in files with decimals. More software knows this than NaN. */
export const NO_DATA = -9999;

/** The number of a UTM zone in the EPSG list: 326 and the zone in the north, 327 in the south. */
export const epsgOf = (g: Pick<Grid, 'zone' | 'south'>) => (g.south ? 32700 : 32600) + g.zone;

/** Copy with every pixel that has no value set to `NO_DATA`. */
export const withoutGaps = (a: Float32Array) => a.map((v) => (Number.isFinite(v) ? v : NO_DATA));

/** Reflectance from 0 to 1 as whole numbers, times 10,000. 0 is no data. */
export const asWhole = (a: Float32Array) => Uint16Array.from(a, (v) => (Number.isFinite(v) ? Math.min(65535, Math.max(1, Math.round(v * 10_000))) : 0));

const ascii = (s: string) => s.normalize('NFKD').replace(/[^\x20-\x7e\n]/g, '');
const xml = (s: string) => ascii(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

type Field = [tag: number, type: 'text' | 'short' | 'long' | 'double', values: string | number[]];
const CODE = { text: 2, short: 3, long: 4, double: 12 }, BYTES = { text: 1, short: 2, long: 4, double: 8 };

/** About how many bytes a file takes. */
export const tiffSize = (g: Pick<Grid, 'w' | 'h'>, bytesPerPixel: number) => g.w * g.h * bytesPerPixel + 2000;

export function writeTiff({ grid: g, bands, empty, bandNames, about, rights, colours }: Tiff): Uint8Array<ArrayBuffer> {
  const n = bands.length, each = bands[0].BYTES_PER_ELEMENT, row = g.w * n * each, pixels = g.w * g.h;
  if (bands.some((b) => b.length !== pixels || b.BYTES_PER_ELEMENT !== each)) throw new Error('The bands do not match the grid.');
  // Pieces of about 64 KB, so software can open a part without reading everything.
  const rows = Math.max(1, Math.min(g.h, Math.floor(65_536 / row))), pieces = Math.ceil(g.h / rows);
  const sizes = Array.from({ length: pieces }, (_, i) => Math.min(rows, g.h - i * rows) * row);
  const fill = (v: number) => Array<number>(n).fill(v), offsets = Array<number>(pieces).fill(0);
  const table = colours && Array.from({ length: 768 }, (_, i) => (colours.get(i % 256)?.[Math.floor(i / 256)] ?? 0) * 257);
  const names = bandNames && `<GDALMetadata>${bandNames.map((b, i) => `<Item name="DESCRIPTION" sample="${i}" role="description">${xml(b)}</Item>`).join('')}</GDALMetadata>`;
  // In order of their numbers, as the format asks.
  const fields: Field[] = [
    [256, 'long', [g.w]], [257, 'long', [g.h]], [258, 'short', fill(each * 8)], [259, 'short', [1]],
    // How to show it: 3 is a colour table, 2 is red, green and blue first, 1 is plain numbers.
    [262, 'short', [table ? 3 : n >= 3 ? 2 : 1]],
    ...(about ? [[270, 'text', ascii(about)] as Field] : []),
    [273, 'long', offsets], [277, 'short', [n]], [278, 'long', [rows]], [279, 'long', sizes], [284, 'short', [1]], [305, 'text', 'GeoMata'],
    ...(table ? [[320, 'short', table] as Field] : []),
    ...(n > 1 && n !== 3 ? [[338, 'short', Array<number>(n >= 3 ? n - 3 : n - 1).fill(0)] as Field] : []),
    [339, 'short', fill(bands[0] instanceof Float32Array ? 3 : 1)],
    ...(rights ? [[33432, 'text', ascii(rights)] as Field] : []),
    // Pixel size, and where the top-left corner is.
    [33550, 'double', [g.res, g.res, 0]], [33922, 'double', [0, 0, 0, g.x0, g.y1, 0]],
    // Projected coordinates, pixels are areas, the UTM zone, metres.
    [34735, 'short', [1, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsgOf(g), 3076, 0, 1, 9001]],
    ...(names ? [[42112, 'text', names] as Field] : []),
    [42113, 'text', String(empty)],
  ];
  const long = ([, type, v]: Field) => (v.length + (type === 'text' ? 1 : 0)) * BYTES[type], even = (x: number) => x + (x % 2);
  const start = 8 + 2 + fields.length * 12 + 4, extra = fields.reduce((s, f) => s + (long(f) > 4 ? even(long(f)) : 0), 0);
  // Decimals must start at a multiple of 4 to be copied in one go.
  const data = Math.ceil((start + extra) / 4) * 4;
  sizes.reduce((at, s, i) => { offsets[i] = at; return at + s; }, data);

  const out = new Uint8Array(data + pixels * n * each), view = new DataView(out.buffer);
  view.setUint16(0, 0x4949); view.setUint16(2, 42, true); view.setUint32(4, 8, true); view.setUint16(8, fields.length, true);
  let far = start;
  fields.forEach((f, i) => {
    const [tag, type, v] = f, at = 10 + i * 12, size = long(f);
    view.setUint16(at, tag, true); view.setUint16(at + 2, CODE[type], true); view.setUint32(at + 4, size / BYTES[type], true);
    // Up to 4 bytes fit in the list itself. More goes after it.
    let to = at + 8;
    if (size > 4) { view.setUint32(at + 8, far, true); to = far; far += even(size); }
    for (let k = 0; k < v.length; k++) {
      const p = to + k * BYTES[type];
      if (typeof v === 'string') out[p] = v.charCodeAt(k);
      else if (type === 'short') view.setUint16(p, v[k], true);
      else if (type === 'long') view.setUint32(p, v[k], true);
      else view.setFloat64(p, v[k], true);
    }
  });
  // Pixel after pixel, with its bands next to each other. Every phone and computer in use stores numbers this way round.
  const body = bands[0] instanceof Float32Array ? new Float32Array(out.buffer, data) : each === 2 ? new Uint16Array(out.buffer, data) : new Uint8Array(out.buffer, data);
  if (n === 1) body.set(bands[0]); else bands.forEach((b, k) => { for (let i = 0; i < pixels; i++) body[i * n + k] = b[i]; });
  return out;
}

/** A small file next to a GeoTIFF that names its classes. QGIS and GDAL read it by themselves. */
export const classNames = (names: Map<number, string>) =>
  `<PAMDataset>\n  <PAMRasterBand band="1">\n    <CategoryNames>\n${Array.from({ length: Math.max(...names.keys()) + 1 }, (_, i) => `      <Category>${xml(names.get(i) ?? '')}</Category>`).join('\n')}\n    </CategoryNames>\n  </PAMRasterBand>\n</PAMDataset>\n`;
