/** Vegetation over time: the clearest scene of each period, averaged over the square. */
import { withRes, type Grid, type MgrsTile } from './grid';
import { isHazy, masked, normDiff, stats } from './indices';
import { isoDay, isGood, listScenes, lookAt, metas, isHiddenOrSnow, maskFrom, readBand, readClasses, type Look } from './scenes';

export interface TrendPoint { date: string; mean: number; p10: number; p90: number; clear: number }

const MIN_CLEAR = 0.6;

/** Splits the months up to `end` into periods, oldest first, as [from, to] days. */
export function periods(end: string, months: number, step: number): [string, string][] {
  const e = new Date(end), y = e.getUTCFullYear(), m = e.getUTCMonth() + 1, out: [string, string][] = [];
  for (let k = months; k > 0; k -= step) {
    out.push([isoDay(Date.UTC(y, m - k, 1)), isoDay(Date.UTC(y, m - k + step, 0))]);
  }
  return out;
}

async function pointFor(tile: MgrsTile, grid: Grid, [from, to]: [string, string]): Promise<TrendPoint | null> {
  const list = (await metas(await listScenes(tile, from, to))).filter((s) => s.cloud < 90).sort((a, b) => a.cloud - b.cloud);
  let best: Look | null = null;
  for (const s of list.slice(0, 4)) {
    const l = await lookAt(s, grid, isHiddenOrSnow).catch(() => null);
    if (l && l.clear >= MIN_CLEAR && (!best || l.score > best.score)) best = l;
    if (l && isGood(l)) break;
  }
  if (!best) return null;
  const pick = best.scene;
  const g = withRes(grid, 40);
  const [blue, red, nir, classes] = await Promise.all([readBand(pick, 'B02', g), readBand(pick, 'B04', g), readBand(pick, 'B08', g), readClasses(pick, g)]);
  const mask = maskFrom(classes, isHiddenOrSnow);
  if (isHazy(blue, red, nir, mask)) return null;
  const s = stats(masked(normDiff(nir, red), mask));
  return s && { date: pick.date, mean: s.mean, p10: s.p10, p90: s.p90, clear: best.clear };
}

export async function vegetationTrend(
  tile: MgrsTile, grid: Grid, spans: [string, string][],
  onProgress: (done: number, points: TrendPoint[]) => void, cancelled: () => boolean,
): Promise<TrendPoint[]> {
  const out: (TrendPoint | null)[] = new Array(spans.length).fill(null);
  // Newest first, so the chart fills from the side people look at.
  const queue = spans.map((_, i) => i).reverse();
  let done = 0, failed = 0;
  const found = () => out.filter((p): p is TrendPoint => !!p);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = queue.shift(); i !== undefined && !cancelled(); i = queue.shift()) {
      try { out[i] = await pointFor(tile, grid, spans[i]); } catch { failed++; }
      onProgress(++done, found());
    }
  }));
  if (failed === spans.length) throw new Error('The satellite archive could not be reached.');
  return found();
}
