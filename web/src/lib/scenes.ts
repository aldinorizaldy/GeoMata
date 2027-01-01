/**
 * Finds and reads Sentinel-2 L2A scenes in the open `sentinel-cogs` bucket.
 *
 * The bucket allows cross-origin listing and range reads, so no search API or server is needed.
 */
import type { FormulaBand } from './formula';
import { WHITE } from './blocks';
import { candidateTiles, makeGrid, tileKey, toUtm, withRes, type Aoi, type Grid, type MgrsTile } from './grid';
import type { Bounds } from './shape';
import { hazeOf, HAZY, isHazy } from './indices';
import { darkest, prepare, readGrid, spread } from './raster';

const BUCKET = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/';
const ROOT = 'sentinel-s2-l2a-cogs/';
const DAY = 86_400_000;

export interface Scene { id: string; date: string; platform: string; seq: number; url: string }
export interface SceneMeta extends Scene { baseline: string; offsetApplied: boolean; /** Share of the tile this file covers. A pass can end inside a tile. */ covers: number; /** Outlines of the part with data, in degrees. */ outline?: Ring[] }
export type Ring = [number, number][];
export type Band = FormulaBand;

export const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

const memo = new Map<string, Promise<unknown>>();
export function once<T>(key: string, make: () => Promise<T>): Promise<T> {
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

/** The tile that holds the square, or null where Sentinel-2 takes no images, such as open ocean. */
export async function resolveTile(aoi: Aoi): Promise<MgrsTile | null> {
  const tiles = candidateTiles(aoi);
  for (const t of tiles) if (!await bare(t)) { if (await prepared(t)) return t; break; }
  const found = await Promise.all(tiles.map((t) => listDirs(`${ROOT}${tileKey(t)}/`)));
  return tiles.find((_, i) => found[i].length) ?? null;
}

/** A scene known only by its id, as in a shared link. Null when the id belongs to another tile. */
export function sceneById(tile: MgrsTile, id: string): Scene | null {
  const m = /^S2[A-Z]_(\w{4,5})_(\d{4})(\d{2})\d{2}_\d+_L2A$/.exec(id);
  if (!m || m[1].replace(/^0/, '') !== `${tile.zone}${tile.band}${tile.square}`) return null;
  return parseScene(`${ROOT}${tileKey(tile)}/${m[2]}/${Number(m[3])}/${id}/`);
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

/** Prepared lists of images, where they are used. See `daily.ts`. */
let prepared = async (_: MgrsTile): Promise<{ from: string; to: string; scenes: Scene[] } | null> => null, bare = async (_: MgrsTile) => false;
export const usePrepared = (get: typeof prepared, empty: typeof bare) => { prepared = get; bare = empty; };
/** Keeps the details of an image, so its file need not be read. */
export const knowScene = (m: SceneMeta) => { void once(m.id, async () => m); };

export async function listScenes(tile: MgrsTile, from: string, to: string): Promise<Scene[]> {
  if (await bare(tile)) return [];
  const list = await prepared(tile), here = list && from >= list.from && to <= list.to ? list.scenes.filter((s) => s.date >= from && s.date <= to) : [];
  if (here.length) return here.sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  const dirs = await Promise.all(monthsBetween(from, to).map((m) => listDirs(`${ROOT}${tileKey(tile)}/${m}/`)));
  return dirs.flat().map(parseScene)
    .filter((s): s is Scene => !!s && s.date >= from && s.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
}

export const sceneMeta = (s: Scene): Promise<SceneMeta | null> =>
  once(s.id, async () => {
    const r = await fetch(spread(`${s.url}${s.id}.json`));
    if (!r.ok) return null;
    return metaFrom(s, await r.json());
  });

/** What is used of a scene file. */
export interface SceneFile { geometry?: { type: string; coordinates: unknown }; properties: { 'eo:cloud_cover'?: number; 's2:processing_baseline'?: string; 's2:nodata_pixel_percentage'?: number; 'earthsearch:boa_offset_applied'?: boolean } }
export const metaFrom = (s: Scene, { properties: p, geometry: g }: SceneFile): SceneMeta => ({
  ...s, baseline: p['s2:processing_baseline'] ?? '',
  offsetApplied: p['earthsearch:boa_offset_applied'] === true,
  covers: 1 - (p['s2:nodata_pixel_percentage'] ?? 0) / 100,
  outline: outlines(g),
});

export const WATER = 6;
export const SNOW = 11;
/** Cloud, high probability. */
const CLOUD = 9;

/** Scene classification values that hide the ground: no data, defective, cloud shadow, clouds, cirrus. */
export const isHidden = (scl: number) => scl <= 1 || scl === 3 || (scl >= 8 && scl <= 10);

/** The same, plus snow, which covers plants without them being gone. */
export const isHiddenOrSnow = (scl: number) => isHidden(scl) || scl === SNOW;

/**
 * ESA's classes with missed snow filled in. In mountain shade, snow is often labelled as dark ground.
 * Snow is bright in blue light with NDVI below 0. Some roofs and concrete are too, so this only applies
 * where ESA found snow on at least 5% of the site.
 */
export function withSnow(classes: Uint16Array, blue: Float32Array, red: Float32Array, nir: Float32Array): Uint16Array {
  let snow = 0;
  for (const c of classes) if (c === SNOW) snow++;
  if (snow < classes.length * 0.05) return classes;
  return classes.map((c, i) => (!isHidden(c) && c !== WATER && blue[i] > 0.2 && nir[i] < red[i] ? SNOW : c));
}

/** Blue light brighter than this is cloud, thick smoke, or very bright ground. */
export const BRIGHT_BLUE = 0.15;
/** Sand, soil and roofs this much redder than they are blue are not cloud. */
const REDDISH = 1.2;
/** Bright enough to be a cloud that ESA's classes missed. Snow and water have their own class. */
const maybeCloud = (scl: number, blue: number, red: number) => blue > BRIGHT_BLUE && red <= REDDISH * blue && !isHidden(scl) && scl !== SNOW && scl !== WATER;
/**
 * Cloud that ESA calls bare ground. Blue light alone would also take pale bare soil, roofs, and cleared land under thin
 * smoke. Drops of water swallow B11, so a cloud is darker there than in B08. Dry bare ground is brighter.
 */
export const isMissedCloud = (scl: number, blue: number, red: number, nir: number, swir: number) => maybeCloud(scl, blue, red) && swir < nir;

/** ESA's classes with missed cloud filled in. The two bands it needs are read only where something is bright enough. */
export async function withCloud(m: SceneMeta, grid: Grid, classes: Uint16Array, blue: Float32Array, red: Float32Array, signal?: AbortSignal): Promise<Uint16Array> {
  if (!classes.some((c, i) => maybeCloud(c, blue[i], red[i]))) return classes;
  const [nir, swir] = await Promise.all([readBand(m, 'B08', grid, signal), readBand(m, 'B11', grid, signal)]);
  return classes.map((c, i) => (isMissedCloud(c, blue[i], red[i], nir[i], swir[i]) ? CLOUD : c));
}

/** 1 where the ground is visible, 0 where it is hidden. */
export const maskFrom = (classes: ArrayLike<number>, hidden = isHidden) => Uint8Array.from(classes, (v) => (hidden(v) ? 0 : 1));

/**
 * Haze from the small colour file, with infrared and ESA's classes, as stored numbers. This reads up to
 * 0.006 higher than the full bands, and cannot be trusted on snow. Null when too close to call.
 */
export function quickHaze([r, , b, n, scl]: ArrayLike<number>[]): boolean | null {
  let snow = 0;
  for (let i = 0; i < scl.length; i++) if (scl[i] === SNOW) snow++;
  if (snow > scl.length * 0.02) return null;
  const share = (a: ArrayLike<number>) => Float32Array.from(a, (v) => (v ? v / 10_000 : NaN)), red = share(r), nir = share(n);
  // Red this bright is sand or cloud. Its true value is lost, so it must not look like plants.
  for (let i = 0; i < red.length; i++) if (r[i] >= WHITE) nir[i] = red[i];
  const haze = hazeOf(share(b), red, nir, maskFrom(scl));
  return haze > HAZY - 0.002 && haze < HAZY + 0.008 ? null : haze > HAZY;
}

export const shareOf = (mask: Uint8Array) => mask.reduce((n, v) => n + v, 0) / mask.length;

/**
 * What to subtract from the pixel numbers, given the 1st percentile of several bands.
 *
 * ESA added 1000 to every pixel from processing baseline 04.00 (January 2022). Most files in this
 * bucket have it removed and say so. The rest say they do not, and are often wrong. With the shift
 * still there, the darkest ground sits just above 1000 in every band. Without it, some band goes
 * lower. Bright desert and ice fit neither pattern, so the answer is null: not known.
 */
export function shiftFrom(darkest: number[]): number | null {
  if (darkest.some((v) => v < 950)) return 0;
  return darkest.every((v) => v <= 1300) ? 1000 : null;
}

export const pixelShift = (m: SceneMeta): Promise<number | null> =>
  m.offsetApplied || !(m.baseline >= '04') ? Promise.resolve(0)
    : once(`shift:${m.id}`, async () => shiftFrom(await Promise.all(['B02', 'B04', 'B11'].map((b) => darkest(`${m.url}${b}.tif`)))));

/** Surface reflectance (0 to 1). NaN where there is no data. */
export async function readBand(m: SceneMeta, band: Band, grid: Grid, signal?: AbortSignal): Promise<Float32Array> {
  const [dn, shift] = await Promise.all([readGrid(`${m.url}${band}.tif`, grid, signal), pixelShift(m)]);
  return Float32Array.from(dn, (v) => (v === 0 ? NaN : Math.max(v - (shift ?? 0), 1) / 10_000));
}

/** ESA's scene classification of each pixel. */
export const readClasses = (s: Scene, grid: Grid, signal?: AbortSignal) => readGrid(`${s.url}SCL.tif`, grid, signal);

/** How one image looks over the square itself. */
export interface Look {
  scene: SceneMeta;
  /** Share of the square with ground in sight. */
  clear: number;
  hazy: boolean;
  /** False when the brightness shift could not be settled, so index numbers may be off. */
  sure: boolean;
}

/** Images are judged, and first shown, on overviews this coarse. Large squares do with less detail. */
export const lookRes = (g: Grid) => (g.w * g.res >= 5000 ? 80 : 40);
const WORTH_READING = 0.5;
const onSite = (g: Grid) => `${g.zone}:${g.x0}:${g.y1}:${g.w * g.res}${g.part ? `:${g.part.map(Math.round)}` : ''}`;

/** True for a pixel that touches the part that has to be clear. */
export function inPart({ part, x0, y1, w, res }: Grid, i: number): boolean {
  if (!part) return true;
  const x = x0 + (i % w) * res, y = y1 - Math.floor(i / w) * res;
  return x < part[2] && x + res > part[0] && y > part[1] && y - res < part[3];
}

/** Shares of the square with ground in sight, and with any data. Reads only the small class map. */
export const shares = (scene: Scene, grid: Grid, signal?: AbortSignal): Promise<{ clear: number; held: number }> =>
  once(`clear:${scene.id}:${onSite(grid)}`, async () => {
    const g = withRes(grid, lookRes(grid)), classes = await readClasses(scene, g, signal), mask = maskFrom(classes), clear = shareOf(mask), held = shareOf(maskFrom(classes, (c) => c === 0));
    // Under half of the square clear means cloud all around, and then a gap in it is not to be trusted.
    if (!grid.part || clear < WORTH_READING) return { clear, held };
    const plot = (seen: Uint8Array) => shareOf(seen.filter((_, i) => inPart(g, i))), most = plot(mask), m = most < WORTH_READING ? null : await sceneMeta(scene);
    if (!m) return { clear: most, held };
    const [blue, red] = await Promise.all([readBand(m, 'B02', g, signal), readBand(m, 'B04', g, signal)]);
    return { clear: plot(maskFrom(await withCloud(m, g, classes.map((c, i) => (inPart(g, i) ? c : 0)), blue, red, signal))), held };
  });
export const clearShare = (scene: Scene, grid: Grid, signal?: AbortSignal): Promise<number> => shares(scene, grid, signal).then((s) => s.clear);

/** Lighter ways to look at images, for a search that shows the photo afterwards. */
export interface Helper { /** Told once which image will most likely win: it is clear here, and only haze is still to be checked. */ guess?: (s: Scene) => void; /** All images around the date that hold the place, if known. */ images: Hint[] | null; /** Judges haze from data that the photo needs too. Null when it cannot tell. */ hazy: (m: SceneMeta, signal?: AbortSignal) => Promise<boolean | null>; /** Starts on the files of an image that will probably be shown. */ expect: (s: Scene) => void }

/** Starts on the files of an image that will probably be shown. */
export function expect(scene: Scene) {
  void sceneMeta(scene).catch(() => {});
  for (const b of ['B02', 'B03', 'B04', 'B08']) prepare(`${scene.url}${b}.tif`);
}

/** Rates an image over the square. The haze check reads three bands, a few MB, so ask only when it matters. */
export const lookAt = (scene: Scene, grid: Grid, signal?: AbortSignal, help?: Helper): Promise<Look | null> =>
  once(`look:${scene.id}:${onSite(grid)}`, async () => {
    const g = withRes(grid, lookRes(grid));
    const [meta, clear] = await Promise.all([sceneMeta(scene), clearShare(scene, grid, signal)]);
    if (!meta) return null;
    if (clear < WORTH_READING) return { scene: meta, clear, hazy: false, sure: true };
    if (help) {
      const [hazy, shift] = await Promise.all([help.hazy(meta, signal), pixelShift(meta)]);
      if (hazy !== null) return { scene: meta, clear, hazy, sure: shift !== null };
    }
    // Not needed for the check, but the first picture is made of it.
    void readBand(meta, 'B03', g, signal).catch(() => {});
    const [blue, red, nir, seen, shift] = await Promise.all([readBand(meta, 'B02', g, signal), readBand(meta, 'B04', g, signal), readBand(meta, 'B08', g, signal), readClasses(meta, g, signal), pixelShift(meta)]);
    return { scene: meta, clear, hazy: isHazy(blue, red, nir, maskFrom(seen)), sure: shift !== null };
  });

export const isGood = (l: Look, clear = 0.95) => l.clear >= clear && !l.hazy && l.sure;

/** Higher is better. Ten days further away costs as much as 3% more cloud. */
export const rate = (l: Look, date: string) =>
  l.clear - (l.hazy ? 0.4 : 0) - (l.sure ? 0 : 0.3) - daysBetween(l.scene.date, date) * 0.003;

/** A clear place needs only a few images, so the first group is small. */
const FIRST = 6, NEXT = 12;
/** Milliseconds a nearer image is ahead in the haze check. */
const LEAD = 600;

/**
 * The best image near a date. Takes the nearest good one, so a clear place loads fast. The longer
 * the search, the more cloud it accepts, because very cloudy places may have nothing better.
 */
export async function pickScene(list: Scene[], grid: Grid, date: string, cancelled = () => false, onCloudy = () => {}, settle = true, help?: Helper): Promise<Look | null> {
  const near = [...list].sort((a, b) => daysBetween(a.date, date) - daysBetween(b.date, date) || b.seq - a.seq);
  return firstGood(near, grid, date, cancelled, onCloudy, settle, help);
}

export interface Hint { scene: Scene; /** Cloud over the whole 110 km scene, in percent. */ cloud: number; outline?: Ring[]; /** Share of the area itself with ground in sight, about, where it was prepared. */ clear?: number; /** How bright its darkest plants are in blue light, about. */ haze?: number }

/** The whole-scene cloud figure sits near the start of the scene file. Unknown ranks near last. */
export const cloudIn = (text: string) => Number(/"eo:cloud_cover"\s*:\s*([\d.]+)/.exec(text)?.[1] ?? 90);

const outlines = (g?: { type: string; coordinates: unknown }): Ring[] | undefined =>
  g?.type === 'Polygon' ? [(g.coordinates as Ring[])[0]] : g?.type === 'MultiPolygon' ? (g.coordinates as Ring[][]).map((c) => c[0]) : undefined;

/** The outline from the start of a scene file. Undefined when it is not all there. */
export function outlineIn(text: string): Ring[] | undefined {
  const m = /"geometry"\s*:\s*(\{[^{}]*\})/.exec(text);
  try { return m ? outlines(JSON.parse(m[1])) : undefined; } catch { return undefined; }
}

/**
 * Reads how cloudy each whole scene is, from the first 4 KB of its file. The smaller
 * tileinfo_metadata.json has a cloud figure too, but it is always 0.
 */
export const hints = async (list: Scene[]): Promise<Hint[]> =>
  (await Promise.all(list.map((s) => once<Hint | null>(`hint:${s.id}`, async () => {
    const r = await fetch(spread(`${s.url}${s.id}.json`), { headers: { Range: 'bytes=0-4095' }, priority: 'low' });
    if (!r.ok) return null;
    const text = await r.text();
    return { scene: s, cloud: cloudIn(text), outline: outlineIn(text) };
  }).catch(() => null)))).filter((h): h is Hint => !!h);

/**
 * The same over a long period, for cloudy places. The scene files say how cloudy the whole scene is,
 * which is a fair hint of where to look first. The square itself still decides.
 */
export async function pickFar(list: Hint[], grid: Grid, date: string, cancelled = () => false, help?: Helper): Promise<Look | null> {
  return firstGood(likely(list, date), grid, date, cancelled, undefined, true, help);
}
/** Cloud in percent over the area itself, or else over the whole scene. */
const cloudOf = (h: Hint) => (h.clear === undefined ? h.cloud : (1 - h.clear) * 100);
const likely = (list: Hint[], date: string) => {
  const cost = (h: Hint) => cloudOf(h) + daysBetween(h.scene.date, date) * 0.35;
  return [...list].sort((a, b) => cost(a) - cost(b)).slice(0, 48).map((h) => h.scene);
};

/** Images near a date, the most promising first. Two days further away count as much as 1% more cloud. */
export const promising = (list: Hint[], date: string): Hint[] => {
  const cost = (h: Hint) => cloudOf(h) + daysBetween(h.scene.date, date) * 0.5;
  return list.filter((h) => daysBetween(h.scene.date, date) <= NEAR).sort((a, b) => cost(a) - cost(b) || b.scene.seq - a.scene.seq);
};

/** Days searched either side of a date: first near it, then wider for cloudy places. */
export const NEAR = 45, FAR = 180;

/** The days around a date, up to today. */
export function spanAround(date: string, days: number, today: string): [string, string] {
  const at = Date.parse(date), to = isoDay(at + days * DAY);
  return [isoDay(at - days * DAY), to > today ? today : to];
}

/** The best image near a date, or further away when all near it are cloudy. */
export async function findClear(tile: MgrsTile, grid: Grid, date: string, today: string, stale = () => false, onCloudy = () => {}, help?: Helper, near?: number): Promise<Look | null> {
  const wide = async () => help?.images ?? hints(await listScenes(tile, ...spanAround(date, FAR, today)));
  // A first group without a good image often means a wider search, so get that ready.
  const early = () => {
    onCloudy();
    void wide().then((l) => { if (help?.images) for (const s of likely(l, date).slice(0, FIRST)) void clearShare(s, grid).catch(() => {}); }).catch(() => {});
  };
  const reach = near ?? NEAR, list = help?.images?.map((h) => h.scene).filter((s) => daysBetween(s.date, date) <= reach) ?? await listScenes(tile, ...spanAround(date, reach, today));
  // With the cloud share of all images known, the most promising go first. Otherwise the nearest do.
  const order = help?.images && near === undefined ? promising(help.images, date) : null;
  const good = order ? await firstGood(order.map((h) => h.scene), grid, date, stale, early, false, help) : await pickScene(list, grid, date, stale, early, false, help);
  if (good || stale()) return good;
  // None near is good. The haze check costs MBs, so it runs only on images that could still win.
  const most = (s: { scene: Scene; clear: number }) => s.clear - daysBetween(s.scene.date, date) * 0.003;
  const all = (await Promise.all(list.map(async (scene) => ({ scene, clear: await clearShare(scene, grid).catch(() => -1) }))))
    .filter((s) => s.clear >= 0).sort((a, b) => most(b) - most(a)).slice(0, 4);
  const looks = async (some: typeof all) => (await Promise.all(some.map((s) => lookAt(s.scene, grid, undefined, help).catch(() => null)))).filter((l): l is Look => !!l).sort((a, b) => rate(b, date) - rate(a, date));
  const fair = (await looks(all.filter((s) => s.clear >= 0.8)))[0];
  if (stale() || (fair && isGood(fair, 0.8))) return fair ?? null;
  const far = await pickFar(await wide(), grid, date, stale, help);
  if (stale()) return null;
  const best = (await looks(all.filter((s) => !far || most(s) > rate(far, date))))[0];
  return far && best && rate(best, date) <= rate(far, date) ? far : best ?? far;
}

/**
 * The images worth a look by a prepared list, best first: the nearest clear one within `NEAR` days, then
 * the others by how clear they are and how near.
 */
export function ranked(list: Hint[], date: string): { scene: Scene; clear: number }[] {
  const all = list.filter((h) => h.clear !== undefined || h.cloud < 60).map((h) => ({ ...h, clear: h.clear ?? 1 - h.cloud / 100 }));
  const hazy = (h: Hint) => (h.haze ?? 0) > HAZY;
  const good = promising(all.filter((h) => h.clear >= 0.95 && !hazy(h)), date).map((h) => ({ scene: h.scene, clear: h.clear! })), had = new Set(good.map((h) => h.scene.id));
  const worth = (h: Hint & { clear: number }) => h.clear - (hazy(h) ? 0.4 : 0) - daysBetween(h.scene.date, date) * 0.003;
  return [...good, ...all.filter((h) => !had.has(h.scene.id)).sort((a, b) => worth(b) - worth(a))];
}

/** The best image near a date where a prepared list says how clear each one is. Only the best few are read, to be sure and to check for haze. */
export async function findListed(list: Hint[], grid: Grid, date: string, stale = () => false, help?: Helper): Promise<Look | null> {
  const order = ranked(list, date).slice(0, 24), looks: Look[] = [];
  for (let i = 0, n = 1; i < order.length && !stale(); i += n, n = 4) {
    const next = order[i + n];
    for (const l of await Promise.all(order.slice(i, i + n).map((o) => lookAt(o.scene, grid, undefined, help).catch(() => null)))) if (l) looks.push(l);
    looks.sort((a, b) => rate(b, date) - rate(a, date));
    const best = looks[0];
    // As good as the list promised, or at least no worse than what comes next.
    if (best && !best.hazy && best.sure && (best.clear >= 0.93 || !next || rate(best, date) >= next.clear - daysBetween(next.scene.date, date) * 0.003 - 0.03)) return best;
  }
  return looks[0] ?? null;
}

/**
 * The nearest image to a date with at most this share of the area under cloud, and without haze. Null when
 * there is none within six months.
 */
export async function findWithin(tile: MgrsTile, grid: Grid, date: string, today: string, most: number, stale = () => false, onCloudy = () => {}, help?: Helper): Promise<Look | null> {
  const all = help?.images ?? (await listScenes(tile, ...spanAround(date, FAR, today))).map((scene): Hint => ({ scene, cloud: 0 }));
  // A prepared share is rough, so only images far over the limit are passed by.
  const near = all.filter((h) => h.clear === undefined || h.clear >= 0.85 - most).map((h) => h.scene).sort((a, b) => daysBetween(a.date, date) - daysBetween(b.date, date) || b.seq - a.seq);
  for (let i = 0; i < near.length && !stale(); i += NEXT) {
    if (i) onCloudy();
    const seen = await Promise.all(near.slice(i, i + NEXT).map(async (scene) => ({ scene, clear: await clearShare(scene, grid).catch(() => -1) })));
    for (const s of seen) {
      if (s.clear < 1 - most) continue;
      const l = stale() ? null : await lookAt(s.scene, grid, undefined, help).catch(() => null);
      if (l && !l.hazy) return l;
    }
  }
  return null;
}

/**
 * A clearly better image than the one on show, within six months. Being clear counts for more here than
 * being near. Null when nothing beats `above`, the share in sight now, by at least a tenth.
 */
export async function findClearer(tile: MgrsTile, grid: Grid, date: string, today: string, above: number, stale = () => false, help?: Helper): Promise<Look | null> {
  const cost = (h: Hint) => cloudOf(h) + daysBetween(h.scene.date, date) * 0.1;
  const list = (help?.images ?? await hints(await listScenes(tile, ...spanAround(date, FAR, today)))).filter((h) => h.scene.date !== date).sort((a, b) => cost(a) - cost(b)).map((h) => h.scene);
  const score = (l: Look) => l.clear - (l.hazy ? 0.4 : 0) - (l.sure ? 0 : 0.3) - daysBetween(l.scene.date, date) * 0.0005;
  const looks: Look[] = [];
  for (let i = 0; i < Math.min(list.length, 48) && !stale(); i += NEXT) {
    const seen = await Promise.all(list.slice(i, i + NEXT).map(async (scene) => ({ scene, clear: await clearShare(scene, grid).catch(() => 0) })));
    const best = seen.filter((s) => s.clear > above + 0.1).sort((a, b) => b.clear - a.clear).slice(0, 4);
    for (const l of await Promise.all(best.map((s) => lookAt(s.scene, grid, undefined, help).catch(() => null)))) if (l) looks.push(l);
    looks.sort((a, b) => score(b) - score(a));
    if (looks[0] && isGood(looks[0], 0.9)) return looks[0];
  }
  return looks[0] && score(looks[0]) > above ? looks[0] : null;
}

async function firstGood(near: Scene[], grid: Grid, date: string, cancelled: () => boolean, onCloudy = () => {}, settle = true, help?: Helper): Promise<Look | null> {
  const seen: { scene: Scene; clear: number }[] = [], looks = new Map<string, Look>();
  const look = async (s: Scene, signal?: AbortSignal) => {
    const l = await lookAt(s, grid, signal, help).catch(() => null);
    if (l) looks.set(s.id, l);
    return l;
  };
  let told = false;
  if (near.length) (help?.expect ?? expect)(near[0]);
  for (let i = 0; i < near.length && !cancelled(); i += i ? NEXT : FIRST) {
    if (i === FIRST) onCloudy();
    const enough = Math.max(0.8, 0.95 - (i / FIRST) * 0.04);
    // Started together, but judged nearest first, so a good near image need not wait for the others.
    const stop = new AbortController();
    let before: Promise<unknown> = Promise.resolve();
    const group = near.slice(i, i ? i + NEXT : FIRST).map((scene) => {
      const ahead = before;
      const judged = (async () => {
        const clear = await clearShare(scene, grid, stop.signal).catch(() => -1);
        // The haze check is the large part. A nearer image gets a short lead, as it often settles the search.
        const check = async () => {
          if (help) await Promise.race([ahead, new Promise((ok) => setTimeout(ok, LEAD))]);
          return stop.signal.aborted ? null : look(scene, stop.signal);
        };
        return { scene, clear, look: clear >= enough ? check() : null };
      })();
      before = Promise.all([ahead, judged.then((j) => j.look)]);
      return judged;
    });
    for (const g of group) {
      const { scene, clear, look: l } = await g;
      // In the wide search the bar is low, so a first guess would often be wrong.
      if (l && !told && !settle && !cancelled()) { told = true; help?.guess?.(scene); }
      const r = await l;
      if (r && isGood(r, enough)) { stop.abort(); return r; }
      if (clear >= 0) seen.push({ scene, clear });
    }
    // The bar is lower now, so earlier images may pass.
    const again = seen.filter((s) => s.clear >= enough && !looks.has(s.scene.id));
    await Promise.all(again.map((s) => look(s.scene)));
    const best = [...looks.values()].filter((l) => isGood(l, enough)).sort((a, b) => rate(b, date) - rate(a, date))[0];
    if (best) return best;
  }
  if (cancelled() || !settle) return null;
  // Nothing is good. Rate the clearest few, hazy or not.
  const score = (s: { scene: Scene; clear: number }) => s.clear - daysBetween(s.scene.date, date) * 0.003;
  await Promise.all(seen.sort((a, b) => score(b) - score(a)).slice(0, 4).map((s) => looks.has(s.scene.id) ? null : look(s.scene)));
  return [...looks.values()].sort((a, b) => rate(b, date) - rate(a, date))[0] ?? null;
}

/**
 * One image per day, the best over the square. A day can have several: two satellites, repeat
 * processing, or a pass split in two files that each cover part of the tile.
 */
export function bestPerDay(looks: Look[], keep = ''): Look[] {
  const days = new Map<string, Look>();
  for (const l of looks) {
    const d = l.scene.date, had = days.get(d);
    if (!had || l.scene.id === keep || (had.scene.id !== keep && rate(l, d) > rate(had, d))) days.set(d, l);
  }
  return [...days.values()].sort((a, b) => a.scene.date.localeCompare(b.scene.date));
}

/** A date to show: that very day, or a clear image near it. With `near`, the nearest clear one within so many days comes first. */
export interface Wanted { date: string; exact: boolean; near?: number }

/** The best image of one day over the square. */
async function onDay(tile: MgrsTile, grid: Grid, day: string): Promise<Look | undefined> {
  // A day can hold several files. As in the image search, the newest good one wins, and else the best.
  const all = (await Promise.all((await listScenes(tile, day, day)).sort((a, b) => b.seq - a.seq).map((s) => lookAt(s, grid)))).filter((l): l is Look => !!l);
  // Under thick smoke all are equally hidden. The one that covers more is still worth seeing.
  return all.find((l) => isGood(l)) ?? bestPerDay(all.sort((a, b) => b.scene.covers - a.scene.covers))[0];
}

/** The same grid, with the bounds of a plot as the part that has to be clear. */
export function withPart(grid: Grid, [w, s, e, n]: Bounds): Grid {
  const all = [[w, s], [e, s], [e, n], [w, n]].map(([x, y]) => toUtm(grid.zone, grid.south, x, y)), x = all.map((p) => p[0]), y = all.map((p) => p[1]);
  return { ...grid, part: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] };
}

/**
 * The images for one or two dates, all from one square of the archive, so that both dates have the same
 * pixels. The next squares are tried only when the first has no image or shows little on a day. With `plot`, clear means
 * that the ground inside those bounds is in sight. Haze is still judged over the whole square.
 */
export async function imagesFor(aoi: Aoi, first: MgrsTile, res: number, wanted: Wanted[], today = '', stale = () => false, help?: (t: MgrsTile, date: string) => Promise<Helper | undefined>, plot?: Bounds) {
  let best: { at: { tile: MgrsTile; grid: Grid }; looks: Look[]; least: number } | null = null;
  const enough = wanted.every((w) => w.exact) ? 0.9 : 0.5;
  for (const tile of [first, ...candidateTiles(aoi).filter((t) => tileKey(t) !== tileKey(first))]) {
    if (stale()) return null;
    const whole = makeGrid(aoi, tile, res), grid = plot ? withPart(whole, plot) : whole;
    const looks = await Promise.all(wanted.map(async ({ date, exact, near }) => (exact ? onDay(tile, grid, date) : findClear(tile, grid, date, today, stale, undefined, await help?.(tile, date), near))));
    if (!looks.every((l) => !!l)) continue;
    const least = Math.min(...looks.map((l) => l.clear));
    if (!best || least > best.least + 0.05) best = { at: { tile, grid }, looks, least };
    if (best.least >= enough) break;
  }
  return best;
}
