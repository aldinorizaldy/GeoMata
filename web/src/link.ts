/** The page address holds the whole view, so a copied link opens the same thing. */
import { parseLatLon, type Aoi } from './lib/grid';

export const FIRST_DAY = '2017-01-01';

export const LAYER_IDS = ['photo', 'change', 'infrared', 'ndvi', 'ndwi', 'ndbi', 'cover', 'elevation', 'slope'] as const;
export type LayerId = (typeof LAYER_IDS)[number];

/** A date on show. `near` is the date someone asked for when the clearest image near it was found. */
export interface Dated { day?: string; near?: string }

export interface View {
  lat: number; lon: number; zoom: number;
  now: Dated;
  /** The date to compare with. */
  then?: Dated;
  layer: LayerId;
  /** Land cover year. */
  year?: number;
  /** The report box. */
  box?: Aoi;
}

/** Today where the visitor is, as "2026-12-22". */
export const today = () => new Date().toLocaleDateString('sv');

export const isDay = (v: string | null | undefined): v is string =>
  !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && v >= FIRST_DAY && v <= today();

const place = (lat: number, lon: number) => `${lat.toFixed(5)},${lon.toFixed(5)}`;

export function toHash({ lat, lon, zoom, now, then, layer, year, box }: View): string {
  const parts = [`at=${place(lat, lon)}`, `zoom=${+zoom.toFixed(2)}`];
  const add = (key: string, value?: string | number) => { if (value) parts.push(`${key}=${value}`); };
  add('date', now.day); add('near', now.near);
  add('compare', then?.day); add('comparenear', then?.near);
  if (layer !== 'photo') add('layer', layer);
  if (layer === 'cover') add('year', year);
  if (box) add('box', `${place(box.lat, box.lon)},${box.size / 1000}`);
  return `#${parts.join('&')}`;
}

/** The day in an image id such as "S2B_50MMD_20260421_0_L2A". */
const imageDay = (id: string | null) => /^S2[A-Z]_\w+?_(\d{4})(\d\d)(\d\d)_\d+_L2A$/.exec(id ?? '')?.slice(1).join('-');

const boxSize = (km: string | null) => { const m = Math.round(Number(km) * 10) * 100; return m >= 1000 && m <= 10_000 ? m : 0; };

/** Reads an address, also one from the first version, which held a square of some km and image ids. */
export function fromHash(hash: string): View | null {
  const p = new URLSearchParams(hash.replace(/^#/, '')), at = parseLatLon(p.get('at') ?? '');
  if (!at) return null;
  const day = (key: string) => { const d = p.get(key); return isDay(d) ? d : undefined; };
  const layer = LAYER_IDS.find((l) => l === p.get('layer')) ?? 'photo', zoom = Number(p.get('zoom')), year = Number(p.get('year')) || undefined;
  if (p.has('km')) {
    const box = { ...at, size: boxSize(p.get('km')) || 2000 };
    // The address held the date asked for, and the image that was found. The image is what was on show.
    const dated = (asked: string, image: string): Dated => { const d = imageDay(p.get(image)); return isDay(d) ? { day: d, near: day(asked) } : { near: day(asked) }; };
    return { ...at, zoom: Math.log2((40_075_016 * Math.cos((at.lat * Math.PI) / 180) * 260) / (512 * box.size)), now: dated('date', 'image'), ...(day('compare') ? { then: dated('compare', 'with') } : {}), layer, box };
  }
  const [lat, lon, km] = (p.get('box') ?? '').split(','), spot = parseLatLon(`${lat},${lon}`), size = boxSize(km ?? null);
  return {
    ...at, zoom: zoom >= 1 && zoom <= 18 ? zoom : 12, now: { day: day('date'), near: day('near') },
    ...(day('compare') || day('comparenear') ? { then: { day: day('compare'), near: day('comparenear') } } : {}),
    layer, ...(year ? { year } : {}), ...(spot && size ? { box: { ...spot, size } } : {}),
  };
}
