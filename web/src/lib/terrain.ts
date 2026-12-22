/** Elevation from the open Terrain Tiles on AWS, and slope derived from it. */
import { toLonLat, withRes, type Grid } from './grid';

const TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
const ZOOM = 13;
/** Working cell size. The source data is about 30 m in most of the world, so finer adds nothing. */
export const TERRAIN_RES = 30;

export interface Terrain { grid: Grid; elevation: Float32Array; slope: Float32Array; shade: Float32Array }

export const decode = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

/** Slope in degrees and hillshade (0 to 1), Horn's method. `e` has one extra cell on every side. */
export function slopeAndShade(e: Float32Array, w: number, h: number, res: number) {
  const slope = new Float32Array(w * h), shade = new Float32Array(w * h), W = w + 2;
  const zen = Math.PI / 4, az = (135 * Math.PI) / 180;
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const i = (r + 1) * W + c + 1;
    const dx = (e[i - W + 1] + 2 * e[i + 1] + e[i + W + 1] - e[i - W - 1] - 2 * e[i - 1] - e[i + W - 1]) / (8 * res);
    const dy = (e[i + W - 1] + 2 * e[i + W] + e[i + W + 1] - e[i - W - 1] - 2 * e[i - W] - e[i - W + 1]) / (8 * res);
    const s = Math.atan(Math.hypot(dx, dy));
    slope[r * w + c] = (s * 180) / Math.PI;
    shade[r * w + c] = Math.max(0, Math.cos(zen) * Math.cos(s) + Math.sin(zen) * Math.sin(s) * Math.cos(az - Math.atan2(dy, -dx)));
  }
  return { slope, shade };
}

async function loadTile(x: number, y: number): Promise<Uint8ClampedArray | null> {
  const n = 2 ** ZOOM;
  if (y < 0 || y >= n) return null;
  const r = await fetch(`${TILES}${ZOOM}/${((x % n) + n) % n}/${y}.png`);
  if (!r.ok) throw new Error(`The elevation archive answered with error ${r.status}.`);
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const ctx = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  return ctx.getImageData(0, 0, 256, 256).data;
}

export async function readTerrain(area: Grid): Promise<Terrain> {
  const g = withRes(area, TERRAIN_RES);
  const W = g.w + 2, H = g.h + 2, n = 256 * 2 ** ZOOM;
  const px = new Float64Array(W * H), py = new Float64Array(W * H);
  const need = new Map<string, Promise<Uint8ClampedArray | null>>();
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const [lon, lat] = toLonLat(g.zone, g.south, g.x0 + (c - 0.5) * g.res, g.y1 - (r - 0.5) * g.res);
    const i = r * W + c, s = Math.sin((lat * Math.PI) / 180);
    px[i] = ((lon + 180) / 360) * n - 0.5;
    py[i] = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - 0.5;
    for (const dx of [0, 1]) for (const dy of [0, 1]) {
      const tx = Math.floor((Math.floor(px[i]) + dx) / 256), ty = Math.floor((Math.floor(py[i]) + dy) / 256);
      const k = `${tx}/${ty}`;
      if (!need.has(k)) need.set(k, loadTile(tx, ty));
    }
  }
  const tiles = new Map(await Promise.all([...need].map(async ([k, p]) => [k, await p] as const)));
  const at = (x: number, y: number) => {
    const t = tiles.get(`${Math.floor(x / 256)}/${Math.floor(y / 256)}`);
    if (!t) return NaN;
    const i = ((y & 255) * 256 + (x & 255)) * 4;
    return decode(t[i], t[i + 1], t[i + 2]);
  };
  const e = new Float32Array(W * H);
  for (let i = 0; i < e.length; i++) {
    const x = Math.floor(px[i]), y = Math.floor(py[i]), fx = px[i] - x, fy = py[i] - y;
    e[i] = (at(x, y) * (1 - fx) + at(x + 1, y) * fx) * (1 - fy) + (at(x, y + 1) * (1 - fx) + at(x + 1, y + 1) * fx) * fy;
  }
  const elevation = new Float32Array(g.w * g.h);
  for (let r = 0; r < g.h; r++) elevation.set(e.subarray((r + 1) * W + 1, (r + 1) * W + 1 + g.w), r * g.w);
  return { grid: g, elevation, ...slopeAndShade(e, g.w, g.h, g.res) };
}
