/** "Report this area": a box to move and resize, and the numbers, trend and downloads for it alone. */
import type { Map as GlMap } from 'maplibre-gl';
import { readPhoto, SiteData, type Own } from './data';
import { $, el, note } from './dom';
import { hectares, longDate, percent } from './format';
import { boxGrid, boxRes, edges, fitSize, placeAt, pullCorner } from './lib/box';
import { corners, isSouth, makeGrid, tileAt, toUtm, type Aoi, type Grid, type MgrsTile } from './lib/grid';
import { findClear, imagesFor, resolveTile, type Look } from './lib/scenes';
import { today, type LayerId } from './link';
import { keepSheet, roomBeside } from './room';
import { renderReport } from './report';
import { Save } from './save';
import { SeriesPanel } from './series';
import { TrendPanel } from './trend-panel';

/** What the map shows now. */
export interface Showing { day: string; /** The date to search near when no photo was chosen yet. */ asked: string; then?: string; layer: LayerId; year: number; own: Own | null }

interface Hooks {
  showing(): Showing;
  /** The clearest image was looked up, because the map had none yet. */
  found(day: string, clear: number, hazy: boolean): void;
  /** The box opened, moved or closed. */
  moved(): void;
  link(): string;
  /** Another value to count hectares above on the custom map. */
  above(v: number): void;
  /** Asks for a second date. */
  compare(): void;
}

type Ways = 'one' | 'two' | 'several';
const WAYS: Record<Ways, string> = { one: 'One date', two: 'Two dates', several: 'Several dates' };

const km = (m: number) => `${m / 1000} × ${m / 1000} km`;
const degrees = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(5)}° ${v < 0 ? neg : pos}`;

export class Area {
  /** The box on the map. Null while closed. */
  aoi: Aoi | null = null;
  /** True from the moment a report was asked for until something it depends on changes. */
  made = false;
  private run = 0;
  private key = '';
  private at?: { tile: MgrsTile; grid: Grid };
  private data: SiteData = new SiteData(() => { renderReport(this.data); this.save?.update(); });
  private trend = new TrendPanel(() => this.at ?? null);
  private save?: Save;
  /** How many dates the report is about. */
  private ways: Ways = 'one';
  private series: SeriesPanel;
  private svg = document.querySelector<SVGSVGElement>('#box svg')!;

  constructor(private map: GlMap, private hooks: Hooks) {
    this.save = new Save(this.data, this.trend, () => this.measured(), () => hooks.link());
    this.series = new SeriesPanel({
      aoi: () => this.aoi, shape: () => null, name: () => '', formula: () => hooks.showing().own?.formula ?? null, hectares: () => (this.aoi ? this.aoi.size ** 2 / 10_000 : 0),
      go: (lng, lat) => map.easeTo({ center: [lng, lat], zoom: Math.max(14, map.getZoom()), padding: roomBeside($('area')) }),
    });
    $('area-series').append(this.series.box);
    $('area-ways').append(...(Object.keys(WAYS) as Ways[]).map((w) => { const b = el('button', { type: 'button', textContent: WAYS[w], onclick: () => this.choose(w) }); b.dataset.way = w; return b; }));
    this.data.onAbove = (v) => { hooks.above(v); this.sync(); };
    map.on('move', () => this.draw());
    map.on('resize', () => this.draw());
    for (const h of document.querySelectorAll<HTMLElement>('#box button')) this.bindHandle(h);
    $('area-close').onclick = () => this.close();
    $('area-make').onclick = () => void this.make();
    $('share').onclick = async () => {
      const b = $('share');
      try { await navigator.clipboard.writeText(hooks.link()); b.textContent = 'Link copied'; } catch { b.textContent = 'Copy it from the address bar'; }
      setTimeout(() => { b.textContent = 'Copy link'; }, 2500);
    };
    // The panel grows and shrinks, and on a phone the buttons above it move along.
    keepSheet($('area'));
  }

  /** The box the saved files describe, with the map now on show. */
  private measured(): Aoi | null {
    this.sync();
    return this.made ? this.aoi : null;
  }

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
    this.compared = !!this.hooks.showing().then;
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
    if (w === 'two' && !this.hooks.showing().then) this.hooks.compare();
    this.fit();
  }

  /** Marks the choice of dates, and says what will be read. */
  private showWays() {
    const s = this.hooks.showing(), several = this.ways === 'several';
    $('area-ways').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.way === this.ways)));
    $('area-series').hidden = !several;
    $('area-help').hidden = several || this.made;
    $('area-make').hidden = several || this.made;
    $<HTMLButtonElement>('area-make').disabled = this.ways === 'two' && !s.then;
    $('area-two').hidden = several || this.made || (this.ways === 'one' && !s.day);
    $('area-two').textContent = this.ways === 'one' ? `The image of ${longDate(s.day || today())}, as on the map.` : s.then ? `${longDate(s.day < s.then ? s.day : s.then)} and ${longDate(s.day < s.then ? s.then : s.day)}, as on the map.` : 'Choose the second date at the top of the map.';
  }

  /** The date, comparison or map changed. Numbers of another date must not stay on show. */
  sync() {
    if (!this.aoi) return;
    const s = this.hooks.showing();
    if (s.then && !this.compared && this.ways === 'one') this.ways = 'two';
    if (!s.then && this.compared && this.ways === 'two') this.ways = 'one';
    this.compared = !!s.then;
    if (this.made && this.key !== this.keyOf(s)) this.reset(); else this.showWays();
    if (!this.made) return;
    const other = this.data.id !== s.layer;
    if (other) this.data.select(s.layer);
    this.data.setOwn(s.own);
    if (s.layer === 'custom') this.data.askOwn();
    if (s.layer === 'fire') this.data.askFire();
    // The numbers of a custom map are only there while it is on show.
    if (other) this.data.changedMap();
    if (s.layer === 'cover' && s.year && this.data.years.includes(s.year)) this.data.chooseYear(s.year);
    // Asking for the picture starts the one band that only the built-up map needs.
    if (s.layer === 'ndbi') this.data.shown();
  }

  private compared = false;
  private keyOf = (s: Showing) => `${s.day} ${(this.ways === 'two' && s.then) || ''}`;

  /** Stops the report and clears its numbers. The box stays. */
  private reset() {
    this.run++;
    this.made = false;
    this.at = undefined;
    this.data.comparing = false;
    this.data.setThen();
    this.data.begin();
    $('area-out').hidden = true;
    $('area-help').hidden = false;
    this.series.reset();
    this.showWays();
    $('image').replaceChildren();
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
    const g = this.at?.grid ?? boxGrid(aoi), turn = 360 * Math.round((map.getCenter().lng - aoi.lon) / 360);
    const c = corners(g).map(([lon, lat]) => map.project([lon + turn, lat])), points = c.map((p) => `${p.x},${p.y}`).join(' ');
    this.svg.querySelectorAll('polygon').forEach((p) => p.setAttribute('points', points));
    const spots = [...c, { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2 }];
    document.querySelectorAll<HTMLElement>('#box button').forEach((h, i) => { h.style.left = `${spots[i].x}px`; h.style.top = `${spots[i].y}px`; });
    $('area-size').replaceChildren(el('b', { textContent: `${(aoi.size ** 2 / 10_000).toLocaleString('en')} ha` }), ` · ${km(aoi.size)}`);
  }

  private set(aoi: Aoi) {
    this.aoi = aoi;
    if (this.made || this.ways === 'several') this.reset(); else this.draw();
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

  private fail(text: string) {
    $('image').replaceChildren(el('p', { className: 'warn', textContent: text }), el('button', { type: 'button', textContent: 'Try again', onclick: () => void this.make() }));
  }

  /** Reads the images and fills in the report. */
  async make() {
    const { aoi, data } = this;
    if (!aoi) return;
    this.reset();
    const me = ++this.run, stale = () => me !== this.run, s = this.hooks.showing(), asked = { ...s, then: this.ways === 'two' ? s.then : undefined };
    this.made = true;
    this.key = this.keyOf(s);
    const say = (text: string) => { const p = note(text); p.classList.add('busy'); p.setAttribute('role', 'status'); $('image').querySelector('.busy')?.remove(); $('image').append(p); };
    $('area-out').hidden = false;
    $('area-help').hidden = true;
    this.showWays();
    say(asked.day ? 'Loading the image…' : 'Finding a clear image…');
    data.id = asked.layer;
    this.hooks.moved();
    // The panel is taller now, so the box may need another place on the screen.
    requestAnimationFrame(() => this.fit());
    try {
      const first = await resolveTile(aoi);
      if (stale()) return;
      if (!first) return this.fail('No satellite images here. Sentinel-2 covers land and coasts, not open ocean.');
      let at = { tile: first, grid: makeGrid(aoi, first, boxRes(aoi.size)) }, looks: Look[];
      if (asked.day) {
        const days = [asked.day, ...(asked.then ? [asked.then] : [])], best = await imagesFor(aoi, first, boxRes(aoi.size), days.map((date) => ({ date, exact: true })));
        if (stale()) return;
        if (!best) return this.fail(`No single image covers this box on ${days.map(longDate).join(' and ')}. Move the box, or choose another date.`);
        ({ at, looks } = best);
      } else {
        const l = await findClear(at.tile, at.grid, asked.asked, today(), stale);
        if (stale()) return;
        if (!l || l.clear < 0.05) return this.fail(`No clear image within six months of ${longDate(asked.asked)}. Try another date.`);
        this.key = `${l.scene.date} `;
        looks = [l];
        this.hooks.found(l.scene.date, l.clear, l.hazy);
      }
      this.at = at;
      this.draw();
      this.describe(looks, at.grid);
      say('Loading the numbers…');
      data.begin(at.grid);
      data.comparing = looks.length > 1;
      this.facts(aoi, tileAt(aoi.lon, aoi.lat));
      this.trend.reset(`${aoi.lat} ${aoi.lon} ${aoi.size}`, looks[0].scene.date);
      const [now, then] = await Promise.all(looks.map((l) => readPhoto(l.scene, l.hazy, at.grid)));
      if (stale()) return;
      data.setPhoto(now);
      if (then) data.setThen(then);
      this.sync();
      $('image').querySelector('.busy')?.remove();
    } catch (e) {
      if (stale()) return;
      console.error(e);
      this.fail('The report could not be loaded. Check your connection and try again.');
    }
  }

  private describe(looks: Look[], g: Grid) {
    $('image').replaceChildren(...looks.flatMap((l) => [
      el('h3', { textContent: longDate(l.scene.date) }),
      note(`${percent(l.clear)} of the area is clear · ${g.res} m per pixel`),
      ...[
        l.hazy && 'This image is hazy. Haze makes plants look less green than they are, so choose another date to judge vegetation.',
        l.clear < 0.8 && `Cloud, smoke, shadow or missing data hides ${percent(1 - l.clear)} of the area.`,
        !l.sure && 'The brightness of this image could not be confirmed, so its colours may be off.',
      ].filter((w): w is string => !!w).map((w) => el('p', { className: 'warn', textContent: w })),
    ]));
  }

  private facts(a: Aoi, t: MgrsTile) {
    const south = isSouth(t.band), [x, y] = toUtm(t.zone, south, a.lon, a.lat);
    $('facts').replaceChildren(...[
      ['Centre', `${degrees(a.lat, 'N', 'S')}, ${degrees(a.lon, 'E', 'W')}`],
      [`UTM ${t.zone}${south ? 'S' : 'N'}`, `${Math.round(x)} E, ${Math.round(y)} N`],
      ['Area', hectares(a.size ** 2 / 10_000)],
    ].map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
  }
}
