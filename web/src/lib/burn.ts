/** Newly burned land in a series of images of one place, oldest first. No I/O. */
import { groupsIn } from './fire';
import { BRIGHT_BLUE, SNOW, WATER } from './scenes';

/** NBR, (B8A - B12) / (B8A + B12), has to fall this much since the last clear date. */
export const BURN_DROP = 0.27;
/** Blue light brighter than this is cloud or thick smoke. Thinner smoke hardly reaches the bands used here. */
export const THICK_SMOKE = BRIGHT_BLUE;
/** A date sets what later dates are compared with only when its smoke is thinner than this. */
const CLEAR_BLUE = 0.1;
/** Burned land ends below this NBR. */
const LOW_NBR = 0.2;
/** Burned land is dark in B8A, and in B12 nearly as bright as in B11. Dry plants and stubble are not. */
const DARK = 0.25, CHAR = 0.65;
/** Water and flooded land are darker than this in B11. Burned land is not. */
const WET = 0.08;
/** Fewer touching pixels than this, 0.2 ha, are left out. They are mostly edges and noise. */
const LEAST = 5;

/** One date at 20 m. Reflectance from 0 to 1, NaN where there is no data. */
export interface BurnDay { b02: Float32Array; b8a: Float32Array; b11: Float32Array; b12: Float32Array; classes: ArrayLike<number> }

export const HIDDEN = 0, SEEN = 1, BURNED = 2, WET_LAND = 3;

/** Remembers the last clear NBR of every pixel, so only one date has to be in memory. */
export class BurnSeries {
  private last: Float32Array;
  /** 1 where it burned at least once. */
  readonly ever: Uint8Array;
  constructor(private w: number, private h: number) { this.last = new Float32Array(w * h).fill(NaN); this.ever = new Uint8Array(w * h); }

  /** True where an earlier clear date is known to compare with. */
  known(i: number) { return !Number.isNaN(this.last[i]); }

  /** Takes the next date. Gives HIDDEN, SEEN, BURNED (since the last clear date) or WET_LAND for every pixel. */
  add({ b02, b8a, b11, b12, classes }: BurnDay): Uint8Array {
    const out = new Uint8Array(b02.length), mark = new Uint8Array(b02.length), now = new Float32Array(b02.length);
    for (let i = 0; i < out.length; i++) {
      const c = classes[i], nbr = (b8a[i] - b12[i]) / (b8a[i] + b12[i]);
      // ESA calls thin smoke a cloud. The ground can still be measured there, so blue light decides. Cloud shadow is left out.
      if (!Number.isFinite(nbr) || c <= 1 || c === 3 || c === SNOW || !(b02[i] <= THICK_SMOKE)) continue;
      if (c === WATER || b11[i] < WET) { out[i] = WET_LAND; continue; }
      const nowBurned = this.last[i] - nbr >= BURN_DROP && nbr < LOW_NBR && b8a[i] <= DARK && b12[i] >= CHAR * b11[i];
      if (nowBurned) mark[i] = 1;
      out[i] = SEEN;
      now[i] = nbr;
    }
    for (const g of groupsIn(mark, this.w, this.h, LEAST)) for (const i of g.cells) { out[i] = BURNED; this.ever[i] = 1; }
    for (let i = 0; i < out.length; i++) if (out[i] === BURNED || (out[i] === SEEN && !mark[i] && b02[i] <= CLEAR_BLUE && classes[i] < 8)) this.last[i] = now[i];
    return out;
  }
}
