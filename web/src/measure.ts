/** The numbers of one plot from loaded data. The check of many plots and the report use the same code, so they cannot disagree. */
import type { Shot, SiteData } from './data';
import { hazeOf, stats } from './lib/indices';
import { CLASSES } from './lib/landcover';
import { toUtm, type Grid } from './lib/grid';
import { measure, type Result, type Shown, type Side } from './lib/plots';
import { isHidden, type Look } from './lib/scenes';
import { cellsIn, pick, type Cells, type Shape } from './lib/shape';
import { area, sampleOn } from './lib/surface';
import type { Single } from './lib/answer';

export const cellsOf = (shape: Shape, grid: Grid): Cells => cellsIn(shape, ([lon, lat]) => { const [x, y] = toUtm(grid.zone, grid.south, lon, lat); return [(x - grid.x0) / grid.res, (grid.y1 - y) / grid.res]; }, grid.w, grid.h);
export const shownOf = (l: Look): Shown => ({ date: l.scene.date, id: l.scene.id, platform: l.scene.platform, hazy: l.hazy, sure: l.sure });

/** Both dates over the whole square, earlier first. Null until all is loaded. */
export function sidesOf(data: SiteData) {
  const pair = data.pair(), change = data.change();
  if (!pair || !change || !data.ready()) return null;
  const side = (s: Shot): Side => ({ ndvi: data.index('ndvi', s)!, water: data.water(s)!, classes: s.photo.classes });
  // Too little haze to call an image hazy still makes plants look less green than on a clearer day.
  const [a, b] = pair.map((s) => hazeOf(s.photo.rgb[2], s.photo.rgb[0], s.nir!, s.photo.mask));
  return { before: side(pair[0]), now: side(pair[1]), change, hazier: a && b ? b - a : 0 };
}

/** One plot. `looks` are its two images, earlier first. */
export function resultOf(data: SiteData, grid: Grid, cells: Cells, sides: NonNullable<ReturnType<typeof sidesOf>>, looks: [Look, Look], loss: number[] | null): Result {
  const slope = data.terrain && sampleOn(grid, data.terrain.grid, data.terrain.slope).map((v, i) => (sides.now.water[i] === 1 ? NaN : v));
  const years = data.failed.has('cover') || !data.years.length ? null : [data.years[0], data.years[data.years.length - 1]] as [number, number];
  const steep = slope && pick(slope, grid.w, cells), mean = steep && stats(steep)?.mean, covers = years?.map((y) => data.cover.get(y)), known = covers?.every((c) => !!c) ? covers.map((c) => pick(c!, grid.w, cells)) : null;
  const ha = (v: Float32Array, id: number) => (v.reduce((n, x) => n + (x === id ? 1 : 0), 0) * grid.res ** 2) / 10_000;
  return {
    before: shownOf(looks[0]), now: shownOf(looks[1]),
    ...measure(cells, grid.w, grid.res, sides.before, sides.now, sides.change),
    hazier: sides.hazier,
    cover: known && { years: years!, rows: CLASSES.map((c) => ({ id: c.id, first: ha(known[0], c.id), last: ha(known[1], c.id) })).filter((r) => r.first || r.last) },
    slope: steep && mean !== undefined ? { mean, steep: area(steep, grid.res, (v) => v > 15).ha } : null,
    loss,
  };
}

/** What is there on one date. Null until all is loaded. */
export function singleOf(data: SiteData, grid: Grid, shape: Shape, look: Look): Single | null {
  const s = data.now, ndvi = s && data.index('ndvi', s);
  if (!ndvi || !data.ready()) return null;
  const cells = cellsOf(shape, grid), classes = pick(s.photo.classes, grid.w, cells), values = pick(ndvi, grid.w, cells), year = data.years.at(-1), map = year === undefined ? undefined : data.cover.get(year);
  const seen = classes.filter((c) => !isHidden(c)).length, counts = new Map<number, number>();
  if (map) for (const c of pick(map, grid.w, cells)) if (CLASSES.some((k) => k.id === c)) counts.set(c, (counts.get(c) ?? 0) + 1);
  const main = [...counts].sort((a, b) => b[1] - a[1])[0];
  return { date: look.scene.date, hazy: look.hazy, sure: look.sure, pixels: cells.count, seen: cells.count ? seen / cells.count : 0, green: area(values, grid.res, (v) => v > 0.4).share, cover: main ? { id: main[0], year: year! } : null };
}
