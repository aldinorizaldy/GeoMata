/**
 * Finds and reads Sentinel-2 L2A scenes in the open `sentinel-cogs` bucket.
 *
 * The bucket allows cross-origin listing and range reads, so no search API or server is needed.
 */
import { candidateTiles, tileKey, withRes, type Aoi, type Grid, type MgrsTile } from './grid';
import { darkBlue, isHazy } from './indices';
import { darkLevel, readGrid } from './raster';

const BUCKET = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/';
const ROOT = 'sentinel-s2-l2a-cogs/';
const DAY = 86_400_000;

export interface Scene { id: string; date: string; platform: string; seq: number; url: string }
export interface SceneMeta extends Scene { cloud: number; baseline: string; offsetApplied: boolean }
export type Band = 'B02' | 'B03' | 'B04' | 'B08' | 'B11';

export const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

const memo = new Map<string, Promise<unknown>>();
function once<T>(key: string, make: () => Promise<T>): Promise<T> {
  if (!memo.has(key)) {
    const p = make();
    p.catch(() => memo.delete(key));
    memo.set(key, p);
  }
  return memo.get(key) as Promise<T>;
}

export const parsePrefixes = (xml: string) =>
  [...xml.matchAll(/<CommonPrefixes><Prefix>([^<]+)<\/Prefix>/g)].map((m) => m[1]);

const listDirs = (prefix: string) =>
  once(prefix, async () => {
    const r = await fetch(`${BUCKET}?list-type=2&delimiter=/&prefix=${prefix}`);
    if (!r.ok) throw new Error(`The satellite archive answered with error ${r.status}.`);
    return parsePrefixes(await r.text());
  });

export function parseScene(prefix: string): Scene | null {
  const m = /\/(S2[A-Z])_\w+_(\d{4})(\d{2})(\d{2})_(\d+)_L2A\/$/.exec(prefix);
  if (!m) return null;
  return {
    id: prefix.split('/').at(-2)!, platform: m[1], date: `${m[2]}-${m[3]}-${m[4]}`,
    seq: Number(m[5]), url: BUCKET + prefix,
  };
}

export async function resolveTile(aoi: Aoi): Promise<MgrsTile> {
  for (const t of candidateTiles(aoi)) {
    if ((await listDirs(`${ROOT}${tileKey(t)}/`)).length) return t;
  }
  throw new Error('Sentinel-2 has no images here. It covers land and coasts, not open ocean.');
}

/** Months touched by the range, as "2024/8". */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  const [y2, m2] = to.split('-').map(Number);
  while (y < y2 || (y === y2 && m <= m2)) {
    out.push(`${y}/${m}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

export async function listScenes(tile: MgrsTile, from: string, to: string): Promise<Scene[]> {
  const dirs = await Promise.all(monthsBetween(from, to).map((m) => listDirs(`${ROOT}${tileKey(tile)}/${m}/`)));
  return dirs.flat().map(parseScene)
    .filter((s): s is Scene => !!s && s.date >= from && s.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
}

export const sceneMeta = (s: Scene): Promise<SceneMeta | null> =>
  once(s.id, async () => {
    const r = await fetch(`${s.url}${s.id}.json`);
    if (!r.ok) return null;
    const p = (await r.json()).properties;
    return {
      ...s, cloud: p['eo:cloud_cover'] ?? 100, baseline: p['s2:processing_baseline'] ?? '',
      offsetApplied: p['earthsearch:boa_offset_applied'] === true,
    };
  });

export async function metas(scenes: Scene[]): Promise<SceneMeta[]> {
  return (await Promise.all(scenes.map((s) => sceneMeta(s).catch(() => null)))).filter((m): m is SceneMeta => !!m);
}

export const WATER = 6;
export const SNOW = 11;

/** Scene classification values that hide the ground: no data, defective, cloud shadow, clouds, cirrus. */
export const isHidden = (scl: number) => scl <= 1 || scl === 3 || (scl >= 8 && scl <= 10);

/** The same, plus snow, which covers plants without them being gone. */
export const isHiddenOrSnow = (scl: number) => isHidden(scl) || scl === SNOW;

export interface Look { scene: SceneMeta; clear: number; /** Blue of the darkest ground. High means haze. */ dark: number; score: number }

const LOOK_RES = 40;
const HAZE_FREE = 0.045;

/** Rates one scene over the square: share of clear ground, less a penalty for haze. */
export async function lookAt(scene: SceneMeta, grid: Grid, hidden = isHidden): Promise<Look> {
  const g = withRes(grid, LOOK_RES), mask = maskFrom(await readClasses(scene, g), hidden);
  const clear = mask.reduce((n, v) => n + v, 0) / mask.length;
  // Not worth another read when the square is mostly hidden anyway.
  const dark = clear < 0.5 ? NaN : darkBlue(await readBand(scene, 'B02', g), mask);
  return { scene, clear, dark, score: clear - (Number.isFinite(dark) ? Math.max(0, dark - 0.035) * 8 : 0) };
}

export const isGood = (l: Look) => l.clear >= 0.9 && l.dark < HAZE_FREE;

/** Confirms haze with the plant test, which bright bare places do not fail. */
export async function looksHazy(l: Look, grid: Grid): Promise<boolean> {
  if (!(l.dark >= HAZE_FREE)) return false;
  const g = withRes(grid, LOOK_RES);
  const [blue, red, nir, classes] = await Promise.all([
    ...(['B02', 'B04', 'B08'] as const).map((b) => readBand(l.scene, b, g)), readClasses(l.scene, g)] as const) as unknown as [Float32Array, Float32Array, Float32Array, Uint16Array];
  return isHazy(blue, red, nir, maskFrom(classes));
}

/**
 * Best scene near a date: clear and haze-free over the square itself, then close in time.
 * Whole-scene cloud cover only decides which ones to look at first: a scene that is a third cloud
 * can still be perfectly clear over one small square, so many are checked before giving up.
 */
export async function pickScene(list: SceneMeta[], grid: Grid, date: string): Promise<Look | null> {
  const usable = list.filter((s) => s.cloud < 80);
  const ranked = (usable.length ? usable : [...list]).sort((a, b) =>
    a.cloud + daysBetween(a.date, date) * 0.35 - (b.cloud + daysBetween(b.date, date) * 0.35));
  const seen: Look[] = [];
  for (let i = 0; i < Math.min(ranked.length, 48); i += 8) {
    const looks = await Promise.all(ranked.slice(i, i + 8).map((s) => lookAt(s, grid).catch(() => null)));
    for (const l of looks) if (l) seen.push({ ...l, score: l.score - daysBetween(l.scene.date, date) * 0.003 });
    // Bright bare ground never counts as haze-free, so stop there after two rounds of clear images.
    if (seen.some(isGood) || (i >= 8 && seen.some((l) => l.clear >= 0.9))) break;
  }
  return seen.sort((a, b) => b.score - a.score)[0] ?? null;
}

/**
 * Value to subtract from the pixel numbers.
 *
 * ESA added 1000 to every pixel from processing baseline 04.00 (January 2022). Most files in this
 * bucket already have it removed and say so. For those that say otherwise the flag is not always
 * right, so the darkest pixels decide: with the shift still present, almost nothing is below 1000.
 */
export const pixelOffset = (m: SceneMeta): Promise<number> =>
  m.offsetApplied || !(m.baseline >= '04') ? Promise.resolve(0)
    : once(`offset:${m.id}`, async () => ((await darkLevel(`${m.url}B04.tif`)) >= 950 ? 1000 : 0));

/** Surface reflectance (0 to 1). NaN where there is no data. */
export async function readBand(m: SceneMeta, band: Band, grid: Grid): Promise<Float32Array> {
  const [dn, off] = await Promise.all([readGrid(`${m.url}${band}.tif`, grid), pixelOffset(m)]);
  return Float32Array.from(dn, (v) => (v === 0 ? NaN : Math.max(v - off, 1) / 10_000));
}

/** ESA's scene classification of each pixel. */
export const readClasses = (s: Scene, grid: Grid) => readGrid(`${s.url}SCL.tif`, grid);

/** 1 where the ground is visible, 0 where it is hidden. */
export const maskFrom = (classes: ArrayLike<number>, hidden = isHidden) => Uint8Array.from(classes, (v) => (hidden(v) ? 0 : 1));
