/** Many dates of one place: which to use, how good each is, and what they add up to. No I/O. */
import { THICK_SMOKE } from './burn';
import { csvOf } from './csv';
import type { Grid } from './grid';
import { isHidden, SNOW } from './scenes';

/** Months back that the quick buttons offer. */
export const SPANS = [3, 6, 12];
/** Above this many megabytes the page warns. */
export const MUCH_DATA = 100;
/** Share of the place in sight that a month needs, and from which a date counts as clear. */
export const USABLE = 0.6, CLEAR = 0.7;
/** Pictures in the printed report. */
export const MOST_PICTURES = 12;

export function monthsBack(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number), last = new Date(Date.UTC(y, m - n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Months of a period, as "2026-08", oldest first. */
export function monthsIn(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = monthsBack(`${m}-01`, -1).slice(0, 7)) out.push(m);
  return out;
}

export type Quality = 'clear' | 'part' | 'smoke' | 'hidden';
export const QUALITIES: Record<Quality, string> = { clear: 'Clear', part: 'Partly cloudy', smoke: 'Smoke or haze, ground still visible', hidden: 'Cloud or thick smoke' };

/**
 * Share of a place where the ground can be seen by eye. ESA calls thin smoke a cloud and sometimes thick smoke
 * bare ground, so blue light decides. Bright sand is redder than it is blue, and snow has its own class.
 */
export function visibleShare(blue: ArrayLike<number>, red: ArrayLike<number>, classes: ArrayLike<number>): number {
  let seen = 0;
  for (let i = 0; i < blue.length; i++) if (blue[i] > 0 && classes[i] !== 3 && (blue[i] <= THICK_SMOKE || classes[i] === SNOW || (!isHidden(classes[i]) && red[i] > 1.3 * blue[i]))) seen++;
  return blue.length ? seen / blue.length : 0;
}

/** `clear` comes from ESA's cloud map, `visible` from the brightness. */
export const qualityOf = (clear: number, visible: number, hazy: boolean): Quality =>
  visible < 0.5 ? (clear >= 0.4 && visible >= 0.3 ? 'part' : 'hidden') : clear >= CLEAR && !hazy ? 'clear' : clear < visible - 0.3 || hazy ? 'smoke' : 'part';

/** Blocks of 10.24 km that a square reads from every file. Image squares start at a multiple of 100 km, at most 60 m off. */
export function blocksOf(g: Grid): number {
  const B = 10_240, size = g.w * g.res, x = ((g.x0 % 100_000) + 100_000) % 100_000, y = (100_000 - (g.y1 % 100_000)) % 100_000;
  const span = (from: number) => Math.floor((from + size - 1) / B) - Math.floor(from / B) + 1;
  return span(x) * span(y);
}

/** Layers that have a picture for every date. */
export type View = 'photo' | 'infrared' | 'radar' | 'ndvi' | 'ndwi' | 'ndbi' | 'custom' | 'fire';
export const DATED: View[] = ['photo', 'infrared', 'radar', 'ndvi', 'ndwi', 'ndbi', 'custom', 'fire'];

/** What to read, besides ESA's cloud map. */
export interface Wants {
  /** Numbers of plants and water. */
  plants: boolean; fire: boolean;
  /** Pictures to make of every date. */
  maps?: View[];
  /** Bands of the visitor's formula. */
  bands?: string[];
  /** Maps at the full detail of the square. */
  fine?: boolean;
}
/** True when photos have to be read. Radar comes from other files. */
export const needsPhotos = (w: Wants) => w.plants || w.fire || (w.maps ?? []).some((m) => m !== 'radar');
/** Bands that the maps are made of. The photo has a file of its own. */
export const bandsFor = (w: Wants): string[] => [...new Set((w.maps ?? []).flatMap((m) => ({ infrared: ['B08', 'B04', 'B03'], ndvi: ['B08', 'B04'], ndwi: ['B03', 'B08'], ndbi: ['B11', 'B08'], custom: w.bands ?? [] } as Partial<Record<View, string[]>>)[m] ?? []))];
/** Megabytes for one date, from real ones in Indonesia. `fine` is the photo at 10 m. */
export const megabytesPerDate = (g: Grid, w: Wants) => {
  if (!needsPhotos(w)) return w.maps?.includes('radar') ? 2 : 0;
  const has = new Set(['B02', 'B04', ...(w.plants ? ['B03', 'B08'] : []), ...(w.fire ? ['B8A', 'B11', 'B12'] : [])]), sharp = w.fine && g.res <= 10;
  const more = bandsFor(w).reduce((n, b) => n + (sharp && ['B02', 'B03', 'B04', 'B08'].includes(b) ? 1.3 : has.has(b) ? 0 : 0.35), 0);
  return 0.25 + blocksOf(g) * ((w.maps?.includes('photo') ? (g.res <= 10 ? 1.7 : 0.45) : 0) + 0.7 + (w.plants ? 0.75 : 0) + (w.fire ? 1.05 : 0) + more) + (w.maps?.includes('radar') ? 2 : 0);
};

/** Megabytes for what is only read when it is ticked: a year of images for the chart, and radar. */
export const megabytesForExtras = (parts: string[], dates: number) => (parts.includes('trend') ? 12 * 1.4 : 0) + (parts.includes('radar') ? 2 * Math.min(dates, 2) : 0);

/** Megabytes for the full report of some dates, from real ones. The ground data comes once. */
export const megabytesForReport = (g: Grid, dates: number) => 3 + dates * (blocksOf(g) * (g.res <= 10 ? 5.6 : 1.8) + 0.5);

export interface Fire { lat: number; lon: number; hectares: number; pixels: number; date: string; sure: boolean; /** What speaks against it, in words. */ doubt: string }

/** Everything measured on one date. */
export interface Day {
  id: string; date: string;
  /** Shares from 0 to 1. */
  clear: number; visible: number;
  /** How bright the darkest plants are in blue light. 0 when it cannot be told. */
  haze: number; hazy: boolean;
  /** False when its brightness could not be confirmed. */
  sure: boolean;
  quality: Quality;
  /** NDVI of the land in sight. Null when nothing is, or when it was not asked for. */
  ndvi: { mean: number; p10: number; p90: number } | null;
  /** Hectares of the ground in sight. Null like the NDVI. */
  cover: { green: number; water: number; snow: number } | null;
  /** Values of the visitor's formula, and hectares above theirs. Null when nothing is in sight. */
  custom?: { mean: number; min: number; max: number; above: number } | null;
  /** Null when fire was not asked for. */
  fires: Fire[] | null;
  /** Hectares that burned since the last clear date. Null when there is none to compare with, or nothing in sight. */
  burned: number | null;
  /** Hectares burned at least once, up to this date. */
  total: number;
}

export const sureFires = (d: Day) => (d.fires ?? []).filter((f) => f.sure);
export const hectaresOnFire = (d: Day) => sureFires(d).reduce((n, f) => n + f.hectares, 0);

/** At most `most` dates for paper: the period is cut in equal parts, and each gives its date with the most to tell. */
export function pictured(days: Day[], most = MOST_PICTURES): Day[] {
  if (days.length <= most) return days;
  const worth = (d: Day) => (d.quality === 'hidden' ? 0 : 10) + (sureFires(d).length ? 5 : 0) + ((d.burned ?? 0) >= 1 ? 4 : 0) + d.visible + d.clear;
  return Array.from({ length: most }, (_, i) => days.slice(Math.round((i * days.length) / most), Math.round(((i + 1) * days.length) / most)).reduce((a, b) => (worth(b) > worth(a) ? b : a)));
}

/** The same for pictures that all tell as much: evenly spread, with the first and the last. */
export const spread = <T>(all: T[], most = MOST_PICTURES): T[] => (all.length <= most ? all : Array.from({ length: most }, (_, i) => all[Math.round((i * (all.length - 1)) / (most - 1))]));

export const FIRE_NOTE = 'Shows what the satellite saw when it passed. It does not show who or what started a fire. Many fires are missed between passes or under thick smoke.';
export const BURN_NOTE = 'Possibly burned: the burn index NBR fell by 0.27 or more since the last clear date, and the ground is now dark like charcoal. Harvest, ploughing or drying land can look the same. Water and flooded land are not counted.';

const round = (v: number | null | undefined, n: number) => (v === null || v === undefined || !Number.isFinite(v) ? undefined : +v.toFixed(n));

/** One line per date. */
export function seriesCsv(days: Day[], about: [string, string][]): string {
  const head = ['date', 'quality', 'clear_percent', 'ground_visible_percent', 'haze_blue_reflectance', 'hazy', 'average_ndvi', 'ndvi_p10', 'ndvi_p90', 'green_vegetation_ha', 'open_water_ha', 'snow_ha', 'possible_active_fires', 'possible_active_fire_ha', 'uncertain_hot_places', 'possibly_burned_since_last_clear_date_ha', 'possibly_burned_at_least_once_ha', 'image_id'];
  const own = days.some((d) => d.custom !== undefined);
  if (own) head.push('custom_average', 'custom_lowest', 'custom_highest', 'custom_above_ha');
  return csvOf([head, ...days.map((d) => [d.date, QUALITIES[d.quality], round(d.clear * 100, 1), round(d.visible * 100, 1), d.haze ? round(d.haze, 4) : undefined, d.hazy ? 'yes' : 'no', round(d.ndvi?.mean, 4), round(d.ndvi?.p10, 4), round(d.ndvi?.p90, 4), round(d.cover?.green, 2), round(d.cover?.water, 2), round(d.cover?.snow, 2),
    d.fires ? sureFires(d).length : undefined, d.fires ? round(hectaresOnFire(d), 2) : undefined, d.fires ? d.fires.length - sureFires(d).length : undefined, round(d.burned, 2), d.fires ? round(d.total, 2) : undefined, d.id, ...(own ? [round(d.custom?.mean, 4), round(d.custom?.min, 4), round(d.custom?.max, 4), round(d.custom?.above, 2)] : [])]), [], ...about]);
}

export const firesCsv = (fires: Fire[], about: string[]) =>
  csvOf([['date', 'latitude', 'longitude', 'hectares', 'pixels_20m', 'certainty', 'remark', 'note'], ...fires.map((f) => [f.date, +f.lat.toFixed(5), +f.lon.toFixed(5), +f.hectares.toFixed(2), f.pixels, f.sure ? 'possible active fire' : 'uncertain', f.doubt, about.join(' ')])]);
export const firesGeoJson = (fires: Fire[], about: string[]) => JSON.stringify({
  type: 'FeatureCollection', note: about.join(' '),
  features: fires.map((f) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [+f.lon.toFixed(6), +f.lat.toFixed(6)] }, properties: { date: f.date, hectares: +f.hectares.toFixed(2), certainty: f.sure ? 'possible active fire' : 'uncertain', remark: f.doubt } })),
});
