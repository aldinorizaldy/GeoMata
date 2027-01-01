/** "My plots": people add their own boundaries, and see for each plot what is there now and what changed. */
import type { Map as GlMap, MapMouseEvent } from 'maplibre-gl';
import { swatch } from './data';
import { $, el, note } from './dom';
import { EXAMPLE_PLOTS } from './exampleplots';
import { font, paintLand, scaleBar } from './figure';
import { askPage, type Ask, type AskHooks } from './ask';
import type { Land } from './full';
import { hectares, index, longDate, percent, shortDate } from './format';
import { answerOf, cautionsOf } from './lib/answer';
import { AFTER_CUT_OFF, CUT_OFF, CUT_OFF_DAYS, daysFromCutOff, farFromCutOff } from './lib/cutoff';
import { fileName } from './lib/csv';
import { tileAt, type MgrsTile } from './lib/grid';
import { classOf } from './lib/landcover';
import { areaColumn, cleanName, FileProblem, MOST_PLOTS, namesFrom, readPlots, sizeIn, type Found, type Values } from './lib/plotfile';
import { EVIDENCE, LOSS_NOTE, PLOT_CREDITS, plotsCsv, plotsGeoJson } from './lib/plotout';
import { blockOf, groupsOf, megabytesFor, squareOf, VERDICTS, verdictOf, type Result, type Shown, type Verdict } from './lib/plots';
import { around, boundsOf, circleAround, extent, hectaresOf, mistakeIn, type Bounds, type Pt, type Shape } from './lib/shape';
import { FIRST_COUNTED, LAST_LOSS, recentLoss } from './lib/treeloss';
import { FIRST_DAY, isDay, today } from './link';
import { MARKS, PlotMap, type Mark } from './plotmap';
import { clearSaved } from './lib/saved';
import { forgetPlots, keepPlots, keptPlots } from './plotstore';
import type { Dates, Pictures, Report, Task } from './plots.worker';
import { block, lossBlock, maker, table, warn, type Line } from './report';
import { keepSheet, roomBeside } from './room';
import { coords, type Key, listed, num, tx } from './lib/text';

interface Plot {
  id: number; name: string; shape: Shape | null; hectares: number; problem: string; spot?: Pt; values: Values;
  /** The point in the file. The shape is then a circle around it, once the size is known. */
  point?: Pt;
  /** Hectares by the file, where a point is not enough for them. */
  said?: number;
  state: 'new' | 'waiting' | 'done' | 'failed';
  /** Why the last check failed. */
  failed?: Key;
  result?: Result; pictures?: Pictures;
  /** The dates that were asked for, to know when a result is out of date. */
  asked?: string;
}

interface Hooks extends AskHooks {
  /** Brings a place into view, and with two images opens them side by side. */
  show(b: Bounds, room: ReturnType<typeof roomBeside>, images?: { now: Shown; before?: Shown }): void;
  /** The panel opened, so others have to make room. */
  opening(): void;
}

/** Set in sessionStorage while the page opens again in another language. */
const HANDED = 'geomata-handed';
/** Set in localStorage only after "Remember on this device", so that the page knows to look. */
export const REMEMBER = 'geomata-plots';
const PRIVATE = tx.private_;
const phone = innerWidth <= 760;

const button = (textContent: string, onclick: () => void, className = '') => el('button', { type: 'button', textContent, onclick, className });
/** From this many hectares on, the EU rule asks for a boundary instead of a point. */
const MOST_POINT = 4;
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
  /** Asks once how large the plots are that came as points. */
  private sizing: { ids: number[]; column: string; use: boolean; size: number } | null = null;
  private now = { date: today(), exact: false };
  private before: { date: string; exact: boolean; own: boolean } = { date: CUT_OFF, exact: false, own: false };
  private worker: Worker | null = null;
  private run: { total: number; done: number; bytes: number; step: Key } = { total: 0, done: 0, bytes: 0, step: 'starting' };
  private remember = false;
  private ask: Ask;
  private end = $('plots-end');
  private pick = el('input', { type: 'file', multiple: true, accept: '.kml,.kmz,.geojson,.json,.zip,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,application/geo+json,application/zip', className: 'sr', tabIndex: -1, ariaHidden: 'true' });

  constructor(map: GlMap, private hooks: Hooks) {
    const panel = $('plots');
    keepSheet(panel);
    this.lines = new PlotMap(map, () => roomBeside(panel));
    this.lines.onCorners = () => this.drawSoFar();
    this.ask = askPage(hooks);
    $('plots-close').onclick = () => this.close();
    this.pick.onchange = () => { const f = [...this.pick.files ?? []]; this.pick.value = ''; void this.add(f); };
    panel.append(this.pick);
    addEventListener('beforeprint', () => { if ($('print').dataset.for === 'plots' && !this.printing) this.clearPrint(); });
    addEventListener('afterprint', () => { this.printing = false; document.title = this.title; });
  }

  get any() { return this.plots.length > 0; }

  /** The map shows something else. */
  sync() { if (!$('plots').hidden && typeof this.view === 'number') this.ask.sync(); }

  private landOf = (p: Plot): Land => ({ aoi: squareOf(boundsOf(p.shape!.flat())), shape: p.shape, hectares: p.hectares, get name() { return p.name; }, approximate: !!p.point });

  /** Plots kept from an earlier visit. */
  async restore(handed = false) {
    try {
      const v = await keptPlots() as { version: number; plots: Plot[]; now: Plots['now']; before: Plots['before'] } | undefined;
      if (v?.version !== 1) return;
      // Plots that only came along to another language are not kept on the device.
      this.remember = !!localStorage.getItem(REMEMBER);
      if (handed) { sessionStorage.removeItem(HANDED); if (!this.remember) await forgetPlots(); }
      this.now = v.now; this.before = v.before.own ? v.before : { date: CUT_OFF, exact: false, own: false };
      // Words are made again, as the language may be another one now.
      this.plots = v.plots.map((p) => ({ ...p, problem: this.problemOf(p), failed: p.state === 'failed' ? (p.failed && p.failed in tx ? p.failed : 'endedEarly') : undefined }));
      this.askSize(this.plots.filter((p) => p.point && !p.shape && !p.problem));
      this.count = Math.max(0, ...this.plots.map((p) => p.id));
      if (this.remember) this.notes = [{ text: tx.remembered(this.plots.length) }];
      this.render();
    } catch (e) { console.warn('The remembered plots could not be opened.', e); }
  }

  private problemOf = (p: Plot) => (p.shape ? mistakeIn(p.shape) : p.said ? tx.pointLarge(num(p.said)) : p.point ? '' : p.spot ? tx.needsAgain : tx.needsBoundary);

  open() {
    if (!$('plots').hidden) return;
    this.hooks.opening();
    $('plots').hidden = false;
    document.body.classList.add('reporting', 'plotting');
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
    this.ask.close();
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
    this.view = 'list'; this.ask.close(); this.notes = []; this.naming = null; this.sizing = null;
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
        this.notes.push({ text: about + (e instanceof FileProblem ? e.message : tx.fileUnread), bad: true });
      }
    }
    if (added.length) {
      const wrong = added.filter((p) => p.shape && p.problem).length, spots = added.filter((p) => !p.shape && !p.point).length;
      this.notes.unshift({ text: tx.added(added.length, wrong, spots) });
      this.plots.push(...added);
      this.askSize(this.plots.filter((p) => p.point && !p.shape && !p.problem));
      // One plot without a question goes straight to its report, like a box.
      if (added.length === 1 && measurable(added[0]) && !this.naming && !this.notes.some((n) => n.bad)) { this.save(); return this.choose(added[0].id); }
      this.lookAt(added);
    }
    this.changed();
  }

  private make(p: Pick<Found, 'name' | 'shape' | 'hectares' | 'problem' | 'spot' | 'point' | 'values'>): Plot { return { id: ++this.count, state: 'new', name: p.name, shape: p.shape, hectares: p.hectares, problem: p.problem, spot: p.spot, point: p.point, values: p.values }; }

  private askSize(points: Plot[]) {
    const column = areaColumn(points.map((p) => p.values));
    this.sizing = points.length ? { ids: points.map((p) => p.id), column, use: !!column, size: 2 } : null;
  }

  /** Gives the points their circles. A plot of 4 ha or more needs a real boundary. */
  private setSizes(q: NonNullable<Plots['sizing']>) {
    const some = this.plots.filter((p) => q.ids.includes(p.id));
    for (const p of some) {
      const said = q.use ? sizeIn(p.values[q.column], q.column) : NaN;
      if (said >= MOST_POINT) p.said = said; else { p.shape = circleAround(p.point!, said || q.size); p.hectares = hectaresOf(p.shape); }
      p.problem = this.problemOf(p);
    }
    this.sizing = null;
    if (some.length === 1 && this.plots.length === 1 && measurable(some[0]) && !this.naming) { this.save(); return this.choose(some[0].id); }
    this.changed();
    $('plots-title').focus();
  }

  /** Opens the panel with the invented plots. */
  examples() {
    this.open();
    if (this.view === 'draw') this.endDrawing();
    this.view = 'list'; this.ask.close();
    const added = EXAMPLE_PLOTS.filter((e) => !this.plots.some((p) => p.name === e.name)).map((e) => this.make({ ...e, hectares: hectaresOf(e.shape), problem: '', values: {} }));
    this.notes = [{ text: tx.examplesSay }];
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

  private boundsFor = (p: Plot): Bounds | null => (p.shape?.length ? boundsOf(p.shape.flat()) : p.point ?? p.spot ? [...(p.point ?? p.spot)!, ...(p.point ?? p.spot)!] as Bounds : null);

  // Drawing

  /** Opens the panel to draw a plot. */
  startDrawing() { this.open(); this.view = 'draw'; this.notes = []; document.body.classList.add('drawing'); this.lines.start(); this.render(); $('plots-title').focus(); }
  private endDrawing() { this.view = 'list'; document.body.classList.remove('drawing'); this.lines.stop(); }

  private drawSoFar() {
    if (this.view !== 'draw') return;
    const n = this.lines.corners?.length ?? 0, shape: Shape = n > 2 ? [[[...this.lines.corners!, this.lines.corners![0]]]] : [];
    const wrong = n > 2 ? mistakeIn(shape) : '', says = document.getElementById('draw-says');
    if (!says) return;
    says.textContent = n > 2 ? (wrong ? wrong.replace(/ (Correct it|Simplify it|Perbaiki|Sederhanakan) .*$/, tx.movePoint) : tx.cornersSize(n, hectares(hectaresOf(shape)))) : n ? tx.needThree(n) : tx.tapCorners;
    says.classList.toggle('warn', !!wrong);
    $<HTMLButtonElement>('draw-undo').disabled = !n;
    $<HTMLButtonElement>('draw-done').disabled = n < 3 || !!wrong;
  }

  private finishDrawing() {
    const corners = this.lines.corners!, name = cleanName($<HTMLInputElement>('draw-name').value), shape: Shape = [[[...corners, corners[0]]]];
    // A map can be turned around the world more than once.
    const turn = 360 * Math.round(corners[0][0] / 360), at = shape.map((p) => p.map((r) => r.map(([x, y]): Pt => [x - turn, y])));
    const p = this.make({ name: name || tx.plotN(this.plots.length + 1), shape: at, hectares: hectaresOf(at), problem: mistakeIn(at), values: {} });
    this.endDrawing();
    this.plots.push(p);
    this.save();
    if (measurable(p)) return this.choose(p.id);
    this.notes = [{ text: tx.addedWrong(p.name) }];
    this.changed();
    $('plots-title').focus();
  }

  // Checking

  private get dates(): Dates { return { now: this.now, before: this.before.own ? { date: this.before.date, exact: this.before.exact } : { date: CUT_OFF, exact: false, near: CUT_OFF_DAYS } }; }
  private get key() { return JSON.stringify(this.dates); }
  /** Plots without a result for the dates on show. */
  private todo = () => this.plots.filter((p) => measurable(p) && (p.state !== 'done' || p.asked !== this.key));

  private wrongDates(): string {
    if (this.now.date < FIRST_DAY || !isDay(this.now.date)) return tx.chooseDateFrom(longDate(FIRST_DAY));
    if (this.before.own && !isDay(this.before.date)) return tx.chooseEarlierFrom(longDate(FIRST_DAY));
    return this.before.own && this.before.date >= this.now.date ? tx.beforeEarlier : !this.before.own && this.now.date < AFTER_CUT_OFF ? tx.chooseEarlier : '';
  }

  private check(some: Plot[]) {
    if (this.worker || !some.length || this.wrongDates()) return;
    const asked = this.key, byId = new Map(some.map((p) => [p.id, p]));
    for (const p of some) Object.assign(p, { state: 'waiting', failed: undefined, result: undefined, pictures: undefined, asked });
    this.run = { total: some.length, done: 0, bytes: 0, step: 'starting' };
    this.notes = [];
    const w = this.worker = new Worker(new URL('./plots.worker.ts', import.meta.url), { type: 'module' });
    const end = () => {
      for (const p of byId.values()) if (p.state === 'waiting') Object.assign(p, { state: 'failed', failed: 'endedEarly' });
      if (this.worker === w) this.worker = null;
      w.terminate();
      const bad = [...byId.values()].filter((p) => p.state === 'failed').length;
      this.notes = [{ text: bad ? tx.someFailed(bad) : tx.checkedMb(some.length, Math.max(1, Math.round(this.run.bytes / 1e6))), bad: !!bad }];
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
    this.notes = [{ text: tx.stoppedPlots(this.run.done, this.run.total) }];
    this.changed();
  }

  private progress() {
    const p = document.getElementById('plots-step');
    if (p) p.textContent = tx.progressPlots(this.run.done, this.run.total, Math.round(this.run.bytes / 1e6), tx[this.run.step]);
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
    if (!confirm(tx.deleteAsk(p.name))) return;
    this.view = 'list'; this.ask.close();
    this.plots = this.plots.filter((q) => q !== p);
    this.notes = [{ text: tx.deleted(p.name) }];
    this.changed();
    $('plots-title').focus();
  }

  async forget() {
    if (!confirm(tx.forgetAsk)) return;
    this.worker?.terminate(); this.worker = null;
    this.ask.close();
    this.plots = []; this.view = 'list'; this.naming = null; this.sizing = null; this.remember = false;
    localStorage.removeItem(REMEMBER);
    this.clearPrint();
    let kept = false;
    // Saved images could show where the plots were.
    try { await forgetPlots(); await clearSaved(); } catch { kept = true; }
    this.notes = [kept ? { text: tx.forgetStuck, bad: true } : { text: tx.forgotten }];
    this.changed();
    $('plots-title').focus();
  }

  /** Puts the plots where the page finds them when it opens again in another language. False when that failed. */
  async handOver(): Promise<boolean> {
    if (!this.any) return true;
    clearTimeout(this.saving);
    try { await keepPlots(this.kept()); return true; } catch (e) { console.warn(e); return false; }
  }
  private kept = () => ({ version: 1, plots: this.plots.map((p) => (p.state === 'waiting' ? { ...p, state: 'new' as const } : p)), now: this.now, before: this.before });

  private saving = 0;
  private save() {
    clearTimeout(this.saving);
    if (!this.remember) return;
    this.saving = window.setTimeout(() => {
      if (!this.remember) return;
      keepPlots(this.kept()).catch((e) => { console.warn(e); this.notes = [{ text: tx.notRemembered, bad: true }]; this.remember = false; localStorage.removeItem(REMEMBER); this.render(); });
    }, 500);
  }

  private async setRemember(on: boolean) {
    this.remember = on;
    if (on) { localStorage.setItem(REMEMBER, '1'); this.save(); } else { clearTimeout(this.saving); localStorage.removeItem(REMEMBER); await forgetPlots().catch(() => {}); }
  }

  // Drawing the page

  private changed() { this.save(); this.render(); }
  private kindOf = (p: Plot): Verdict | null => (p.result ? verdictOf(p.result, p.hectares).kind : null);
  private markOf = (p: Plot): Mark => (p.problem || (!p.shape && !p.point) ? 'problem' : this.kindOf(p) ?? 'new');
  private wordsOf(p: Plot): string {
    const k = this.kindOf(p);
    return p.point && !p.shape && !p.problem ? tx.sizeNeeded : !p.shape ? tx.needsBoundaryShort : p.problem ? tx.notMeasured : k ? VERDICTS[k].name : p.state === 'waiting' ? tx.checking : p.state === 'failed' ? tx.notCheckable : tx.notYet;
  }

  /** The most change first, then those that could not be compared, then the rest in their own order. */
  private sorted(): Plot[] {
    const rank = (p: Plot) => { const k = this.kindOf(p); return k === 'look' || k === 'same' ? 0 : k === 'unclear' ? 1 : p.problem || !p.shape ? 3 : 2; };
    const moved = (p: Plot) => (p.result ? p.result.less.ha + p.result.more.ha : 0);
    return [...this.plots].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? moved(b) - moved(a) : a.id - b.id));
  }

  private paint() {
    this.lines.set(this.plots.map((p) => ({ id: p.id, name: p.name, mark: this.markOf(p), words: this.kindOf(p) || p.problem ? this.wordsOf(p) : hectares(p.hectares), shape: p.shape, spot: p.point ?? p.spot, bounds: this.boundsFor(p) })), typeof this.view === 'number' ? this.view : 0);
    for (const b of document.querySelectorAll<HTMLElement>('.my-plots')) { b.hidden = !this.any; b.textContent = tx.myPlotsN(this.plots.length); }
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
    $('plots-title').textContent = p ? p.name : this.view === 'draw' ? tx.drawPlot : tx.myPlots;
    this.body.replaceChildren(...(p ? this.onePlot(p) : this.view === 'draw' ? this.drawing() : this.list()));
    this.end.replaceChildren(...(p ? this.owning(p) : []));
    $('plots').scrollTop = top;
    // The button that was used may be gone, and then the keyboard would start again at the top of the page.
    if (inside) (key ? this.body.querySelector<HTMLElement>(`[data-key="${key}"]:not(:disabled)`) ?? $('plots-title') : $('plots-title')).focus({ preventScroll: true });
    if (this.view === 'draw') this.drawSoFar();
  }

  private says() { const box = el('div', { className: 'says' }, ...this.notes.map((n) => (n.bad ? warn(n.text) : note(n.text)))); box.setAttribute('role', 'status'); return box; }

  private adders() {
    return el('div', { className: 'adders' }, button(tx.addFile, () => this.pick.click(), this.any ? '' : 'main'), button(tx.drawPlot, () => this.startDrawing()), button(tx.tryExamples, () => this.examples()));
  }

  private list(): Node[] {
    if (!this.any) return [
      note(tx.plotsIntro), this.says(), this.adders(),
      note(PRIVATE), note(tx.fileKinds(MOST_PLOTS)), note(EVIDENCE),
    ];
    const plots = this.sorted(), checked = plots.filter((p) => p.result), out: Node[] = [this.says()];
    if (this.sizing) out.push(this.chooseSize(this.sizing));
    if (this.naming) out.push(this.chooseColumn(this.naming));
    // Once all is checked, the results matter more than the dates.
    const ready = checked.length > 0 && !this.worker && !this.todo().length;
    if (!ready && !this.sizing) out.push(this.checker());
    if (checked.length) out.push(this.summary());
    const rows = el('ul', { className: 'plotlist' }, ...plots.map((p) => {
      const r = p.result, line = r ? (this.kindOf(p) === 'unclear' ? '' : tx.plotLine(hectares(r.less.ha), percent(r.less.share), hectares(r.more.ha), r.loss ? hectares(recentLoss(r.loss)) : '')) : p.problem.replace(`${tx.needsBoundaryShort}. `, '') || (p.failed ? tx[p.failed] : '');
      const b = el('button', { type: 'button', onclick: () => this.choose(p.id) }, el('b', { textContent: p.name }), el('span', { className: 'size', textContent: measurable(p) ? hectares(p.hectares) : '' }), ...(p.state === 'new' && !p.problem && !checked.length ? [] : [this.badge(p)]), ...(r ? [el('span', { className: 'line says-it', textContent: answerOf(r, p.hectares) })] : []),
        ...[line, p.point && p.shape && tx.approximate, r && farFromCutOff(r.before.date) && tx.farShort(daysFromCutOff(r.before.date), longDate(CUT_OFF))].filter((t) => !!t).map((t) => el('span', { className: 'line', textContent: t as string })));
      b.dataset.key = `plot-${p.id}`;
      return el('li', {}, b);
    }));
    out.push(rows);
    if (checked.length) out.push(this.saving_(), this.rules());
    if (ready) out.push(el('h2', { textContent: tx.otherDates }), this.checker());
    out.push(el('h2', { textContent: tx.addMore }), this.adders(), note(PRIVATE));
    const keep = el('input', { type: 'checkbox', checked: this.remember, onchange: () => void this.setRemember(keep.checked) });
    keep.dataset.key = 'remember';
    out.push(el('label', { className: 'choice' }, keep, el('span', { textContent: tx.remember })), button(tx.forgetPlots, () => void this.forget()),
      note(tx.withoutRemember),
      note(EVIDENCE), note(PLOT_CREDITS));
    return out;
  }

  private chooseSize(q: NonNullable<Plots['sizing']>): Node {
    const some = this.plots.filter((p) => q.ids.includes(p.id)), sizes = some.map((p) => sizeIn(p.values[q.column], q.column)).filter((v) => v > 0);
    const size = el('input', { id: 'point-size', type: 'number', min: '0.1', max: '3.99', step: 'any', value: String(q.size), inputMode: 'decimal' }), wrong = warn(tx.pointsWrong), label = el('span');
    const column = el('input', { type: 'checkbox', checked: q.use, onchange: () => { q.use = column.checked; words(); } });
    const words = () => { label.textContent = q.use ? tx.pointsRest : tx.pointsSize; };
    size.oninput = () => { wrong.hidden = true; };
    const use = button(tx.pointsUse, () => { q.size = Number(size.value); wrong.hidden = q.size > 0 && q.size < MOST_POINT; if (wrong.hidden) this.setSizes(q); else size.focus(); }, 'main');
    size.onkeydown = (e) => { if (e.key === 'Enter') use.click(); };
    use.id = 'point-use';
    wrong.hidden = true;
    words();
    return el('section', { className: 'checker' }, el('b', { textContent: tx.pointsAsk(some.length) }), ...(q.column ? [el('label', { className: 'choice' }, column, el('span', { textContent: tx.pointsColumn(cleanName(q.column), num(Math.min(...sizes), 0, 2), num(Math.max(...sizes), 0, 2)) }))] : []),
      el('label', { className: 'field', htmlFor: 'point-size' }, label, size), wrong, use, note(tx.pointsWhy));
  }

  private chooseColumn(n: NonNullable<Plots['naming']>): Node {
    const s = el('select', { id: 'plot-column' }, new Option(tx.numberThem, '', false, !n.column), ...n.columns.map((c) => {
      const first = this.plots.filter((p) => n.ids.includes(p.id)).map((p) => cleanName(p.values[c])).find(Boolean) ?? '';
      return new Option(tx.suchAs(cleanName(c), first.slice(0, 24)), c, false, c === n.column);
    }));
    s.dataset.key = 'column';
    s.onchange = () => {
      n.column = s.value;
      const some = this.plots.filter((p) => n.ids.includes(p.id)), names = namesFrom(some.map((p) => p.values), s.value);
      some.forEach((p, i) => { p.name = names[i]; });
      this.changed();
    };
    return el('label', { className: 'field', htmlFor: 'plot-column' }, tx.whichColumn, s);
  }

  private checker(): Node {
    const todo = this.todo(), wrong = this.wrongDates(), any = this.plots.some(measurable), checked = this.plots.some((p) => p.result);
    if (this.worker) {
      const bar = el('progress', { id: 'plots-bar', max: this.run.total, value: this.run.done }), step = el('p', { id: 'plots-step', className: 'note busy' }), b = button(tx.stop, () => this.stop());
      step.setAttribute('role', 'status'); bar.setAttribute('aria-label', tx.plotsChecked); b.dataset.key = 'stop';
      requestAnimationFrame(() => this.progress());
      return el('section', { className: 'checker' }, bar, step, b);
    }
    if (!any) return note(tx.noneMeasurable);
    const date = (title: string, which: 'now' | 'before') => {
      const v = this[which], input = el('input', { type: 'date', value: v.date, min: FIRST_DAY, max: today() }), only = el('input', { type: 'checkbox', checked: v.exact });
      input.dataset.key = `date-${which}`; only.dataset.key = `only-${which}`;
      const set = () => {
        if (which === 'before' && (this.before.own || input.value !== this.before.date || only.checked)) this.before.own = true;
        v.date = input.value; v.exact = only.checked;
        this.changed();
      };
      // A date being typed changes with every key, so it counts once the field is left.
      input.onblur = () => { if (input.value !== v.date) requestAnimationFrame(set); };
      input.onchange = () => { if (document.activeElement !== input || phone) set(); };
      input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
      only.onchange = set;
      return el('fieldset', {}, el('label', { className: 'field' }, title, input), el('label', { className: 'choice' }, only, el('span', { textContent: tx.onlyThisDay })));
    };
    const mb = todo.length ? megabytesFor(this.squares(todo)) : 0;
    const b = button(!todo.length ? tx.allChecked : checked ? tx.checkN(todo.length) : tx.checkPlots, () => this.check(todo), 'main');
    b.disabled = !todo.length || !!wrong; b.dataset.key = 'check';
    return el('section', { className: 'checker' },
      el('div', { className: 'pair' }, date(tx.before, 'before'), date(tx.now, 'now')),
      note(this.before.own ? tx.eachClearest : tx.eachNearCutOff(longDate(CUT_OFF))),
      ...(wrong ? [warn(wrong)] : todo.length ? [note(tx.aboutMbPlots(Math.max(5, Math.round(mb / 5) * 5), todo.length))] : []), b);
  }

  private summary(): Node {
    const n = (k: Verdict) => this.plots.filter((p) => this.kindOf(p) === k).length;
    return el('ul', { className: 'counts' }, ...(['look', 'same', 'unclear'] as const).map((k) => el('li', {}, el('b', { textContent: String(n(k)) }), ` ${VERDICTS[k].name}`)));
  }

  private rules(): Node {
    return el('details', {}, el('summary', { textContent: tx.whatMean }), el('dl', { className: 'rules' }, ...(['look', 'same', 'unclear'] as const).map((k) => el('div', {}, el('dt', { textContent: VERDICTS[k].name }), el('dd', { textContent: VERDICTS[k].rule })))), note(LOSS_NOTE), note(tx.greenMeans));
  }

  private saving_(): Node {
    const all = button(tx.fullTable, () => this.fullTable()), out = el('div', { className: 'buttons' }, all,
      button(tx.summaryPdf, () => void this.print(null)), button(tx.everyPdf, () => void this.print(this.sorted().filter((p) => p.result))),
      button(tx.tableCsv, () => this.download(plotsCsv(this.sorted()), 'text/csv;charset=utf-8', 'csv')), button(tx.mapGeojson, () => this.download(plotsGeoJson(this.plots), 'application/geo+json', 'geojson')));
    all.dataset.key = 'table';
    return el('section', {}, el('h2', { textContent: tx.seeSave }), out, el('p', { id: 'plots-saved', className: 'note', ariaLive: 'polite' }));
  }

  private drawing(): Node[] {
    const says = el('p', { id: 'draw-says', className: 'note' });
    says.setAttribute('role', 'status');
    const undo = button(tx.undo, () => this.lines.undo()), done = button(tx.finish, () => this.finishDrawing(), 'main');
    undo.id = 'draw-undo'; done.id = 'draw-done';
    const name = el('input', { id: 'draw-name', type: 'text', maxLength: 80, placeholder: tx.plotN(this.plots.length + 1), enterKeyHint: 'done' });
    name.setAttribute('autocomplete', 'off');
    return [says, el('div', { className: 'buttons' }, button(tx.addCorner, () => this.lines.add(this.lines.middle())), undo, button(tx.cancel, () => { this.endDrawing(); this.render(); $('plots-title').focus(); }), done),
      el('label', { className: 'field', htmlFor: 'draw-name' }, tx.name, name), note(tx.dragCorner)];
  }

  /** Opens one plot: on the map, with both dates when it was checked. */
  private choose(id: number) {
    const p = this.plots.find((q) => q.id === id), b = p && this.boundsFor(p);
    if (!p) return;
    if (this.view === 'draw') this.endDrawing();
    this.ask.close();
    this.view = id;
    if (measurable(p)) this.ask.open({ panel: $('plots'), host: $('plots-report'), land: () => this.landOf(p), changed: () => {} });
    $('plots').scrollTop = 0;
    this.render();
    $('plots').scrollTop = 0;
    $('plots-title').focus();
    if (b) requestAnimationFrame(() => this.hooks.show(b, roomBeside($('plots')), p.result));
  }

  private onePlot(p: Plot): Node[] {
    const back = button(tx.allPlots, () => { this.view = 'list'; this.ask.close(); this.render(); this.body.querySelector<HTMLElement>(`[data-key="plot-${p.id}"]`)?.focus(); }, 'back');
    const r = p.result, out: Node[] = [back, el('p', { className: 'facts' }, ...(measurable(p) ? [el('b', { textContent: hectares(p.hectares) }), ' '] : []), ...(r || !measurable(p) ? [this.badge(p)] : [])), ...this.about(p)];
    // The check of the whole list. The report of this plot is made below, on the same page as for a box.
    if (r) out.push(el('details', { className: 'quick' }, el('summary', { textContent: tx.numbersCheck }), ...this.numbers(p), note(EVIDENCE)));
    return out;
  }

  private owning(p: Plot): Node[] {
    const name = el('input', { id: 'plot-name', type: 'text', maxLength: 80, value: p.name, enterKeyHint: 'done' });
    name.setAttribute('autocomplete', 'off');
    name.onchange = () => { this.rename(p, name.value); name.value = p.name; $('plots-title').textContent = p.name; };
    name.onkeydown = (e) => { if (e.key === 'Enter') name.blur(); };
    return [el('label', { className: 'field', htmlFor: 'plot-name' }, tx.name, name), el('div', { className: 'buttons' }, button(tx.deletePlot, () => this.remove(p)))];
  }

  /** The reason for the result, and what to be careful about. */
  private about(p: Plot): Node[] {
    const r = p.result;
    if (!r) return [...(p.point && p.shape ? [warn(tx.approximate)] : []), ...(p.problem || p.failed ? [warn(p.problem || tx[p.failed!])] : [])];
    const why = note(tx[verdictOf(r, p.hectares).why]), says = el('p', { className: 'answer', textContent: answerOf(r, p.hectares) });
    why.classList.add('why');
    return [says, why, ...cautionsOf(r, p.hectares, !!p.point).map(warn)];
  }

  private numbers(p: Plot): HTMLElement[] {
    const r = p.result;
    if (!r) return [];
    const seen = r.hidden + r.snow < 1, ndvi = (v: number | null) => (v === null ? tx.hidden : index(v)), known = (v: string) => (seen ? v : tx.hidden), out: HTMLElement[] = [];
    out.push(block(tx.toDate(shortDate(r.before.date), shortDate(r.now.date)), table([
      [tx.ndviBefore, '', ndvi(r.ndviBefore)], [tx.ndviNowAvg, '', ndvi(r.ndviNow)],
      [tx.lessGreenRow, known(hectares(r.less.ha)), seen ? percent(r.less.share) : ''], [tx.greenerRow, known(hectares(r.more.ha)), seen ? percent(r.more.share) : ''],
      [tx.hiddenEither, '', percent(r.hidden)], ...(r.snow > 0.005 ? [[tx.underSnow, '', percent(r.snow)] as Line] : []),
    ])));
    out.push(lossBlock(r.loss));
    const c = r.cover;
    out.push(c ? block(tx.landCover, table([...c.rows].sort((a, b) => b.last - a.last).map((x): Line => { const k = classOf(x.id)!; return [el('span', {}, swatch(k.color), k.name), hectares(x.first), hectares(x.last)]; }), [tx.classWord, String(c.years[0]), String(c.years[1])]), note(tx.coverNotePlots)) : block(tx.landCover, note(tx.coverFailedShort)));
    if (r.slope) out.push(block(tx.slope, table([[tx.average, `${num(r.slope.mean, 1, 1)}°`], [tx.steeper, hectares(r.slope.steep)]])));
    return out;
  }

  /** All plots in one table, for the screen and for paper. */
  private wholeTable(plots: Plot[]): HTMLTableElement {
    const t = table(plots.map((p): Line => {
      const r = p.result, seen = r && r.hidden + r.snow < 1, k = this.kindOf(p), pairOf = (a: { ha: number; share: number }) => (seen ? `${hectares(a.ha)}, ${percent(a.share)}` : tx.hidden);
      return [p.point ? `${p.name} (${tx.approxShort})` : p.name, measurable(p) ? hectares(p.hectares) : '', r ? shortDate(r.before.date) : '', r ? shortDate(r.now.date) : '', r ? (r.ndviNow === null ? tx.hidden : index(r.ndviNow)) : '', r ? pairOf(r.less) : '', r ? pairOf(r.more) : '', r ? (r.loss ? hectares(recentLoss(r.loss)) : tx.notLoaded) : '', r ? percent(r.hidden) : '', `${MARKS[this.markOf(p)].sign} ${k ? VERDICTS[k].name : this.wordsOf(p)}`.trim()];
    }), [tx.plot, tx.size, tx.before, tx.now, tx.ndviNow, tx.lessGreen, tx.greener, tx.lossYears(FIRST_COUNTED, LAST_LOSS), tx.hiddenCloud, tx.result]);
    t.className = 'whole';
    return t;
  }

  /** What the table cannot say in its cells. */
  private tableNotes(): Node[] {
    const far = this.plots.filter((p) => p.result && farFromCutOff(p.result.before.date)).sort((a, b) => daysFromCutOff(b.result!.before.date) - daysFromCutOff(a.result!.before.date))[0]?.result!.before.date;
    return [...(far ? [warn(tx.farCutOff(longDate(far), daysFromCutOff(far), longDate(CUT_OFF)))] : []), ...(this.plots.some((p) => p.point && p.shape) ? [note(`${tx.approxShort}: ${tx.approximate}`)] : [])];
  }

  private fullTable() {
    const d = el('dialog', { className: 'full' }), shut = button('×', () => d.close(), 'shut'), scroll = el('div', { className: 'scroll', tabIndex: 0 }, this.wholeTable(this.sorted()));
    shut.ariaLabel = tx.closeTable;
    scroll.setAttribute('role', 'region'); scroll.ariaLabel = tx.tableAll;
    d.append(el('h2', { textContent: tx.allPlotsN(this.plots.length) }), shut, scroll, ...this.tableNotes(), note(LOSS_NOTE), note(EVIDENCE));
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
    this.told(tx.savedPlots(name));
  }

  /** One page for each plot, or the table of all of them. The browser's own print window saves it as PDF. */
  private async print(some: Plot[] | null) {
    this.told(tx.makingPages);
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
    } catch (e) { console.error(e); this.told(tx.pagesFailed); }
  }

  private foot = (loss = true) => el('div', { className: 'credits' }, el('p', { className: 'note' }, el('b', { textContent: EVIDENCE })), ...(loss ? [note(LOSS_NOTE)] : []), note(PLOT_CREDITS), note(tx.madeWith(longDate(today())).trim()));

  private summaryPage(): HTMLElement {
    const n = this.plots.length;
    return el('article', { className: 'summary' }, el('header', {}, maker(), el('h1', { textContent: tx.myPlots }), el('p', { textContent: tx.plotsTotal(n, hectares(this.plots.filter(measurable).reduce((s, p) => s + p.hectares, 0))) })), this.summary(), this.wholeTable(this.sorted()), ...this.tableNotes(), this.rules_(), this.foot());
  }
  private rules_ = () => el('dl', { className: 'rules' }, ...(['look', 'same', 'unclear'] as const).map((k) => el('div', {}, el('dt', { textContent: VERDICTS[k].name }), el('dd', { textContent: VERDICTS[k].rule }))));

  private async page(p: Plot): Promise<HTMLElement> {
    const r = p.result!, b = this.boundsFor(p)!, lat = (b[1] + b[3]) / 2, lon = (b[0] + b[2]) / 2, at = coords(lat, lon);
    const pictures = await Promise.all((['before', 'now'] as const).map((w) => this.figure(p, w)));
    return el('article', {}, el('header', {}, maker(), el('h1', { textContent: p.name }), el('p', { textContent: `${hectares(p.hectares)} · ${at} · ${listed([longDate(r.before.date), longDate(r.now.date)])}` })),
      el('p', { className: 'verdict' }, this.badge(p)), ...this.about(p), el('div', { className: 'figures' }, ...pictures), el('div', { className: 'numbers' }, ...this.numbers(p)), this.foot(!r.loss));
  }

  /** A photo of the plot with its outline, date and scale. */
  private async figure(p: Plot, which: 'before' | 'now'): Promise<HTMLElement> {
    const { grid: g, [which]: image } = p.pictures!, S = 800, c = document.createElement('canvas'), x = c.getContext('2d')!, date = longDate(p.result![which].date);
    c.width = c.height = S;
    const pic = await createImageBitmap(new Blob([image], { type: image[0] === 0x89 ? 'image/png' : 'image/jpeg' })), v = paintLand(x, S, g, p.shape, [{ image: pic, smooth: true }]), k = S / (v.w * v.res);
    x.textBaseline = 'middle';
    x.font = font(30, 600); x.fillStyle = '#fff'; x.beginPath(); x.roundRect(14, 14, x.measureText(date).width + 32, 52, 8); x.fill();
    x.fillStyle = '#10131a'; x.fillText(date, 30, 41);
    const [len, label] = scaleBar(v.w * v.res), bar = len * k;
    x.font = font(26, 600); x.fillStyle = '#fff'; x.beginPath(); x.roundRect(14, S - 82, Math.max(bar, x.measureText(label).width) + 32, 68, 8); x.fill();
    x.fillStyle = '#10131a'; x.fillText(label, 30, S - 56); x.fillRect(30, S - 34, bar, 6);
    return el<'figure'>('figure', {}, el('img', { src: c.toDataURL('image/jpeg', 0.9), alt: '' }));
  }
}
