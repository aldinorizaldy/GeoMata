/** Moving and resizing the report box. No I/O. */
import { corners, isSouth, makeGrid, MAX_LAT, tileAt, toLonLat, toUtm, type Aoi, type Grid } from './grid';

export const SMALLEST = 1000, LARGEST = 10_000;
/** Box sizes go in steps of 100 m. */
const STEP = 100;

export const fitSize = (metres: number) => Math.min(LARGEST, Math.max(SMALLEST, Math.round(metres / STEP) * STEP));

/** Pixels of 10 m, or 20 m in large boxes: a quarter of the download. */
export const boxRes = (size: number) => (size > 5000 ? 20 : 10);

export const boxGrid = (a: Aoi, tile = tileAt(a.lon, a.lat)): Grid => makeGrid(a, tile, boxRes(a.size));

/** Keeps the middle where satellites look, and longitudes between -180 and 180. */
export const placeAt = (a: Aoi, lon: number, lat: number): Aoi =>
  ({ ...a, lon: ((((lon + 180) % 360) + 360) % 360) - 180, lat: Math.min(MAX_LAT, Math.max(-MAX_LAT, lat)) });

/** Pulls one corner to a point while the opposite one stays. Corners run clockwise from the top left. */
export function pullCorner(a: Aoi, corner: number, lon: number, lat: number): Aoi {
  const t = tileAt(a.lon, a.lat), south = isSouth(t.band), [cx, cy] = toUtm(t.zone, south, a.lon, a.lat), [x, y] = toUtm(t.zone, south, lon, lat);
  const east = corner === 1 || corner === 2 ? 1 : -1, north = corner < 2 ? 1 : -1, half = a.size / 2;
  // The corner that stays.
  const fx = cx - east * half, fy = cy - north * half, size = fitSize(Math.max((x - fx) * east, (y - fy) * north));
  const [lo, la] = toLonLat(t.zone, south, fx + (east * size) / 2, fy + (north * size) / 2);
  return placeAt({ ...a, size }, lo, la);
}

/** West, south, east and north of the box. */
export function edges(a: Aoi): [number, number, number, number] {
  const c = corners(boxGrid(a)), x = c.map((p) => p[0]), y = c.map((p) => p[1]);
  return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
}
