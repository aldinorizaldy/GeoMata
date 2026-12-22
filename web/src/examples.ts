/** Places to start from. */
export const EXAMPLES = [
  { name: 'Siak, Riau', what: 'River town among oil palm', lat: 0.79, lon: 102.05, size: 5000, date: '2026-08-07', layer: 'cover' as const },
  { name: 'Nusantara, East Kalimantan', what: 'Forest turning into a new capital, 2019 to 2026', lat: -0.982, lon: 116.685, size: 5000, date: '2026-04-21', image: 'S2B_50MMD_20260421_0_L2A', compare: '2019-02-27', compareImage: 'S2B_50MMD_20190227_0_L2A', layer: 'photo' as const },
  { name: 'Palangka Raya, Central Kalimantan', what: 'Before and during the October 2026 wildfire smoke', lat: -2.21, lon: 113.92, size: 10_000, date: '2026-10-01', image: 'S2B_49MHT_20261001_0_L2A', compare: '2026-08-12', compareImage: 'S2B_49MHT_20260812_0_L2A', layer: 'photo' as const },
  { name: 'Mount Merapi, Java', what: 'Steep slopes on an active volcano', lat: -7.5407, lon: 110.4457, size: 5000, layer: 'slope' as const },
  { name: 'Tempelhofer Feld, Berlin', what: 'City park on a former airport', lat: 52.4731, lon: 13.4015, size: 2000, layer: 'ndvi' as const },
];
