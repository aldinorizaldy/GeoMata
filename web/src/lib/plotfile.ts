/**
 * Reads plot boundaries from KML, KMZ, GeoJSON and zipped Shapefiles. Everything stays in the browser. The
 * libraries load only when a file is added. A boundary is never moved or repaired without saying so.
 */
import proj4, { type Converter } from 'proj4';
import { boundsOf, hectaresOf, holds, mistakeIn, pointIn, type Pt, type Shape } from './shape';

/** Simple values that came with a plot in its file. */
export type Values = Record<string, string | number | boolean>;
export interface Found { name: string; /** Null for a point, a line, or nothing at all. */ shape: Shape | null; hectares: number; /** Why it cannot be measured. */ problem: string; /** Where a point or line is. */ spot?: Pt; values: Values }
export interface FileResult { plots: Found[]; /** Columns that could hold the name. */ columns: string[]; /** The one in use, or empty when plots are numbered. */ column: string; /** The visitor should choose. */ unclear: boolean; /** Things to tell. */ notes: string[] }

/** A file that cannot be used, with the reason in plain words. */
export class FileProblem extends Error {}

export const MOST_PLOTS = 200;
const LARGEST_FILE = 20e6, LARGEST_UNPACKED = 80e6;
const NEEDS_BOUNDARY = 'Needs a boundary. The file has only a point or a line here, so there is no area to measure.';
const SAVE_AGAIN = 'Save it again from your map program in WGS 84 (EPSG:4326).';

interface Geometry { type: string; coordinates?: unknown; geometries?: Geometry[] }
interface Feature { geometry: Geometry | null; properties?: Record<string, unknown> | null }

/** Text from outside: no line breaks, no signs that turn text around, not too long. */
export const cleanName = (v: unknown) => String(v ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

const pointsOf = (g: Geometry | null): unknown[] => (!g ? [] : g.geometries ? g.geometries.flatMap(pointsOf) : flat(g.coordinates));
const flat = (c: unknown): unknown[] => (!Array.isArray(c) ? [] : Array.isArray(c[0]) ? c.flatMap(flat) : c.length ? [c] : []);

/** The areas of a geometry. Points and lines next to them, such as a label, are left out. */
function areasOf(g: Geometry | null): number[][][][] {
  if (!g) return [];
  if (g.geometries) return g.geometries.flatMap(areasOf);
  if (!Array.isArray(g.coordinates)) return [];
  return (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).filter((p: unknown[]) => Array.isArray(p) && p.length) as number[][][][];
}

const NAMED = /^(name|nama|plot[ _-]?name|nama[ _-]?(plot|petak|lahan|kebun|blok|petani)|plot|petak|blok|block|label|title|judul)$/i;
const NUMBERED = /^(plot|petak|blok|block|lahan|kebun|parcel|field)?[ _-]?(id|no|nr|number|nomor|kode|code)$/i;
/** Drawing settings and texts that are never the name. */
const STYLE = /^(style\w*|stroke\w*|fill\w*|icon\w*|marker\w*|label-\w+|visibility|open|tessellate|extrude|altitudemode|drawOrder|snippet|description|begin|end|timestamp|shape_?(area|leng(th)?)|visualaid\w*)$/i;

/** Picks the column that most likely holds the name, and says whether that is a guess. */
export function nameColumn(rows: Values[]): { columns: string[]; column: string; unclear: boolean } {
  const filled = new Map<string, Set<string>>(), count = new Map<string, number>();
  for (const r of rows) for (const [k, v] of Object.entries(r)) {
    const text = cleanName(v);
    if (STYLE.test(k) || !text) continue;
    filled.set(k, (filled.get(k) ?? new Set()).add(text));
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const columns = [...filled.keys()];
  // A name is there for most plots, and differs between them.
  const good = (k: string) => count.get(k)! >= rows.length * 0.8 && filled.get(k)!.size >= Math.min(rows.length, Math.max(2, rows.length * 0.5));
  const sure = columns.filter((k) => NAMED.test(k) && good(k)), likely = columns.filter((k) => NUMBERED.test(k) && good(k));
  const texts = columns.filter((k) => good(k) && rows.some((r) => typeof r[k] === 'string' && !/^[\d.,\s-]+$/.test(r[k] as string)));
  // A code such as A12 says more than a farmer's village, but a plain row number says less.
  const column = sure[0] ?? likely.find((k) => texts.includes(k)) ?? texts[0] ?? likely[0] ?? '';
  return { columns, column, unclear: sure.length !== 1 && columns.length > 0 && !(columns.length === 1 && column) };
}

/** Names from one column. Empty ones are numbered. */
export const namesFrom = (rows: Values[], column: string) => rows.map((r, i) => (column && cleanName(r[column])) || `Plot ${i + 1}`);

const simple = (p: Record<string, unknown> | null | undefined): Values => {
  const out: Values = {};
  for (const [k, v] of Object.entries(p ?? {})) {
    if (typeof v === 'string' ? v.length <= 500 : typeof v === 'number' ? Number.isFinite(v) : typeof v === 'boolean') out[k.slice(0, 80)] = v as string;
    else if (v instanceof Date && !Number.isNaN(v.getTime())) out[k.slice(0, 80)] = v.toLocaleDateString('sv');
  }
  return out;
};

/** Turns features into plots. `convert` brings coordinates to longitude and latitude, when the file says how. */
function collect(all: Feature[], notes: string[], convert?: (p: Pt) => Pt): FileResult {
  if (!all.length) throw new FileProblem('There are no plots in this file.');
  if (all.length > MOST_PLOTS) notes.push(`This file has ${all.length.toLocaleString('en')} plots. The first ${MOST_PLOTS} were added. Split the file to check the rest.`);
  const some = all.slice(0, MOST_PLOTS), to = convert ?? ((p: Pt) => p);
  checkPlaces(some.flatMap((f) => pointsOf(f.geometry)).filter((p): p is number[] => Array.isArray(p) && p.length >= 2).map((p) => to([Number(p[0]), Number(p[1])])), !!convert);
  let open = 0;
  const rows = some.map((f) => simple(f.properties)), { columns, column, unclear } = nameColumn(rows), names = namesFrom(rows, column);
  const plots = some.map((f, i): Found => {
    const base = { name: names[i], values: rows[i], hectares: 0 };
    const shape: Shape = areasOf(f.geometry).map((part) => part.map((ring) => {
      const r = ring.map((p) => to([Number(p[0]), Number(p[1])])), a = r[0], z = r[r.length - 1];
      if (a && (a[0] !== z[0] || a[1] !== z[1])) { open++; r.push(a); }
      return r;
    }));
    if (!shape.length) { const p = pointsOf(f.geometry)[0] as number[] | undefined; return { ...base, shape: null, problem: NEEDS_BOUNDARY, spot: p && to([Number(p[0]), Number(p[1])]) }; }
    const problem = mistakeIn(shape);
    return { ...base, shape, problem, hectares: hectaresOf(shape) };
  });
  if (open) notes.push(`${open === 1 ? 'One boundary does' : `${open} boundaries do`} not end where ${open === 1 ? 'it starts' : 'they start'}. A straight line joins the last corner to the first.`);
  return { plots, columns, column, unclear, notes };
}

/** Stops when the numbers cannot be longitude and latitude. */
function checkPlaces(all: Pt[], converted: boolean) {
  if (all.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) throw new FileProblem(converted ? `The coordinates do not fit the coordinate system of this file. ${SAVE_AGAIN}` : 'Some coordinates in this file are not numbers.');
  if (all.some(([x, y]) => Math.abs(x) > 180.001 || Math.abs(y) > 180.001)) throw new FileProblem(converted ? `The coordinates do not fit the coordinate system of this file. ${SAVE_AGAIN}` : `This file does not say which coordinate system it uses, and its numbers are not longitude and latitude. ${SAVE_AGAIN}`);
  const far = all.filter(([, y]) => Math.abs(y) > 90);
  if (far.length) throw new FileProblem(all.every(([x]) => Math.abs(x) <= 90) ? `Latitude and longitude look swapped: this file has a latitude of ${far[0][1].toFixed(2)}, and the highest possible is 90. The longitude must come first. ${SAVE_AGAIN}` : `This file has a latitude of ${far[0][1].toFixed(2)}, and the highest possible is 90. ${SAVE_AGAIN}`);
}

const utmOf = (code: number) => `+proj=utm +zone=${code % 100}${code >= 32700 ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;

/** How to convert a GeoJSON that names a coordinate system, as older ones do. Undefined when it is longitude and latitude. */
function systemOf(crs: unknown): ((p: Pt) => Pt) | undefined {
  const name = String((crs as { properties?: { name?: unknown } } | null)?.properties?.name ?? '');
  if (!name || /CRS:?:?84$|EPSG:(?:[\d.]*:)?(?:4326|4979)$/i.test(name)) return undefined;
  const code = Number(/EPSG:(?:[\d.]*:)?(\d{4,6})$/i.exec(name)?.[1]);
  const def = code === 3857 ? 'EPSG:3857' : (code > 32600 && code <= 32660) || (code > 32700 && code <= 32760) ? utmOf(code) : '';
  if (!def) throw new FileProblem(`This file uses a coordinate system that is not supported here: ${cleanName(name)}. ${SAVE_AGAIN}`);
  const c = proj4(def, 'WGS84');
  return (p) => c.forward(p) as Pt;
}

function fromJson(text: string): FileResult {
  let j: { type?: string; features?: Feature[]; crs?: unknown } & Geometry;
  try { j = JSON.parse(text); } catch { throw new FileProblem('This GeoJSON file is damaged or not complete.'); }
  const features = j?.type === 'FeatureCollection' && Array.isArray(j.features) ? j.features : j?.type === 'Feature' ? [j as unknown as Feature] : j?.coordinates || j?.geometries ? [{ geometry: j }] : null;
  if (!features) throw new FileProblem('This file has no map data that can be read here. Use KML, KMZ, GeoJSON or a zipped Shapefile.');
  return collect(features.filter((f) => f && typeof f === 'object').map((f) => ({ geometry: f.geometry ?? null, properties: f.properties })), [], systemOf(j.crs));
}

async function fromKml(text: string, xml: (text: string) => Document): Promise<FileResult> {
  let doc: Document | undefined;
  try { doc = xml(text); } catch { /* Told below. */ }
  const root = doc?.documentElement;
  if (!doc || !root || doc.getElementsByTagName('parsererror').length) throw new FileProblem('This KML file is damaged or not complete.');
  if (!/kml$/i.test(root.nodeName)) throw new FileProblem('This file is not a KML file. Use KML, KMZ, GeoJSON or a zipped Shapefile.');
  const notes: string[] = [];
  if (doc.getElementsByTagName('NetworkLink').length) notes.push('Part of this file is only a link to another file. That part is not opened.');
  // The library closes open rings, so they are counted here.
  let open = 0;
  for (const r of Array.from(doc.getElementsByTagName('LinearRing'))) {
    const c = (r.getElementsByTagName('coordinates')[0]?.textContent ?? '').trim().split(/\s+/).map((p) => p.split(',').slice(0, 2).map(Number).join());
    if (c.length > 2 && c[0] !== c[c.length - 1]) open++;
  }
  const { kml } = await import('@tmcw/togeojson');
  const out = collect(kml(doc).features.filter((f) => !!f) as unknown as Feature[], notes);
  if (open) out.notes.push(`${open === 1 ? 'One boundary does' : `${open} boundaries do`} not end where ${open === 1 ? 'it starts' : 'they start'}. A straight line joins the last corner to the first.`);
  return out;
}

/** Rings of a Shapefile in parts and holes, by which ring lies in which. How they turn is often wrong in real files. */
export function partsOf(rings: Pt[][]): Shape {
  const good = rings.filter((r) => r.length), size = good.map((r) => { const b = boundsOf([r]); return (b[2] - b[0]) * (b[3] - b[1]); });
  const order = good.map((_, i) => i).sort((a, b) => size[b] - size[a]), parts: { ring: Pt[]; holes: Pt[][] }[] = [];
  const outside: { ring: Pt[]; depth: number; part?: (typeof parts)[number] }[] = [];
  for (const i of order) {
    const ring = good[i], p = pointIn([ring]), above = outside.filter((o) => holds([o.ring], p)), depth = above.length;
    const parent = above.filter((o) => o.depth % 2 === 0).at(-1);
    if (depth % 2 && parent) { parent.part!.holes.push(ring); outside.push({ ring, depth }); } else { const part = { ring, holes: [] }; parts.push(part); outside.push({ ring, depth, part }); }
  }
  return parts.map((p) => [p.ring, ...p.holes]);
}

/** The shapes in a .shp file. Areas come back as their rings, points and lines as one spot. */
export function readShp(v: DataView): { rings?: Pt[][]; spot?: Pt }[] {
  if (v.byteLength < 100 || v.getInt32(0) !== 9994) throw new FileProblem('The .shp file in this zip is damaged.');
  const out: { rings?: Pt[][]; spot?: Pt }[] = [], at = (o: number): Pt => [v.getFloat64(o, true), v.getFloat64(o + 8, true)];
  for (let o = 100; o + 12 <= v.byteLength;) {
    const size = v.getInt32(o + 4) * 2, s = o + 8, type = v.getInt32(s, true) % 10;
    if (size < 4 || s + size > v.byteLength) throw new FileProblem('The .shp file in this zip is not complete.');
    if (type === 1) out.push({ spot: at(s + 4) });
    else if (type === 5 || type === 3 || type === 8) {
      const parts = type === 8 ? 0 : v.getInt32(s + 36, true), points = v.getInt32(s + (type === 8 ? 36 : 40), true), first = s + (type === 8 ? 40 : 44 + parts * 4);
      if (parts < 0 || points < 0 || first + points * 16 > s + size) throw new FileProblem('The .shp file in this zip is damaged.');
      if (type !== 5) out.push({ spot: points ? at(first) : undefined });
      else out.push({ rings: Array.from({ length: parts }, (_, p) => {
        const from = v.getInt32(s + 44 + p * 4, true), to = p + 1 < parts ? v.getInt32(s + 48 + p * 4, true) : points;
        return Array.from({ length: Math.max(0, to - from) }, (_, i) => at(first + (from + i) * 16));
      }) });
    } else out.push({});
    o = s + size;
  }
  return out;
}

/** Datums that agree with WGS 84 to about a metre. */
const MODERN = /WGS[ _]?(19)?84|DGN[ _]?95|Datum_Geodesi_Nasional|SRGI|ETRS|ITRF|GDA|NAD[ _]?(19)?83|SIRGAS|RGF|JGD|Geodetic_Datum_of/i;

async function fromShapefiles(files: Map<string, Uint8Array>): Promise<FileResult> {
  const { default: parseDbf } = await import('parsedbf');
  const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength), text = (b?: Uint8Array) => (b ? new TextDecoder().decode(b).trim() : '');
  const notes: string[] = [], features: Feature[] = [];
  for (const [path, shp] of files) {
    if (!/\.shp$/i.test(path)) continue;
    const other = (ending: string) => files.get([...files.keys()].find((k) => k.toLowerCase() === path.slice(0, -3).toLowerCase() + ending) ?? '');
    const prj = text(other('prj'));
    if (!prj) throw new FileProblem('This Shapefile has no coordinate system: its .prj file is missing. Put the .prj file in the same zip, next to the .shp and .dbf files.');
    let c: Converter;
    try { c = proj4(prj, 'WGS84'); } catch { throw new FileProblem(`The coordinate system of this Shapefile is not supported here. ${SAVE_AGAIN}`); }
    const datum = /DATUM\["?([^",\]]+)/i.exec(prj)?.[1] ?? '';
    if (!MODERN.test(datum) && !/TOWGS84/i.test(prj)) notes.push(`This file uses an older coordinate system (${cleanName(datum) || 'unknown'}). The plots may be drawn up to a few hundred metres off. ${SAVE_AGAIN}`);
    const flatEarth = /^GEOGC/i.test(prj), to = (p: Pt): Pt => { try { return c.forward(p) as Pt; } catch { return [NaN, NaN]; } };
    const shapes = readShp(view(shp)), dbf = other('dbf');
    // Numbers in degrees are checked before they are converted, because converting hides swapped ones.
    if (flatEarth) checkPlaces(shapes.flatMap((s) => s.rings?.flat() ?? (s.spot ? [s.spot] : [])), true);
    const rows = dbf ? parseDbf(view(dbf), text(other('cpg')) || undefined) : [];
    shapes.forEach((s, i) => {
      const values = Object.fromEntries(Object.entries(rows[i] ?? {}).map(([k, v]) => [k.replace(/\0.*$/, ''), typeof v === 'string' ? v.replace(/\0/g, '').trim() : v]));
      features.push({ properties: values, geometry: s.rings ? { type: 'MultiPolygon', coordinates: partsOf(s.rings.map((r) => r.map(to))) } : s.spot ? { type: 'Point', coordinates: to(s.spot) } : null });
    });
  }
  return collect(features, notes);
}

/** Unpacks what is needed. Counts while it does, so a small file cannot grow without end. */
async function unpack(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const { iter } = await import('but-unzip');
  let total = 0;
  const inflate = async (raw: Uint8Array) => {
    const parts: Uint8Array[] = [], r = new Blob([raw as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (let p = await r.read(); !p.done; p = await r.read()) {
      total += p.value.length;
      if (total > LARGEST_UNPACKED) { void r.cancel(); throw new FileProblem('This file is too large once unpacked. Split it into smaller files.'); }
      parts.push(p.value);
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  };
  const files = new Map<string, Uint8Array>();
  try {
    for (const f of iter(bytes, inflate)) if (/\.(shp|dbf|prj|cpg|kml|geojson|json)$/i.test(f.filename) && !/__MACOSX|(^|\/)\._/.test(f.filename)) files.set(f.filename, await f.read());
  } catch (e) { throw e instanceof FileProblem ? e : new FileProblem('This zip file is damaged or protected with a password.'); }
  return files;
}

const textOf = (b: Uint8Array) => new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8').decode(b);

/** Reads a file by what is in it, not by its name. `xml` is the browser's own parser. */
export async function readPlots(bytes: Uint8Array, xml = (t: string) => new DOMParser().parseFromString(t, 'application/xml')): Promise<FileResult> {
  if (!bytes.length) throw new FileProblem('This file is empty.');
  if (bytes.length > LARGEST_FILE) throw new FileProblem(`This file is larger than ${LARGEST_FILE / 1e6} MB. Split it, or leave out what is not a plot.`);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = await unpack(bytes), first = (r: RegExp) => [...files].find(([k]) => r.test(k))?.[1];
    if ([...files.keys()].some((k) => /\.shp$/i.test(k))) return fromShapefiles(files);
    const kml = first(/(^|\/)doc\.kml$/i) ?? first(/\.kml$/i), json = first(/json$/i);
    if (kml) return fromKml(textOf(kml), xml);
    if (json) return fromJson(textOf(json));
    throw new FileProblem('There is no map data in this zip. A Shapefile needs its .shp, .dbf and .prj files in the zip.');
  }
  const text = bytes.length > 4 && new DataView(bytes.buffer, bytes.byteOffset).getInt32(0) === 9994 ? '' : textOf(bytes).replace(/^\ufeff/, '').trimStart();
  if (!text) throw new FileProblem(bytes.length > 4 && bytes[2] === 0x27 ? 'A Shapefile is made of several files. Put the .shp, .dbf and .prj files together in one zip.' : 'This file is empty.');
  if (text[0] === '{' || text[0] === '[') return fromJson(text);
  if (text[0] === '<') return fromKml(text, xml);
  throw new FileProblem('This kind of file cannot be read here. Use KML, KMZ, GeoJSON or a zipped Shapefile.');
}
