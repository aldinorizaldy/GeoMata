/** Index maths, statistics and colours. No I/O. */
export type Rgb = [number, number, number];
export interface Ramp { stops: Rgb[]; min: number; max: number }

export function normDiff(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = (a[i] - b[i]) / (a[i] + b[i]);
  return out;
}

export const subtract = (a: Float32Array, b: Float32Array) => a.map((v, i) => v - b[i]);

/** Copy with hidden pixels set to NaN. */
export const masked = (a: Float32Array, mask: Uint8Array) => a.map((v, i) => (mask[i] ? v : NaN));

export interface Stats { mean: number; min: number; max: number; p10: number; p50: number; p90: number; n: number }

export function stats(a: ArrayLike<number>): Stats | null {
  const v = Array.from(a).filter(Number.isFinite).sort((x, y) => x - y);
  if (!v.length) return null;
  const q = (f: number) => v[Math.min(v.length - 1, Math.floor(f * v.length))];
  return { mean: v.reduce((s, x) => s + x, 0) / v.length, min: v[0], max: v[v.length - 1], p10: q(0.1), p50: q(0.5), p90: q(0.9), n: v.length };
}

/** Share (0 to 1) of finite values that pass the test. */
export function share(a: ArrayLike<number>, test: (v: number) => boolean): number {
  let n = 0, k = 0;
  for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i])) { n++; if (test(a[i])) k++; }
  return n ? k / n : NaN;
}

const hex = (s: string): Rgb => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as Rgb;
const ramp = (min: number, max: number, ...c: string[]): Ramp => ({ min, max, stops: c.map(hex) });

// One light-to-dark direction each, so they stay readable without colour vision.
export const RAMPS = {
  ndvi: ramp(0, 0.9, '#f3ead7', '#dcd9a0', '#a9c26c', '#5f9d4a', '#26733a', '#0b4527'),
  ndwi: ramp(-0.6, 0.6, '#f6f1e4', '#d5e3e4', '#93c0d6', '#4a8fc0', '#1f5c9b', '#0d2f63'),
  ndbi: ramp(-0.5, 0.3, '#f7f3ea', '#ecd3b8', '#dba57f', '#bf7053', '#8f4038', '#561b27'),
  slope: ramp(0, 40, '#f7f2e8', '#f1d3a4', '#e39f63', '#c0643f', '#843236', '#43162b'),
  elevation: ramp(0, 1, '#25453f', '#4f7a5c', '#94a873', '#cfc290', '#e6dcc3', '#ffffff'),
  // Decibels. Smooth water is far below the rest, so it gets the blue.
  radar: ramp(-21, -1, '#081c3a', '#264868', '#808680', '#d6d0c0', '#ffffff'),
  custom: ramp(0, 1, '#f6f1e8', '#dccbe0', '#b79bc9', '#8c69ad', '#5f3d88', '#33195a'),
  change: ramp(-0.5, 0.5, '#8c2d19', '#cf7a55', '#ecebe6', '#5fa8a0', '#0f5f63'),
} satisfies Record<string, Ramp>;

export function colorAt(r: Ramp, v: number): Rgb {
  const t = Math.min(1, Math.max(0, (v - r.min) / (r.max - r.min || 1))) * (r.stops.length - 1);
  const i = Math.min(Math.floor(t), r.stops.length - 2), f = t - i;
  return r.stops[i].map((c, k) => Math.round(c + (r.stops[i + 1][k] - c) * f)) as Rgb;
}

export const cssRamp = (r: Ramp) => `linear-gradient(90deg, ${r.stops.map((c) => `rgb(${c.join(' ')})`).join(', ')})`;

export function paintRamp(a: Float32Array, r: Ramp, shade?: Float32Array): Uint8ClampedArray {
  const px = new Uint8ClampedArray(a.length * 4);
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i])) continue;
    const s = shade ? 0.55 + 0.45 * shade[i] : 1;
    const c = colorAt(r, a[i]);
    px.set([c[0] * s, c[1] * s, c[2] * s, 255], i * 4);
  }
  return px;
}

/**
 * Haze that the cloud mask misses. Plants are dark in blue light, so plant pixels that all look
 * bright in blue mean haze. Needs some plants: on desert or ice this cannot tell, and says no.
 */
export const isHazy = (blue: Float32Array, red: Float32Array, nir: Float32Array, mask: Uint8Array): boolean => hazeOf(blue, red, nir, mask) > HAZY;
export const HAZY = 0.05;

/** How bright the darkest plants are in blue light. 0 without enough plants to tell. */
export function hazeOf(blue: Float32Array, red: Float32Array, nir: Float32Array, mask: Uint8Array): number {
  const v = normDiff(nir, red), b: number[] = [];
  let seen = 0;
  for (let i = 0; i < v.length; i++) if (mask[i] && Number.isFinite(v[i])) { seen++; if (v[i] > 0.3) b.push(blue[i]); }
  if (!seen || b.length < seen * 0.1) return 0;
  return b.sort((x, y) => x - y)[Math.floor(b.length * 0.1)];
}

export interface Stretch { lo: number; hi: number }

/** One brightness stretch for all three bands, so colours stay natural. */
export function stretchFor(bands: Float32Array[], mask: Uint8Array): Stretch {
  const v: number[] = [];
  for (const b of bands) for (let i = 0; i < b.length; i += 3) if (mask[i] && b[i] > 0) v.push(b[i]);
  // All cloud or smoke: set the brightness by that, so it is not a plain white square.
  if (v.length < 50) for (const b of bands) for (let i = 0; i < b.length; i += 3) if (b[i] > 0) v.push(b[i]);
  if (v.length < 50) return { lo: 0, hi: 0.3 };
  v.sort((x, y) => x - y);
  return { lo: v[Math.floor(v.length * 0.01)] * 0.8, hi: Math.min(1.4, Math.max(0.12, v[Math.floor(v.length * 0.985)])) };
}

export function paintRgb([r, g, b]: Float32Array[], s: Stretch): Uint8ClampedArray {
  const px = new Uint8ClampedArray(r.length * 4);
  const f = (v: number) => 255 * Math.min(1, Math.max(0, (v - s.lo) / (s.hi - s.lo))) ** 0.75;
  for (let i = 0; i < r.length; i++) if (Number.isFinite(r[i])) px.set([f(r[i]), f(g[i]), f(b[i]), 255], i * 4);
  return px;
}
