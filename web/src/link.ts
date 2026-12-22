/** The page address holds the site, date and image, so a copied link opens the same view. */
import { parseLatLon, type Aoi } from './lib/grid';

export const SIZES = [1000, 2000, 5000, 10_000];
export const DEFAULT_SIZE = 2000;
export const FIRST_DAY = '2017-01-01';

export const LAYER_IDS = ['photo', 'change', 'infrared', 'ndvi', 'ndwi', 'ndbi', 'cover', 'elevation', 'slope'] as const;
export type LayerId = (typeof LAYER_IDS)[number];

export interface View { aoi: Aoi; /** The day asked for. */ date: string; /** The image on show, once known. */ image?: string; /** The day to compare with, and its image. */ compare?: string; compareImage?: string; layer?: LayerId }

/** Today where the visitor is, as "2026-12-22". */
export const today = () => new Date().toLocaleDateString('sv');

export const isDay = (v: string | null): v is string =>
  !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && v >= FIRST_DAY && v <= today();

const IMAGE = /^S2[A-Z]_\w+_L2A$/;

export const toHash = ({ aoi, date, image, compare, compareImage, layer }: View) =>
  `#at=${aoi.lat.toFixed(5)},${aoi.lon.toFixed(5)}&km=${aoi.size / 1000}&date=${date}${image ? `&image=${image}` : ''}${compare ? `&compare=${compare}${compareImage ? `&with=${compareImage}` : ''}` : ''}${layer && layer !== 'photo' ? `&layer=${layer}` : ''}`;

export function fromHash(hash: string): View | null {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const at = parseLatLon(p.get('at') ?? '');
  if (!at) return null;
  const size = Number(p.get('km')) * 1000, date = p.get('date'), image = p.get('image') ?? '', compare = p.get('compare'), compareImage = p.get('with') ?? '';
  const layer = LAYER_IDS.find((l) => l === p.get('layer'));
  return {
    aoi: { ...at, size: size >= 1000 && size <= 10_000 ? size : DEFAULT_SIZE },
    date: isDay(date) ? date : today(),
    ...(IMAGE.test(image) ? { image } : {}),
    ...(isDay(compare) ? { compare, ...(IMAGE.test(compareImage) ? { compareImage } : {}) } : {}),
    ...(layer ? { layer } : {}),
  };
}
