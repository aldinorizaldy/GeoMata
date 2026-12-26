/**
 * Radar images of Sentinel-1, corrected for the shape of the ground, from Microsoft's Planetary Computer.
 * Its catalogue and files are open. The files need a pass that anyone gets without an account, for under an hour.
 */
import { inside, latOf, lonOf, type Box, type Ring } from './mosaic';
import { signWith } from './raster';
import { once } from './scenes';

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
