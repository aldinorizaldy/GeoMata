/** What a report can hold. The visitor ticks it, and the page, the PDF and the CSV all follow. No I/O. */
import type { LayerId } from '../link';

export type Part = 'photo' | 'infrared' | 'radar' | 'change' | 'ndvi' | 'ndwi' | 'ndbi' | 'custom' | 'cover' | 'ground' | 'loss' | 'fire' | 'trend';
export interface PartInfo { id: Part; name: string; about: string; /** The maps it shows. Fire view brings its own, with marks. */ maps: LayerId[] }

/** In the order of the report. */
export const PARTS: PartInfo[] = [
  { id: 'photo', name: 'Photo', about: 'As the eye sees it', maps: ['photo'] },
  { id: 'infrared', name: 'Infrared', about: 'Plants in red', maps: ['infrared'] },
  { id: 'radar', name: 'Radar', about: 'Sees through cloud, nearest day', maps: ['radar'] },
  { id: 'change', name: 'Change', about: 'Map and hectares, less green or greener', maps: ['change'] },
  { id: 'ndvi', name: 'Vegetation', about: 'NDVI map and hectares', maps: ['ndvi'] },
  { id: 'ndwi', name: 'Water', about: 'NDWI map and hectares', maps: ['ndwi'] },
  { id: 'ndbi', name: 'Built-up', about: 'NDBI map', maps: ['ndbi'] },
  { id: 'custom', name: 'Custom map', about: 'Your own map and its numbers', maps: ['custom'] },
  { id: 'cover', name: 'Land cover', about: 'Map and hectares, first and last year', maps: ['cover'] },
  { id: 'ground', name: 'Elevation and slope', about: 'Two maps and their numbers', maps: ['elevation', 'slope'] },
  { id: 'loss', name: 'Tree loss', about: 'Hectares for each year', maps: [] },
  { id: 'fire', name: 'Fire and burned land', about: 'Fire view and possible active fires', maps: [] },
  { id: 'trend', name: 'Vegetation over time', about: 'Chart of the last year, reads more images', maps: [] },
];

/** Parts without a picture for every date. */
export const STILL: Part[] = ['change', 'cover', 'ground', 'loss', 'trend'];

/** Change needs two dates, and a custom map needs a formula. */
export const canHave = (id: Part, dates: number, custom: boolean) => (id === 'change' ? dates > 1 : id === 'custom' ? custom : true);
/** What was ticked and is possible, in the order of the report. */
export const partsOf = (ticked: ReadonlySet<Part>, dates: number, custom: boolean): Part[] => PARTS.filter((p) => ticked.has(p.id) && canHave(p.id, dates, custom)).map((p) => p.id);
export const mapsOf = (parts: Part[]): LayerId[] => PARTS.filter((p) => parts.includes(p.id)).flatMap((p) => p.maps);
export const namesOf = (parts: Part[]) => PARTS.filter((p) => parts.includes(p.id)).map((p) => p.name).join(', ');
