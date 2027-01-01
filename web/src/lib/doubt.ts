/**
 * Loss of green that is only thin cloud or the shadow of a cloud. ESA's class map misses many of both. One image alone
 * cannot tell them from open ground, but two can: clearing makes land brighter in B11, and thin cloud and shadow do not.
 */
import { CLEAR_CHANGE } from './change';
import { isHidden, readBand, readClasses, SNOW, WATER, type SceneMeta } from './scenes';
import type { Grid } from './grid';

const CLOUD = 9, SHADOW = 3;
/** Thin cloud adds more than this in blue light and less than that in B11, and cannot take away more NDVI than the last. */
const BLUE_UP = 0.02, SWIR_UP = 0.05, MOST_FALL = 0.45;
/** Ground in shadow is darker than this in B08 and in B11. Open dry ground is not. */
const DARK_NIR = 0.17, DARK_SWIR = 0.12;
/** Charcoal is nearly as bright in B12 as in B11, with a low NBR, (B08 - B12) / (B08 + B12), and dark in B08. */
const CHAR = 0.65, CHAR_NBR = 0.2, CHAR_NIR = 0.25;

/** One pixel as reflectance. `swir` is B11 and `swir2` is B12. */
export interface Early { blue: number; swir: number }
export interface Late extends Early { red: number; nir: number; swir2: number }

/** True where B11 and B12 are needed to tell. Most land passes without them. */
export const needsCheck = (fall: number, blueBefore: number, now: Pick<Late, 'blue' | 'nir'>) =>
  fall > CLEAR_CHANGE && ((now.blue - blueBefore > BLUE_UP && fall < MOST_FALL) || now.nir < DARK_NIR);

/** Why a loss of green is not to be trusted, or null when it is. A shadow also needs a cloud nearby. */
export function doubtOf(fall: number, before: Early, now: Late): 'cloud' | 'shadow' | null {
  if (!needsCheck(fall, before.blue, now)) return null;
  // Burned land is dark too, and must stay.
  if (now.swir2 >= CHAR * now.swir && now.nir - now.swir2 < CHAR_NBR * (now.nir + now.swir2) && now.nir <= CHAR_NIR) return null;
  if (now.blue - before.blue > BLUE_UP && now.swir - before.swir < SWIR_UP && fall < MOST_FALL) return 'cloud';
  return now.nir < DARK_NIR && now.swir < DARK_SWIR ? 'shadow' : null;
}

/** A shadow lies at most about this far from its cloud, in metres. */
export const REACH = 4000;
const BLOCK = 400, COARSE = 80;
/** Tells for a pixel of the grid whether ESA sees a cloud within reach, also outside the grid. */
export async function cloudsAround(m: SceneMeta, grid: Grid, signal?: AbortSignal): Promise<(i: number) => boolean> {
  const wide: Grid = { ...grid, part: undefined, x0: grid.x0 - REACH, y1: grid.y1 + REACH, res: COARSE, w: Math.ceil((grid.w * grid.res + 2 * REACH) / COARSE), h: Math.ceil((grid.h * grid.res + 2 * REACH) / COARSE) };
  const classes = await readClasses(m, wide, signal), step = BLOCK / COARSE, W = Math.ceil(wide.w / step), H = Math.ceil(wide.h / step), has = new Uint8Array(W * H);
  classes.forEach((c, i) => { if (c === 8 || c === CLOUD) has[Math.floor(Math.floor(i / wide.w) / step) * W + Math.floor((i % wide.w) / step)] = 1; });
  const known = new Map<number, boolean>(), R = REACH / BLOCK;
  return (i) => {
    const x = Math.floor(((i % grid.w) * grid.res + REACH) / BLOCK), y = Math.floor((Math.floor(i / grid.w) * grid.res + REACH) / BLOCK), key = y * W + x;
    if (!known.has(key)) {
      let near = false;
      for (let v = Math.max(0, y - R); v <= Math.min(H - 1, y + R) && !near; v++) for (let u = Math.max(0, x - R); u <= Math.min(W - 1, x + R); u++) if (has[v * W + u]) { near = true; break; }
      known.set(key, near);
    }
    return known.get(key)!;
  };
}

/** One date of a pair: ESA's classes with missed cloud and snow filled in, blue and red light. */
export interface Dated { scene: SceneMeta; classes: Uint16Array; blue: Float32Array; red: Float32Array }

/** The classes of the later image, with cloud and shadow where its loss of green is not to be trusted. */
export async function withDoubt(before: Dated, now: Dated, grid: Grid, signal?: AbortSignal): Promise<Uint16Array> {
  const [nirA, nirB] = await Promise.all([before, now].map((d) => readBand(d.scene, 'B08', grid, signal)));
  const ndvi = (n: number, r: number) => (n - r) / (n + r), at: number[] = [], falls: number[] = [];
  for (let i = 0; i < nirB.length; i++) {
    const a = before.classes[i], b = now.classes[i];
    // Land that became water is a real change.
    if (isHidden(a) || isHidden(b) || a === SNOW || b === SNOW || b === WATER) continue;
    const fall = ndvi(nirA[i], before.red[i]) - ndvi(nirB[i], now.red[i]);
    if (needsCheck(fall, before.blue[i], { blue: now.blue[i], nir: nirB[i] })) { at.push(i); falls.push(fall); }
  }
  if (!at.length) return now.classes;
  const [swirA, swirB, swir2] = await Promise.all([readBand(before.scene, 'B11', grid, signal), readBand(now.scene, 'B11', grid, signal), readBand(now.scene, 'B12', grid, signal)]);
  const out = now.classes.slice(), dark: number[] = [];
  at.forEach((i, k) => {
    const why = doubtOf(falls[k], { blue: before.blue[i], swir: swirA[i] }, { blue: now.blue[i], red: now.red[i], nir: nirB[i], swir: swirB[i], swir2: swir2[i] });
    if (why === 'cloud') out[i] = CLOUD;
    if (why === 'shadow') dark.push(i);
  });
  if (dark.length) { const near = await cloudsAround(now.scene, grid, signal); for (const i of dark) if (near(i)) out[i] = SHADOW; }
  return out;
}
