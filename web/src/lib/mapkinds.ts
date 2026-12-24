/** What the map files hold, for the report and for a series of dates. No I/O. */
import { NO_DATA } from './geotiff';
import { CLASSES } from './landcover';

export type Kind = 'photo' | 'ndvi' | 'ndwi' | 'ndbi' | 'fire' | 'nbr' | 'change' | 'cover' | 'elevation' | 'slope' | 'custom';
export interface MapKind { id: Kind; name: string; /** Bytes per pixel. */ bytes: number; /** One file per date. */ dated?: true; about: string; /** Names of the bands, where a file has more than one. */ bands?: string[] }
export const KINDS: MapKind[] = [
  { id: 'photo', name: 'Photo and near-infrared (4 bands)', bytes: 8, dated: true, bands: ['B04 red', 'B03 green', 'B02 blue', 'B08 near-infrared'], about: 'Reflectance x 10000, bands B04 red, B03 green, B02 blue, B08 near-infrared. Cloud is not removed. No data is 0.' },
  { id: 'ndvi', name: 'Vegetation (NDVI)', bytes: 4, dated: true, about: 'NDVI, (B08 - B04) / (B08 + B04), from -1 to 1.' },
  { id: 'ndwi', name: 'Water (NDWI)', bytes: 4, dated: true, about: 'NDWI, (B03 - B08) / (B03 + B08), from -1 to 1.' },
  { id: 'ndbi', name: 'Built-up (NDBI)', bytes: 4, dated: true, about: 'NDBI, (B11 - B08) / (B11 + B08), from -1 to 1. B11 has 20 m detail.' },
  { id: 'fire', name: 'Fire view bands (3 bands)', bytes: 6, dated: true, bands: ['B12 shortwave infrared', 'B8A narrow near-infrared', 'B04 red'], about: 'Reflectance x 10000, bands B12, B8A, B04 for red, green and blue. Cloud and smoke are not removed. No data is 0. B12 and B8A have 20 m detail. To see the same colours, use 0 to 5000 for B12 and B8A, and 0 to 2500 for B04.' },
  { id: 'nbr', name: 'Burned land index (NBR)', bytes: 4, dated: true, about: 'NBR, (B8A - B12) / (B8A + B12), from -1 to 1. Low values can be burned land, but also bare soil. 20 m detail.' },
  { id: 'change', name: 'Change in NDVI', bytes: 4, about: 'NDVI of the later date minus the earlier one. Below -0.2 is less green, above 0.2 is greener.' },
  { id: 'cover', name: 'Land cover', bytes: 1, about: `Class numbers: ${CLASSES.map((c) => `${c.id} ${c.name}`).sort((a, b) => parseInt(a) - parseInt(b)).join(', ')}. No data or cloud is 0.` },
  { id: 'elevation', name: 'Elevation', bytes: 4, about: 'Metres above sea level. Offshore it can hold the depth of the sea floor.' },
  { id: 'slope', name: 'Slope', bytes: 4, about: 'Steepness in degrees, from 30 m elevation data.' },
  { id: 'custom', name: 'Your formula', bytes: 4, dated: true, about: '' },
];
export const kindOf = (id: Kind) => KINDS.find((k) => k.id === id)!;
export const GAPS = `Cloud, shadow and missing pixels are ${NO_DATA}, no data.`;
export const OUTSIDE = 'Everything outside the boundary is no data too.';
export const SENTINEL = 'Contains modified Copernicus Sentinel data, processed by ESA, hosted by Element 84 on AWS.';
export const CAUTION = 'Good for a first look. It does not replace a field survey or a legal boundary check.';
