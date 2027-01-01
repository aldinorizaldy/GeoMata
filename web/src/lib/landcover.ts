/** Impact Observatory / Esri / Microsoft 10 m annual land cover (CC BY 4.0), read from AWS. */
import { isSouth, tileAt, toLonLat, toUtm, type Grid } from './grid';
import { readGrid } from './raster';
import { tx } from './text';

const BUCKET = 'https://io-10m-annual-lulc.s3.us-west-2.amazonaws.com/';

export interface LcClass { id: number; name: string; color: string }

export const CLASSES: LcClass[] = [
  { id: 2, name: tx.cTrees, color: '#2f7a43' },
  { id: 5, name: tx.cCrops, color: '#e0a92e' },
  { id: 11, name: tx.cRange, color: '#cfc48f' },
  { id: 7, name: tx.cBuilt, color: '#c4413b' },
  { id: 1, name: tx.water, color: '#2f74b5' },
  { id: 4, name: tx.cFlooded, color: '#63b5a3' },
  { id: 8, name: tx.cBare, color: '#a08c7d' },
  { id: 9, name: tx.cSnow, color: '#c9e6f2' },
];
const BY_ID = new Map(CLASSES.map((c) => [c.id, c]));
export const classOf = (id: number) => BY_ID.get(id);

const zoneFiles = new Map<string, Promise<Map<number, string>>>();

/** Years published for one grid zone, such as "48M". */
export function yearsFor(gzd: string): Promise<Map<number, string>> {
  let p = zoneFiles.get(gzd);
  if (!p) {
    p = fetch(`${BUCKET}?list-type=2&prefix=${gzd}_`).then(async (r) => {
      if (!r.ok) throw new Error(`The land cover archive answered with error ${r.status}.`);
      return new Map([...(await r.text()).matchAll(/<Key>(\w+?_(\d{4})\.tif)<\/Key>/g)].map((m) => [Number(m[2]), BUCKET + m[1]]));
    });
    p.catch(() => zoneFiles.delete(gzd));
    zoneFiles.set(gzd, p);
  }
  return p;
}

/** Grid zones the square touches. Files stop at zone edges, so a square can need more than one. */
function zonesOf(g: Grid) {
  const s = g.w * g.res, out = new Map<string, { gzd: string; zone: number; south: boolean }>();
  for (const [fx, fy] of [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]]) {
    const t = tileAt(...toLonLat(g.zone, g.south, g.x0 + fx * s, g.y1 - fy * s));
    const gzd = String(t.zone).padStart(2, '0') + t.band;
    out.set(gzd, { gzd, zone: t.zone, south: isSouth(t.band) });
  }
  return [...out.values()];
}

export async function landcoverYears(g: Grid): Promise<number[]> {
  return [...(await yearsFor(zonesOf(g)[0].gzd)).keys()].sort((a, b) => a - b);
}

/**
 * Where the middle of each pixel is in another UTM zone. Worked out exactly every 25 pixels and in between
 * by blending: over so short a distance the difference is under a centimetre, and it is far faster.
 */
export function placesIn(g: Grid, z: { zone: number; south: boolean }): (c: number, r: number) => [number, number] {
  const step = 25, across = Math.ceil(g.w / step) + 1, down = Math.ceil(g.h / step) + 1;
  const xs = new Float64Array(across * down), ys = new Float64Array(across * down);
  for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
    const [x, y] = toUtm(z.zone, z.south, ...toLonLat(g.zone, g.south, g.x0 + (i * step + 0.5) * g.res, g.y1 - (j * step + 0.5) * g.res));
    xs[j * across + i] = x; ys[j * across + i] = y;
  }
  return (c, r) => {
    const i = Math.floor(c / step), j = Math.floor(r / step), u = c / step - i, v = r / step - j, k = j * across + i, d = k + across;
    const mix = (a: Float64Array) => (a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[d] * (1 - u) + a[d + 1] * u) * v;
    return [mix(xs), mix(ys)];
  };
}

export async function readLandcover(g: Grid, year: number): Promise<Uint8Array> {
  const out = new Uint8Array(g.w * g.h);
  for (const z of zonesOf(g)) {
    const url = (await yearsFor(z.gzd)).get(year);
    if (!url) continue;
    const same = z.zone === g.zone && z.south === g.south;
    if (same) {
      const v = await readGrid(url, g);
      for (let i = 0; i < v.length; i++) if (v[i]) out[i] = v[i];
      continue;
    }
    // Neighbouring UTM zone: read a slightly larger window there and look each pixel up.
    const s = (g.w * g.res) / 2;
    const [lon, lat] = toLonLat(g.zone, g.south, g.x0 + s, g.y1 - s);
    const [cx, cy] = toUtm(z.zone, z.south, lon, lat);
    const n = Math.ceil(g.w * 1.3) + 4;
    const src: Grid = {
      zone: z.zone, south: z.south, res: g.res, w: n, h: n,
      x0: Math.round((cx - (n * g.res) / 2) / 20) * 20, y1: Math.round((cy + (n * g.res) / 2) / 20) * 20,
    };
    const v = await readGrid(url, src);
    const at = placesIn(g, z);
    for (let r = 0; r < g.h; r++) for (let c = 0; c < g.w; c++) {
      const [x, y] = at(c, r);
      const sc = Math.floor((x - src.x0) / src.res), sr = Math.floor((src.y1 - y) / src.res);
      const val = sc >= 0 && sr >= 0 && sc < n && sr < n ? v[sr * n + sc] : 0;
      if (val) out[r * g.w + c] = val;
    }
  }
  return out;
}

/** Share (0 to 1) of each class among mapped pixels. Cloud (10) and no data (0) are left out. */
export function classShares(a: ArrayLike<number>): Map<number, number> {
  const n = new Map<number, number>();
  let total = 0;
  for (let i = 0; i < a.length; i++) if (BY_ID.has(a[i])) { n.set(a[i], (n.get(a[i]) ?? 0) + 1); total++; }
  return new Map([...n].map(([k, v]) => [k, v / total]));
}

export function paintClasses(a: ArrayLike<number>): Uint8ClampedArray {
  const px = new Uint8ClampedArray(a.length * 4);
  const rgb = new Map(CLASSES.map((c) => [c.id, [1, 3, 5].map((i) => parseInt(c.color.slice(i, i + 2), 16))]));
  for (let i = 0; i < a.length; i++) {
    const c = rgb.get(a[i]);
    if (c) px.set([c[0], c[1], c[2], 255], i * 4);
  }
  return px;
}
