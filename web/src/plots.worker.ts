/**
 * Checks plots, away from the page so that it never freezes. It gets boundaries and numbers, but no names.
 * Ending this worker stops all of its downloads and frees its memory.
 */
import { readPhoto, SiteData, type Shot } from './data';
import { yearsBefore } from './lib/change';
import { findImages } from './lib/catalogue';
import { toUtm, type Grid, type MgrsTile } from './lib/grid';
import { hazeOf, paintRgb, stats, stretchFor } from './lib/indices';
import { CLASSES } from './lib/landcover';
import { blockOf, groupsOf, measure, squareOf, verdictOf, type Result, type Shown, type Side } from './lib/plots';
import { keepFiles } from './lib/raster';
import { expect, FAR, imagesFor, resolveTile, spanAround, type Helper, type Look, type Wanted } from './lib/scenes';
import { around, cellsIn, pick, type Bounds, type Cells, type Shape } from './lib/shape';
import { area, sampleOn } from './lib/surface';
import { lossIn, readLoss } from './lib/treeloss';

export interface Asked { id: number; shape: Shape; hectares: number; bounds: Bounds }
/** Both dates. `year` instead of a date means the same time of year as the first image. */
export interface Dates { now: { date: string; exact: boolean }; before: { date: string; exact: boolean } | { year: number } }
export interface Task { plots: Asked[]; dates: Dates; today: string; /** Groups checked at the same time. */ lanes: number }
/** Pictures of a plot before and now, as JPEG, and the ground they show. */
export interface Pictures { grid: Grid; before: Uint8Array<ArrayBuffer>; now: Uint8Array<ArrayBuffer> }
export type Report =
  | { type: 'step'; text: string }
  | { type: 'bytes'; bytes: number }
  | { type: 'done'; id: number; result: Result; pictures: Pictures }
  | { type: 'failed'; ids: number[]; why: string }
  | { type: 'end' };

const send = (r: Report) => (self as unknown as Worker).postMessage(r);
class NoImage extends Error {}

let bytes = 0;
const plainFetch = self.fetch.bind(self);
self.fetch = async (...a: Parameters<typeof fetch>) => {
  const r = await plainFetch(...a);
  bytes += Number(r.headers.get('content-length') ?? 0);
  send({ type: 'bytes', bytes });
  return r;
};

/** All files stay open only as long as their neighbours may need them. */
keepFiles(40);

const shownOf = (l: Look): Shown => ({ date: l.scene.date, id: l.scene.id, platform: l.scene.platform, hazy: l.hazy, sure: l.sure });

/** Loads one date pair over a square, through the same code as the report. */
function load(grid: Grid, now: Look, before: Look): Promise<SiteData> {
  return new Promise((ok, no) => {
    const data: SiteData = new SiteData(() => {
      if (!data || !data.comparing || !data.now || !data.then) return;
      if (data.now.failed.has('nir') || data.then.failed.has('nir')) no(new Error('A band did not load.'));
      else if (data.ready() && data.change()) ok(data);
    });
    data.begin(grid);
    data.comparing = true;
    Promise.all([readPhoto(now.scene, now.hazy, grid), readPhoto(before.scene, before.hazy, grid)]).then(([a, b]) => { data.setPhoto(a); data.setThen(b); }).catch(no);
  });
}

async function picture({ photo: { rgb, mask } }: Shot, grid: Grid, part: Grid): Promise<Uint8Array<ArrayBuffer>> {
  const cells: Cells = { x: (part.x0 - grid.x0) / grid.res, y: (grid.y1 - part.y1) / grid.res, w: part.w, h: part.h, on: new Uint8Array(part.w * part.h).fill(1), count: part.w * part.h };
  const bands = rgb.map((b) => pick(b, grid.w, cells)), c = new OffscreenCanvas(part.w, part.h);
  const px = paintRgb(bands, stretchFor(bands, Uint8Array.from(pick(mask, grid.w, cells))));
  c.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, part.w, part.h), 0, 0);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 })).arrayBuffer());
}

/** A square part of the grid with the plot in its middle and some ground around it. */
function partFor(g: Grid, c: Cells): Grid {
  const n = Math.min(g.w, g.h, Math.max(60, Math.ceil(Math.max(c.w, c.h) * 1.25)));
  const x = Math.round(Math.min(g.w - n, Math.max(0, c.x + c.w / 2 - n / 2))), y = Math.round(Math.min(g.h - n, Math.max(0, c.y + c.h / 2 - n / 2)));
  return { ...g, x0: g.x0 + x * g.res, y1: g.y1 - y * g.res, w: n, h: n };
}

/** The catalogue lists half a year of images in one answer. It is asked about a point near the plots, never about a boundary. */
const helperFor = (lon: number, lat: number, today: string) => async (t: MgrsTile, date: string): Promise<Helper | undefined> => {
  const images = (await findImages(+lon.toFixed(2), +lat.toFixed(2), ...spanAround(date, FAR, today)))?.in(t);
  return images?.length ? { images, hazy: async () => null, expect } : undefined;
};

async function checkGroup(plots: Asked[], { dates: { now, before }, today }: Task, had = ''): Promise<{ id: number; result: Result; pictures: Pictures }[]> {
  const box = around(plots.map((p) => p.bounds)), aoi = squareOf(box);
  send({ type: 'step', text: now.exact ? 'Finding the images…' : 'Finding clear images…' });
  const first = await resolveTile(aoi);
  if (!first) throw new NoImage('No satellite images here. Sentinel-2 covers land and coasts, not open ocean.');
  const wanted: Wanted[] = [now, 'year' in before
    ? { exact: false, date: (l) => yearsBefore(l.scene.date, Number(l.scene.date.slice(0, 4)) - before.year) }
    : before];
  const best = await imagesFor(aoi, first, 10, wanted, today, undefined, helperFor(aoi.lon, aoi.lat, today));
  if (!best) throw new NoImage(now.exact || ('exact' in before && before.exact) ? 'No single image covers this plot on that day. Choose another date, or let the site find the clearest one.' : 'No image was found near these dates. Choose another date.');
  const { at: { grid }, looks } = best, key = looks.map((l) => l.scene.id).join();
  // A second try that ends at the same images brings nothing new.
  if (key === had) return [];
  send({ type: 'step', text: 'Reading the images…' });
  const [data, loss] = await Promise.all([
    load(grid, looks[0], looks[1]),
    readLoss(box).catch(() => readLoss(box)).catch((e) => { console.warn('Tree loss did not load.', e); return null; }),
  ]);
  const side = (s: Shot): Side => ({ ndvi: data.index('ndvi', s)!, water: data.water(s)!, classes: s.photo.classes });
  const [a, b, change] = [side(data.then!), side(data.now!), data.change()!];
  // Too little haze to call an image hazy still makes plants look less green than on a clearer day.
  const veil = (s: Shot) => hazeOf(s.photo.rgb[2], s.photo.rgb[0], s.nir!, s.photo.mask), veils = [veil(data.then!), veil(data.now!)];
  const slope = data.terrain && sampleOn(grid, data.terrain.grid, data.terrain.slope).map((v, i) => (b.water[i] === 1 ? NaN : v));
  const years = data.failed.has('cover') ? null : [data.years[0], data.years[data.years.length - 1]] as [number, number];
  const out = [];
  for (const p of plots) {
    const cells = cellsIn(p.shape, ([lon, lat]) => { const [x, y] = toUtm(grid.zone, grid.south, lon, lat); return [(x - grid.x0) / grid.res, (grid.y1 - y) / grid.res]; }, grid.w, grid.h);
    const steep = slope && pick(slope, grid.w, cells), mean = steep && stats(steep)?.mean;
    const [from, to] = years ? years.map((y) => pick(data.cover.get(y)!, grid.w, cells)) : [];
    const ha = (v: Float32Array, id: number) => (v.reduce((n, x) => n + (x === id ? 1 : 0), 0) * grid.res ** 2) / 10_000;
    const result: Result = {
      now: shownOf(looks[0]), before: shownOf(looks[1]),
      ...measure(cells, grid.w, grid.res, a, b, change),
      hazier: veils[0] && veils[1] ? veils[1] - veils[0] : 0,
      cover: years && { years, rows: CLASSES.map((c) => ({ id: c.id, first: ha(from, c.id), last: ha(to, c.id) })).filter((r) => r.first || r.last) },
      slope: steep && mean !== undefined ? { mean, steep: area(steep, grid.res, (v) => v > 15).ha } : null,
      loss: loss && lossIn(p.shape, loss),
    };
    const part = partFor(grid, cells);
    out.push({ id: p.id, result, pictures: { grid: part, before: await picture(data.then!, grid, part), now: await picture(data.now!, grid, part) } });
  }
  return out;
}

/** Plots that stay unclear get a second search of their own, since a cloud may only hide them. At most this many squares. */
const SECOND_TRIES = 3;

async function work(group: Asked[], task: Task) {
  let done: Awaited<ReturnType<typeof checkGroup>>;
  try {
    done = await checkGroup(group, task).catch(async (e) => {
      if (e instanceof NoImage) throw e;
      await new Promise((ok) => setTimeout(ok, 1500));
      return checkGroup(group, task);
    });
  } catch (e) {
    console.warn(e);
    send({ type: 'failed', ids: group.map((p) => p.id), why: e instanceof NoImage ? e.message : 'The satellite archive did not answer. Check your connection and try again.' });
    return;
  }
  const byId = new Map(group.map((p) => [p.id, p])), clear = (d: { id: number; result: Result }) => verdictOf(d.result, byId.get(d.id)!.hectares).kind !== 'unclear';
  const again = done.filter((d) => !clear(d) && d.result.pixels);
  for (const d of done) if (!again.includes(d)) send({ type: 'done', ...d });
  const exact = task.dates.now.exact && 'exact' in task.dates.before && task.dates.before.exact;
  const small = exact ? [] : groupsOf(again.map((d) => byId.get(d.id)!)).filter((g) => g.length < group.length).slice(0, SECOND_TRIES);
  for (const g of small) {
    const better = await checkGroup(g, task, `${done[0].result.now.id},${done[0].result.before.id}`).catch(() => []);
    for (const b of better) { const i = again.findIndex((d) => d.id === b.id); if (clear(b) || b.result.hidden < again[i].result.hidden) again[i] = b; }
  }
  for (const d of again) send({ type: 'done', ...d });
}

self.onmessage = async ({ data: task }: MessageEvent<Task>) => {
  const blocks = new Map(await Promise.all(task.plots.map(async (p) => {
    const tile = await resolveTile(squareOf(p.bounds)).catch(() => null);
    return [p, tile ? blockOf(tile, p.bounds) : ''] as const;
  })));
  const groups = groupsOf(task.plots, (p) => blocks.get(p)!);
  await Promise.all(Array.from({ length: task.lanes }, async () => { for (let g = groups.shift(); g; g = groups.shift()) await work(g, task); }));
  send({ type: 'end' });
};
