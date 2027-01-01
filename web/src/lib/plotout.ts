/** Results of all plots as CSV and GeoJSON. No I/O. */
import { csvOf } from './csv';
import { classOf } from './landcover';
import { SMALL_PLOT, VERDICTS, verdictOf, type Result } from './plots';
import type { Pt, Shape } from './shape';
import { FIRST_COUNTED, LAST_LOSS, recentLoss } from './treeloss';
import type { Values } from './plotfile';
import { answerOf, cautionsOf } from './answer';
import { daysFromCutOff } from './cutoff';
import { tx, type Key } from './text';

export const EVIDENCE = tx.evidence;
export const LOSS_NOTE = tx.lossNote;
export const PLOT_CREDITS = tx.plotCredits;

export interface Saved { name: string; hectares: number; problem: string; shape: Shape | null; spot?: Pt; values?: Values; result?: Result; /** Why the last check did not work. */ failed?: Key; /** The plot was given as this point, so its area is a circle around it. */ point?: Pt }

const round = (v: number | null | undefined, digits: number) => (v === null || v === undefined || !Number.isFinite(v) ? undefined : +v.toFixed(digits));

/** One flat record per plot. What is not known stays undefined, never 0. */
export function recordOf(p: Saved): Record<string, string | number | undefined> {
  const r = p.result, v = r && verdictOf(r, p.hectares), cover = (which: 'first' | 'last') => r?.cover?.rows.filter((c) => c[which] > 0).map((c) => `${classOf(c.id)!.name} ${c[which].toFixed(2)}`).join('; ');
  const seen = r && r.hidden + r.snow < 1;
  return {
    name: p.name,
    hectares: p.shape && !p.problem ? round(p.hectares, 4) : undefined,
    result: v ? VERDICTS[v.kind].name : p.problem ? tx.notMeasured : p.failed ? tx.notChecked : tx.notYet,
    reason: v ? tx[v.why] : p.problem || (p.failed ? tx[p.failed] : ''),
    summary: r && answerOf(r, p.hectares), warnings: r && (cautionsOf(r, p.hectares, false).join(' ') || undefined),
    area_note: p.point && p.shape ? tx.approximate : undefined, point_latitude: p.point && round(p.point[1], 6), point_longitude: p.point && round(p.point[0], 6),
    image_before: r?.before.date, image_now: r?.now.date, days_from_2020_12_31: r && daysFromCutOff(r.before.date),
    ndvi_before: round(r?.ndviBefore, 3), ndvi_now: round(r?.ndviNow, 3),
    less_green_ha: seen ? round(r!.less.ha, 2) : undefined, less_green_percent: seen ? round(r!.less.share * 100, 1) : undefined,
    greener_ha: seen ? round(r!.more.ha, 2) : undefined, greener_percent: seen ? round(r!.more.share * 100, 1) : undefined,
    [`tree_loss_${FIRST_COUNTED}_${LAST_LOSS}_ha`]: r?.loss ? round(recentLoss(r.loss), 2) : undefined,
    ...Object.fromEntries(Array.from({ length: LAST_LOSS - FIRST_COUNTED + 1 }, (_, i) => [`tree_loss_${FIRST_COUNTED + i}_ha`, round(r?.loss?.[FIRST_COUNTED + i - 2001], 2)])),
    hidden_percent: round(r && r.hidden * 100, 1), snow_percent: round(r && r.snow * 100, 1),
    average_slope_degrees: round(r?.slope?.mean, 1),
    land_cover_first_year: r?.cover?.years[0], land_cover_first_ha: cover('first'), land_cover_last_year: r?.cover?.years[1], land_cover_last_ha: cover('last'),
    hazy_image: r ? (r.now.hazy || r.before.hazy ? tx.yes : tx.no) : undefined,
    small_plot: p.shape && !p.problem ? (p.hectares < SMALL_PLOT ? tx.roughYes : tx.no) : undefined,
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
      geometry: p.shape?.length ? (p.shape.length > 1 ? { type: 'MultiPolygon', coordinates: p.shape } : { type: 'Polygon', coordinates: p.shape[0] }) : p.point ?? p.spot ? { type: 'Point', coordinates: p.point ?? p.spot } : null,
      properties: { ...p.values, ...(p.point ? { geomata_original_point: p.point } : {}), ...Object.fromEntries(Object.entries(recordOf(p)).filter(([, v]) => v !== undefined).map(([k, v]) => [k === 'name' ? 'name' : `geomata_${k}`, v])) },
    })),
  });
}
