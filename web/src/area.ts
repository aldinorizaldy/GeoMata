/** "Report this area": a box to move and resize, and the numbers, trend and downloads for it alone. */
import type { Map as GlMap } from 'maplibre-gl';
import { Checklist } from './choose';
import { $, el } from './dom';
import { longDate } from './format';
import { fullReport, landRes, type Full, type FullHooks, type Land, type Showing } from './full';
import { boxGrid, edges, fitSize, placeAt, pullCorner } from './lib/box';
import { corners, makeGrid, type Aoi } from './lib/grid';
import { megabytesForExtras, megabytesForReport, megabytesPerDate } from './lib/series';
import { findClear, imagesFor, resolveTile, type Look } from './lib/scenes';
import { today } from './link';
import { keepSheet, roomBeside } from './room';
import { mb, SeriesPanel } from './series';

interface Hooks extends FullHooks {
  /** The clearest image was looked up, because the map had none yet. */
  found(day: string, clear: number, hazy: boolean): void;
  /** The box opened, moved or closed. */
  moved(): void;
  /** Asks for a second date. */
  compare(): void;
}

type Ways = 'one' | 'two' | 'several';
const WAYS: Record<Ways, string> = { one: 'One date', two: 'Two dates', several: 'Multiple dates' };

/** Two dates are on the map, of photos or of radar. */
const pairOn = (s: Showing) => !!s.then || s.radar?.length === 2;

const km = (m: number) => `${m / 1000} × ${m / 1000} km`;

export class Area {
  /** The box on the map. Null while closed. */
  aoi: Aoi | null = null;
  private full: Full;
  private key = '';
  /** How many dates the report is about. */
  private ways: Ways = 'one';
  private series: SeriesPanel;
  private list: Checklist;
  private svg = document.querySelector<SVGSVGElement>('#box svg')!;

  constructor(private map: GlMap, private hooks: Hooks) {
    this.full = fullReport(hooks);
    this.series = new SeriesPanel({
      aoi: () => this.aoi, shape: () => null, name: () => this.full.name, own: () => hooks.showing().own, fires: hooks.fires, hectares: () => (this.aoi ? this.aoi.size ** 2 / 10_000 : 0),
      go: hooks.go, changed: (p) => { if (p.done) void this.full.several(this.land(), p); else this.full.reset(); this.showWays(); },
    });
    this.list = new Checklist({ dates: () => (this.ways === 'two' && pairOn(hooks.showing()) ? 2 : 1), own: () => hooks.showing().own?.formula ?? null, changed: () => this.showWays(), fires: hooks.fires });
    $('area-parts').append(this.list.box);
    $('area-series').append(this.series.box);
    $('area-ways').append(...(Object.keys(WAYS) as Ways[]).map((w) => { const b = el('button', { type: 'button', textContent: WAYS[w], onclick: () => this.choose(w) }); b.dataset.way = w; return b; }));
    map.on('move', () => this.draw());
    map.on('resize', () => this.draw());
    for (const h of document.querySelectorAll<HTMLElement>('#box button')) this.bindHandle(h);
    $('area-close').onclick = () => this.close();
    $('area-make').onclick = () => void this.make();
    // The panel grows and shrinks, and on a phone the buttons above it move along.
    keepSheet($('area'));
  }

  /** One or two dates are reported. Many dates have a report of their own once they are read. */
  private get made() { return this.full.made && this.ways !== 'several'; }
  private land(): Land { return { aoi: this.aoi!, shape: null, hectares: this.aoi!.size ** 2 / 10_000, name: null }; }

  /** Opens a box at a place, or in the middle of the screen. */
  open(aoi?: Aoi) {
    $('area').hidden = $('box').hidden = false;
    document.body.classList.add('reporting');
    $<HTMLInputElement>('name').value = '';
    this.full.into($('area'), () => { if (this.ways === 'several') this.series.back(); else this.reset(); $('area').scrollTop = 0; });
    if (aoi) this.aoi = aoi;
    else {
      const p = roomBeside($('area')), { clientWidth: w, clientHeight: h } = this.map.getContainer();
      const mid = this.map.unproject([(p.left + w - p.right) / 2, (p.top + h - p.bottom) / 2]).wrap();
      const across = (40_075_016 * Math.cos((mid.lat * Math.PI) / 180)) / (512 * 2 ** this.map.getZoom()) * Math.min(w - p.left - p.right, h - p.top - p.bottom);
      this.aoi = placeAt({ lon: 0, lat: 0, size: Math.max(1000, Math.floor(fitSize(across * 0.7) / 500) * 500) }, mid.lng, mid.lat);
    }
    this.compared = pairOn(this.hooks.showing());
    this.ways = this.compared ? 'two' : 'one';
    this.reset();
    this.fit();
    this.hooks.moved();
  }

  close() {
    if (!this.aoi) return;
    this.aoi = null;
    this.reset();
    $('area').hidden = $('box').hidden = true;
    document.body.classList.remove('reporting');
    this.hooks.moved();
  }

  private choose(w: Ways) {
    this.ways = w;
    this.reset();
    if (w === 'two' && !pairOn(this.hooks.showing())) this.hooks.compare();
    this.fit();
  }

  /** Marks the choice of dates, and says what will be read. */
  private showWays() {
    const s = this.hooks.showing(), several = this.ways === 'several';
    $('area-ways').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.way === this.ways)));
    $('area-series').hidden = !several;
    $('area-help').hidden = this.full.made;
    $('area-make').hidden = $('area-parts').hidden = several || this.made;
    this.list.draw();
    const { parts } = this.list;
    $<HTMLButtonElement>('area-make').disabled = !parts.length || (this.ways === 'two' && !pairOn(s));
    $('area-two').hidden = several || this.made || (this.ways === 'one' && !s.day && !s.radar);
    const on = s.radar ? `. Radar, if ticked, is of ${this.radarOf(s).map((r) => r.day).sort().map(longDate).join(' and ')}, as on the map.` : ', as on the map.';
    $('area-two').textContent = this.ways === 'one' ? s.day ? `The image of ${longDate(s.day)}${on}` : `The clearest image near ${longDate(s.asked || today())}${s.radar ? on : '.'}` : s.then ? `${longDate(s.day < s.then ? s.day : s.then)} and ${longDate(s.day < s.then ? s.then : s.day)}${on}` : s.radar?.length === 2 ? `The clearest images near ${this.radarOf(s).map((r) => r.day).sort().map(longDate).join(' and ')}${on}` : 'Choose the second date under the date button.';
    if (this.aoi && !several && (this.ways === 'one' || pairOn(s))) { const g = boxGrid(this.aoi), n = this.ways === 'one' ? 1 : 2; $('area-two').append(` About ${mb(megabytesForReport(g, n) + n * megabytesPerDate(g, { plants: false, fire: true }) * Number(parts.includes('fire')) + megabytesForExtras(parts, n))} MB of data.`); }
  }

  /** The date, comparison or map changed. Numbers of another date must not stay on show. */
  sync() {
    if (!this.aoi) return;
    const s = this.hooks.showing();
    const pair = pairOn(s);
    if (pair && !this.compared && this.ways === 'one') this.ways = 'two';
    if (!pair && this.compared && this.ways === 'two') this.ways = 'one';
    this.compared = pair;
    if (this.made && this.key !== this.keyOf(s)) this.reset(); else this.showWays();
    this.full.follow();
  }

  /** One radar image for a report of one date, both for two. */
  private radarOf = (s: Showing) => (s.radar ?? []).slice(0, this.ways === 'two' ? 2 : 1);

  private compared = false;
  private keyOf = (s: Showing) => `${s.day} ${(this.ways === 'two' && s.then) || ''}${this.radarOf(s).map((r) => ` ${r.day}`).join('')}`;

  /** Stops the report and clears its numbers. The box stays. */
  private reset() {
    this.full.reset();
    this.series.reset();
    this.showWays();
    $('area').scrollTop = 0;
    this.draw();
  }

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
    const g = this.full.at?.grid ?? this.series.grid ?? boxGrid(aoi), turn = 360 * Math.round((map.getCenter().lng - aoi.lon) / 360);
    const c = corners(g).map(([lon, lat]) => map.project([lon + turn, lat])), points = c.map((p) => `${p.x},${p.y}`).join(' ');
    this.svg.querySelectorAll('polygon').forEach((p) => p.setAttribute('points', points));
    const spots = [...c, { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2 }];
    document.querySelectorAll<HTMLElement>('#box button').forEach((h, i) => { h.style.left = `${spots[i].x}px`; h.style.top = `${spots[i].y}px`; });
    $('area-size').replaceChildren(el('b', { textContent: `${(aoi.size ** 2 / 10_000).toLocaleString('en')} ha` }), ` · ${km(aoi.size)}`);
  }

  private set(aoi: Aoi) {
    this.aoi = aoi;
    if (this.full.made || this.ways === 'several') this.reset(); else { this.showWays(); this.draw(); }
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
        const p = this.map.unproject([e.clientX + from.dx, e.clientY + from.dy]).wrap();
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

  /** Finds the images on show over the box, and reports them. */
  async make() {
    const { aoi, full } = this;
    if (!aoi || !this.list.parts.length) return;
    this.reset();
    const s = this.hooks.showing(), asked = { ...s, then: this.ways === 'two' ? s.then : undefined }, res = landRes(this.land()), again = () => void this.make();
    this.key = this.keyOf(s);
    const stale = full.start(this.land(), asked.day ? 'Loading the image…' : 'Finding a clear image…', this.list.parts, this.radarOf(s));
    this.showWays();
    this.hooks.moved();
    // The panel is taller now, so the box may need another place on the screen.
    requestAnimationFrame(() => this.fit());
    try {
      const first = await resolveTile(aoi);
      if (stale()) return;
      if (!first) return full.fail('No satellite images here. Sentinel-2 covers land and coasts, not open ocean.', again);
      let at = { tile: first, grid: makeGrid(aoi, first, res) }, looks: Look[];
      if (this.ways === 'two' && !asked.then && s.radar) {
        // Only radar dates are known, so the clearest photo near each of them is taken.
        const best = await imagesFor(aoi, first, res, s.radar.map((r) => ({ date: r.day, exact: false })), today(), stale);
        if (stale()) return;
        if (!best) return full.fail('No clear photo was found near these dates. Try another date.', again);
        at = best.at;
        looks = best.looks.filter((l, i, all) => all.findIndex((x) => x.scene.id === l.scene.id) === i);
      } else if (asked.day) {
        const days = [asked.day, ...(asked.then ? [asked.then] : [])], best = await imagesFor(aoi, first, res, days.map((date) => ({ date, exact: true })));
        if (stale()) return;
        if (!best) return full.fail(`No single image covers this box on ${days.map(longDate).join(' and ')}. Move the box, or choose another date.`, again);
        ({ at, looks } = best);
      } else {
        const l = await findClear(at.tile, at.grid, asked.asked, today(), stale);
        if (stale()) return;
        if (!l || l.clear < 0.05) return full.fail(`No clear image within six months of ${longDate(asked.asked)}. Try another date.`, again);
        this.key = this.keyOf({ ...s, day: l.scene.date });
        looks = [l];
        this.hooks.found(l.scene.date, l.clear, l.hazy);
      }
      const done = full.show(at, looks, stale, again);
      this.draw();
      await done;
    } catch (e) {
      if (stale()) return;
      console.error(e);
      full.fail('The report could not be loaded. Check your connection and try again.', again);
    }
  }
}
