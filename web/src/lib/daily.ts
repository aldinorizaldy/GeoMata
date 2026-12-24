/**
 * Lists prepared once a day by `scripts/prepare.ts`, one small file for each square of the archive: which
 * images there are, how clear each part of them is, and where the pieces are inside the large files. They
 * only save questions. Without a list, or for a day it does not hold, the archive and the catalogue are asked.
 */
import type { Cog } from './blocks';
import type { Grid, MgrsTile } from './grid';
import { knowScene, sceneById, type Hint, type Ring, type Scene } from './scenes';

/** Clear shares are kept for cells of 8 by 8 pixels of the coarsest class map, about 2.5 km, from 0 to 20. */
export const CELLS = 43, CELL = 2560, STEPS = 20;
/** Width in pixels and block size of each copy in a file, finest first. The same for all images. */
const SHAPES = {
  TCI: { sizes: [[10980, 1024], [5490, 512], [2745, 512], [1373, 512], [687, 512]], per: 3 },
  SCL: { sizes: [[5490, 512], [2745, 256], [1373, 256], [687, 256], [344, 256]], per: 1 },
} as const;
export type Kind = keyof typeof SHAPES;
const SIDE = 109_800, blocksOf = ([w, b]: readonly [number, number]) => Math.ceil(w / b) ** 2;

export interface Row { id: string; cloud: number; base: string; /** ESA's brightness shift is removed. */ off: boolean; covers: number; ring: Ring[]; /** Clear share of each cell, only for images that are not mostly cloud. */ clear?: string; /** Blue light from the darkest plants of each cell, in steps of 0.004. A dash where there is no land in sight. */ haze?: string; /** Start of the first piece, then the size of every piece, coarsest copy first. */ TCI?: number[]; SCL?: number[] }
export interface List { /** All images from this day… */ from: string; /** …to this one are here. Later ones may still arrive in the archive. */ to: string; /** Top-left corner in metres. */ x0: number; y1: number; rows: Row[] }

/** The layout of a file, or nothing when it is not stored in the usual way. */
export async function packLayout(c: Cog, kind: Kind): Promise<number[] | undefined> {
  const { sizes, per } = SHAPES[kind];
  if (c.levels.length !== sizes.length || c.levels.some((l, i) => l.w !== sizes[i][0] || l.h !== sizes[i][0] || l.block !== sizes[i][1] || l.per !== per || l.bits !== 8 || l.packing !== 8 || !l.steps)) return undefined;
  const all = await Promise.all([...c.levels].reverse().flatMap((l) => Array.from({ length: blocksOf([l.w, l.block]) }, (_, i) => l.find(i))));
  for (let i = 1; i < all.length; i++) if (all[i][0] !== all[i - 1][0] + all[i - 1][1]) return undefined;
  return [all[0][0], ...all.map((p) => p[1])];
}
export function unpackLayout(url: string, kind: Kind, x0: number, y1: number, packed: number[]): Cog {
  const { sizes, per } = SHAPES[kind], levels: Cog['levels'] = [];
  let from = packed[0], k = 1;
  for (const [w, block] of [...sizes].reverse()) {
    const spots: [number, number][] = Array.from({ length: blocksOf([w, block]) }, () => { const s: [number, number] = [from, packed[k++]]; from += s[1]; return s; });
    levels.unshift({ res: SIDE / w, w, h: w, block, across: Math.ceil(w / block), find: async (i) => spots[i], bits: 8, per, packing: 8, steps: true });
  }
  return { url, x0, y1, levels };
}

/** Share of a square area with ground in sight, about. */
export function clearIn(clear: string, x0: number, y1: number, g: Grid): number {
  const side = g.w * g.res, west = (g.x0 - x0) / CELL, north = (y1 - g.y1) / CELL, n = side / CELL;
  let sum = 0, all = 0;
  for (let r = Math.max(0, Math.floor(north)); r < Math.min(CELLS, north + n); r++) for (let c = Math.max(0, Math.floor(west)); c < Math.min(CELLS, west + n); c++) {
    const part = (Math.min(c + 1, west + n) - Math.max(c, west)) * (Math.min(r + 1, north + n) - Math.max(r, north));
    sum += part * parseInt(clear[r * CELLS + c], 36); all += part;
  }
  return all ? sum / all / STEPS : 0;
}

/** The tiny preview reads this much darker in blue than the full check, measured over Riau. */
const LOW = 0.01;

/** How bright the darkest plants of a square area are in blue light, about. The same measure as `hazeOf`. */
export function hazeIn(haze: string, x0: number, y1: number, g: Grid): number {
  const n = (g.w * g.res) / CELL, west = (g.x0 - x0) / CELL, north = (y1 - g.y1) / CELL, v: number[] = [];
  for (let r = Math.max(0, Math.round(north)); r < Math.min(CELLS, north + n); r++) for (let c = Math.max(0, Math.round(west)); c < Math.min(CELLS, west + n); c++) if (haze[r * CELLS + c] !== '-') v.push(parseInt(haze[r * CELLS + c], 36) * 0.004);
  return v.length ? v.sort((a, b) => a - b)[Math.floor(v.length * 0.2)] + LOW : 0;
}

export interface Table { from: string; to: string; scenes: Scene[]; /** All images, with how clear they are over an area. */ hints: (g: Grid) => Hint[] }
const layouts = new Map<string, () => Cog>();
export const layoutOf = (url: string) => layouts.get(url)?.();

const PATIENCE = 1500, name = (t: MgrsTile) => `${t.zone}${t.band}${t.square}`;
/** Squares with a list, and squares in the same region where the satellites take no images. */
export interface Index { lists: string[]; none: string[] }
let root = '', squares: Promise<{ lists: Set<string>; none: Set<string> }> | undefined;
const tables = new Map<string, Promise<Table | null>>();
const get = async (file: string) => {
  const r = await fetch(`${root}${file}`, { signal: AbortSignal.timeout(PATIENCE) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
};
/** Starts using the lists in a folder of the site. */
export function useLists(folder: string) {
  root = folder;
  squares = get('index.json').then((l: Index) => l, () => ({ lists: [], none: [] })).then((l) => ({ lists: new Set(l.lists), none: new Set(l.none) }));
}

export function tableFor(t: MgrsTile): Promise<Table | null> {
  const key = name(t);
  if (!squares) return Promise.resolve(null);
  let p = tables.get(key);
  if (!p) tables.set(key, p = squares.then(async (s) => (s.lists.has(key) ? read(t, await get(`${key}.json`)) : null)).catch(() => null));
  return p;
}

/** True for a square known to have no images at all. */
export const isEmpty = async (t: MgrsTile) => !!(await squares)?.none.has(name(t));

export function read(t: MgrsTile, l: List): Table {
  const all: { scene: Scene; row: Row }[] = [];
  for (const row of l.rows) {
    const scene = sceneById(t, row.id);
    if (!scene) continue;
    all.push({ scene, row });
    knowScene({ ...scene, baseline: row.base, offsetApplied: row.off, covers: row.covers, outline: row.ring });
    for (const k of ['TCI', 'SCL'] as const) { const packed = row[k], url = `${scene.url}${k}.tif`; if (packed) layouts.set(url, () => unpackLayout(url, k, l.x0, l.y1, packed)); }
  }
  return {
    from: l.from, to: l.to, scenes: all.map((a) => a.scene),
    hints: (g) => all.map(({ scene, row }) => ({ scene, cloud: row.cloud, outline: row.ring, clear: row.clear ? clearIn(row.clear, l.x0, l.y1, g) : undefined, haze: row.haze ? hazeIn(row.haze, l.x0, l.y1, g) : undefined })),
  };
}
