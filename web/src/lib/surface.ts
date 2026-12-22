/** What the numbers count: open water, land, and hectares. No I/O. */
import type { Grid } from './grid';
import { WATER } from './scenes';

/** Values of `from` looked up at every cell of `to`. Both cover the same square at different pixel sizes. */
export function sampleOn(to: Grid, from: Grid, values: ArrayLike<number>): Float32Array {
  const out = new Float32Array(to.w * to.h);
  for (let r = 0; r < to.h; r++) for (let c = 0; c < to.w; c++) {
    const fc = Math.min(from.w - 1, Math.floor(((c + 0.5) * to.res) / from.res));
    const fr = Math.min(from.h - 1, Math.floor(((r + 0.5) * to.res) / from.res));
    out[r * to.w + c] = values[fr * from.w + fc];
  }
  return out;
}

/** Steepest ground that can still be open water. Allows for noise in 30 m elevation data. */
const WATER_SLOPE = 8;

/**
 * 1 for open water, 0 for other visible ground, NaN where hidden. Shadow and wet tarmac also pass the
 * NDWI test, so ESA's classification must agree and the ground must be nearly level.
 */
export const openWater = (ndwi: Float32Array, classes: ArrayLike<number>, slope: ArrayLike<number>): Float32Array =>
  ndwi.map((v, i) => (!Number.isFinite(v) ? NaN : v > 0 && classes[i] === WATER && !(slope[i] > WATER_SLOPE) ? 1 : 0));

export interface Area { ha: number; share: number }

/** Hectares, and share of the known cells, that pass a test. Unknown cells are NaN. */
export function area(values: ArrayLike<number>, res: number, test: (v: number) => boolean): Area {
  let known = 0, hit = 0;
  for (let i = 0; i < values.length; i++) if (!Number.isNaN(values[i])) { known++; if (test(values[i])) hit++; }
  return { ha: (hit * res * res) / 10_000, share: known ? hit / known : NaN };
}

export const SLOPES = [
  { name: 'Flat, under 3°', from: 0, to: 3 },
  { name: 'Gentle, 3 to 8°', from: 3, to: 8 },
  { name: 'Moderate, 8 to 15°', from: 8, to: 15 },
  { name: 'Steep, 15 to 25°', from: 15, to: 25 },
  { name: 'Very steep, over 25°', from: 25, to: 91 },
];
