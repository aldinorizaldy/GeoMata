/** Two small SVG charts with hover and keyboard reading. */
import { CLASSES } from './lib/landcover';
import type { TrendPoint } from './lib/trend';

const NS = 'http://www.w3.org/2000/svg';
type Attrs = Record<string, string | number>;

function s(tag: string, a: Attrs, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const k in a) e.setAttribute(k, String(a[k]));
  if (text !== undefined) e.textContent = text;
  return e;
}

export const longDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const pct = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.01 ? 1 : 0)}%`;

function frame(w: number, h: number, label: string) {
  const box = document.createElement('div');
  box.className = 'chart';
  const svg = s('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': label });
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  box.append(svg, tip);
  const show = (x: number, lines: string[]) => {
    tip.replaceChildren(...lines.map((t, i) => { const d = document.createElement(i ? 'span' : 'strong'); d.textContent = t; return d; }));
    tip.hidden = false;
    const f = x / w;
    tip.style.left = `${f * 100}%`;
    tip.style.transform = `translateX(${f < 0.25 ? 0 : f > 0.75 ? -100 : -50}%)`;
  };
  return { box, svg, show, hide: () => { tip.hidden = true; } };
}

/** Mean NDVI line with the 10th to 90th percentile band behind it. */
export function trendChart(points: TrendPoint[], from: string, to: string): HTMLElement {
  const W = 340, H = 170, L = 26, R = 34, T = 12, B = 22;
  const { box, svg, show, hide } = frame(W, H, 'Mean vegetation index over time. The numbers are in the table below.');
  const t0 = Date.parse(from), t1 = Date.parse(to);
  const lo = Math.min(0, ...points.map((p) => Math.floor(p.p10 * 5) / 5));
  const x = (d: string | number) => L + (((typeof d === 'number' ? d : Date.parse(d)) - t0) / (t1 - t0)) * (W - L - R);
  const y = (v: number) => T + ((1 - v) / (1 - lo)) * (H - T - B);
  for (let v = Math.ceil(lo * 2) / 2; v <= 1.001; v += 0.5) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }), s('text', { x: L - 5, y: y(v) + 3.5, class: 'tick end' }, v.toFixed(1)));
  }
  const years = new Date(t1).getUTCFullYear() - new Date(t0).getUTCFullYear();
  const every = years > 2 ? 12 : years > 1 ? 6 : 3;
  for (const d = new Date(t0); d.getTime() <= t1; d.setUTCMonth(d.getUTCMonth() + 1)) {
    if (d.getUTCMonth() % every) continue;
    const label = every === 12 ? String(d.getUTCFullYear()) : d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    svg.append(s('text', { x: x(d.getTime()), y: H - 6, class: 'tick mid' }, label));
  }
  if (!points.length) return box;
  svg.append(s('path', { class: 'band', d: `M${points.map((p) => `${x(p.date)},${y(p.p90)}`).join('L')}L${[...points].reverse().map((p) => `${x(p.date)},${y(p.p10)}`).join('L')}Z` }));
  svg.append(s('path', { class: 'line', d: `M${points.map((p) => `${x(p.date)},${y(p.mean)}`).join('L')}` }));
  const last = points[points.length - 1];
  svg.append(s('circle', { class: 'dot', r: 4, cx: x(last.date), cy: y(last.mean) }), s('text', { x: x(last.date) + 8, y: y(last.mean) + 4, class: 'value' }, last.mean.toFixed(2)));
  const cross = s('line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' });
  const dot = s('circle', { class: 'dot', r: 4, visibility: 'hidden' });
  svg.append(cross, dot);
  let at = points.length - 1;
  const focus = (i: number) => {
    at = Math.min(points.length - 1, Math.max(0, i));
    const p = points[at];
    for (const e of [cross, dot]) e.setAttribute('visibility', 'visible');
    cross.setAttribute('x1', String(x(p.date))); cross.setAttribute('x2', String(x(p.date)));
    dot.setAttribute('cx', String(x(p.date))); dot.setAttribute('cy', String(y(p.mean)));
    show(x(p.date), [`${p.mean.toFixed(2)} average`, longDate(p.date), `Most of the square: ${p.p10.toFixed(2)} to ${p.p90.toFixed(2)}`]);
  };
  const off = () => { hide(); for (const e of [cross, dot]) e.setAttribute('visibility', 'hidden'); };
  svg.addEventListener('pointermove', (ev) => {
    const r = svg.getBoundingClientRect(), px = ((ev.clientX - r.left) / r.width) * W;
    let i = 0;
    points.forEach((p, k) => { if (Math.abs(x(p.date) - px) < Math.abs(x(points[i].date) - px)) i = k; });
    focus(i);
  });
  svg.addEventListener('pointerleave', off);
  svg.setAttribute('tabindex', '0');
  svg.addEventListener('focus', () => focus(at));
  svg.addEventListener('blur', off);
  svg.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { focus(at + d); e.preventDefault(); }
  });
  return box;
}

/** One stacked column of class shares per year. The class table next to it is the legend. */
export function coverChart(years: Map<number, Map<number, number>>): HTMLElement {
  const W = 340, H = 140, B = 20, ys = [...years.keys()].sort();
  const { box, svg, show, hide } = frame(W, H, 'Land cover shares by year. The table lists the first and last year.');
  const slot = W / ys.length, bw = Math.min(24, slot - 8);
  ys.forEach((yr, i) => {
    const x = i * slot + (slot - bw) / 2, sh = years.get(yr)!;
    let y = H - B;
    for (const c of CLASSES) {
      const h = (sh.get(c.id) ?? 0) * (H - B - 4);
      if (h < 0.5) continue;
      y -= h;
      svg.append(s('rect', { x, y, width: bw, height: Math.max(0.5, h - (h > 3 ? 1.5 : 0)), fill: c.color }));
    }
    svg.append(s('text', { x: x + bw / 2, y: H - 5, class: 'tick mid' }, String(yr)));
    const hit = s('rect', { x: i * slot, y: 0, width: slot, height: H, fill: 'transparent' });
    hit.addEventListener('pointerenter', () => show(x + bw / 2, [String(yr),
      ...CLASSES.filter((c) => (sh.get(c.id) ?? 0) >= 0.001).sort((a, b) => sh.get(b.id)! - sh.get(a.id)!).slice(0, 5).map((c) => `${c.name} ${pct(sh.get(c.id)!)}`)]));
    svg.append(hit);
  });
  svg.addEventListener('pointerleave', hide);
  return box;
}
