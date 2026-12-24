/**
 * Prepares the lists that `src/lib/daily.ts` reads. Asks the open catalogue for the images of the last year,
 * and reads the start and the coarsest class map of each one that is not mostly cloud.
 *
 *   node prepare.js <folder> <west,south,east,north> [folder with the lists of last time]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { getDecoder } from 'geotiff';
import { fromColour, openCog, readWindow } from '../src/lib/blocks';
import { CELLS, packLayout, STEPS, type Index, type List, type Row } from '../src/lib/daily';
import { boxAround, squaresFor } from '../src/lib/mosaic';
import { isHidden, isoDay, metaFrom, sceneById, WATER, type SceneFile } from '../src/lib/scenes';

const [, , out, area, old = ''] = process.argv, DAY = 86_400_000;
/** Images come into the archive up to a few days late. */
const LATE = 5, KEEP = 365, MOSTLY = 60, AT_ONCE = 32;
const now = Date.now(), from = isoDay(now - KEEP * DAY), today = isoDay(now), to = isoDay(now - LATE * DAY);

async function again<T>(work: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) try { return await work(); } catch (e) { if (i === 4) throw e; await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i)); }
}
async function pool<T>(all: T[], n: number, work: (t: T) => Promise<void>) {
  const left = [...all];
  await Promise.all(Array.from({ length: n }, async () => { while (left.length) await work(left.shift()!); }));
}

type Item = SceneFile & { id: string };
const fields = { include: ['id', 'geometry', 'properties.eo:cloud_cover', 'properties.s2:nodata_pixel_percentage', 'properties.s2:processing_baseline', 'properties.earthsearch:boa_offset_applied'], exclude: ['links', 'assets', 'bbox'] };
async function imagesOf(a: string, b: string): Promise<Item[]> {
  const found: Item[] = [];
  let body: object | undefined = { collections: ['sentinel-2-l2a'], bbox: area.split(',').map(Number), datetime: `${a}T00:00:00Z/${b}T23:59:59Z`, limit: 500, fields };
  while (body) {
    const r = await again(async () => {
      const r = await fetch('https://earth-search.aws.element84.com/v1/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`The catalogue answered with error ${r.status}.`);
      return await r.json() as { features: Item[]; links?: { rel: string; body?: object }[] };
    });
    found.push(...r.features);
    body = r.features.length ? r.links?.find((l) => l.rel === 'next')?.body : undefined;
  }
  return found;
}

const spans: [string, string][] = [];
for (let t = Date.parse(from); t <= Date.parse(today); t += 10 * DAY) spans.push([isoDay(t), isoDay(Math.min(t + 9 * DAY, Date.parse(today)))]);
const items = new Map<string, Item>();
await pool(spans, 4, async ([a, b]) => { for (const i of await imagesOf(a, b)) items.set(i.id, i); });
console.log(`${items.size} images from ${from} to ${today}`);

const known = new Map<string, Row>(), corner = new Map<string, [number, number]>(), rows = new Map<string, Row[]>();
const squareOf = (id: string) => id.split('_')[1].replace(/^0/, '');
const names = [...new Set([...items.keys()].map(squareOf))].sort();
if (old) await pool(names, 16, async (n) => {
  const l = await readFile(`${old}/${n}.json`, 'utf8').then((t) => JSON.parse(t) as List, () => null);
  if (l) { corner.set(n, [l.x0, l.y1]); for (const r of l.rows) known.set(r.id, r); }
});

/** Blue light from the darkest plants of each cell, from the tiny preview: 343 by 343 dots of 320 m, as the class map. */
async function hazeOf(url: string, scl: ArrayLike<number>, w: number): Promise<string | undefined> {
  const r = await again(async () => { const r = await fetch(`${url}preview.jpg`); if (!r.ok && r.status !== 404 && r.status !== 403) throw new Error(String(r.status)); return r; });
  if (!r.ok) return undefined;
  const n = 343, d = await getDecoder(7, {} as never), px = new Uint8Array(await d.decodeBlock(await r.arrayBuffer()) as ArrayBuffer);
  if (px.length !== n * n * 3) return undefined;
  // JPEG keeps brightness and two colour differences.
  const blue = (i: number) => Math.max(1, Math.min(255, Math.round(px[i] + 1.772 * (px[i + 1] - 128))));
  let out = '';
  for (let r = 0; r < CELLS; r++) for (let c = 0; c < CELLS; c++) {
    const plants: number[] = [], land: number[] = [];
    let seen = 0;
    for (let y = r * 8; y < Math.min(n, r * 8 + 8); y++) for (let x = c * 8; x < Math.min(n, c * 8 + 8); x++) { const k = scl[y * w + x]; if (!isHidden(k)) { seen++; if (k !== WATER) land.push(blue((y * n + x) * 3)); if (k === 4) plants.push(land.at(-1)!); } }
    // Thick smoke hides the plants from the class map, so then all land counts.
    const v = plants.length < 6 || plants.length < seen * 0.1 ? land : plants;
    out += v.length < 6 ? '-' : Math.min(35, Math.round(fromColour(v.sort((a, b) => a - b)[Math.floor(v.length * 0.1)]) / 40)).toString(36);
  }
  return out;
}

let read = 0, failed = 0;
await pool([...items.values()], AT_ONCE, async (item) => {
  const n = squareOf(item.id), m = /^(\d+)([A-Z])([A-Z]{2})$/.exec(n);
  const scene = m && sceneById({ zone: Number(m[1]), band: m[2], square: m[3] }, item.id);
  if (!scene) return;
  const meta = metaFrom(scene, item), cloud = item.properties['eo:cloud_cover'] ?? 90;
  let row: Row = { id: item.id, cloud: Math.round(cloud), base: meta.baseline, off: meta.offsetApplied, covers: +meta.covers.toFixed(4), ring: (meta.outline ?? []).map((r) => r.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)])) };
  const had = known.get(item.id);
  if (had?.haze) row = { ...row, clear: had.clear, haze: had.haze, TCI: had.TCI, SCL: had.SCL };
  else if (cloud < MOSTLY) try {
    const [tci, scl] = await again(() => Promise.all([openCog(`${scene.url}TCI.tif`), openCog(`${scene.url}SCL.tif`)]));
    const i = scl.levels.length - 1, { w, h } = scl.levels[i], { data } = await again(() => readWindow(scl, i, 0, 0, w, h, new AbortController().signal));
    let clear = '';
    for (let r = 0; r < CELLS; r++) for (let c = 0; c < CELLS; c++) {
      let seen = 0, all = 0;
      for (let y = r * 8; y < Math.min(h, r * 8 + 8); y++) for (let x = c * 8; x < Math.min(w, c * 8 + 8); x++) { all++; if (!isHidden(data[y * w + x])) seen++; }
      clear += Math.round((seen / all) * STEPS).toString(36);
    }
    row = { ...row, clear, haze: await hazeOf(scene.url, data, w), TCI: await packLayout(tci, 'TCI'), SCL: await packLayout(scl, 'SCL') };
    corner.set(n, [Math.round(tci.x0), Math.round(tci.y1)]);
    read++;
  } catch (e) { failed++; if (failed < 5) console.warn(item.id, String(e)); }
  rows.set(n, [...(rows.get(n) ?? []), row]);
});

await mkdir(out, { recursive: true });
const done: string[] = [];
for (const [n, list] of rows) {
  const c = corner.get(n);
  // A square without one usable image has nothing to gain.
  if (!c) continue;
  await writeFile(`${out}/${n}.json`, JSON.stringify({ from, to, x0: c[0], y1: c[1], rows: list.sort((a, b) => (a.id.split('_')[2] + a.id < b.id.split('_')[2] + b.id ? -1 : 1)) } satisfies List));
  done.push(n);
}
// Squares in the area that never have an image, such as doubles at the edge of a zone and open sea.
const [west, south, east, north] = area.split(',').map(Number), none = new Set<string>();
for (let y = south; y <= north; y += 0.1) for (let x = west; x <= east; x += 0.1) for (const t of squaresFor(boxAround(x, y, 100))) { const n = `${t.zone}${t.band}${t.square}`; if (!rows.has(n)) none.add(n); }
await writeFile(`${out}/index.json`, JSON.stringify({ lists: done.sort(), none: [...none].sort() } satisfies Index));
console.log(`${done.length} squares, ${read} images read, ${failed} failed, ${Math.round((Date.now() - now) / 1000)} s`);
process.exit(failed > items.size * 0.05 ? 1 : 0);
