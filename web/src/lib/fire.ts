/** Fire view, and possible active fires on one image. No I/O. */

/** Reflectance that fills each colour of Fire view: B12 as red, B8A as green, B04 as blue. Fixed, so that dates can be compared. */
export const FIRE_VIEW = { bands: ['B12', 'B8A', 'B04'], full: [0.5, 0.5, 0.25] } as const;
export const FIRE_LEGEND = 'Bright orange or pink can be active fire. Purple or dark brown can be burned land. Green is plants. Thick smoke still hides the ground.';

/** Fire view as colours. Cloud and smoke stay visible. Only missing data is left empty. */
export function paintFire(bands: ArrayLike<number>[], scale = 1): Uint8ClampedArray {
  const n = bands[0].length, px = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    if (!bands.every((b) => b[i] > 0)) continue;
    for (let k = 0; k < 3; k++) px[i * 4 + k] = (255 * bands[k][i] * scale) / FIRE_VIEW.full[k];
    px[i * 4 + 3] = 255;
  }
  return px;
}

/** Pixels are judged at 20 m, the detail of the bands that see heat. */
export const FIRE_RES = 20;

/**
 * True for a pixel that may be burning. Fire shines most in B12, less in B11 and hardly in B8A. Very hot fires
 * fill up both shortwave bands, so the second test looks for those. Reflectance from 0 to 1.
 */
export const isHot = (b8a: number, b11: number, b12: number) =>
  (b12 >= 1.4 * b11 && b12 >= 1.4 * b8a && b12 >= 0.15) || (b11 >= 2 * b8a && b11 >= 0.5 && b12 >= 0.5);

export const hotPixels = (b8a: ArrayLike<number>, b11: ArrayLike<number>, b12: ArrayLike<number>): Uint8Array =>
  Uint8Array.from(b12, (v, i) => (isHot(b8a[i], b11[i], v) ? 1 : 0));

/** Pixels that touch, also at their corners. */
export interface Group { cells: number[]; /** Its middle, in columns and rows from the top left. */ x: number; y: number }

/** Groups of at least `least` marked pixels. */
export function groupsIn(on: ArrayLike<number>, w: number, h: number, least = 2): Group[] {
  const seen = new Uint8Array(on.length), out: Group[] = [];
  for (let start = 0; start < on.length; start++) {
    if (!on[start] || seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    let sx = 0, sy = 0;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k] % w, r = (cells[k] - c) / w;
      sx += c + 0.5; sy += r + 0.5;
      for (let y = Math.max(0, r - 1); y <= Math.min(h - 1, r + 1); y++) for (let x = Math.max(0, c - 1); x <= Math.min(w - 1, c + 1); x++) {
        const i = y * w + x;
        if (on[i] && !seen[i]) { seen[i] = 1; cells.push(i); }
      }
    }
    if (cells.length >= least) out.push({ cells, x: sx / cells.length, y: sy / cells.length });
  }
  return out;
}

/** True when a marked pixel lies within `reach` pixels of the group. */
export function near(g: Group, on: ArrayLike<number>, w: number, h: number, reach: number): boolean {
  return g.cells.some((i) => {
    const c = i % w, r = (i - c) / w;
    for (let y = Math.max(0, r - reach); y <= Math.min(h - 1, r + reach); y++) for (let x = Math.max(0, c - reach); x <= Math.min(w - 1, c + reach); x++) if (on[y * w + x]) return true;
    return false;
  });
}

/** A group is only sure when it is this many pixels, about 160 m, away from buildings. Hot roofs, furnaces and burning waste look the same. */
export const FROM_BUILDINGS = 8;
/** A place that was hot before counts when it lies within this many pixels. */
export const SAME_PLACE = 3;

/** Why a hot group may be no fire. Empty when nothing speaks against it. */
export type Doubt = '' | 'built' | 'before';
export const DOUBTS: Record<Exclude<Doubt, ''>, string> = { built: 'Close to buildings. It can be a hot roof, a furnace or burning waste.', before: 'The same place was already hot on an earlier date, as roofs and factories often are.' };

export interface Judged extends Group { doubt: Doubt }

/** Hot groups of one image, each with what speaks against it. `built` and `before` mark buildings, and pixels that were hot earlier. */
export const judge = (hot: ArrayLike<number>, w: number, h: number, built: ArrayLike<number> | null, before: ArrayLike<number> | null): Judged[] =>
  groupsIn(hot, w, h).map((g) => ({ ...g, doubt: built && near(g, built, w, h, FROM_BUILDINGS) ? 'built' : before && near(g, before, w, h, SAME_PLACE) ? 'before' : '' }));
