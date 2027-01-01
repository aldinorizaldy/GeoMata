/** "Report this area": a box to move and resize, and the numbers, trend and downloads for it alone. */
import type { Map as GlMap } from 'maplibre-gl';
import { askPage, type Ask, type AskHooks } from './ask';
import { $, el } from './dom';
import type { Land } from './full';
import { boxGrid, edges, fitSize, placeAt, pullCorner } from './lib/box';
import { corners, type Aoi } from './lib/grid';
import { keepSheet, mapTop, roomBeside } from './room';
import { num } from './lib/text';

interface Hooks extends AskHooks {
  /** The box opened, moved or closed. */
  moved(): void;
}

const km = (m: number) => `${num(m / 1000)} × ${num(m / 1000)} km`;

export class Area {
  /** The box on the map. Null while closed. */
  aoi: Aoi | null = null;
  private ask: Ask;
  private svg = document.querySelector<SVGSVGElement>('#box svg')!;

  constructor(private map: GlMap, private hooks: Hooks) {
    this.ask = askPage(hooks);
    map.on('move', () => this.draw());
    map.on('resize', () => this.draw());
    for (const h of document.querySelectorAll<HTMLElement>('#box button')) this.bindHandle(h);
    $('area-close').onclick = () => this.close();
    // The panel grows and shrinks, and on a phone the buttons above it move along.
    keepSheet($('area'));
  }

  private land(): Land { return { aoi: this.aoi!, shape: null, hectares: this.aoi!.size ** 2 / 10_000, name: null }; }

  /** Opens a box at a place, or in the middle of the screen. */
  open(aoi?: Aoi) {
    $('area').hidden = $('box').hidden = false;
    document.body.classList.add('reporting');
    $<HTMLInputElement>('name').value = '';
    if (aoi) this.aoi = aoi;
    else {
      const p = roomBeside($('area')), { clientWidth: w, clientHeight: h } = this.map.getContainer();
      const mid = this.map.unproject([(p.left + w - p.right) / 2, (p.top + h - p.bottom) / 2]).wrap();
      const across = (40_075_016 * Math.cos((mid.lat * Math.PI) / 180)) / (512 * 2 ** this.map.getZoom()) * Math.min(w - p.left - p.right, h - p.top - p.bottom);
      this.aoi = placeAt({ lon: 0, lat: 0, size: Math.max(1000, Math.floor(fitSize(across * 0.7) / 500) * 500) }, mid.lng, mid.lat);
    }
    this.ask.open({ panel: $('area'), host: $('area'), land: () => (this.aoi ? this.land() : null), changed: () => { $('area-help').hidden = this.ask.full.made; this.draw(); }, started: () => { this.hooks.moved(); /* The panel is taller now, so the box may need another place on the screen. */ requestAnimationFrame(() => this.fit()); } });
    this.fit();
    this.hooks.moved();
  }

  close() {
    if (!this.aoi) return;
    this.aoi = null;
    this.ask.close();
    $('area').hidden = $('box').hidden = true;
    document.body.classList.remove('reporting');
    this.hooks.moved();
  }

  /** The map shows something else. */
  sync() { if (this.aoi) this.ask.sync(); }

  /** Brings the box into view, unless it already is and has a good size there. */
  private fit() {
    const { map, aoi } = this;
    if (!aoi) return;
    const [w, s, e, n] = edges(aoi), p = roomBeside($('area')), c = map.getContainer(), a = map.project([w, n]), b = map.project([e, s]);
    const wide = Math.min(c.clientWidth - p.left - p.right, c.clientHeight - p.top - p.bottom);
    if (a.x >= p.left - 14 && a.y >= p.top - 14 && b.x <= c.clientWidth - p.right + 14 && b.y <= c.clientHeight - p.bottom + 14 && b.x - a.x > wide * 0.35) return;
    map.fitBounds([[w, s], [e, n]], { padding: p, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500 });
  }

  private draw() {
    const { map, aoi } = this;
    if (!aoi) return;
    // Once measured, the box is drawn exactly where the numbers were taken.
    const g = this.ask.grid ?? boxGrid(aoi), turn = 360 * Math.round((map.getCenter().lng - aoi.lon) / 360);
    const c = corners(g).map(([lon, lat]) => map.project([lon + turn, lat])), points = c.map((p) => `${p.x},${p.y}`).join(' ');
    this.svg.querySelectorAll('polygon').forEach((p) => p.setAttribute('points', points));
    const spots = [...c, { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2 }];
    document.querySelectorAll<HTMLElement>('#box button').forEach((h, i) => { h.style.left = `${spots[i].x}px`; h.style.top = `${spots[i].y}px`; });
    $('area-size').replaceChildren(el('b', { textContent: `${num(aoi.size ** 2 / 10_000)} ha` }), ` · ${km(aoi.size)}`);
  }

  private set(aoi: Aoi) {
    this.aoi = aoi;
    this.ask.moved();
  }

  /** The first four handles are corners. The last one moves the whole box. */
  private bindHandle(h: HTMLElement) {
    const i = [...document.querySelectorAll('#box button')].indexOf(h);
    let from: { x: number; y: number; aoi: Aoi; dx: number; dy: number } | null = null;
    h.onpointerdown = (e) => {
      if (!this.aoi) return;
      h.setPointerCapture(e.pointerId);
      const r = h.getBoundingClientRect();
      from = { x: e.clientX, y: e.clientY, aoi: this.aoi, dx: r.x + r.width / 2 - e.clientX, dy: r.y + r.height / 2 - e.clientY };
      e.preventDefault();
    };
    h.onpointermove = (e) => {
      if (!from) return;
      if (i < 4) {
        const p = this.map.unproject([e.clientX + from.dx, e.clientY + from.dy - mapTop()]).wrap();
        this.set(pullCorner(from.aoi, i, p.lng, p.lat));
      } else {
        const c = this.map.project([from.aoi.lon + 360 * Math.round((this.map.getCenter().lng - from.aoi.lon) / 360), from.aoi.lat]);
        const p = this.map.unproject([c.x + e.clientX - from.x, c.y + e.clientY - from.y]);
        this.set(placeAt(from.aoi, p.lng, p.lat));
      }
    };
    h.onpointerup = h.onpointercancel = () => { if (from && this.aoi !== from.aoi) { this.fit(); this.hooks.moved(); } from = null; };
    h.onkeydown = (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!d || !this.aoi) return;
      e.preventDefault();
      const a = this.aoi, step = a.size / 20 / 111_320;
      this.set(i < 4 ? { ...a, size: fitSize(a.size + 100 * (d[0] + d[1])) } : placeAt(a, a.lon + (d[0] * step) / Math.cos((a.lat * Math.PI) / 180), a.lat + d[1] * step));
      this.hooks.moved();
    };
  }
}
