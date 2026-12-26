/** Radar echo as whole numbers and as colours. No I/O. */
import { colorAt, RAMPS } from './indices';

/** Echo strength is kept as a whole number: decibels plus 50, in steps of 0.001. 0 is no data. */
export const toStored = (v: number) => (v > 0 ? Math.min(65_535, Math.max(1, Math.round((10 * Math.log10(v) + 50) * 1000))) : 0);
export const toDecibels = (stored: number) => stored / 1000 - 50;

/** One colour for every 64 steps, worked out once. */
let colours: Uint32Array | undefined;
export function paintEcho(stored: ArrayLike<number>): Uint8ClampedArray {
  colours ??= Uint32Array.from({ length: 1024 }, (_, i) => { const [r, g, b] = colorAt(RAMPS.radar, toDecibels(i * 64 + 32)); return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0; });
  const px = new Uint8ClampedArray(stored.length * 4), out = new Uint32Array(px.buffer);
  for (let i = 0; i < out.length; i++) if (stored[i]) out[i] = colours[stored[i] >> 6];
  return px;
}
