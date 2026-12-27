/**
 * Radar images of Sentinel-1, corrected for the shape of the ground, from Microsoft's Planetary Computer.
 * Its catalogue and files are open. The files need a pass that anyone gets without an account, for under an hour.
 */
import { toStored } from './echo';
import { corners, toLonLat, toUtm, type Grid } from './grid';
import { inside, latOf, lonOf, xOf, yOf, type Box, type Ring } from './mosaic';
import { nearestPass } from './passes';
import { readDecimals, signWith } from './raster';
import { once, spanAround } from './scenes';

const API = 'https://planetarycomputer.microsoft.com/api', KIND = 'sentinel-1-rtc', FILES = 'https://sentinel1euwestrtc.blob.core.windows.net/';

/** One radar image. `track` is the path the satellite flew. The same one comes back every 12 days or so and looks from the same side. */
export interface Pass { id: string; day: string; track: number; url: string; zone: number; south: boolean; outline: Ring[] }

let token = '', until = 0, asking: Promise<void> | undefined;
signWith((url) => (token && url.startsWith(FILES) ? `${url}?${token}` : url));
/** Gets a new pass when the last one is about to end. */
export function allow(): Promise<void> {
  if (Date.now() < until - 5 * 60_000) return Promise.resolve();
  return (asking ??= (async () => {
    const r = await fetch(`${API}/sas/v1/token/${KIND}`);
    if (!r.ok) throw new Error(`The radar archive answered with error ${r.status}.`);
    const a = await r.json() as { token: string; 'msft:expiry': string };
    token = a.token; until = Date.parse(a['msft:expiry']) || Date.now() + 30 * 60_000;
  })().finally(() => { asking = undefined; }));
}

interface Item { id: string; geometry: { type: string; coordinates: Ring[] | Ring[][] }; properties: Record<string, unknown>; assets: { vv?: { href: string } } }
/** Reads the answer of the catalogue. Images without the VV channel, mostly near the poles, are left out. */
export function passesFrom(items: Item[]): Pass[] {
  return items.flatMap(({ id, geometry, properties: p, assets }) => {
    const epsg = Number(p['proj:epsg'] ?? String(p['proj:code'] ?? '').replace('EPSG:', '')), url = assets.vv?.href;
    if (!url?.startsWith(FILES) || !(epsg > 32600 && epsg < 32761)) return [];
    const outline = geometry.type === 'Polygon' ? [(geometry.coordinates as Ring[])[0]] : (geometry.coordinates as Ring[][]).map((c) => c[0]);
    return [{ id, day: String(p.datetime).slice(0, 10), track: Number(p['sat:relative_orbit']), url, zone: epsg % 100, south: epsg > 32700, outline }];
  }).sort((a, b) => a.id.localeCompare(b.id));
}

const PARTS = ['id', 'geometry', 'properties.datetime', 'properties.sat:relative_orbit', 'properties.proj:epsg', 'properties.proj:code', 'assets.vv.href'];
async function search(where: object, from: string, to: string): Promise<Pass[]> {
  const r = await fetch(`${API}/stac/v1/search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ collections: [KIND], ...where, datetime: `${from}T00:00:00Z/${to}T23:59:59Z`, limit: 250, fields: { include: PARTS, exclude: ['links'] } }) });
  if (!r.ok) throw new Error(`The radar catalogue answered with error ${r.status}.`);
  return passesFrom(((await r.json()) as { features: Item[] }).features);
}

/** One path on one day. `wide` tells whether it also shows the ground some 10 km around. */
export interface Seen { day: string; track: number; wide: boolean }
/** Paths that show a point, between two days. */
export async function passesAt(lon: number, lat: number, from: string, to: string): Promise<Seen[]> {
  const x = +lon.toFixed(1), y = +lat.toFixed(1), all = await once(`passes:${x},${y}:${from}:${to}`, () => search({ bbox: [x - 0.15, y - 0.15, x + 0.15, y + 0.15] }, from, to));
  return seenAt(all, lon, lat);
}
export function seenAt(all: Pass[], lon: number, lat: number): Seen[] {
  // Images of one path follow each other, so together they may show what one alone does not.
  const groups = new Map<string, Pass[]>();
  for (const p of all) groups.set(`${p.day} ${p.track}`, [...(groups.get(`${p.day} ${p.track}`) ?? []), p]);
  const near = 0.09, shows = (g: Pass[], dx = 0, dy = 0) => g.some((p) => inside(p.outline, lon + dx, lat + dy));
  return [...groups.values()].filter((g) => shows(g)).map((g) => ({ day: g[0].day, track: g[0].track, wide: [-1, 1].every((a) => [-1, 1].every((b) => shows(g, a * near, b * near))) }));
}
/** Radar images of one day around a box. Boxes close together share one question. */
export function passesIn(b: Box, day: string): Promise<Pass[]> {
  const box = [Math.floor(lonOf(b.x0)), Math.floor(latOf(b.y1)), Math.ceil(lonOf(b.x1)), Math.ceil(latOf(b.y0))];
  return once(`passes:${box}:${day}`, () => search({ bbox: box }, day, day));
}

/** The echo over a square, stored as in `echo.ts`. */
export interface Echo { day: string; track: number; stored: Uint16Array }
/** How many days a radar image may be away from the photo it goes with. */
export const NEAR_DAYS = 15;
/** The radar images that are on the map, where they show this place. Else the ones nearest to those days, or to the days of the photos, all from the same path where possible. Null where there is none. */
export async function readRadar(grid: Grid, days: string[], today: string, onMap: { day: string; track?: number }[] = []): Promise<(Echo | null)[]> {
  const [lon, lat] = toLonLat(grid.zone, grid.south, grid.x0 + (grid.w * grid.res) / 2, grid.y1 - (grid.h * grid.res) / 2), found: ({ day: string; track: number } | undefined)[] = [];
  for (const m of onMap) { const here = await passesAt(lon, lat, m.day, m.day); found.push(here.find((p) => p.track === m.track) ?? here[0]); }
  if (!found.length || found.some((p) => !p)) found.length = 0;
  if (!found.length) for (const d of onMap.length ? onMap.map((m) => m.day) : days) found.push(nearestPass(await passesAt(lon, lat, ...spanAround(d, NEAR_DAYS, today)), d, found[0]?.track, found[0]?.day));
  return Promise.all(found.map(async (p) => (p ? { ...p, stored: await echoOn(grid, p.day, p.track) } : null)));
}

/** One radar image for each day, all from the path that flew here most, so that nothing changes but the ground. The same image is not given twice. */
export async function radarSeries(grid: Grid, days: string[], today: string): Promise<{ day: string; track: number }[]> {
  if (!days.length) return [];
  const [lon, lat] = toLonLat(grid.zone, grid.south, grid.x0 + (grid.w * grid.res) / 2, grid.y1 - (grid.h * grid.res) / 2), all = [...days].sort();
  // The catalogue tells at most 250 images at once, so a long period is asked in parts.
  const parts: Promise<Seen[]>[] = [], end = spanAround(all[all.length - 1], NEAR_DAYS, today)[1];
  for (let from = spanAround(all[0], NEAR_DAYS, today)[0]; from <= end;) {
    const to = new Date(Date.parse(from) + 120 * 86_400_000).toISOString().slice(0, 10);
    parts.push(passesAt(lon, lat, from, to < end ? to : end));
    from = new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10);
  }
  return seriesOf((await Promise.all(parts)).flat(), all);
}
export function seriesOf(seen: Seen[], days: string[]): { day: string; track: number }[] {
  const count = new Map<number, number>();
  for (const p of seen) count.set(p.track, (count.get(p.track) ?? 0) + (p.wide ? 1 : 0.5));
  const track = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0], mine = seen.filter((p) => p.track === track), out = new Map<string, { day: string; track: number }>();
  const away = (p: Seen, d: string) => Math.abs(Date.parse(p.day) - Date.parse(d)) / 86_400_000;
  for (const d of days) { const p = [...mine].sort((a, b) => away(a, d) - away(b, d))[0]; if (p && away(p, d) <= NEAR_DAYS) out.set(p.day, { day: p.day, track: p.track }); }
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export async function echoOn(grid: Grid, day: string, track: number): Promise<Uint16Array> {
  const c = corners(grid), xs = c.map(([x]) => xOf(x)), ys = c.map(([, y]) => yOf(y));
  const [all] = await Promise.all([passesIn({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }, day), allow()]);
  const out = new Uint16Array(grid.w * grid.h);
  // Images of one path follow each other, so the next one fills what the first does not reach.
  for (const p of all.filter((q) => q.track === track)) {
    const v = p.zone === grid.zone && p.south === grid.south ? await readDecimals(p.url, grid) : await fromOtherZone(p, grid);
    for (let i = 0; i < out.length; i++) if (!out[i]) out[i] = toStored(v[i]);
    if (!out.includes(0)) break;
  }
  return out;
}

/** The image is on the map sheet next door, so each pixel is looked up there. */
async function fromOtherZone(p: Pass, grid: Grid): Promise<Float32Array> {
  const at = new Float64Array(grid.w * grid.h * 2), { res } = grid;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let r = 0, i = 0; r < grid.h; r++) for (let c = 0; c < grid.w; c++, i += 2) {
    const [lon, lat] = toLonLat(grid.zone, grid.south, grid.x0 + (c + 0.5) * res, grid.y1 - (r + 0.5) * res), [x, y] = toUtm(p.zone, p.south, lon, lat);
    at[i] = x; at[i + 1] = y;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const left = Math.floor(x0 / res) * res, top = Math.ceil(y1 / res) * res, there: Grid = { zone: p.zone, south: p.south, res, x0: left, y1: top, w: Math.floor((x1 - left) / res) + 1, h: Math.floor((top - y0) / res) + 1 };
  const v = await readDecimals(p.url, there);
  return Float32Array.from({ length: grid.w * grid.h }, (_, i) => v[Math.floor((top - at[2 * i + 1]) / res) * there.w + Math.floor((at[2 * i] - left) / res)]);
}
