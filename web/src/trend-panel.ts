/** The "Vegetation over time" section. Reads images only when asked, because it takes many. */
import { trendChart } from './chart';
import { $, el, note } from './dom';
import { longDate } from './format';
import type { Shape } from './lib/shape';
import type { Grid, MgrsTile } from './lib/grid';
import { periods, vegetationTrend, type TrendPoint } from './lib/trend';

const SPANS = [
  { name: '1 year', months: 12, step: 1, unit: 'month' },
  { name: '2 years', months: 24, step: 1, unit: 'month' },
  // Two-month steps keep five years to 30 images.
  { name: '5 years', months: 60, step: 2, unit: 'two-month period' },
];
const FIRST = '2017-01-01';

export class TrendPanel {
  points: TrendPoint[] = [];
  /** True while images are being read. */
  busy = false;
  private key = '';
  private run = 0;
  private end = '';

  constructor(private place: () => { tile: MgrsTile; grid: Grid; shape: Shape | null } | null, private changed: () => void) {
    $('spans').append(...SPANS.map((s, i) => el('button', { type: 'button', textContent: s.name, onclick: () => void this.load(i) })));
  }

  /** Reads the last year, unless this place already has a chart. */
  begin() { if (!this.points.length && !this.busy) void this.load(0); }
  /** The report went away. What was read stays for the same place, but a chart that was cut off starts again. */
  stop() { if (this.busy) { this.key = ''; this.run++; this.points = []; this.busy = false; } }

  /** Clears the chart when the place or date changed. Another image of the same place keeps it. */
  reset(place: string, end: string) {
    const key = `${place} ${end}`;
    if (key === this.key) return;
    this.key = key; this.end = end; this.run++; this.points = []; this.busy = false;
    this.mark(-1);
    $('trend-chart').replaceChildren(note('Reads many images. Five years can take a minute and about 40 MB of data.'));
  }

  private mark(i: number) {
    $('spans').querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  }

  private async load(i: number) {
    const where = this.place(), me = ++this.run, stale = () => me !== this.run, box = $('trend-chart'), { months, step, unit } = SPANS[i];
    if (!where) return;
    this.mark(i);
    this.points = [];
    this.busy = true;
    this.changed();
    const spans = periods(this.end, months, step).filter(([from]) => from >= FIRST);
    const [from, to] = [spans[0][0], spans[spans.length - 1][1]];
    const draw = (...below: Node[]) => box.replaceChildren(trendChart(this.points, from, to), ...below);
    draw(note('Reading images…'));
    try {
      const { points, failed } = await vegetationTrend(where.tile, where.grid, spans, (done, p) => {
        if (stale()) return;
        this.points = p;
        draw(note(`Read ${done} of ${spans.length} ${unit}s…`));
      }, stale, where.shape);
      if (stale()) return;
      this.points = points;
      const skipped = spans.length - points.length - failed;
      if (!points.length) { box.replaceChildren(note(failed ? 'Some images could not be read, and the rest were too cloudy, hazy or snowy. Tap again to retry.' : 'Every period was too cloudy, hazy or snowy to measure.')); return; }
      const by = [...points].sort((a, b) => a.mean - b.mean), low = by[0], high = by[by.length - 1];
      draw(
        ...(points.length > 1 ? [el('p', {}, 'Highest ', el('b', { textContent: high.mean.toFixed(2) }), ` on ${longDate(high.date)}, lowest `, el('b', { textContent: low.mean.toFixed(2) }), ` on ${longDate(low.date)}.`)] : []),
        note(`Average NDVI of the land. The shaded band holds most of it.${skipped ? ` ${skipped} of ${spans.length} ${unit}s had no clear image and ${skipped === 1 ? 'is' : 'are'} skipped, shown dashed.` : ''}${failed ? ` ${failed} could not be read. Tap again to retry.` : ''}`),
        el('details', {}, el('summary', { textContent: 'Show the numbers' }),
          el('table', {}, el('tbody', {}, ...points.map((p) => el('tr', {}, el('th', { scope: 'row', textContent: longDate(p.date) }), el('td', { textContent: p.mean.toFixed(2) })))))));
    } catch (e) {
      if (stale()) return;
      console.error(e);
      this.mark(-1);
      box.replaceChildren(note('The images could not be read. Check your connection and try again.'));
    } finally { if (!stale()) { this.busy = false; this.changed(); } }
  }
}
