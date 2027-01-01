/** The part of a picture that a plot needs. Data is still loaded and judged over the whole square. No I/O. */
import { toUtm, type Grid } from './grid';
import type { Shape } from './shape';

/** A square of whole pixels with the plot in its middle and a small margin. Without a boundary, the whole grid. */
export function viewOf(g: Grid, shape?: Shape | null): Grid {
  if (!shape?.length) return g;
  let w = Infinity, e = -Infinity, n = -Infinity, s = Infinity;
  for (const [outer] of shape) for (const [lon, lat] of outer) {
    const [x, y] = toUtm(g.zone, g.south, lon, lat), px = (x - g.x0) / g.res, py = (g.y1 - y) / g.res;
    w = Math.min(w, px); e = Math.max(e, px); s = Math.min(s, py); n = Math.max(n, py);
  }
  const side = Math.min(g.w, g.h, Math.max(4, Math.ceil(Math.max(e - w, n - s) * 1.16) + 1)), at = (mid: number, most: number) => Math.round(Math.min(most - side, Math.max(0, mid - side / 2)));
  const x = at((w + e) / 2, g.w), y = at((s + n) / 2, g.h);
  return { ...g, x0: g.x0 + x * g.res, y1: g.y1 - y * g.res, w: side, h: side };
}

/** So few pixels that each is drawn as a square, because smoothing would suggest detail that is not there. */
export const isCoarse = (view: Grid) => view.w < 50;

/** A round length for the scale bar, about a quarter of the picture. */
export const barLength = (metres: number) => [2000, 1000, 500, 200, 100, 50, 20, 10].find((v) => v <= metres / 4) ?? 5;
