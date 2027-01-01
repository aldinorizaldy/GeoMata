/** The "Vegetation over time" section. Reads images only when asked, because it takes many. */
import { trendChart } from './chart';
import { $, el, note } from './dom';
import { index, longDate } from './format';
import type { Shape } from './lib/shape';
import type { Grid, MgrsTile } from './lib/grid';
import { periods, vegetationTrend, type TrendPoint } from './lib/trend';
import { tx } from './lib/text';

const SPANS = [
  { name: tx.trend1, months: 12, step: 1 },
  { name: tx.trend2, months: 24, step: 1 },
  // Two-month steps keep five years to 30 images.
  { name: tx.trend5, months: 60, step: 2 },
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
    $('trend-chart').replaceChildren(note(tx.trendStart));
  }

  private mark(i: number) {
    $('spans').querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  }

  private async load(i: number) {
    const where = this.place(), me = ++this.run, stale = () => me !== this.run, box = $('trend-chart'), { months, step } = SPANS[i];
    if (!where) return;
    this.mark(i);
    this.points = [];
    this.busy = true;
    this.changed();
    const spans = periods(this.end, months, step).filter(([from]) => from >= FIRST);
    const [from, to] = [spans[0][0], spans[spans.length - 1][1]];
    const draw = (...below: Node[]) => box.replaceChildren(trendChart(this.points, from, to), ...below);
    draw(note(tx.readingImages));
    try {
      const { points, failed } = await vegetationTrend(where.tile, where.grid, spans, (done, p) => {
        if (stale()) return;
        this.points = p;
        draw(note(tx.readOf(done, spans.length, step === 2)));
      }, stale, where.shape);
      if (stale()) return;
      this.points = points;
      const skipped = spans.length - points.length - failed;
      if (!points.length) { box.replaceChildren(note(failed ? tx.trendUnread : tx.trendCloudy)); return; }
      const by = [...points].sort((a, b) => a.mean - b.mean), low = by[0], high = by[by.length - 1];
      draw(
        ...(points.length > 1 ? [el('p', {}, tx.highestStart, el('b', { textContent: index(high.mean) }), tx.highLow(longDate(high.date)), el('b', { textContent: index(low.mean) }), tx.lowOn(longDate(low.date)))] : []),
        note(tx.trendNote(skipped, spans.length, step === 2, failed)),
        el('details', {}, el('summary', { textContent: tx.showNumbers }),
          el('table', {}, el('tbody', {}, ...points.map((p) => el('tr', {}, el('th', { scope: 'row', textContent: longDate(p.date) }), el('td', { textContent: index(p.mean) })))))));
    } catch (e) {
      if (stale()) return;
      console.error(e);
      this.mark(-1);
      box.replaceChildren(note(tx.imagesFailed));
    } finally { if (!stale()) { this.busy = false; this.changed(); } }
  }
}
