/** "My plots": which plots are checked together, the numbers of one plot, and what they mean. No I/O. */
import { CLEAR_CHANGE } from './change';
import { SMALLEST } from './box';
import { stats } from './indices';
import { isHidden, isHiddenOrSnow } from './scenes';
import { isSouth, tileKey, toUtm, type Aoi, type MgrsTile } from './grid';
import { around, extent, pick, type Bounds, type Cells } from './shape';
import { area, type Area } from './surface';
import { recentLoss } from './treeloss';
import { type Key, num, tx } from './text';

/** Plots under this many hectares hold few pixels. */
export const SMALL_PLOT = 0.5;

/** Widest square read at once. A larger one may not fit in one image file. */
const WIDEST = 10_000;

/** The square around a box: room on all sides for the pictures, and never so small that haze cannot be judged. */
export function squareOf(b: Bounds): Aoi {
  const side = Math.max(...extent(b)), size = Math.max(2 * SMALLEST, Math.ceil((side * 1.06 + 200) / 100) * 100);
  return { lon: (b[0] + b[2]) / 2, lat: (b[1] + b[3]) / 2, size: Math.min(WIDEST, size) };
}

/** Images are stored in blocks this wide, and a block is always downloaded whole. */
const BLOCK = 10_240;
/** The block of an image that holds the middle of a plot. */
export function blockOf(tile: MgrsTile, b: Bounds): string {
  const [x, y] = toUtm(tile.zone, isSouth(tile.band), (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
  // Image squares start at every 100 km, at most 60 m off.
  return `${tileKey(tile)} ${Math.floor((x % 100_000) / BLOCK)} ${Math.floor((100_000 - (y % 100_000)) / BLOCK)}`;
}

/** Puts neighbours in one group, so that the same parts of an image are read once. Every group fits in one square, and `block` keeps plots of different blocks apart. */
export function groupsOf<T extends { bounds: Bounds }>(plots: T[], block: (p: T) => string = () => ''): T[][] {
  const left = [...plots].sort((a, b) => a.bounds[0] - b.bounds[0]), groups: T[][] = [];
  const fits = (b: Bounds) => Math.max(...extent(b)) * 1.06 + 200 <= WIDEST;
  while (left.length) {
    const group = [left.shift()!];
    let box = group[0].bounds;
    const home = block(group[0]);
    for (;;) {
      // The nearest one that still fits.
      let best = -1, least = Infinity;
      left.forEach((p, i) => {
        const wide = around([box, p.bounds]);
        if (block(p) !== home || !fits(wide)) return;
        const size = Math.max(...extent(wide));
        if (size < least) { least = size; best = i; }
      });
      if (best < 0) break;
      const [p] = left.splice(best, 1);
      group.push(p);
      box = around([box, p.bounds]);
    }
    groups.push(group);
  }
  return groups;
}

export interface Shown { date: string; id: string; platform: string; hazy: boolean; /** False when its brightness could not be confirmed. */ sure: boolean }

/** Everything measured for one plot. */
export interface Result {
  now: Shown; before: Shown;
  /** Average on land. Null when nothing is in sight. */
  ndviNow: number | null; ndviBefore: number | null;
  less: Area; more: Area;
  /** How much hazier the image now is than the one before, as brightness in blue. 0 when it cannot be told. */
  hazier: number;
  /** Shares of the plot, 0 to 1. Hidden is by cloud, smoke, shadow or missing data on either date. */
  hidden: number; snow: number;
  /** Hectares of each land cover class in the first and last year. Null when it did not load. */
  cover: { years: [number, number]; rows: { id: number; first: number; last: number }[] } | null;
  slope: { mean: number; steep: number } | null;
  /** Hectares of tree loss for each year from 2001. Null when it did not load. */
  loss: number[] | null;
  pixels: number;
}

/** One date over the grid. */
export interface Side { ndvi: Float32Array; water: Float32Array; classes: ArrayLike<number> }

export function measure(cells: Cells, width: number, res: number, before: Side, now: Side, change: Float32Array): Pick<Result, 'ndviNow' | 'ndviBefore' | 'less' | 'more' | 'hidden' | 'snow' | 'pixels'> {
  const at = (v: ArrayLike<number>) => pick(v, width, cells), delta = at(change);
  const land = (s: Side) => { const water = at(s.water); return stats(at(s.ndvi).map((v, i) => (water[i] === 1 ? NaN : v)))?.mean ?? null; };
  const a = at(before.classes), b = at(now.classes);
  let hidden = 0, snow = 0;
  for (let i = 0; i < a.length; i++) {
    if (isHidden(a[i]) || isHidden(b[i])) hidden++;
    else if (isHiddenOrSnow(a[i]) || isHiddenOrSnow(b[i])) snow++;
  }
  return {
    ndviNow: land(now), ndviBefore: land(before), pixels: cells.count,
    less: area(delta, res, (v) => v < -CLEAR_CHANGE), more: area(delta, res, (v) => v > CLEAR_CHANGE),
    hidden: a.length ? hidden / a.length : 1, snow: a.length ? snow / a.length : 0,
  };
}

export type Verdict = 'look' | 'same' | 'unclear';
export const VERDICTS: Record<Verdict, { name: string; rule: string }> = {
  look: { name: tx.vLook, rule: '' },
  same: { name: tx.vSame, rule: '' },
  unclear: { name: tx.vUnclear, rule: '' },
};

/** Share of a plot that must be in sight on both dates. */
export const ENOUGH_SEEN = 0.7;
/** Share of a plot, and hectares, that must have lost green or trees. */
export const LOOK_SHARE = 0.1, LOOK_HECTARES = 0.3;
/**
 * An image this much hazier than the other makes untouched forest look less green, so a loss of green is
 * not trusted. Haze lowers NDVI by about 0.25 at most before the image counts as hazy, so a larger fall is real.
 */
export const HAZIER = 0.02, BEYOND_HAZE = 0.3;

VERDICTS.look.rule = tx.rLook?.(LOOK_SHARE * 100, num(LOOK_HECTARES));
VERDICTS.same.rule = tx.rSame;
VERDICTS.unclear.rule = tx.rUnclear?.(Math.round((1 - ENOUGH_SEEN) * 100));

/** The result in one word, and the reason for this plot. */
export function verdictOf(r: Result, hectares: number): { kind: Verdict; why: Key } {
  const bad = [r.before, r.now].filter((s) => s.hazy || !s.sure);
  if (!r.pixels) return { kind: 'unclear', why: 'wPixels' };
  if (1 - r.hidden - r.snow < ENOUGH_SEEN) return { kind: 'unclear', why: r.snow > r.hidden ? 'wSnow' : 'wCloud' };
  if (bad.length) return { kind: 'unclear', why: bad.some((s) => s.hazy) ? 'wHazy' : 'wUnsure' };
  const lost = r.loss ? recentLoss(r.loss) : 0, much = (ha: number, share: number) => ha >= LOOK_HECTARES && share >= LOOK_SHARE;
  const green = much(r.less.ha, r.less.share), trees = much(lost, lost / hectares);
  const fall = (r.ndviBefore ?? 0) - (r.ndviNow ?? 0);
  if (green && !trees && r.hazier > HAZIER && fall < BEYOND_HAZE) return { kind: 'unclear', why: 'wHazier' };
  if (green || trees) return { kind: 'look', why: green && trees ? 'wBoth' : green ? 'wGreen' : 'wTrees' };
  if (much(r.more.ha, r.more.share)) return { kind: 'same', why: r.loss ? 'wGreener' : 'wGreenerNoLoss' };
  return { kind: 'same', why: r.loss ? 'wSame' : 'wSameNoLoss' };
}

/** Rough megabytes for a check, from real ones in Indonesia. Each square reads whole blocks of an image, on two dates. */
export const megabytesFor = (groups: Bounds[]) => groups.reduce((sum, b) => sum + 28 + 0.25 * (squareOf(b).size / 1000) ** 2, 0);
