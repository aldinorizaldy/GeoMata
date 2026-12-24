interface Example {
  name: string; what: string; lat: number; lon: number; size: number; date?: string; image?: string; compare?: string; compareImage?: string; layer: 'photo' | 'cover' | 'slope' | 'ndvi';
  /** Middle longitude of the opening view, if not the place itself. */
  view?: number;
  /** Name of its ready-made pictures, when not the date. The land cover year they show. */
  still?: string; stillYear?: string;
  /** The opening view stays south of this latitude. */
  top?: number;
}

/** What Fire view opens with when no place was chosen yet: long fire fronts under smoke. It has its own ready-made pictures. */
export const FIRE_PLACE = { name: 'Palangka Raya', date: '2026-10-01', lat: -2.32622, lon: 114.19532, zoom: 12.6 };

/** Places to start from. */
export const EXAMPLES: Example[] = [
  // North of -0.9226 the 2019 image comes from another archive square, which is paler and shows a straight edge.
  { name: 'Siak, Riau', what: 'River town among oil palm', lat: 0.79, lon: 102.05, size: 5000, date: '2026-08-07', layer: 'cover', still: 'siak-cover', stillYear: '2025' },
  { name: 'Nusantara, East Kalimantan', what: 'Forest turning into a new capital, 2019 to 2026', lat: -0.982, lon: 116.685, view: 116.705, top: -0.9226, size: 5000, date: '2026-04-21', image: 'S2B_50MMD_20260421_0_L2A', compare: '2019-02-27', compareImage: 'S2B_50MMD_20190227_0_L2A', layer: 'photo' },
  { name: 'Palangka Raya, Central Kalimantan', what: 'Before and during the October 2026 wildfire smoke', lat: -2.21, lon: 113.92, size: 10_000, date: '2026-10-01', image: 'S2B_49MHT_20261001_0_L2A', compare: '2026-08-12', compareImage: 'S2B_49MHT_20260812_0_L2A', layer: 'photo' },
  { name: 'Mount Merapi, Java', what: 'Steep slopes on an active volcano', lat: -7.5407, lon: 110.4457, size: 5000, layer: 'slope', still: 'merapi-slope' },
  { name: 'Tempelhofer Feld, Berlin', what: 'City park on a former airport', lat: 52.4731, lon: 13.4015, size: 2000, date: '2026-06-26', layer: 'ndvi', still: 'berlin-ndvi' },
];
