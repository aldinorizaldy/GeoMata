/** Plots on the map: outlines over both dates, and corners to draw one by hand. Nothing here downloads anything. */
import type { Map as GlMap, MapMouseEvent } from 'maplibre-gl';
import { $, el } from './dom';
import { font } from './figure';
import type { Verdict } from './lib/plots';
import { xOf, yOf } from './lib/mosaic';
import { holds, pointIn, type Bounds, type Pt, type Shape } from './lib/shape';
import { tx } from './lib/text';
import { mapTop } from './room';

export type Mark = Verdict | 'new' | 'problem';
/** Each result has its own colour, line and sign, so it can be told apart without colour. */
export const MARKS: Record<Mark, { color: string; dash: number[]; hatch?: true; sign: string }> = {
  look: { color: '#c2410c', dash: [], hatch: true, sign: '!' },
  same: { color: '#0b6e69', dash: [], sign: '✓' },
  unclear: { color: '#4b5160', dash: [7, 5], sign: '?' },
  new: { color: '#1f4bff', dash: [], sign: '' },
  problem: { color: '#a3154b', dash: [2, 5], sign: '×' },
};

export interface Drawn { id: number; name: string; mark: Mark; words: string; shape: Shape | null; spot?: Pt; bounds: Bounds | null }
interface Ready extends Drawn { rings: Float64Array[]; label: Pt; w: number; e: number; n: number; s: number }

export class PlotMap {
  private canvas = $('plotlines') as unknown as HTMLCanvasElement;
  private plots: Ready[] = [];
  private chosen = 0;
  /** Corners of a plot being drawn. Null when nobody draws. */
  corners: Pt[] | null = null;
  onCorners = () => {};
  private handles: HTMLButtonElement[] = [];

  constructor(private map: GlMap, private room: () => { top: number; bottom: number; left: number; right: number }) {
    map.on('move', () => this.draw());
    map.on('resize', () => this.draw());
  }

  set(plots: Drawn[], chosen = 0) {
    this.chosen = chosen;
    this.plots = plots.map((p) => {
      const rings = (p.shape ?? []).flat().map((r) => Float64Array.from(r.flatMap(([lon, lat]) => [xOf(lon), yOf(lat)])));
      const [lon, lat] = p.shape ? pointIn(p.shape[0]) : p.spot ?? [0, 0], b = p.bounds ?? [lon, lat, lon, lat];
      return { ...p, rings, label: [xOf(lon), yOf(lat)], w: xOf(b[0]), e: xOf(b[2]), n: yOf(b[3]), s: yOf(b[1]) };
    });
    this.draw();
  }

  /** The plot under a point of the screen. The smallest wins, as it may lie inside another. */
  at(e: MapMouseEvent): number | null {
    const { lng, lat } = e.lngLat, size = (p: Ready) => (p.e - p.w) * (p.s - p.n);
    const near = (p: Ready) => { const s = this.map.project([p.spot![0], p.spot![1]]); return Math.hypot(s.x - e.point.x, s.y - e.point.y) < 22; };
    const turns = [lng, lng - 360, lng + 360];
    return this.plots.filter((p) => (p.shape ? turns.some((x) => holds(p.shape!.flat(), [x, lat])) : p.spot && near(p))).sort((a, b) => size(a) - size(b))[0]?.id ?? null;
  }

  private draw() {
    const { canvas, map } = this, box = map.getContainer(), W = box.clientWidth, H = box.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    canvas.hidden = !this.plots.length && !this.corners;
    this.place();
    if (canvas.hidden) return;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const x = canvas.getContext('2d')!, c = map.getCenter(), size = 512 * 2 ** map.getZoom(), cx = xOf(c.lng), cy = yOf(c.lat);
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, W, H);
    x.lineJoin = 'round';
    const X = (v: number, turn: number) => (v - cx + turn) * size + W / 2, Y = (v: number) => (v - cy) * size + H / 2;
    const seen = this.plots.map((p) => ({ p, turn: Math.round(cx - p.label[0]) })).filter(({ p, turn }) => X(p.e, turn) > -40 && X(p.w, turn) < W + 40 && Y(p.s) > -40 && Y(p.n) < H + 40);
    for (const { p, turn } of [...seen.filter((s) => s.p.id !== this.chosen), ...seen.filter((s) => s.p.id === this.chosen)]) {
      const m = MARKS[p.mark], strong = p.id === this.chosen;
      if (!p.shape) { this.dot(x, X(p.label[0], turn), Y(p.label[1]), m.color); continue; }
      const path = new Path2D();
      for (const r of p.rings) {
        let lx = Infinity, ly = Infinity;
        for (let i = 0; i < r.length; i += 2) {
          const px = X(r[i], turn), py = Y(r[i + 1]);
          // Corners closer than half a pixel cannot be seen.
          if (i && i < r.length - 2 && Math.abs(px - lx) + Math.abs(py - ly) < 0.5) continue;
          if (i) path.lineTo(px, py); else path.moveTo(px, py);
          lx = px; ly = py;
        }
        path.closePath();
      }
      if (m.hatch && !strong) this.hatch(x, path, X(p.w, turn), Y(p.n), X(p.e, turn), Y(p.s), m.color, W, H);
      x.setLineDash([]);
      x.strokeStyle = '#fff'; x.lineWidth = strong ? 7 : 5; x.stroke(path);
      x.setLineDash(m.dash);
      x.strokeStyle = m.color; x.lineWidth = strong ? 4 : 2.5; x.stroke(path);
      x.setLineDash([]);
    }
    for (const { p, turn } of seen) {
      const wide = X(p.e, turn) - X(p.w, turn), name = p.name.length > 26 ? `${p.name.slice(0, 25)}…` : p.name;
      if (p.id === this.chosen || (wide < 44 && p.shape)) continue;
      this.words(x, X(p.label[0], turn), Y(p.label[1]) + (p.shape ? 0 : 18), [`${MARKS[p.mark].sign} ${name}`.trim(), ...(wide > 130 && p.words ? [p.words] : [])], MARKS[p.mark].color);
    }
    if (this.corners) this.sketch(x);
  }

  private dot(x: CanvasRenderingContext2D, px: number, py: number, color: string) {
    x.beginPath(); x.arc(px, py, 7, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 3; x.strokeStyle = color; x.stroke();
  }

  private hatch(x: CanvasRenderingContext2D, path: Path2D, x0: number, y0: number, x1: number, y1: number, color: string, W: number, H: number) {
    x.save();
    x.clip(path, 'evenodd');
    x.beginPath();
    const a = Math.max(-20, x0), b = Math.min(W + 20, x1), t = Math.max(-20, y0), l = Math.min(H + 20, y1), tall = l - t;
    for (let i = Math.floor((a - tall) / 12) * 12; i < b; i += 12) { x.moveTo(i, l); x.lineTo(i + tall, t); }
    x.strokeStyle = color; x.lineWidth = 1.5; x.globalAlpha = 0.75; x.stroke();
    x.restore();
  }

  private words(x: CanvasRenderingContext2D, px: number, py: number, lines: string[], color: string) {
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 4; x.strokeStyle = '#fff'; x.lineJoin = 'round';
    lines.forEach((t, i) => {
      const y = py + (i - (lines.length - 1) / 2) * 17;
      x.font = font(i ? 13 : 14, i ? 500 : 650); x.fillStyle = i ? color : '#10131a';
      x.strokeText(t, px, y); x.fillText(t, px, y);
    });
  }

  /** The plot being drawn: solid between its corners, dashed where it will close. */
  private sketch(x: CanvasRenderingContext2D) {
    const p = this.corners!.map((c) => this.map.project(c));
    const line = (from: number, to: number, dash: number[]) => {
      if (to <= from) return;
      for (const [w, color] of [[6, '#fff'], [3, '#1f4bff']] as const) { x.beginPath(); p.slice(from, to + 1).forEach((q, i) => (i ? x.lineTo(q.x, q.y) : x.moveTo(q.x, q.y))); x.setLineDash(dash); x.lineWidth = w; x.strokeStyle = color; x.stroke(); }
    };
    if (p.length > 2) {
      x.beginPath(); p.forEach((q, i) => (i ? x.lineTo(q.x, q.y) : x.moveTo(q.x, q.y))); x.fillStyle = 'rgb(31 75 255 / 0.12)'; x.fill('evenodd');
      p.push(p[0]); line(p.length - 2, p.length - 1, [6, 6]); p.pop();
    }
    line(0, p.length - 1, []);
    x.setLineDash([]);
  }

  /** The middle of the part of the map in sight. Corners can be added here without a mouse or a precise finger. */
  middle(): Pt {
    const r = this.room(), { clientWidth: w, clientHeight: h } = this.map.getContainer(), p = this.map.unproject([(r.left + w - r.right) / 2, (r.top + h - r.bottom) / 2]);
    return [p.lng, p.lat];
  }

  start() { this.corners = []; this.map.doubleClickZoom.disable(); $('plotdraw').hidden = false; this.changed(); }
  stop() { this.corners = null; this.map.doubleClickZoom.enable(); $('plotdraw').hidden = true; this.changed(); }
  add(p: Pt) {
    const last = this.corners?.at(-1);
    if (!this.corners || (last && last[0] === p[0] && last[1] === p[1])) return;
    this.corners.push(p); this.changed();
  }
  undo() { this.corners?.pop(); this.changed(); }

  private changed() {
    const n = this.corners?.length ?? 0;
    while (this.handles.length > n) this.handles.pop()!.remove();
    while (this.handles.length < n) { const h = this.handle(this.handles.length); this.handles.push(h); $('plotdraw').append(h); }
    this.draw();
    this.onCorners();
  }

  private place() {
    if (!this.corners) return;
    this.corners.forEach((c, i) => { const p = this.map.project(c), h = this.handles[i]; if (h) { h.style.left = `${p.x}px`; h.style.top = `${p.y}px`; } });
    const m = this.map.project(this.middle()), cross = $('plotcross');
    cross.style.left = `${m.x}px`; cross.style.top = `${m.y}px`;
  }

  private handle(i: number): HTMLButtonElement {
    const h = el('button', { type: 'button', ariaLabel: tx.cornerLabel(i + 1) });
    let from: { dx: number; dy: number } | null = null;
    h.onpointerdown = (e) => { h.setPointerCapture(e.pointerId); const r = h.getBoundingClientRect(); from = { dx: r.x + r.width / 2 - e.clientX, dy: r.y + r.height / 2 - e.clientY }; e.preventDefault(); h.focus(); };
    h.onpointermove = (e) => { if (!from || !this.corners) return; const p = this.map.unproject([e.clientX + from.dx, e.clientY + from.dy - mapTop()]); this.corners[i] = [p.lng, p.lat]; this.draw(); this.onCorners(); };
    h.onpointerup = h.onpointercancel = () => { from = null; };
    h.onkeydown = (e) => {
      if (!this.corners) return;
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (d) {
        const s = this.map.project(this.corners[i]), step = e.shiftKey ? 20 : 4, p = this.map.unproject([s.x + d[0] * step, s.y + d[1] * step]);
        this.corners[i] = [p.lng, p.lat]; this.draw(); this.onCorners();
      } else if (e.key === 'Delete' || e.key === 'Backspace') { this.corners.splice(i, 1); this.changed(); (this.handles[Math.max(0, i - 1)] ?? $('plots-title')).focus(); } else return;
      e.preventDefault();
    };
    return h;
  }
}
