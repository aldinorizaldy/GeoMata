/** Results of all plots as CSV and GeoJSON. No I/O. */
import { csvOf } from './csv';
import { classOf } from './landcover';
import { SMALL_PLOT, VERDICTS, verdictOf, type Result } from './plots';
import type { Pt, Shape } from './shape';
import { FIRST_COUNTED, LAST_LOSS, recentLoss } from './treeloss';
import type { Values } from './plotfile';

export const EVIDENCE = 'Supporting evidence from open satellite data. It is not a legal or compliance decision.';
export const LOSS_NOTE = 'Tree loss can also be replanting or harvest of oil palm, rubber or timber. It ends in 2025.';
export const PLOT_CREDITS = 'Contains modified Copernicus Sentinel data, processed by ESA, hosted by Element 84 on AWS. Tree loss: Hansen Global Forest Change 2000-2025 v1.13, University of Maryland, CC BY 4.0. Land cover: Impact Observatory, Microsoft and Esri, CC BY 4.0. Elevation: Terrain Tiles on AWS, from SRTM and others.';

export interface Saved { name: string; hectares: number; problem: string; shape: Shape | null; spot?: Pt; values?: Values; result?: Result; /** Why the last check did not work. */ failed?: string }

const round = (v: number | null | undefined, digits: number) => (v === null || v === undefined || !Number.isFinite(v) ? undefined : +v.toFixed(digits));

/** One flat record per plot. What is not known stays undefined, never 0. */
export function recordOf(p: Saved): Record<string, string | number | undefined> {
  const r = p.result, v = r && verdictOf(r, p.hectares), cover = (which: 'first' | 'last') => r?.cover?.rows.filter((c) => c[which] > 0).map((c) => `${classOf(c.id)!.name} ${c[which].toFixed(2)}`).join('; ');
  const seen = r && r.hidden + r.snow < 1;
  return {
    name: p.name,
    hectares: p.shape && !p.problem ? round(p.hectares, 4) : undefined,
    result: v ? VERDICTS[v.kind].name : p.problem ? 'Not measured' : p.failed ? 'Not checked' : 'Not checked yet',
    reason: v ? v.why : p.problem || p.failed || '',
    image_before: r?.before.date, image_now: r?.now.date,
    ndvi_before: round(r?.ndviBefore, 3), ndvi_now: round(r?.ndviNow, 3),
    less_green_ha: seen ? round(r!.less.ha, 2) : undefined, less_green_percent: seen ? round(r!.less.share * 100, 1) : undefined,
    greener_ha: seen ? round(r!.more.ha, 2) : undefined, greener_percent: seen ? round(r!.more.share * 100, 1) : undefined,
    [`tree_loss_${FIRST_COUNTED}_${LAST_LOSS}_ha`]: r?.loss ? round(recentLoss(r.loss), 2) : undefined,
    ...Object.fromEntries(Array.from({ length: LAST_LOSS - FIRST_COUNTED + 1 }, (_, i) => [`tree_loss_${FIRST_COUNTED + i}_ha`, round(r?.loss?.[FIRST_COUNTED + i - 2001], 2)])),
    hidden_percent: round(r && r.hidden * 100, 1), snow_percent: round(r && r.snow * 100, 1),
    average_slope_degrees: round(r?.slope?.mean, 1),
    land_cover_first_year: r?.cover?.years[0], land_cover_first_ha: cover('first'), land_cover_last_year: r?.cover?.years[1], land_cover_last_ha: cover('last'),
    hazy_image: r ? (r.now.hazy || r.before.hazy ? 'yes' : 'no') : undefined,
    small_plot: p.shape && !p.problem ? (p.hectares < SMALL_PLOT ? 'yes, numbers are rough' : 'no') : undefined,
    image_id_before: r?.before.id, image_id_now: r?.now.id,
  };
}

/** One line per plot. The note and sources are columns, so the table stays a clean table. */
export function plotsCsv(plots: Saved[]): string {
  const all = plots.map((p) => ({ ...recordOf(p), note: `${EVIDENCE} ${LOSS_NOTE}`, sources: PLOT_CREDITS } as Record<string, string | number | undefined>)), head = Object.keys(all[0] ?? {});
  return csvOf([head, ...all.map((r) => head.map((k) => r[k]))]);
}

/** The boundaries exactly as they came, with the values of their file and the results added as "geomata_…". */
export function plotsGeoJson(plots: Saved[]): string {
  return JSON.stringify({
    type: 'FeatureCollection', note: `${EVIDENCE} ${LOSS_NOTE}`, sources: PLOT_CREDITS,
    features: plots.map((p) => ({
      type: 'Feature',
      geometry: p.shape?.length ? (p.shape.length > 1 ? { type: 'MultiPolygon', coordinates: p.shape } : { type: 'Polygon', coordinates: p.shape[0] }) : p.spot ? { type: 'Point', coordinates: p.spot } : null,
      properties: { ...p.values, ...Object.fromEntries(Object.entries(recordOf(p)).filter(([, v]) => v !== undefined).map(([k, v]) => [k === 'name' ? 'name' : `geomata_${k}`, v])) },
    })),
  });
}
