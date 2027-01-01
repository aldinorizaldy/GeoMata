/**
 * Asks Element 84's open catalogue which images show a place. One answer replaces a hundred small
 * files. It is only a shortcut: when it is slow, down or incomplete, the archive itself is read.
 */
import { tileKey, type MgrsTile } from './grid';
import { inside } from './mosaic';
import { expect, FAR, metaFrom, once, sceneById, spanAround, type Helper, type Hint, type SceneFile } from './scenes';

const SEARCH = 'https://earth-search.aws.element84.com/v1/search';
const FIELDS = ['id', 'geometry', 'properties.eo:cloud_cover', 'properties.s2:nodata_pixel_percentage', 'properties.s2:processing_baseline', 'properties.earthsearch:boa_offset_applied', '-links', '-assets', '-bbox'];
/** Reading the archive itself takes about this long, so waiting longer gains nothing. */
const PATIENCE = 2500, MOST = 500;

export interface Images { /** Days with an image that holds the point. */ days: string[]; /** Images of one archive square that hold the point. */ in: (t: MgrsTile) => Hint[] }

/** Images that hold a point, between two days. Null when the catalogue cannot tell. */
export const findImages = (lon: number, lat: number, from: string, to: string): Promise<Images | null> =>
  // Rounded to about a metre, so that asking early and asking again are the same question.
  ((lon, lat) => once(`images:${lon},${lat},${from},${to}`, async () => {
    const d = 0.0005, u = new URL(SEARCH);
    u.search = String(new URLSearchParams({ collections: 'sentinel-2-l2a', bbox: [lon - d, lat - d, lon + d, lat + d].join(), datetime: `${from}T00:00:00Z/${to}T23:59:59Z`, limit: String(MOST), fields: FIELDS.join() }));
    const r = await fetch(u, { signal: AbortSignal.timeout(PATIENCE) });
    if (!r.ok) throw new Error(`The catalogue answered with error ${r.status}.`);
    const images = imagesIn(await r.json(), lon, lat);
    if (!images) throw new Error('The catalogue has no full answer.');
    return images;
  }).catch((e) => { console.info('Reading the archive itself.', String(e)); return null; }))(+lon.toFixed(5), +lat.toFixed(5));

export function imagesIn(answer: { features: (SceneFile & { id: string })[]; numberMatched?: number }, lon: number, lat: number): Images | null {
  const all = answer.features;
  // An empty answer may also be a gap in the catalogue.
  if (!all.length || (answer.numberMatched ?? 0) > all.length) return null;
  const bySquare = new Map<string, Hint[]>(), days = new Set<string>();
  for (const f of all) {
    const m = /^S2[A-Z]_(\d{1,2})([A-Z])([A-Z]{2})_/.exec(f.id);
    if (!m) continue;
    const tile = { zone: Number(m[1]), band: m[2], square: m[3] }, scene = sceneById(tile, f.id);
    if (!scene) continue;
    const meta = metaFrom(scene, f);
    void once(scene.id, async () => meta);
    if (!inside(meta.outline, lon, lat)) continue;
    days.add(scene.date);
    const key = tileKey(tile), had = bySquare.get(key) ?? [];
    bySquare.set(key, [...had, { scene, cloud: f.properties['eo:cloud_cover'] ?? 90, outline: meta.outline }]);
  }
  return { days: [...days].sort(), in: (t) => bySquare.get(tileKey(t)) ?? [] };
}

/** The catalogue lists a year of images in one answer. It is asked about a point near the land, never about a boundary. */
export const helperFor = (lon: number, lat: number, today: string) => async (t: MgrsTile, date: string): Promise<Helper | undefined> => {
  const images = (await findImages(+lon.toFixed(2), +lat.toFixed(2), ...spanAround(date, FAR, today)))?.in(t);
  return images?.length ? { images, hazy: async () => null, expect } : undefined;
};
