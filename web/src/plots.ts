/** "My plots": people add their own boundaries, and see for each plot what is there now and what changed. */
import type { Map as GlMap, MapMouseEvent } from 'maplibre-gl';
import { swatch } from './data';
import { $, el, note } from './dom';
import { EXAMPLE_PLOTS } from './exampleplots';
import { font, scaleBar } from './figure';
import { Checklist } from './choose';
import { fullReport, type Full, type FullHooks, type Land } from './full';
import { hectares, longDate, percent, shortDate } from './format';
import { differentSeasons, yearsBefore } from './lib/change';
import { fileName } from './lib/csv';
import { tileAt, toUtm, type MgrsTile } from './lib/grid';
import { classOf } from './lib/landcover';
import { cleanName, FileProblem, MOST_PLOTS, namesFrom, readPlots, type Found, type Values } from './lib/plotfile';
import { EVIDENCE, LOSS_NOTE, PLOT_CREDITS, plotsCsv, plotsGeoJson } from './lib/plotout';
import { blockOf, groupsOf, megabytesFor, SMALL_PLOT, squareOf, VERDICTS, verdictOf, type Result, type Shown, type Verdict } from './lib/plots';
import { around, boundsOf, extent, hectaresOf, mistakeIn, type Bounds, type Pt, type Shape } from './lib/shape';
import { FIRST_COUNTED, LAST_LOSS, recentLoss } from './lib/treeloss';
import { FIRST_DAY, isDay, today } from './link';
import { MARKS, PlotMap, type Mark } from './plotmap';
import { clearSaved } from './lib/saved';
import { forgetPlots, keepPlots, keptPlots } from './plotstore';
import type { Dates, Pictures, Report, Task } from './plots.worker';
import { block, lossBlock, table, warn, type Line } from './report';
import { keepSheet, roomBeside } from './room';
import { SeriesPanel } from './series';

interface Plot {
  id: number; name: string; shape: Shape | null; hectares: number; problem: string; spot?: Pt; values: Values;
  state: 'new' | 'waiting' | 'done' | 'failed';
  /** Why the last check failed. */
  failed?: string;
  result?: Result; pictures?: Pictures;
  /** The dates that were asked for, to know when a result is out of date. */
  asked?: string;
}

interface Hooks extends FullHooks {
  /** Brings a place into view, and with two images opens them side by side. */
  show(b: Bounds, room: ReturnType<typeof roomBeside>, images?: { now: Shown; before?: Shown }): void;
  /** The panel opened, so others have to make room. */
  opening(): void;
}

/** How many dates one plot is looked at. */
type Ways = 'one' | 'two' | 'several';
const WAYS: Record<Ways, string> = { one: 'One date', two: 'Two dates', several: 'Multiple dates' };

/** Set in localStorage only after "Remember on this device", so that the page knows to look. */
export const REMEMBER = 'geomata-plots';
const BEFORE_YEAR = 2020;
const PRIVATE = 'Your file stays on this device. The site only asks open archives for satellite images of the area.';
const phone = innerWidth <= 760;

const button = (textContent: string, onclick: () => void, className = '') => el('button', { type: 'button', textContent, onclick, className });
const measurable = (p: Plot) => !!p.shape && !p.problem;

export class Plots {
  private plots: Plot[] = [];
  private view: 'list' | 'draw' | number = 'list';
  private count = 0;
  private lines: PlotMap;
  private body = $('plots-body');
  private notes: { text: string; bad?: boolean }[] = [];
  /** Lets the visitor choose the column with the names of the file that was just added. */
  private naming: { ids: number[]; columns: string[]; column: string } | null = null;
  private now = { date: today(), exact: false };
  private before: { date: string; exact: boolean; own: boolean } = { date: yearsBefore(today(), new Date().getFullYear() - BEFORE_YEAR), exact: false, own: false };
  private worker: Worker | null = null;
  private run = { total: 0, done: 0, bytes: 0, step: '' };
  private remember = false;
  private ways: Ways = 'two';
  private series: SeriesPanel;
  private ticks: Checklist;
  private go: HTMLButtonElement | null = null;
  private full: Full;
  /** What the report on show is about, so that drawing the page again does not start it anew. */
  private reported = '';
  private single = { date: today(), exact: false };
  private end = $('plots-end');
  private pick = el('input', { type: 'file', multiple: true, accept: '.kml,.kmz,.geojson,.json,.zip,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,application/geo+json,application/zip', className: 'sr', tabIndex: -1, ariaHidden: 'true' });

  constructor(map: GlMap, private hooks: Hooks) {
    const panel = $('plots');
    keepSheet(panel);
    this.lines = new PlotMap(map, () => roomBeside(panel));
    this.lines.onCorners = () => this.drawSoFar();
    const opened = () => this.plots.find((p) => p.id === this.view);
    this.full = fullReport(hooks);
    this.ticks = new Checklist({ dates: () => (this.ways === 'two' ? 2 : 1), own: () => hooks.showing().own?.formula ?? null, changed: () => this.ready(), fires: hooks.fires });
    this.series = new SeriesPanel({
      aoi: () => { const p = opened(); return p?.shape && measurable(p) ? squareOf(boundsOf(p.shape.flat())) : null; }, shape: () => opened()?.shape ?? null, name: () => opened()?.name ?? '', own: () => hooks.showing().own, fires: hooks.fires, hectares: () => opened()?.hectares ?? 0,
      go: hooks.go, changed: (s) => { const p = opened(); if (p && s.done) void this.full.several(this.landOf(p), s); else if (this.ways === 'several') this.full.reset(); },
    });
    $('plots-close').onclick = () => this.close();
    this.pick.onchange = () => { const f = [...this.pick.files ?? []]; this.pick.value = ''; void this.add(f); };
    panel.append(this.pick);
    addEventListener('beforeprint', () => { if ($('print').dataset.for === 'plots' && !this.printing) this.clearPrint(); });
    addEventListener('afterprint', () => { this.printing = false; document.title = this.title; });
  }

  get any() { return this.plots.length > 0; }

  /** The map shows something else. */
  sync() { if (!$('plots').hidden) this.full.follow(); }

  private landOf = (p: Plot): Land => ({ aoi: squareOf(boundsOf(p.shape!.flat())), shape: p.shape, hectares: p.hectares, get name() { return p.name; } });

  /** Plots kept from an earlier visit. */
  async restore() {
    try {
      const v = await keptPlots() as { version: number; plots: Plot[]; now: Plots['now']; before: Plots['before'] } | undefined;
      if (v?.version !== 1) return;
      this.remember = true;
      this.plots = v.plots; this.now = v.now; this.before = v.before;
      this.count = Math.max(0, ...this.plots.map((p) => p.id));
      this.notes = [{ text: `${this.plots.length} plot${this.plots.length === 1 ? '' : 's'} remembered on this device.` }];
      this.render();
    } catch (e) { console.warn('The remembered plots could not be opened.', e); }
  }

  open() {
    if (!$('plots').hidden) return;
    this.hooks.opening();
    $('plots').hidden = false;
    document.body.classList.add('reporting', 'plotting');
    this.full.into($('plots-report'), () => { if (this.ways === 'several') this.series.back(); else { this.full.reset(); this.reported = ''; this.render(); } this.body.querySelector('.parts')?.scrollIntoView({ block: 'nearest' }); });
    this.render();
    $('plots-title').focus();
  }

  /** Hides the panel. The plots stay on the map. */
  close() {
    if ($('plots').hidden) return;
    if (this.view === 'draw') this.endDrawing();
    $('plots').hidden = true;
    document.body.classList.remove('reporting', 'plotting');
    if (typeof this.view === 'number') this.view = 'list';
    this.clearSeries();
    this.paint();
    $('to-analyse').focus();
  }

  /** A tap on the map. True when it was meant for a plot. */
  tapped(e: MapMouseEvent): boolean {
    if (this.view === 'draw' && !$('plots').hidden) { this.lines.add([e.lngLat.lng, e.lngLat.lat]); return true; }
    const id = this.lines.at(e);
    if (id === null) return false;
    this.open();
    this.choose(id);
    return true;
  }

  // Adding plots

  async add(files: File[]) {
    if (!files.length) return;
    this.open();
    if (this.view === 'draw') this.endDrawing();
    this.view = 'list'; this.clearSeries(); this.notes = []; this.naming = null;
    let added: Plot[] = [];
    for (const f of files) {
      const about = files.length > 1 ? `${cleanName(f.name)}: ` : '';
      try {
        // One file is read fully before the next, so a phone never holds several.
        const r = await readPlots(new Uint8Array(await f.arrayBuffer()));
        const plots = r.plots.map((p) => this.make(p));
        added = [...added, ...plots];
        this.notes.push(...r.notes.map((text) => ({ text: about + text, bad: true })));
        if (r.unclear) this.naming = { ids: plots.map((p) => p.id), columns: r.columns, column: r.column };
      } catch (e) {
        console.warn(e);
        this.notes.push({ text: about + (e instanceof FileProblem ? e.message : 'This file could not be read. It may be damaged.'), bad: true });
      }
    }
    if (added.length) {
      const wrong = added.filter((p) => p.shape && p.problem).length, spots = added.filter((p) => !p.shape).length;
      this.notes.unshift({ text: `${added.length} plot${added.length === 1 ? '' : 's'} added.${wrong ? ` ${wrong} cannot be measured, see the list.` : ''}${spots ? ` ${spots} need${spots === 1 ? 's' : ''} a boundary.` : ''}` });
      this.plots.push(...added);
      this.lookAt(added);
    }
    this.changed();
  }

  private make(p: Pick<Found, 'name' | 'shape' | 'hectares' | 'problem' | 'spot' | 'values'>): Plot { return { id: ++this.count, state: 'new', name: p.name, shape: p.shape, hectares: p.hectares, problem: p.problem, spot: p.spot, values: p.values }; }

  /** Opens the panel with the invented plots. */
  examples() {
    this.open();
    if (this.view === 'draw') this.endDrawing();
    this.view = 'list'; this.clearSeries();
    const added = EXAMPLE_PLOTS.filter((e) => !this.plots.some((p) => p.name === e.name)).map((e) => this.make({ ...e, hectares: hectaresOf(e.shape), problem: '', values: {} }));
    this.notes = [{ text: 'Example plots: 6 near Siak in Riau, and 2 near Nusantara. They are invented and belong to nobody.' }];
    this.naming = null;
    this.plots.push(...added);
    this.lookAt(this.plots.filter((p) => EXAMPLE_PLOTS.some((e) => e.name === p.name)));
    this.changed();
  }

  /** Shows the plots, or the part around the first one when they lie far apart. */
  private lookAt(plots: Plot[]) {
    const all = plots.map((p) => this.boundsFor(p)).filter((b): b is Bounds => !!b);
    if (!all.length) return;
    const near = all.filter((b) => Math.max(...extent(around([all[0], b]))) < 60_000);
    requestAnimationFrame(() => this.hooks.show(around(near), roomBeside($('plots'))));
  }

  private boundsFor = (p: Plot): Bounds | null => (p.shape?.length ? boundsOf(p.shape.flat()) : p.spot ? [...p.spot, ...p.spot] as Bounds : null);

  // Drawing

  /** Opens the panel to draw a plot. */
  startDrawing() { this.open(); this.view = 'draw'; this.notes = []; document.body.classList.add('drawing'); this.lines.start(); this.render(); $('plots-title').focus(); }
  private endDrawing() { this.view = 'list'; document.body.classList.remove('drawing'); this.lines.stop(); }

  private drawSoFar() {
    if (this.view !== 'draw') return;
    const n = this.lines.corners?.length ?? 0, shape: Shape = n > 2 ? [[[...this.lines.corners!, this.lines.corners![0]]]] : [];
    const wrong = n > 2 ? mistakeIn(shape) : '', says = document.getElementById('draw-says');
    if (!says) return;
    says.textContent = n > 2 ? (wrong ? wrong.replace(/ Correct it in your map program.*$/, ' Move or remove a corner.') : `${n} corners, ${hectares(hectaresOf(shape))}`) : n ? `${n} corner${n > 1 ? 's' : ''}. A plot needs at least three.` : 'Tap the map at each corner of the plot.';
    says.classList.toggle('warn', !!wrong);
    $<HTMLButtonElement>('draw-undo').disabled = !n;
    $<HTMLButtonElement>('draw-done').disabled = n < 3 || !!wrong;
  }

  private finishDrawing() {
    const corners = this.lines.corners!, name = cleanName($<HTMLInputElement>('draw-name').value), shape: Shape = [[[...corners, corners[0]]]];
    // A map can be turned around the world more than once.
    const turn = 360 * Math.round(corners[0][0] / 360), at = shape.map((p) => p.map((r) => r.map(([x, y]): Pt => [x - turn, y])));
    const p = this.make({ name: name || `Plot ${this.plots.length + 1}`, shape: at, hectares: hectaresOf(at), problem: mistakeIn(at), values: {} });
    this.endDrawing();
    this.plots.push(p);
    this.notes = [{ text: `${p.name} added.` }];
    this.changed();
    $('plots-title').focus();
  }

  // Checking

  private get dates(): Dates { return { now: this.now, before: this.before.own ? { date: this.before.date, exact: this.before.exact } : { year: BEFORE_YEAR } }; }
  private get key() { return JSON.stringify(this.dates); }
  /** Plots without a result for the dates on show. */
  private todo = () => this.plots.filter((p) => measurable(p) && (p.state !== 'done' || p.asked !== this.key));

  private wrongDates(): string {
    if (this.now.date < FIRST_DAY || !isDay(this.now.date)) return `Choose a date from ${longDate(FIRST_DAY)} to today.`;
    if (this.before.own && !isDay(this.before.date)) return `Choose an earlier date from ${longDate(FIRST_DAY)} on.`;
    return this.before.own && this.before.date >= this.now.date ? 'The date before must be earlier than the date now.' : !this.before.own && Number(this.now.date.slice(0, 4)) <= BEFORE_YEAR ? 'Choose an earlier date to compare with.' : '';
  }

  private check(some: Plot[]) {
    if (this.worker || !some.length || this.wrongDates()) return;
    const asked = this.key, byId = new Map(some.map((p) => [p.id, p]));
    for (const p of some) Object.assign(p, { state: 'waiting', failed: undefined, result: undefined, pictures: undefined, asked });
    this.run = { total: some.length, done: 0, bytes: 0, step: 'Starting…' };
    this.notes = [];
    const w = this.worker = new Worker(new URL('./plots.worker.ts', import.meta.url), { type: 'module' });
    const end = () => {
      for (const p of byId.values()) if (p.state === 'waiting') Object.assign(p, { state: 'failed', failed: 'The check ended early. Check your connection and try again.' });
      if (this.worker === w) this.worker = null;
      w.terminate();
      const bad = [...byId.values()].filter((p) => p.state === 'failed').length;
      this.notes = [{ text: bad ? `${bad} plot${bad === 1 ? '' : 's'} could not be checked. Try ${bad === 1 ? 'it' : 'them'} again below.` : `Checked ${some.length} plot${some.length === 1 ? '' : 's'} with ${Math.max(1, Math.round(this.run.bytes / 1e6))} MB.`, bad: !!bad }];
      this.changed();
    };
    w.onerror = (e) => { console.error(e.message); end(); };
    w.onmessage = ({ data: m }: MessageEvent<Report>) => {
      if (this.worker !== w) return;
      if (m.type === 'end') return end();
      if (m.type === 'bytes') { this.run.bytes = m.bytes; return this.progress(); }
      if (m.type === 'step') { this.run.step = m.text; return this.progress(); }
      if (m.type === 'done') { const p = byId.get(m.id)!; Object.assign(p, { state: 'done', result: m.result, pictures: m.pictures }); this.run.done++; }
      if (m.type === 'failed') for (const id of m.ids) { Object.assign(byId.get(id)!, { state: 'failed', failed: m.why }); this.run.done++; }
      this.changed();
    };
    // Names stay here. The worker only gets what it needs to measure.
    const task: Task = { plots: some.map((p) => ({ id: p.id, shape: p.shape!, hectares: p.hectares, bounds: boundsOf(p.shape!.flat()) })), dates: this.dates, today: today(), lanes: phone ? 1 : 2 };
    w.postMessage(task);
    this.changed();
  }

  private stop() {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.plots) if (p.state === 'waiting') p.state = 'new';
    this.notes = [{ text: `Stopped after ${this.run.done} of ${this.run.total} plots. The results so far stay.` }];
    this.changed();
  }

  private progress() {
    const p = document.getElementById('plots-step');
    if (p) p.textContent = `${this.run.done} of ${this.run.total} plots checked, ${Math.round(this.run.bytes / 1e6)} MB. ${this.run.step}`;
    const bar = document.getElementById('plots-bar') as HTMLProgressElement | null;
    if (bar) bar.value = this.run.done;
  }

  /** Squares that will be read, for the expected size. */
  private squares(some: Plot[]): Bounds[] {
    const block = (p: { bounds: Bounds }) => { const b = p.bounds; try { return blockOf(tileAt((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) as MgrsTile, b); } catch { return ''; } };
    return groupsOf(some.map((p) => ({ bounds: boundsOf(p.shape!.flat()) })), block).map((g) => around(g.map((p) => p.bounds)));
  }

  // Changing plots

  private rename(p: Plot, name: string) { const n = cleanName(name); if (n && n !== p.name) { p.name = n; this.save(); this.paint(); } }

  private remove(p: Plot) {
    if (!confirm(`Delete "${p.name}"?`)) return;
    this.view = 'list'; this.clearSeries();
    this.plots = this.plots.filter((q) => q !== p);
    this.notes = [{ text: `${p.name} was deleted.` }];
    this.changed();
    $('plots-title').focus();
  }

  async forget() {
    if (!confirm('Remove all plots, results and saved satellite images from this page and from this device?')) return;
    this.worker?.terminate(); this.worker = null;
    this.clearSeries();
    this.plots = []; this.view = 'list'; this.naming = null; this.remember = false;
    localStorage.removeItem(REMEMBER);
    this.clearPrint();
    let kept = false;
    // Saved images could show where the plots were.
    try { await forgetPlots(); await clearSaved(); } catch { kept = true; }
    this.notes = [kept ? { text: 'The plots left this page, but this browser did not remove everything it kept. Clear the data of this site in the browser settings.', bad: true } : { text: 'All plots and saved images were removed.' }];
    this.changed();
    $('plots-title').focus();
  }

  private saving = 0;
  private save() {
    clearTimeout(this.saving);
    if (!this.remember) return;
    this.saving = window.setTimeout(() => {
      if (!this.remember) return;
      const plots = this.plots.map((p) => (p.state === 'waiting' ? { ...p, state: 'new' as const } : p));
      keepPlots({ version: 1, plots, now: this.now, before: this.before }).catch((e) => { console.warn(e); this.notes = [{ text: 'This browser could not remember the plots. Private windows often do not allow it.', bad: true }]; this.remember = false; localStorage.removeItem(REMEMBER); this.render(); });
    }, 500);
  }

  private async setRemember(on: boolean) {
    this.remember = on;
    if (on) { localStorage.setItem(REMEMBER, '1'); this.save(); } else { clearTimeout(this.saving); localStorage.removeItem(REMEMBER); await forgetPlots().catch(() => {}); }
  }

  // Drawing the page

  private changed() { this.save(); this.render(); }
  private kindOf = (p: Plot): Verdict | null => (p.result ? verdictOf(p.result, p.hectares).kind : null);
  private markOf = (p: Plot): Mark => (p.problem || !p.shape ? 'problem' : this.kindOf(p) ?? 'new');
  private wordsOf(p: Plot): string {
    const k = this.kindOf(p);
    return !p.shape ? 'Needs a boundary' : p.problem ? 'Not measured' : k ? VERDICTS[k].name : p.state === 'waiting' ? 'Checking…' : p.state === 'failed' ? 'Could not be checked' : 'Not checked yet';
  }

  /** The most change first, then those that could not be compared, then the rest in their own order. */
  private sorted(): Plot[] {
    const rank = (p: Plot) => { const k = this.kindOf(p); return k === 'look' || k === 'same' ? 0 : k === 'unclear' ? 1 : p.problem || !p.shape ? 3 : 2; };
    const moved = (p: Plot) => (p.result ? p.result.less.ha + p.result.more.ha : 0);
    return [...this.plots].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? moved(b) - moved(a) : a.id - b.id));
  }

  private paint() {
    this.lines.set(this.plots.map((p) => ({ id: p.id, name: p.name, mark: this.markOf(p), words: this.kindOf(p) || p.problem ? this.wordsOf(p) : hectares(p.hectares), shape: p.shape, spot: p.spot, bounds: this.boundsFor(p) })), typeof this.view === 'number' ? this.view : 0);
    for (const b of document.querySelectorAll<HTMLElement>('.my-plots')) { b.hidden = !this.any; b.textContent = `My plots (${this.plots.length})`; }
    for (const b of document.querySelectorAll<HTMLElement>('.if-plots')) b.hidden = !this.any;
  }

  private badge(p: Plot) {
    const m = this.markOf(p), b = el('span', { className: `badge ${m}` }, el('i', { textContent: MARKS[m].sign, ariaHidden: 'true' }), this.wordsOf(p));
    return b;
  }

  private render() {
    this.paint();
    if ($('plots').hidden) return;
    $('plots').querySelector<HTMLElement>('.to-hub')!.hidden = this.view !== 'list';
    const p = typeof this.view === 'number' ? this.plots.find((q) => q.id === this.view) : undefined;
    if (typeof this.view === 'number' && !p) this.view = 'list';
    // Results come in while someone may be typing or tabbing, so the place is kept.
    const active = document.activeElement as HTMLElement | null, key = active?.dataset.key, top = $('plots').scrollTop, inside = !!active && (this.body.contains(active) || this.end.contains(active));
    if (active && (this.body.contains(active) || this.end.contains(active)) && active.matches('input[type=date], #plot-name, #draw-name')) { this.progress(); if (this.worker || this.view === 'draw') return; }
    $('plots-title').textContent = p ? p.name : this.view === 'draw' ? 'Draw a plot' : 'My plots';
    this.body.replaceChildren(...(p ? this.onePlot(p) : this.view === 'draw' ? this.drawing() : this.list()));
    this.end.replaceChildren(...(p ? this.owning(p) : []));
    $('plots').scrollTop = top;
    // The button that was used may be gone, and then the keyboard would start again at the top of the page.
    if (inside) (key ? this.body.querySelector<HTMLElement>(`[data-key="${key}"]:not(:disabled)`) ?? $('plots-title') : $('plots-title')).focus({ preventScroll: true });
    if (this.view === 'draw') this.drawSoFar();
  }

  private says() { const box = el('div', { className: 'says' }, ...this.notes.map((n) => (n.bad ? warn(n.text) : note(n.text)))); box.setAttribute('role', 'status'); return box; }

  private adders() {
    return el('div', { className: 'adders' }, button('Add a file', () => this.pick.click(), this.any ? '' : 'main'), button('Draw a plot', () => this.startDrawing()), button('Try example plots', () => this.examples()));
  }

  private list(): Node[] {
    if (!this.any) return [
      note('Add your own plot boundaries. See for each plot what is there now, and what changed.'), this.says(), this.adders(),
      note(PRIVATE), note(`KML, KMZ, GeoJSON or a zipped Shapefile, up to ${MOST_PLOTS} plots in a file, each at most 9 km wide and high. On a computer you can also drop the file on the map.`), note(EVIDENCE),
    ];
    const plots = this.sorted(), checked = plots.filter((p) => p.result), out: Node[] = [this.says()];
    if (this.naming) out.push(this.chooseColumn(this.naming));
    // Once all is checked, the results matter more than the dates.
    const ready = checked.length > 0 && !this.worker && !this.todo().length;
    if (!ready) out.push(this.checker());
    if (checked.length) out.push(this.summary());
    const rows = el('ul', { className: 'plotlist' }, ...plots.map((p) => {
      const r = p.result, line = r ? (this.kindOf(p) === 'unclear' ? verdictOf(r, p.hectares).why : `Less green ${hectares(r.less.ha)} (${percent(r.less.share)}), greener ${hectares(r.more.ha)}${r.loss ? `, tree loss ${hectares(recentLoss(r.loss))}` : ''}`) : p.problem.replace(/^Needs a boundary\. /, '') || p.failed || '';
      const b = el('button', { type: 'button', onclick: () => this.choose(p.id) }, el('b', { textContent: p.name }), el('span', { className: 'size', textContent: measurable(p) ? hectares(p.hectares) : '' }), ...(p.state === 'new' && !p.problem && !checked.length ? [] : [this.badge(p)]), ...(line ? [el('span', { className: 'line', textContent: line })] : []));
      b.dataset.key = `plot-${p.id}`;
      return el('li', {}, b);
    }));
    out.push(rows);
    if (checked.length) out.push(this.saving_(), this.rules());
    if (ready) out.push(el('h2', { textContent: 'Other dates' }), this.checker());
    out.push(el('h2', { textContent: 'Add more plots' }), this.adders(), note(PRIVATE));
    const keep = el('input', { type: 'checkbox', checked: this.remember, onchange: () => void this.setRemember(keep.checked) });
    keep.dataset.key = 'remember';
    out.push(el('label', { className: 'choice' }, keep, el('span', { textContent: 'Remember on this device' })), button('Forget my plots', () => void this.forget()),
      note('Without this, your plots are gone when you close the page. A copied link shows only the map position and dates, never your plots.'),
      note(EVIDENCE), note(PLOT_CREDITS));
    return out;
  }

  private chooseColumn(n: NonNullable<Plots['naming']>): Node {
    const s = el('select', { id: 'plot-column' }, new Option('Number them', '', false, !n.column), ...n.columns.map((c) => {
      const first = this.plots.filter((p) => n.ids.includes(p.id)).map((p) => cleanName(p.values[c])).find(Boolean) ?? '';
      return new Option(`${cleanName(c)}, such as "${first.slice(0, 24)}"`, c, false, c === n.column);
    }));
    s.dataset.key = 'column';
    s.onchange = () => {
      n.column = s.value;
      const some = this.plots.filter((p) => n.ids.includes(p.id)), names = namesFrom(some.map((p) => p.values), s.value);
      some.forEach((p, i) => { p.name = names[i]; });
      this.changed();
    };
    return el('label', { className: 'field', htmlFor: 'plot-column' }, 'Which column holds the plot name?', s);
  }

  private checker(): Node {
    const todo = this.todo(), wrong = this.wrongDates(), any = this.plots.some(measurable), checked = this.plots.some((p) => p.result);
    if (this.worker) {
      const bar = el('progress', { id: 'plots-bar', max: this.run.total, value: this.run.done }), step = el('p', { id: 'plots-step', className: 'note busy' }), b = button('Stop', () => this.stop());
      step.setAttribute('role', 'status'); bar.setAttribute('aria-label', 'Plots checked'); b.dataset.key = 'stop';
      requestAnimationFrame(() => this.progress());
      return el('section', { className: 'checker' }, bar, step, b);
    }
    if (!any) return note('None of these plots can be measured yet.');
    const date = (title: string, which: 'now' | 'before') => {
      const v = this[which], input = el('input', { type: 'date', value: v.date, min: FIRST_DAY, max: today() }), only = el('input', { type: 'checkbox', checked: v.exact });
      input.dataset.key = `date-${which}`; only.dataset.key = `only-${which}`;
      const set = () => {
        if (which === 'before' && (this.before.own || input.value !== this.before.date || only.checked)) this.before.own = true;
        v.date = input.value; v.exact = only.checked;
        if (which === 'now' && !this.before.own && isDay(v.date) && Number(v.date.slice(0, 4)) > BEFORE_YEAR) this.before.date = yearsBefore(v.date, Number(v.date.slice(0, 4)) - BEFORE_YEAR);
        this.changed();
      };
      // A date being typed changes with every key, so it counts once the field is left.
      input.onblur = () => { if (input.value !== v.date) requestAnimationFrame(set); };
      input.onchange = () => { if (document.activeElement !== input || phone) set(); };
      input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
      only.onchange = set;
      return el('fieldset', {}, el('label', { className: 'field' }, title, input), el('label', { className: 'choice' }, only, el('span', { textContent: 'Only this exact day' })));
    };
    const mb = todo.length ? megabytesFor(this.squares(todo)) : 0;
    const b = button(!todo.length ? 'All plots are checked' : checked ? `Check ${todo.length} plot${todo.length === 1 ? '' : 's'}` : 'Check plots', () => this.check(todo), 'main');
    b.disabled = !todo.length || !!wrong; b.dataset.key = 'check';
    return el('section', { className: 'checker' },
      el('div', { className: 'pair' }, date('Before', 'before'), date('Now', 'now')),
      note(`Each time the clearest image near the date is used${this.before.own ? '' : `, before at the same time of year in ${BEFORE_YEAR}`}.`),
      ...(wrong ? [warn(wrong)] : todo.length ? [note(`About ${Math.max(5, Math.round(mb / 5) * 5)} MB of data for ${todo.length} plot${todo.length === 1 ? '' : 's'}. In cloudy places it can be more.`)] : []), b);
  }

  private summary(): Node {
    const n = (k: Verdict) => this.plots.filter((p) => this.kindOf(p) === k).length;
    return el('ul', { className: 'counts' }, ...(['look', 'same', 'unclear'] as const).map((k) => el('li', {}, el('b', { textContent: String(n(k)) }), ` ${VERDICTS[k].name}`)));
  }

  private rules(): Node {
    return el('details', {}, el('summary', { textContent: 'What the results mean' }), el('dl', { className: 'rules' }, ...(['look', 'same', 'unclear'] as const).map((k) => el('div', {}, el('dt', { textContent: VERDICTS[k].name }), el('dd', { textContent: VERDICTS[k].rule })))), note(LOSS_NOTE), note('Less green and greener mean that NDVI, a measure of green leaves, moved by more than 0.2.'));
  }

  private saving_(): Node {
    const all = button('Full table', () => this.fullTable()), out = el('div', { className: 'buttons' }, all,
      button('Summary (PDF)', () => void this.print(null)), button('Every plot (PDF)', () => void this.print(this.sorted().filter((p) => p.result))),
      button('Table (CSV)', () => this.download(plotsCsv(this.sorted()), 'text/csv;charset=utf-8', 'csv')), button('Map file (GeoJSON)', () => this.download(plotsGeoJson(this.plots), 'application/geo+json', 'geojson')));
    all.dataset.key = 'table';
    return el('section', {}, el('h2', { textContent: 'See and save' }), out, el('p', { id: 'plots-saved', className: 'note', ariaLive: 'polite' }));
  }

  private drawing(): Node[] {
    const says = el('p', { id: 'draw-says', className: 'note' });
    says.setAttribute('role', 'status');
    const undo = button('Undo', () => this.lines.undo()), done = button('Finish', () => this.finishDrawing(), 'main');
    undo.id = 'draw-undo'; done.id = 'draw-done';
    const name = el('input', { id: 'draw-name', type: 'text', maxLength: 80, placeholder: `Plot ${this.plots.length + 1}`, enterKeyHint: 'done' });
    name.setAttribute('autocomplete', 'off');
    return [says, el('div', { className: 'buttons' }, button('Add corner at cross', () => this.lines.add(this.lines.middle())), undo, button('Cancel', () => { this.endDrawing(); this.render(); $('plots-title').focus(); }), done),
      el('label', { className: 'field', htmlFor: 'draw-name' }, 'Name', name), note('Drag a corner to move it. The cross marks the middle of the map.')];
  }

  /** Opens one plot: on the map, with both dates when it was checked. */
  private choose(id: number) {
    const p = this.plots.find((q) => q.id === id), b = p && this.boundsFor(p);
    if (!p) return;
    if (this.view === 'draw') this.endDrawing();
    if (this.view !== id) this.clearSeries();
    this.view = id;
    $('plots').scrollTop = 0;
    this.render();
    $('plots').scrollTop = 0;
    $('plots-title').focus();
    if (b) requestAnimationFrame(() => this.hooks.show(b, roomBeside($('plots')), p.result));
  }

  private onePlot(p: Plot): Node[] {
    const back = button('‹ All plots', () => { this.view = 'list'; this.clearSeries(); this.render(); this.body.querySelector<HTMLElement>(`[data-key="plot-${p.id}"]`)?.focus(); }, 'back');
    const out: Node[] = [back, el('p', { className: 'facts' }, ...(measurable(p) ? [el('b', { textContent: hectares(p.hectares) }), ' '] : []), ...(this.ways === 'two' || !measurable(p) ? [this.badge(p)] : []))];
    if (measurable(p)) out.push(el('div', { className: 'three', role: 'group', ariaLabel: 'How many dates' }, ...(Object.keys(WAYS) as Ways[]).map((w) => { const b = button(WAYS[w], () => { if (this.ways !== w) this.clearSeries(); this.ways = w; this.render(); }); b.setAttribute('aria-pressed', String(w === this.ways)); b.dataset.key = `ways-${w}`; return b; })));
    if (measurable(p) && this.ways === 'several') return [...out, this.series.box];
    if (measurable(p) && this.ways === 'one') return [...out, this.oneDate(p)];
    out.push(...this.about(p), el('div', { className: 'quick' }, ...this.numbers(p)));
    if (p.state === 'failed' || (measurable(p) && p.state === 'new' && !this.worker)) out.push(...(p.state === 'new' ? [note('Finds and compares the clearest images near the two dates of your list, then lets you choose what goes in the report.')] : []), button(p.state === 'failed' ? 'Try again' : 'Check this plot', () => this.check([p]), 'main'));
    if (p.result) {
      out.push(note(EVIDENCE));
      const key = `${p.id} ${p.result.before.id} ${p.result.now.id}`;
      const { now, before } = p.result;
      if (this.reported && this.reported !== key) { this.reported = ''; this.full.reset(); }
      if (!this.reported) out.push(this.asking(() => { this.reported = key; void this.full.images(this.landOf(p), [now, ...(before.id === now.id ? [] : [before])], this.ticks.parts); this.map(p, { now, before }); this.render(); }));
    } else if (this.reported) { this.reported = ''; this.full.reset(); }
    return out;
  }

  /** The list to tick, and the button under it. */
  private asking(make: () => void) {
    this.go = button('Make the report', make, 'main');
    this.ticks.draw(); this.ready();
    return el('section', { className: 'checker' }, this.ticks.box, this.go);
  }
  private ready() { if (this.go) this.go.disabled = !this.ticks.parts.length || !isDay(this.single.date); }

  /** The date of a report about one date. */
  private oneDate(p: Plot): Node {
    const v = this.single, input = el('input', { type: 'date', value: v.date, min: FIRST_DAY, max: today() }), only = el('input', { type: 'checkbox', checked: v.exact, onchange: () => { v.exact = only.checked; } });
    const ask = this.asking(() => void this.full.find(this.landOf(p), [{ date: v.date, exact: v.exact }], this.ticks.parts, ([l]) => this.map(p, { now: { date: l.scene.date, id: l.scene.id, platform: l.scene.platform, hazy: l.hazy, sure: l.sure } })));
    input.oninput = () => { v.date = input.value; this.ready(); };
    ask.prepend(el('label', { className: 'field' }, 'Date', input), el('label', { className: 'choice' }, only, el('span', { textContent: 'Only this exact day' })), note('Without the tick, the clearest image near the date is used.'));
    return ask;
  }

  /** Shows the plot on the map with the images of its report. */
  private map(p: Plot, images: { now: Shown; before?: Shown }) { const b = this.boundsFor(p); if (b) this.hooks.show(b, roomBeside($('plots')), images); }

  private owning(p: Plot): Node[] {
    const name = el('input', { id: 'plot-name', type: 'text', maxLength: 80, value: p.name, enterKeyHint: 'done' });
    name.setAttribute('autocomplete', 'off');
    name.onchange = () => { this.rename(p, name.value); name.value = p.name; $('plots-title').textContent = p.name; };
    name.onkeydown = (e) => { if (e.key === 'Enter') name.blur(); };
    return [el('label', { className: 'field', htmlFor: 'plot-name' }, 'Name', name), el('div', { className: 'buttons' }, button('Delete this plot', () => this.remove(p)))];
  }
  /** Only one plot at a time holds many dates. */
  private clearSeries() { this.series.reset(); this.full.reset(); this.reported = ''; }

  /** The reason for the result, and what to be careful about. */
  private about(p: Plot): Node[] {
    const r = p.result;
    if (!r) return p.problem || p.failed ? [warn(p.problem || p.failed!)] : [];
    return [note(verdictOf(r, p.hectares).why), ...[
      p.hectares < SMALL_PLOT && 'Small plot, numbers are rough.',
      (r.now.hazy || r.before.hazy) && `The image of ${[r.before, r.now].filter((s) => s.hazy).map((s) => longDate(s.date)).join(' and ')} is hazy.`,
      differentSeasons(r.before.date, r.now.date) && 'The two images are from different seasons, so part of the change may be normal growth, harvest or dry season.',
    ].filter((t): t is string => !!t).map(warn)];
  }

  private numbers(p: Plot): HTMLElement[] {
    const r = p.result;
    if (!r) return [];
    const seen = r.hidden + r.snow < 1, ndvi = (v: number | null) => (v === null ? 'hidden' : v.toFixed(2)), known = (v: string) => (seen ? v : 'hidden'), out: HTMLElement[] = [];
    out.push(block(`${shortDate(r.before.date)} to ${shortDate(r.now.date)}`, table([
      ['Average NDVI before', '', ndvi(r.ndviBefore)], ['Average NDVI now', '', ndvi(r.ndviNow)],
      ['Less green (NDVI down over 0.2)', known(hectares(r.less.ha)), seen ? percent(r.less.share) : ''], ['Greener (NDVI up over 0.2)', known(hectares(r.more.ha)), seen ? percent(r.more.share) : ''],
      ['Hidden by cloud on either date', '', percent(r.hidden)], ...(r.snow > 0.005 ? [['Under snow', '', percent(r.snow)] as Line] : []),
    ])));
    out.push(lossBlock(r.loss));
    const c = r.cover;
    out.push(c ? block('Land cover', table([...c.rows].sort((a, b) => b.last - a.last).map((x): Line => { const k = classOf(x.id)!; return [el('span', {}, swatch(k.color), k.name), hectares(x.first), hectares(x.last)]; }), ['Class', String(c.years[0]), String(c.years[1])]), note('A yearly map made by a computer model. Oil palm can count as trees or crops.')) : block('Land cover', note('Land cover could not be loaded.')));
    if (r.slope) out.push(block('Slope', table([['Average', `${r.slope.mean.toFixed(1)}°`], ['Steeper than 15°', hectares(r.slope.steep)]])));
    return out;
  }

  /** All plots in one table, for the screen and for paper. */
  private wholeTable(plots: Plot[]): HTMLTableElement {
    const t = table(plots.map((p): Line => {
      const r = p.result, seen = r && r.hidden + r.snow < 1, k = this.kindOf(p), pairOf = (a: { ha: number; share: number }) => (seen ? `${hectares(a.ha)}, ${percent(a.share)}` : 'hidden');
      return [p.name, measurable(p) ? hectares(p.hectares) : '', r ? shortDate(r.before.date) : '', r ? shortDate(r.now.date) : '', r ? (r.ndviNow === null ? 'hidden' : r.ndviNow.toFixed(2)) : '', r ? pairOf(r.less) : '', r ? pairOf(r.more) : '', r ? (r.loss ? hectares(recentLoss(r.loss)) : 'not loaded') : '', r ? percent(r.hidden) : '', `${MARKS[this.markOf(p)].sign} ${k ? VERDICTS[k].name : this.wordsOf(p)}`.trim()];
    }), ['Plot', 'Size', 'Before', 'Now', 'NDVI now', 'Less green', 'Greener', `Tree loss ${FIRST_COUNTED} to ${LAST_LOSS}`, 'Hidden by cloud', 'Result']);
    t.className = 'whole';
    return t;
  }

  private fullTable() {
    const d = el('dialog', { className: 'full' }), shut = button('×', () => d.close(), 'shut'), scroll = el('div', { className: 'scroll', tabIndex: 0 }, this.wholeTable(this.sorted()));
    shut.ariaLabel = 'Close the table';
    scroll.setAttribute('role', 'region'); scroll.ariaLabel = 'Table of all plots';
    d.append(el('h2', { textContent: `All plots (${this.plots.length})` }), shut, scroll, note(LOSS_NOTE), note(EVIDENCE));
    d.onclose = () => d.remove();
    d.onclick = (e) => { if (e.target === d) d.close(); };
    document.body.append(d);
    d.showModal();
  }

  // Saving

  private title = document.title;
  private printing = false;
  private clearPrint() { const box = $('print'); if (box.dataset.for === 'plots') { box.replaceChildren(); delete box.dataset.for; } }
  private told(text: string) { const p = document.getElementById('plots-saved'); if (p) p.textContent = text; }

  private download(text: string, type: string, ending: string) {
    const name = `${fileName('plots', today())}.${ending}`, url = URL.createObjectURL(new Blob([text], { type })), a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    this.told(`Saved ${name} to your downloads. It holds your boundaries and names, so share it with care.`);
  }

  /** One page for each plot, or the table of all of them. The browser's own print window saves it as PDF. */
  private async print(some: Plot[] | null) {
    this.told('Making the pages…');
    try {
      await document.fonts.ready;
      const pages = some ? await Promise.all(some.map((p) => this.page(p))) : [this.summaryPage()], box = $('print');
      box.replaceChildren(...pages);
      box.dataset.for = 'plots';
      await Promise.all([...box.querySelectorAll('img')].map((i) => i.decode()));
      this.told('');
      this.printing = true;
      document.title = fileName(some?.length === 1 ? some[0].name : 'plots', today());
      print();
    } catch (e) { console.error(e); this.told('The pages could not be made in this browser. Try again, or use Chrome or Safari.'); }
  }

  private foot = (loss = true) => el('div', { className: 'credits' }, el('p', { className: 'note' }, el('b', { textContent: EVIDENCE })), ...(loss ? [note(LOSS_NOTE)] : []), note(PLOT_CREDITS), note(`Made with GeoMata on ${longDate(today())}.`));

  private summaryPage(): HTMLElement {
    const n = this.plots.length;
    return el('article', { className: 'summary' }, el('header', {}, el('h1', { textContent: 'My plots' }), el('p', { textContent: `${n} plot${n === 1 ? '' : 's'}, ${hectares(this.plots.filter(measurable).reduce((s, p) => s + p.hectares, 0))} in total` })), this.summary(), this.wholeTable(this.sorted()), this.rules_(), this.foot());
  }
  private rules_ = () => el('dl', { className: 'rules' }, ...(['look', 'same', 'unclear'] as const).map((k) => el('div', {}, el('dt', { textContent: VERDICTS[k].name }), el('dd', { textContent: VERDICTS[k].rule }))));

  private async page(p: Plot): Promise<HTMLElement> {
    const r = p.result!, b = this.boundsFor(p)!, lat = (b[1] + b[3]) / 2, lon = (b[0] + b[2]) / 2, at = `${Math.abs(lat).toFixed(5)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(5)}° ${lon < 0 ? 'W' : 'E'}`;
    const pictures = await Promise.all((['before', 'now'] as const).map((w) => this.figure(p, w)));
    return el('article', {}, el('header', {}, el('h1', { textContent: p.name }), el('p', { textContent: `${hectares(p.hectares)} · ${at} · ${longDate(r.before.date)} and ${longDate(r.now.date)}` })),
      el('p', { className: 'verdict' }, this.badge(p)), ...this.about(p), el('div', { className: 'figures' }, ...pictures), el('div', { className: 'numbers' }, ...this.numbers(p)), this.foot(!r.loss));
  }

  /** A photo of the plot with its outline, date and scale. */
  private async figure(p: Plot, which: 'before' | 'now'): Promise<HTMLElement> {
    const { grid: g, [which]: jpeg } = p.pictures!, S = 800, c = document.createElement('canvas'), x = c.getContext('2d')!, date = longDate(p.result![which].date);
    c.width = c.height = S;
    const pic = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' })), k = S / (g.w * g.res);
    x.imageSmoothingQuality = 'high';
    x.drawImage(pic, 0, 0, S, S);
    x.beginPath();
    for (const ring of p.shape!.flat()) { ring.forEach(([lon, lat], i) => { const [X, Y] = toUtm(g.zone, g.south, lon, lat), px = (X - g.x0) * k, py = (g.y1 - Y) * k; if (i) x.lineTo(px, py); else x.moveTo(px, py); }); x.closePath(); }
    x.lineJoin = 'round';
    for (const [w, color] of [[8, '#fff'], [4, '#1f4bff']] as const) { x.lineWidth = w; x.strokeStyle = color; x.stroke(); }
    x.textBaseline = 'middle';
    x.font = font(30, 600); x.fillStyle = '#fff'; x.beginPath(); x.roundRect(14, 14, x.measureText(date).width + 32, 52, 8); x.fill();
    x.fillStyle = '#10131a'; x.fillText(date, 30, 41);
    const [len, label] = scaleBar(g.w * g.res), bar = len * k;
    x.font = font(26, 600); x.fillStyle = '#fff'; x.beginPath(); x.roundRect(14, S - 82, Math.max(bar, x.measureText(label).width) + 32, 68, 8); x.fill();
    x.fillStyle = '#10131a'; x.fillText(label, 30, S - 56); x.fillRect(30, S - 34, bar, 6);
    return el<'figure'>('figure', {}, el('img', { src: c.toDataURL('image/jpeg', 0.9), alt: '' }));
  }
}
