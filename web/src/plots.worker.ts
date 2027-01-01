/**
 * Checks plots, away from the page so that it never freezes. It gets boundaries and numbers, but no names.
 * Ending this worker stops all of its downloads and frees its memory.
 */
import { readPhoto, SiteData, type Shot } from './data';
import { helperFor } from './lib/catalogue';
import { viewOf } from './lib/crop';
import type { Grid } from './lib/grid';
import { paintRgb, stretchFor } from './lib/indices';
import { blockOf, groupsOf, squareOf, verdictOf, type Result } from './lib/plots';
import { countBytes } from './lib/meter';
import { keepFiles } from './lib/raster';
import { imagesFor, resolveTile, type Look, type Wanted } from './lib/scenes';
import { around, pick, type Bounds, type Cells, type Shape } from './lib/shape';
import { lossIn, readLoss } from './lib/treeloss';
import { cellsOf, resultOf, sidesOf } from './measure';
import type { Key } from './lib/text';

export interface Asked { id: number; shape: Shape; hectares: number; bounds: Bounds }
/** Both dates. `near` is the number of days searched first on both sides, before the search goes wider. */
export interface Dates { now: Wanted; before: Wanted }
export interface Task { plots: Asked[]; dates: Dates; today: string; /** Groups checked at the same time. */ lanes: number }
/** Pictures of a plot before and now, as PNG or JPEG, and the ground they show. */
export interface Pictures { grid: Grid; before: Uint8Array<ArrayBuffer>; now: Uint8Array<ArrayBuffer> }
export type Report =
  | { type: 'step'; text: Key }
  | { type: 'bytes'; bytes: number }
  | { type: 'done'; id: number; result: Result; pictures: Pictures }
  | { type: 'failed'; ids: number[]; why: Key }
  | { type: 'end' };

const send = (r: Report) => (self as unknown as Worker).postMessage(r);
class NoImage extends Error { constructor(readonly why: Key) { super(why); } }

countBytes((bytes) => send({ type: 'bytes', bytes }));

/** All files stay open only as long as their neighbours may need them. */
keepFiles(40);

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

/** A few pixels are kept exactly as they are. Larger pictures are packed as JPEG. */
const EXACT = 150;

async function picture({ photo: { rgb, tone: sight } }: Shot, grid: Grid, part: Grid, tone: Grid): Promise<Uint8Array<ArrayBuffer>> {
  const of = (g: Grid): Cells => ({ x: (g.x0 - grid.x0) / grid.res, y: (grid.y1 - g.y1) / grid.res, w: g.w, h: g.h, on: new Uint8Array(g.w * g.h).fill(1), count: g.w * g.h });
  const cut = (g: Grid) => rgb.map((b) => pick(b, grid.w, of(g))), c = new OffscreenCanvas(part.w, part.h);
  const px = paintRgb(cut(part), stretchFor(cut(tone), Uint8Array.from(pick(sight, grid.w, of(tone)))));
  c.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, part.w, part.h), 0, 0);
  return new Uint8Array(await (await c.convertToBlob(part.w > EXACT ? { type: 'image/jpeg', quality: 0.88 } : { type: 'image/png' })).arrayBuffer());
}

/** The ground that sets the brightness: the plot and what lies around it, at least 600 m, so that a few pixels do not. */
function toneFor(g: Grid, c: Cells): Grid {
  const n = Math.min(g.w, g.h, Math.max(60, Math.ceil(Math.max(c.w, c.h) * 1.25)));
  const x = Math.round(Math.min(g.w - n, Math.max(0, c.x + c.w / 2 - n / 2))), y = Math.round(Math.min(g.h - n, Math.max(0, c.y + c.h / 2 - n / 2)));
  return { ...g, x0: g.x0 + x * g.res, y1: g.y1 - y * g.res, w: n, h: n };
}

async function checkGroup(plots: Asked[], { dates: { now, before }, today }: Task, had = '', alone = false): Promise<{ id: number; result: Result; pictures: Pictures }[]> {
  const box = around(plots.map((p) => p.bounds)), aoi = squareOf(box);
  send({ type: 'step', text: now.exact ? 'findingImages' : 'findingClearImages' });
  const first = await resolveTile(aoi);
  if (!first) throw new NoImage('noSatellite');
  const best = await imagesFor(aoi, first, 10, [now, before], today, undefined, helperFor(aoi.lon, aoi.lat, today), alone ? box : undefined);
  if (!best) throw new NoImage(now.exact || before.exact ? 'noSinglePlot' : 'noImageNear');
  const { at: { grid }, looks } = best, key = looks.map((l) => l.scene.id).join();
  // A second try that ends at the same images brings nothing new.
  if (key === had) return [];
  send({ type: 'step', text: 'readingImages_' });
  const [data, loss] = await Promise.all([
    load(grid, looks[0], looks[1]),
    readLoss(box).catch(() => readLoss(box)).catch((e) => { console.warn('Tree loss did not load.', e); return null; }),
  ]);
  const sides = sidesOf(data)!;
  const out = [];
  for (const p of plots) {
    const cells = cellsOf(p.shape, grid), result = resultOf(data, grid, cells, sides, [looks[1], looks[0]], loss && lossIn(p.shape, loss));
    const part = viewOf(grid, p.shape), tone = toneFor(grid, cells);
    out.push({ id: p.id, result, pictures: { grid: part, before: await picture(data.then!, grid, part, tone), now: await picture(data.now!, grid, part, tone) } });
  }
  return out;
}

/** Plots that stay unclear get a second search, for images in which the plots themselves are clear, since a cloud may only hide them. At most this many squares. */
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
    send({ type: 'failed', ids: group.map((p) => p.id), why: e instanceof NoImage ? e.why : 'archiveSilent2' });
    return;
  }
  const byId = new Map(group.map((p) => [p.id, p])), clear = (d: { id: number; result: Result }) => verdictOf(d.result, byId.get(d.id)!.hectares).kind !== 'unclear';
  const again = done.filter((d) => !clear(d) && d.result.pixels);
  for (const d of done) if (!again.includes(d)) send({ type: 'done', ...d });
  const exact = task.dates.now.exact && task.dates.before.exact;
  const small = exact ? [] : groupsOf(again.map((d) => byId.get(d.id)!)).slice(0, SECOND_TRIES);
  for (const g of small) {
    const better = await checkGroup(g, task, `${done[0].result.now.id},${done[0].result.before.id}`, true).catch(() => []);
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
