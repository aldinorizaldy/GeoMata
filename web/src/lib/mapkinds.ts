/** What the map files hold, for the report and for a series of dates. No I/O. */
import { NO_DATA } from './geotiff';
import { CLASSES } from './landcover';
import { tx } from './text';

export type Kind = 'photo' | 'ndvi' | 'ndwi' | 'ndbi' | 'fire' | 'nbr' | 'change' | 'cover' | 'elevation' | 'slope' | 'custom';
export interface MapKind { id: Kind; name: string; /** Bytes per pixel. */ bytes: number; /** One file per date. */ dated?: true; about: string; /** Names of the bands, where a file has more than one. */ bands?: string[] }
export const KINDS: MapKind[] = [
  { id: 'photo', name: tx.kPhoto, bytes: 8, dated: true, bands: [tx.b04, tx.b03, tx.b02, tx.b08], about: tx.kPhotoAbout },
  { id: 'ndvi', name: tx.kNdvi, bytes: 4, dated: true, about: tx.kNdviAbout },
  { id: 'ndwi', name: tx.kNdwi, bytes: 4, dated: true, about: tx.kNdwiAbout },
  { id: 'ndbi', name: tx.kNdbi, bytes: 4, dated: true, about: tx.kNdbiAbout },
  { id: 'fire', name: tx.kFire, bytes: 6, dated: true, bands: [tx.b12, tx.b8a, tx.b04], about: tx.kFireAbout },
  { id: 'nbr', name: tx.kNbr, bytes: 4, dated: true, about: tx.kNbrAbout },
  { id: 'change', name: tx.kChange, bytes: 4, about: tx.kChangeAbout },
  { id: 'cover', name: tx.landCover, bytes: 1, about: tx.kCoverAbout?.(CLASSES.map((c) => `${c.id} ${c.name}`).sort((a, b) => parseInt(a) - parseInt(b)).join(', ')) },
  { id: 'elevation', name: tx.elevation, bytes: 4, about: tx.kHeightAbout },
  { id: 'slope', name: tx.slope, bytes: 4, about: tx.kSlopeAbout },
  { id: 'custom', name: tx.yourFormula, bytes: 4, dated: true, about: '' },
];
export const kindOf = (id: Kind) => KINDS.find((k) => k.id === id)!;
export const GAPS = tx.gaps?.(NO_DATA);
export const OUTSIDE = tx.outside;
export const SENTINEL = tx.sentinel;
export const CAUTION = tx.caution;
