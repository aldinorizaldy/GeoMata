/** What a report can hold. The visitor ticks it, and the page, the PDF and the CSV all follow. No I/O. */
import type { LayerId } from '../link';
import { tx } from './text';

export type Part = 'photo' | 'infrared' | 'radar' | 'change' | 'ndvi' | 'ndwi' | 'ndbi' | 'custom' | 'cover' | 'ground' | 'loss' | 'fire' | 'trend';
export interface PartInfo { id: Part; name: string; about: string; /** The maps it shows. Fire view brings its own, with marks. */ maps: LayerId[] }

/** In the order of the report. */
export const PARTS: PartInfo[] = [
  { id: 'photo', name: tx.photo, about: tx.photoAbout, maps: ['photo'] },
  { id: 'infrared', name: tx.infrared, about: tx.infraredAbout, maps: ['infrared'] },
  { id: 'radar', name: tx.radar, about: tx.radarPart, maps: ['radar'] },
  { id: 'change', name: tx.change, about: tx.changePart, maps: ['change'] },
  { id: 'ndvi', name: tx.vegetation, about: tx.ndviPart, maps: ['ndvi'] },
  { id: 'ndwi', name: tx.water, about: tx.ndwiPart, maps: ['ndwi'] },
  { id: 'ndbi', name: tx.builtUp, about: tx.ndbiPart, maps: ['ndbi'] },
  { id: 'custom', name: tx.customMap, about: tx.customPart, maps: ['custom'] },
  { id: 'cover', name: tx.landCover, about: tx.coverPart, maps: ['cover'] },
  { id: 'ground', name: tx.elevSlope, about: tx.elevPart, maps: ['elevation', 'slope'] },
  { id: 'loss', name: tx.treeLoss, about: tx.lossPart, maps: [] },
  { id: 'fire', name: tx.fireBurned, about: tx.firePart, maps: [] },
  { id: 'trend', name: tx.vegTime, about: tx.trendPart, maps: [] },
];

/** Ticked until a visitor chooses. */
export const USUAL: Part[] = ['photo', 'ndvi', 'change', 'cover', 'loss'];

/** Parts without a picture for every date. */
export const STILL: Part[] = ['change', 'cover', 'ground', 'loss', 'trend'];

/** Change needs two dates, and a custom map needs a formula. */
export const canHave = (id: Part, dates: number, custom: boolean) => (id === 'change' ? dates > 1 : id === 'custom' ? custom : true);
/** What was ticked and is possible, in the order of the report. */
export const partsOf = (ticked: ReadonlySet<Part>, dates: number, custom: boolean): Part[] => PARTS.filter((p) => ticked.has(p.id) && canHave(p.id, dates, custom)).map((p) => p.id);
export const mapsOf = (parts: Part[]): LayerId[] => PARTS.filter((p) => parts.includes(p.id)).flatMap((p) => p.maps);
export const namesOf = (parts: Part[]) => PARTS.filter((p) => parts.includes(p.id)).map((p) => p.name).join(', ');
