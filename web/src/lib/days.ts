/** All dates of one place, from one square of the archive, so that every date has the same pixels. */
import { findImages } from './catalogue';
import { candidateTiles, corners, makeGrid, tileKey, withRes, type Aoi, type Grid, type MgrsTile } from './grid';
import { inside } from './mosaic';
import { hints, isGood, listScenes, lookAt, lookRes, readBand, readClasses, resolveTile, sceneMeta, shares, type Hint, type Scene } from './scenes';
import { USABLE, visibleShare } from './series';

/** The best file of one day over a place. */
export interface DayImage { scene: Scene; /** Shares of the place in sight, and with any data. */ clear: number; held: number }

/**
 * The square that shows the whole place on most days of a period, and its images. The catalogue is asked about
 * a point near the place. When it does not answer, the archive itself is read.
 */
export async function squareFor(aoi: Aoi, from: string, to: string, res: number): Promise<{ tile: MgrsTile; grid: Grid; list: Scene[] } | null> {
  const first = await resolveTile(aoi);
  if (!first) return null;
  const images = await findImages(+aoi.lon.toFixed(2), +aoi.lat.toFixed(2), from, to);
  if (!images) return { tile: first, grid: makeGrid(aoi, first, res), list: (await hints(await listScenes(first, from, to))).map((h) => h.scene) };
  let best: { tile: MgrsTile; grid: Grid; hints: Hint[]; days: number } | null = null;
  for (const tile of [first, ...candidateTiles(aoi).filter((t) => tileKey(t) !== tileKey(first))]) {
    const grid = makeGrid(aoi, tile, res), all = images.in(tile), whole = all.filter((h) => corners(grid).every(([lon, lat]) => inside(h.outline, lon, lat)));
    const days = new Set(whole.map((h) => h.scene.date)).size;
    if (!best || days > best.days * 1.1) best = { tile, grid, hints: all, days };
  }
  return best && { tile: best.tile, grid: best.grid, list: best.hints.map((h) => h.scene) };
}

/** One image per day, the one that holds most of the place, then the clearest. Days without any data there are left out. */
export async function eachDay(list: Scene[], grid: Grid, found: (d: DayImage) => void | Promise<void>, lanes = 8): Promise<{ days: DayImage[]; failed: number }> {
  const byDay = new Map<string, Scene[]>();
  for (const s of list) byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]);
  // The newest first, as people look for those.
  const queue = [...byDay.values()].sort((a, b) => b[0].date.localeCompare(a[0].date)), days: DayImage[] = [];
  let failed = 0;
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (let some = queue.shift(); some; some = queue.shift()) {
      const seen = (await Promise.all(some.map(async (scene) => ({ scene, ...await shares(scene, grid).catch(() => shares(scene, grid)).catch(() => ({ clear: 0, held: -1 })) }))));
      const best = seen.sort((a, b) => Math.round((b.held - a.held) * 20) || b.clear - a.clear || b.scene.seq - a.scene.seq)[0];
      if (best.held < 0) { failed++; continue; }
      if (best.held < 0.01) continue;
      days.push(best);
      await found(best);
    }
  }));
  return { days: days.sort((a, b) => a.scene.date.localeCompare(b.scene.date)), failed };
}

/** ESA's cloud map can take thick smoke for bare ground, and then no plants are left to judge the haze by. So brightness has a say too. */
async function inSight(scene: Scene, grid: Grid): Promise<boolean> {
  const m = await sceneMeta(scene), g = withRes(grid, lookRes(grid));
  if (!m) return false;
  const [blue, red, classes] = await Promise.all([readBand(m, 'B02', g), readBand(m, 'B04', g), readClasses(m, g)]);
  return visibleShare(blue, red, classes) >= USABLE;
}

/** The clearest usable image of a month, by the rules for clear, haze and brightness of the report. Null when there is none. */
export async function clearestOf(days: DayImage[], grid: Grid): Promise<DayImage | null> {
  for (const d of [...days].filter((x) => x.clear >= USABLE).sort((a, b) => b.clear - a.clear).slice(0, 5)) {
    const look = await lookAt(d.scene, grid).catch(() => null);
    if (look && isGood(look, USABLE) && await inSight(d.scene, grid).catch(() => false)) return d;
  }
  return null;
}

