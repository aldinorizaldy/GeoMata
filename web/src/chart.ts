/** The vegetation trend: a line with a band behind it, read by touch, mouse or arrow keys. */
import { longDate } from './format';
import { runs, type TrendPoint } from './lib/trend';

const NS = 'http://www.w3.org/2000/svg';
function s(tag: string, a: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const k in a) e.setAttribute(k, String(a[k]));
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Two decimals, without a minus on zero. */
const num = (v: number) => (Math.round(v * 100) / 100 + 0).toFixed(2);

const W = 340, H = 180, L = 28, R = 36, T = 12, B = 24;

/** `unclear` are dates that count for less. They get an open grey dot and no line. */
export function trendChart(clear: TrendPoint[], from: string, to: string, unclear: TrendPoint[] = []): HTMLElement {
  const points = [...clear, ...unclear].sort((a, b) => a.date.localeCompare(b.date)), doubt = new Set(unclear);
  const box = document.createElement('div'), tip = document.createElement('div');
  box.className = 'chart'; tip.className = 'tip'; tip.hidden = true;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0, 'aria-label': 'Average NDVI over time. Use the arrow keys to read it, or open the numbers below.' });
  box.append(svg, tip);
  const t0 = Date.parse(from), t1 = Date.parse(to), low = Math.min(0, ...points.map((p) => Math.floor(p.p10 * 5) / 5));
  const x = (d: string | number) => L + (((typeof d === 'number' ? d : Date.parse(d)) - t0) / (t1 - t0)) * (W - L - R);
  const y = (v: number) => T + ((1 - v) / (1 - low)) * (H - T - B);
  for (let v = Math.ceil(low * 4) / 4; v <= 1; v += 0.25) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? 'zero' : 'grid' }));
    if (v % 0.5 === 0) svg.append(s('text', { x: L - 6, y: y(v) + 4, class: 'tick end' }, v.toFixed(1)));
  }
  // Month labels for a year, then half years, then years.
  const months = Math.round((t1 - t0) / 2.63e9), every = months > 30 ? 12 : months > 14 ? 6 : months > 7 ? 3 : 1;
  for (const d = new Date(t0); d.getTime() <= t1; d.setUTCMonth(d.getUTCMonth() + 1)) {
    if (d.getUTCMonth() % every) continue;
    const text = every === 12 ? String(d.getUTCFullYear()) : d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    svg.append(s('text', { x: x(d.getTime()), y: H - 6, class: 'tick mid' }, text));
  }
  if (!points.length) return box;
  const path = (p: TrendPoint[], k: 'mean' | 'p10' | 'p90') => p.map((q) => `${x(q.date).toFixed(1)},${y(q[k]).toFixed(1)}`);
  const parts = runs(clear);
  parts.forEach((r, i) => {
    if (r.length > 1) {
      svg.append(s('path', { class: 'band', d: `M${path(r, 'p90').join('L')}L${path(r, 'p10').reverse().join('L')}Z` }));
      svg.append(s('path', { class: 'line', d: `M${path(r, 'mean').join('L')}` }));
    }
    else svg.append(s('rect', { class: 'band', x: x(r[0].date) - 3, width: 6, y: y(r[0].p90), height: y(r[0].p10) - y(r[0].p90) }));
    // Dashed across skipped periods, so a guess never looks like a measurement.
    if (i) svg.append(s('path', { class: 'line gap', d: `M${path([parts[i - 1].at(-1)!, r[0]], 'mean').join('L')}` }));
  });
  for (const p of points) svg.append(s('circle', { class: doubt.has(p) ? 'dot small open' : 'dot small', r: doubt.has(p) ? 3 : 2.5, cx: x(p.date), cy: y(p.mean) }));
  const last = clear.at(-1);
  if (last) svg.append(s('text', { x: x(last.date) + 8, y: y(last.mean) + 4, class: 'value' }, num(last.mean)));

  const cross = s('line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' }), dot = s('circle', { class: 'dot', r: 5, visibility: 'hidden' });
  svg.append(cross, dot);
  let at = points.length - 1;
  const focus = (i: number) => {
    at = Math.min(points.length - 1, Math.max(0, i));
    const p = points[at], px = x(p.date);
    for (const e of [cross, dot]) e.setAttribute('visibility', 'visible');
    cross.setAttribute('x1', String(px)); cross.setAttribute('x2', String(px));
    dot.setAttribute('cx', String(px)); dot.setAttribute('cy', String(y(p.mean)));
    const b = document.createElement('strong');
    b.textContent = num(p.mean);
    tip.replaceChildren(b, ` ${longDate(p.date)}`, document.createElement('br'), `Most of the land: ${num(p.p10)} to ${num(p.p90)}`, ...(doubt.has(p) ? [document.createElement('br'), 'Not a clear date'] : []));
    tip.hidden = false;
    tip.style.left = `${(px / W) * 100}%`;
    tip.style.translate = `${px < W * 0.3 ? 0 : px > W * 0.7 ? -100 : -50}% 0`;
  };
  const off = () => { tip.hidden = true; for (const e of [cross, dot]) e.setAttribute('visibility', 'hidden'); };
  const read = (e: PointerEvent) => {
    const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W;
    focus(points.reduce((best, p, i) => (Math.abs(x(p.date) - px) < Math.abs(x(points[best].date) - px) ? i : best), 0));
  };
  svg.addEventListener('pointermove', read);
  svg.addEventListener('pointerdown', read);
  // After a tap the reading stays until the next one. A mouse leaving clears it.
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') off(); });
  // Keeps the focus frame for keyboard users only.
  svg.addEventListener('mousedown', (e) => e.preventDefault());
  svg.addEventListener('blur', off);
  svg.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { focus(tip.hidden ? at : at + d); e.preventDefault(); }
  });
  return box;
}
