export interface Example {
  /** The path of the radar satellite. */
  track?: number;
  /** What it is an example of, on its card, and the name of the small picture there. */
  theme: string; thumb: string;
  name: string; what: string; lat: number; lon: number; size: number; date?: string; image?: string; compare?: string; compareImage?: string; layer: 'photo' | 'radar' | 'cover' | 'slope' | 'ndvi';
  /** Middle longitude of the opening view on a computer, if not the place itself. For Berau it keeps the edge of its images out of view. */
  view?: number;
  /** The opening zoom, when not the usual one. */
  zoom?: number;
  /** Where the line between the dates starts, in pixels from the middle. */
  line?: number;
  /** Name of its ready-made pictures, when not the date. The land cover year they show. */
  still?: string; stillYear?: string;
  /** The opening view stays south of this latitude. */
  top?: number;
  /** On a computer it stays east of this longitude, and its ready-made pictures have their middle at `still`. */
  left?: { edge: number; still: number };
}

/** The card "Wildfire 2026": long fire fronts under smoke. It has its own ready-made pictures. */
export const FIRE_PLACE = { name: 'Palangka Raya', date: '2026-10-01', lat: -2.32622, lon: 114.19532, zoom: 12.6 };

/** Places to start from. */
export const EXAMPLES: Example[] = [
  { theme: 'Forest loss', thumb: 'berau', name: 'Berau, East Kalimantan', what: 'Forest with new clearings, 2018 to 2026', lat: 2.03, lon: 117.24, view: 117.19, size: 10_000, date: '2026-09-26', compare: '2018-08-29', layer: 'photo' },
  // The new city stands right of the middle, so the line between the dates does not hide it at first.
  // West of 116.535 there is no 2019 image, so wide screens open further east.
  // North of -0.9226 the 2019 image comes from another archive square, which is paler and shows a straight edge.
  { theme: 'New capital', thumb: 'nusantara', name: 'Nusantara, East Kalimantan', what: 'Forest turning into a new capital, 2019 to 2026', lat: -0.982, lon: 116.684, view: 116.652, left: { edge: 116.535, still: 116.7 }, top: -0.9226, size: 5000, date: '2026-04-21', image: 'S2B_50MMD_20260421_0_L2A', compare: '2019-02-27', compareImage: 'S2B_50MMD_20190227_0_L2A', layer: 'photo' },
  // The flood after Cyclone Senyar. Both images are from the same satellite on the same path.
  { theme: 'Flood 2025', thumb: 'flood', name: 'Aceh Utara, Aceh', what: 'Before and during the flood of November 2025, by radar', lat: 5.1, lon: 97.45, size: 10_000, date: '2025-11-28', compare: '2025-11-16', layer: 'radar', track: 143 },
  // The soil flowed away at Petobo and Jono Oge, brown on the later image. Both are around the middle, so the line starts west of them.
  { theme: 'Earthquake 2018', thumb: 'palu', name: 'Palu, Central Sulawesi', what: 'Before and after the earthquake of 28 September 2018, when the soil flowed', lat: -0.96602, lon: 119.91837, zoom: 12.59, line: -240, size: 10_000, date: '2018-10-02', compare: '2018-09-17', layer: 'photo' },
  { theme: 'River town and oil palm', thumb: 'siak', name: 'Siak, Riau', what: 'River town among oil palm', lat: 0.79, lon: 102.05, size: 5000, date: '2026-08-07', layer: 'cover', still: 'siak-cover', stillYear: '2025' },
  { theme: 'Wildfire smoke', thumb: 'smoke', name: 'Palangka Raya, Central Kalimantan', what: 'Before and during the October 2026 wildfire smoke', lat: -2.21, lon: 113.92, size: 10_000, date: '2026-10-01', image: 'S2B_49MHT_20261001_0_L2A', compare: '2026-08-12', compareImage: 'S2B_49MHT_20260812_0_L2A', layer: 'photo' },
  { theme: 'Volcano', thumb: 'merapi', name: 'Mount Merapi, Java', what: 'Steep slopes on an active volcano', lat: -7.5407, lon: 110.4457, size: 5000, layer: 'slope', still: 'merapi-slope' },
  { theme: 'City park', thumb: 'berlin', name: 'Tempelhofer Feld, Berlin', what: 'City park on a former airport', lat: 52.4731, lon: 13.4015, size: 2000, date: '2026-06-26', layer: 'ndvi', still: 'berlin-ndvi' },
];
