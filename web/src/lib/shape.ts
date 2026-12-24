/** Plot boundaries: their hectares, their mistakes, and the pixels inside them. No I/O. */
import { toUtm, type Grid } from './grid';

export type Pt = [lon: number, lat: number];
/** One or more parts. Each part is an outer ring followed by its holes, and every ring ends where it starts. */
export type Shape = Pt[][][];
/** West, south, east, north. */
export type Bounds = [number, number, number, number];

const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), E = Math.sqrt(E2), RAD = Math.PI / 180;

/** Northing in metres of an equal-area map of the WGS 84 earth, so flat areas on it are true areas. */
export function northing(lat: number): number {
  const s = Math.sin(lat * RAD), t = E * s;
  return (A * (1 - E2) / 2) * (s / (1 - t * t) + Math.log((1 + t) / (1 - t)) / (2 * E));
}
const EAST = A * RAD;

/** Area of a ring in m², positive when it runs counterclockwise. */
function signedArea(ring: Pt[]): number {
  // Counted from the first corner, so small plots keep all their digits.
  const [x0, l0] = ring[0], y0 = northing(l0);
  let sum = 0, px = 0, py = 0;
  for (let i = 1; i < ring.length; i++) {
    const x = (ring[i][0] - x0) * EAST, y = northing(ring[i][1]) - y0;
    sum += px * y - x * py;
    px = x; py = y;
  }
  return sum / 2;
}

/** Hectares inside the boundary, without the holes. */
export const hectaresOf = (shape: Shape): number =>
  shape.reduce((sum, [outer, ...holes]) => sum + Math.abs(signedArea(outer)) - holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0), 0) / 10_000;

/** Area in m² of a cell between two longitudes and two latitudes. */
export const cellArea = (degrees: number, south: number, north: number) => degrees * EAST * (northing(north) - northing(south));

export function boundsOf(rings: Pt[][]): Bounds {
  const b: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rings) for (const [x, y] of r) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
  return b;
}
export const around = (all: Bounds[]): Bounds => boundsOf(all.map((b) => [[b[0], b[1]], [b[2], b[3]]]));

/** Metres across and up a box in degrees. */
export function extent([w, s, e, n]: Bounds): [number, number] {
  const mid = ((s + n) / 2) * RAD;
  return [(e - w) * 111_320 * Math.cos(mid), (n - s) * 110_574 * (1 + 0.01 * Math.sin(mid) ** 2)];
}

/** True when a point is inside the shape and not in a hole. */
export function holds(rings: Pt[][], [x, y]: Pt): boolean {
  let inside = false;
  for (const r of rings) for (let i = 1; i < r.length; i++) {
    const [ax, ay] = r[i - 1], [bx, by] = r[i];
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  }
  return inside;
}

/** Where a level line enters and leaves the rings, from left to right. */
function crossings(rings: Pt[][], y: number): number[] {
  const xs: number[] = [];
  for (const r of rings) for (let i = 1; i < r.length; i++) {
    const [ax, ay] = r[i - 1], [bx, by] = r[i];
    if (ay > y !== by > y) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
  }
  return xs.sort((a, b) => a - b);
}

/** A point well inside, also in shapes with a dent or a hole. */
export function pointIn(rings: Pt[][]): Pt {
  const [w, s, e, n] = boundsOf(rings);
  let best: Pt = [(w + e) / 2, (s + n) / 2], wide = 0;
  for (const f of [0.5, 0.37, 0.63, 0.21, 0.79]) {
    const y = s + (n - s) * f, xs = crossings(rings, y);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > wide) { wide = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, y]; }
    if (wide > (e - w) * 0.3) break;
  }
  return best;
}

const turn = (a: Pt, b: Pt, c: Pt) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));

/** A place where two edges cut through each other, or null. Edges that only touch are fine. */
export function crossingIn(rings: Pt[][]): Pt | null {
  const edges = rings.flatMap((r) => r.slice(1).map((b, i) => ({ a: r[i], b, x0: Math.min(r[i][0], b[0]), x1: Math.max(r[i][0], b[0]), y0: Math.min(r[i][1], b[1]), y1: Math.max(r[i][1], b[1]) }))).sort((p, q) => p.x0 - q.x0);
  let open: typeof edges = [];
  for (const e of edges) {
    open = open.filter((o) => o.x1 >= e.x0);
    for (const o of open) {
      if (o.y1 < e.y0 || o.y0 > e.y1) continue;
      if (turn(o.a, o.b, e.a) * turn(o.a, o.b, e.b) < 0 && turn(e.a, e.b, o.a) * turn(e.a, e.b, o.b) < 0) {
        const d = (o.b[0] - o.a[0]) * (e.b[1] - e.a[1]) - (o.b[1] - o.a[1]) * (e.b[0] - e.a[0]);
        const t = ((e.a[0] - o.a[0]) * (e.b[1] - e.a[1]) - (e.a[1] - o.a[1]) * (e.b[0] - e.a[0])) / d;
        return [o.a[0] + t * (o.b[0] - o.a[0]), o.a[1] + t * (o.b[1] - o.a[1])];
      }
    }
    open.push(e);
  }
  // A figure of eight can also cross exactly in one of its own corners.
  for (const r of rings) {
    const seen = new Map<string, number>();
    for (let i = 0; i < r.length - 1; i++) {
      const key = r[i].join(), from = seen.get(key);
      seen.set(key, i);
      if (from === undefined || i - from < 3) continue;
      const loop = r.slice(from, i + 1), rest = [...r.slice(0, from), ...r.slice(i)];
      if (rest.length < 4 || signedArea(loop) * signedArea(rest) >= 0) continue;
      if (!holds([rest], pointIn([loop])) && !holds([loop], pointIn([rest]))) return r[i];
    }
  }
  return null;
}

/** Farthest a plot may reach, in metres. A square of 10 km around it still fits in one image file. */
export const WIDEST_PLOT = 9000;
export const MOST_CORNERS = 20_000;

const near = ([lon, lat]: Pt) => `${Math.abs(lat).toFixed(5)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(5)}° ${lon < 0 ? 'W' : 'E'}`;

/** What is wrong with a boundary, in plain words. Empty when it can be measured. Nothing is ever repaired. */
export function mistakeIn(shape: Shape): string {
  const rings = shape.flat();
  if (!rings.length || rings.some((r) => new Set(r.map(String)).size < 3)) return 'This boundary has fewer than three corners.';
  if (rings.reduce((n, r) => n + r.length, 0) > MOST_CORNERS) return `This boundary has more than ${MOST_CORNERS.toLocaleString('en')} corners. Simplify it in your map program.`;
  const b = boundsOf(rings), [w, h] = extent(b);
  if (b[1] < -80 || b[3] > 80) return 'Satellite images stop near the poles, so this plot cannot be checked.';
  if (w > WIDEST_PLOT || h > WIDEST_PLOT) return `This plot is ${(w / 1000).toFixed(1)} km wide and ${(h / 1000).toFixed(1)} km high. The limit is ${WIDEST_PLOT / 1000} km each way. Split it into smaller plots.`;
  const at = crossingIn(rings);
  if (at) return `The boundary crosses itself near ${near(at)}. Correct it in your map program and add the file again.`;
  const inside = shape.map((p) => pointIn(p));
  for (let i = 0; i < shape.length; i++) {
    if (shape[i].slice(1).some((hole) => !holds([shape[i][0]], pointIn([hole])))) return 'A hole of this boundary lies outside the plot. Correct it in your map program.';
    for (let j = 0; j < shape.length; j++) if (i !== j && holds(shape[j], inside[i])) return 'Two parts of this boundary lie on top of each other. Correct it in your map program.';
  }
  return hectaresOf(shape) < 0.0001 ? 'This boundary has no area.' : '';
}

/** The cells of a grid whose centre is inside a shape: a window of the grid, 1 where inside. */
export interface Cells { x: number; y: number; w: number; h: number; on: Uint8Array; count: number }

/** `place` gives the column and row of a point, counted from the top left corner of the grid, in cells. */
export function cellsIn(shape: Shape, place: (p: Pt) => Pt, width: number, height: number): Cells {
  const rings = shape.flat().map((r) => r.map(place)), b = boundsOf(rings);
  const x = Math.max(0, Math.floor(b[0])), y = Math.max(0, Math.floor(b[1])), w = Math.max(0, Math.min(width, Math.ceil(b[2])) - x), h = Math.max(0, Math.min(height, Math.ceil(b[3])) - y);
  const on = new Uint8Array(w * h);
  let count = 0;
  for (let r = 0; r < h; r++) {
    const xs = crossings(rings, y + r + 0.5);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let c = Math.max(0, Math.ceil(xs[i] - 0.5) - x); c < Math.min(w, Math.ceil(xs[i + 1] - 0.5) - x); c++) { on[r * w + c] = 1; count++; }
    }
  }
  return { x, y, w, h, on, count };
}

/** The values of a grid at those cells. `width` is the width of the whole grid. */
export function pick(values: ArrayLike<number>, width: number, { x, y, w, h, on, count }: Cells): Float32Array {
  const out = new Float32Array(count);
  let n = 0;
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (on[r * w + c]) out[n++] = values[(y + r) * width + x + c];
  return out;
}

/** 1 for every pixel of a grid whose middle is inside a shape. Null without a shape, when all of them count. */
export function maskOn(shape: Shape | null | undefined, g: Grid): Uint8Array | null {
  if (!shape) return null;
  const c = cellsIn(shape, ([lon, lat]) => { const [x, y] = toUtm(g.zone, g.south, lon, lat); return [(x - g.x0) / g.res, (g.y1 - y) / g.res]; }, g.w, g.h), on = new Uint8Array(g.w * g.h);
  for (let r = 0; r < c.h; r++) on.set(c.on.subarray(r * c.w, (r + 1) * c.w), (c.y + r) * g.w + c.x);
  return on;
}

/** Overwrites what lies outside. */
export const cutOff = <T extends { [i: number]: number; length: number }>(values: T, on: Uint8Array | null, empty: number): T => { if (on) for (let i = 0; i < values.length; i++) if (!on[i]) values[i] = empty; return values; };
