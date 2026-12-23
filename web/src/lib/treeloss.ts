/**
 * Hansen Global Forest Change, University of Maryland: the year in which each pixel of about 30 m lost its
 * trees. The files have no smaller copies, so only small windows are read, never a full screen.
 */
import { tiff } from './raster';
import { cellArea, cellsIn, type Bounds, type Shape } from './shape';

const FILES = 'https://storage.googleapis.com/earthenginepartners-hansen/GFC-2025-v1.13/Hansen_GFC-2025-v1.13_lossyear_';
/** Degrees per pixel, and pixels along a file of 10 by 10 degrees. */
const STEP = 0.00025, LONG = 40_000;
/** Last year in the files. */
export const LAST_LOSS = 2025;
/** The sum on show starts here. */
export const FIRST_COUNTED = 2021;

/** Files are named after their top left corner. */
export const lossFile = (west: number, north: number) =>
  `${FILES}${String(Math.abs(north)).padStart(2, '0')}${north < 0 ? 'S' : 'N'}_${String(Math.abs(west)).padStart(3, '0')}${west < 0 ? 'W' : 'E'}.tif`;

/** A window of the world, in pixels counted from 180° west and 90° north. */
export interface Loss { x: number; y: number; w: number; h: number; year: Uint8Array }

export async function readLoss([west, south, east, north]: Bounds, signal?: AbortSignal): Promise<Loss> {
  const x = Math.floor((west + 180) / STEP) - 1, y = Math.floor((90 - north) / STEP) - 1;
  const w = Math.ceil((east + 180) / STEP) + 1 - x, h = Math.ceil((90 - south) / STEP) + 1 - y, year = new Uint8Array(w * h);
  const jobs: Promise<void>[] = [];
  for (let fy = Math.floor(y / LONG); fy * LONG < y + h; fy++) for (let fx = Math.floor(x / LONG); fx * LONG < x + w; fx++) {
    const x0 = Math.max(x, fx * LONG), x1 = Math.min(x + w, (fx + 1) * LONG), y0 = Math.max(y, fy * LONG), y1 = Math.min(y + h, (fy + 1) * LONG);
    jobs.push((async () => {
      const img = await (await tiff(lossFile(fx * 10 - 180, 90 - fy * 10))).getImage(0);
      const [v] = (await img.readRasters({ window: [x0 - fx * LONG, y0 - fy * LONG, x1 - fx * LONG, y1 - fy * LONG], samples: [0], signal })) as unknown as Uint8Array[];
      for (let r = y0; r < y1; r++) year.set(v.subarray((r - y0) * (x1 - x0), (r - y0 + 1) * (x1 - x0)), (r - y) * w + x0 - x);
    })());
  }
  await Promise.all(jobs);
  return { x, y, w, h, year };
}

/** Hectares lost in each year, first 2001. The pixels are in degrees, so their true size depends on the latitude. */
export function lossIn(shape: Shape, l: Loss): number[] {
  const out = new Array<number>(LAST_LOSS - 2000).fill(0);
  const cells = cellsIn(shape, ([lon, lat]) => [(lon + 180) / STEP - l.x, (90 - lat) / STEP - l.y], l.w, l.h);
  for (let r = 0; r < cells.h; r++) {
    const north = 90 - (l.y + cells.y + r) * STEP, ha = cellArea(STEP, north - STEP, north) / 10_000;
    for (let c = 0; c < cells.w; c++) {
      const v = cells.on[r * cells.w + c] ? l.year[(cells.y + r) * l.w + cells.x + c] : 0;
      if (v > 0 && v <= out.length) out[v - 1] += ha;
    }
  }
  return out;
}

/** Hectares from 2021 to the last year. */
export const recentLoss = (years: number[]) => years.slice(FIRST_COUNTED - 2001).reduce((s, v) => s + v, 0);
