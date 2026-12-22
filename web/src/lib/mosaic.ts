/** Which Sentinel-2 squares and which detail a piece of the web map needs. No I/O. */
import { isSouth, tileInZone, tileKey, toLonLat, toUtm, type MgrsTile } from './grid';

/** Part of the web map, from 0 to 1 west to east and north to south. */
export interface Box { x0: number; y0: number; x1: number; y1: number }

const EQUATOR = 40_075_016.7, BANDS = 'CDEFGHJKLMNPQRSTUVWX';
/** Sentinel-2 files reach this far past their 100 km square, to the east and south. */
const EXTRA = 9800;

export const lonOf = (x: number) => x * 360 - 180;
export const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
export const xOf = (lon: number) => (lon + 180) / 360;
export const yOf = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;

export const boxOf = (z: number, x: number, y: number): Box => ({ x0: x / 2 ** z, y0: y / 2 ** z, x1: (x + 1) / 2 ** z, y1: (y + 1) / 2 ** z });

/** A square of `size` metres on the ground around a point. */
export function boxAround(lon: number, lat: number, size: number): Box {
  const half = size / 2 / (EQUATOR * Math.cos((lat * Math.PI) / 180)), x = xOf(lon), y = yOf(lat);
  return { x0: x - half, y0: y - half, x1: x + half, y1: y + half };
}

/** Metres on the ground per pixel, when the box is `w` pixels wide. */
export const metresPerPixel = (b: Box, w: number) => ((b.x1 - b.x0) * EQUATOR * Math.cos((latOf((b.y0 + b.y1) / 2) * Math.PI) / 180)) / w;

/**
 * The copy in the file, from fine to coarse, for a wanted pixel size. Between two, the coarser one wins
 * a little earlier, because the finer one is four times the download for a small gain.
 */
export function levelFor(sizes: number[], pixel: number): number {
  const wanted = pixel * 1.25;
  let best = 0;
  for (let i = 1; i < sizes.length; i++) if (Math.abs(Math.log(sizes[i] / wanted)) < Math.abs(Math.log(sizes[best] / wanted))) best = i;
  return best;
}

const zoneOf = (lon: number) => Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1));
const bandOf = (lat: number) => BANDS[Math.min(19, Math.max(0, Math.floor((lat + 80) / 8)))];

/**
 * The squares that may cover a box, best first: its own zone before the next one, and the square under
 * its middle before the others. Files reach over zone edges, so near one the next zone counts too.
 */
export function squaresFor(b: Box): MgrsTile[] {
  const mid = { lon: lonOf((b.x0 + b.x1) / 2), lat: latOf((b.y0 + b.y1) / 2) }, own = zoneOf(mid.lon);
  const reach = 1.1 / Math.cos((mid.lat * Math.PI) / 180), west = lonOf(b.x0), east = lonOf(b.x1);
  const zones = [own];
  if (west - (own * 6 - 186) < reach) zones.push(own === 1 ? 60 : own - 1);
  if (own * 6 - 180 - east < reach) zones.push(own === 60 ? 1 : own + 1);
  const out = new Map<string, MgrsTile>();
  const spots = [0.5, 0, 1].flatMap((v) => [0.5, 0, 1].map((u) => [lonOf(b.x0 + (b.x1 - b.x0) * u), latOf(b.y0 + (b.y1 - b.y0) * v)]));
  for (const zone of zones) for (const [dx, dy] of [[0, 0], [-EXTRA, 0], [0, EXTRA], [-EXTRA, EXTRA]]) for (const [lon, lat] of spots) {
    const south = isSouth(bandOf(lat)), [x, y] = toUtm(zone, south, lon, lat), [lo, la] = toLonLat(zone, south, x + dx, y + dy);
    // A square across the edge of two latitude bands is published under one of them only.
    for (const l of [la, la - 1, la + 1]) {
      const band = bandOf(l);
      // Crossing the equator changes the northing, so M and N squares are never the same place.
      if (isSouth(band) !== isSouth(bandOf(la))) continue;
      const t = tileInZone(zone, band, lo, la);
      if (t) out.set(tileKey(t), t);
    }
  }
  return [...out.values()];
}

/** Positions in UTM of `n` + 1 by `n` + 1 points over the box. Between them a straight line is close enough. */
export function mesh(b: Box, zone: number, south: boolean, n = 8): { n: number; x: Float64Array; y: Float64Array } {
  const x = new Float64Array((n + 1) ** 2), y = new Float64Array((n + 1) ** 2);
  for (let r = 0, i = 0; r <= n; r++) for (let c = 0; c <= n; c++, i++) {
    [x[i], y[i]] = toUtm(zone, south, lonOf(b.x0 + ((b.x1 - b.x0) * c) / n), latOf(b.y0 + ((b.y1 - b.y0) * r) / n));
  }
  return { n, x, y };
}

export type Ring = [number, number][];

/** True inside one of the outlines. An unknown outline counts as covering everything. */
export function inside(rings: Ring[] | undefined, lon: number, lat: number): boolean {
  if (!rings) return true;
  return rings.some((ring) => {
    let odd = false;
    // Outlines at the 180° line may be written on the other side of it.
    const x = lon + 360 * Math.round((ring[0][0] - lon) / 360);
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      if (ay > lat !== by > lat && x < ((bx - ax) * (lat - ay)) / (by - ay) + ax) odd = !odd;
    }
    return odd;
  });
}

/** The files that cover these points, given best first: each point needs only the first file that has it. */
export function needed<T extends { outline?: Ring[] }>(files: T[], points: [number, number][]): T[] {
  const use = new Set<T>();
  for (const [lon, lat] of points) { const f = files.find((q) => inside(q.outline, lon, lat)); if (f) use.add(f); }
  return files.filter((f) => use.has(f));
}
