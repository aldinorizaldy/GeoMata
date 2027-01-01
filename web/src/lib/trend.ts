/** Vegetation over time: the clearest image of each period, averaged over the land in the site. */
import { withRes, type Grid, type MgrsTile } from './grid';
import { isHazy, normDiff, stats } from './indices';
import { maskOn, type Shape } from './shape';
import { hints, isHiddenOrSnow, isoDay, listScenes, maskFrom, pixelShift, readBand, readClasses, sceneMeta, shareOf, WATER, withCloud, withSnow, type Scene } from './scenes';

export interface TrendPoint { /** Which period it stands for, counted from the oldest. */ period: number; date: string; mean: number; p10: number; p90: number }

/** Below this share of snow-free ground in sight, an average would describe a different place. */
const MIN_CLEAR = 0.6;
const ENOUGH = 0.9;
/** Images checked per period before settling for the best so far, a few at a time. */
const TRIES = 15, AT_ONCE = 5;
/** An average needs few pixels, and coarse ones are a small part of the download. */
const coarse = (g: Grid) => { const m = g.w * g.res; return m >= 5000 ? 160 : m >= 2000 ? 80 : 40; };
/** At least this many pixels inside a boundary, where the images allow it. */
const LEAST_PIXELS = 100;
/** The coarsest pixels that still fill a boundary. */
export function trendGrid(site: Grid, shape?: Shape | null): { grid: Grid; on: Uint8Array | null } {
  const steps = [160, 80, 40, 20, 10].filter((r) => r <= coarse(site));
  for (const r of steps) {
    const grid = withRes(site, r), on = maskOn(shape, grid);
    if (!on || r === 10 || on.reduce((n, v) => n + v, 0) >= LEAST_PIXELS) return { grid, on };
  }
  throw new Error('No pixels');
}
const shareIn = (mask: Uint8Array, on: Uint8Array | null) => shareOf(on ? mask.filter((_, i) => on[i]) : mask);

/** Splits the months up to and including that of `end` into periods, oldest first, as [from, to] days. */
export function periods(end: string, months: number, step: number): [string, string][] {
  const [y, m] = end.split('-').map(Number), out: [string, string][] = [];
  for (let k = months; k > 0; k -= step) out.push([isoDay(Date.UTC(y, m - k, 1)), isoDay(Date.UTC(y, m - k + step, 0))]);
  return out;
}

/** Splits points where a period between them was skipped. */
export function runs(points: TrendPoint[]): TrendPoint[][] {
  const out: TrendPoint[][] = [];
  for (const p of points) {
    const last = out.at(-1);
    if (last && p.period === last.at(-1)!.period + 1) last.push(p); else out.push([p]);
  }
  return out;
}

interface Measured { clear: number; date: string; mean: number; p10: number; p90: number }

/** NDVI of one image over land. Null when cloud, snow, haze or unsure brightness make it unfair to compare. */
async function measure(scene: Scene, grid: Grid, raw: Uint16Array, on: Uint8Array | null): Promise<Measured | null> {
  const m = await sceneMeta(scene);
  if (!m) return null;
  const [blue, red, nir, shift] = await Promise.all([readBand(m, 'B02', grid), readBand(m, 'B04', grid), readBand(m, 'B08', grid), pixelShift(m)]);
  const classes = await withCloud(m, grid, withSnow(raw, blue, red, nir), blue, red), mask = maskFrom(classes, isHiddenOrSnow), clear = shareIn(mask, on);
  if (shift === null || clear < MIN_CLEAR || isHazy(blue, red, nir, mask)) return null;
  const s = stats(normDiff(nir, red).map((v, i) => (mask[i] && classes[i] !== WATER && (!on || on[i]) ? v : NaN)));
  return s && { clear, date: m.date, mean: s.mean, p10: s.p10, p90: s.p90 };
}

async function pointFor(tile: MgrsTile, grid: Grid, [from, to]: [string, string], period: number, cancelled: () => boolean, on: Uint8Array | null): Promise<TrendPoint | null> {
  const list = (await hints(await listScenes(tile, from, to))).filter((h) => h.cloud < 95).sort((a, b) => a.cloud - b.cloud).slice(0, TRIES);
  let best: Measured | null = null, read = 0;
  for (let i = 0; i < list.length && !(best && best.clear >= ENOUGH); i += AT_ONCE) {
    // The class map is small, so check a few and read the bands only of the clearest.
    const seen = await Promise.all(list.slice(i, i + AT_ONCE).map(async ({ scene }) => {
      const raw = await readClasses(scene, grid).catch(() => null);
      if (raw) read++;
      return raw && { scene, raw, clear: shareIn(maskFrom(raw, isHiddenOrSnow), on) };
    }));
    for (const c of seen.filter((v) => !!v).sort((a, b) => b.clear - a.clear)) {
      if (cancelled()) return null;
      if (c.clear < MIN_CLEAR || (best && c.clear <= best.clear)) break;
      const p = await measure(c.scene, grid, c.raw, on).catch(() => null);
      if (p && (!best || p.clear > best.clear)) best = p;
      if (best && best.clear >= ENOUGH) break;
    }
  }
  if (list.length && !read) throw new Error('No image could be read');
  return best && { period, date: best.date, mean: best.mean, p10: best.p10, p90: best.p90 };
}

/** Reads every period, newest first, reporting as it goes. */
export async function vegetationTrend(
  tile: MgrsTile, site: Grid, spans: [string, string][],
  onProgress: (done: number, points: TrendPoint[]) => void, cancelled: () => boolean, shape?: Shape | null,
): Promise<{ points: TrendPoint[]; failed: number }> {
  const { grid, on } = trendGrid(site, shape), out: (TrendPoint | null)[] = spans.map(() => null);
  const queue = spans.map((_, i) => i).reverse();
  let done = 0, failed = 0;
  const found = () => out.filter((p): p is TrendPoint => !!p);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = queue.shift(); i !== undefined && !cancelled(); i = queue.shift()) {
      try { out[i] = await pointFor(tile, grid, spans[i], i, cancelled, on); } catch { failed++; }
      onProgress(++done, found());
    }
  }));
  if (failed === spans.length) throw new Error('The archive could not be reached');
  return { points: found(), failed };
}
