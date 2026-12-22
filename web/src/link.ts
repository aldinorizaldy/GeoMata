/** The page address holds the site, so a copied link opens the same place. */
import { parseLatLon, type Aoi } from './lib/grid';

export const SIZES = [1000, 2000, 5000, 10_000];
export const DEFAULT_SIZE = 2000;

export const toHash = (a: Aoi) => `#at=${a.lat.toFixed(5)},${a.lon.toFixed(5)}&km=${a.size / 1000}`;

export function fromHash(hash: string): Aoi | null {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const at = parseLatLon(p.get('at') ?? '');
  if (!at) return null;
  const size = Number(p.get('km')) * 1000;
  return { ...at, size: SIZES.includes(size) ? size : DEFAULT_SIZE };
}
