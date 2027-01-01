/** Pictures, fires and burned land of one place on one, two or many dates. Many dates are chosen here first. The full report shows and saves it all. */
import { trendChart } from './chart';
import { el, note } from './dom';
import { hectares, index, longDate, monthName, percent, shortDate, three } from './format';
import { Checklist } from './choose';
import { LAYERS, type Own } from './data';
import { boxRes } from './lib/box';
import { fileName, type Row } from './lib/csv';
import type { DayImage } from './lib/days';
import { FIRE_VIEW } from './lib/fire';
import { detailOf, titleOf, type Formula } from './lib/formula';
import { epsgOf, tiffSize } from './lib/geotiff';
import { cssRamp, RAMPS, type Ramp } from './lib/indices';
import type { Aoi, Grid, MgrsTile } from './lib/grid';
import { CAUTION, GAPS, kindOf, OUTSIDE, SENTINEL, type Kind } from './lib/mapkinds';
import { blocksOf, BURN_NOTE, DATED, FIRE_NOTE, firesCsv, firesGeoJson, hectaresOnFire, megabytesForExtras, megabytesForReport, megabytesPerDate, monthsBack, monthsIn, MUCH_DATA, needsPhotos, pictured, QUALITIES, seriesCsv, SPANS, spread, sureFires, USABLE, type Day, type Fire, type View, type Wants } from './lib/series';
import { namesOf, type Part } from './lib/parts';
import type { Shape } from './lib/shape';
import type { TrendPoint } from './lib/trend';
import { zip, type Kept, type Packed } from './lib/zip';
import { FIRST_DAY, isDay, today } from './link';
import { table, warn, type Line } from './report';
import type { Task, Told } from './series.worker';
import { clearWords, film, paintFrame, paintPlace, type Look, type Shot } from './timelapse';
import { coords, listed, num, tx } from './lib/text';
import { paintLand } from './figure';

/** What the page around it knows. The name and the boundary never leave this device. */
export interface Around {
  aoi(): Aoi | null; shape(): Shape | null; name(): string; own(): Own | null;
  /** Hectares of the plot or box. */
  hectares(): number;
  /** Dates on the map that can be searched for fires. */
  fires?: () => { day: string; open(): void }[];
  /** Shows a spot on the map. */
  go(lon: number, lat: number): void;
  /** Dates are being read, are all here, or went away. */
  changed?(p: SeriesPanel): void;
}

type Way = 'pictures' | 'monthly' | 'every';
const WAYS: Record<Way, { name: string; about: string }> = {
  pictures: { name: tx.wayPictures, about: tx.wayPicturesAbout },
  monthly: { name: tx.wayMonthly, about: tx.wayMonthlyAbout },
  every: { name: tx.wayEvery, about: tx.wayEveryAbout },
};
/** A date as it came from the worker, with a picture for every layer. */
interface Frame { day: Day; pics: Partial<Record<View, Blob>>; marks?: Blob }
const SPEEDS = [[tx.slow, 1.6], [tx.normal, 0.9], [tx.fast, 0.4]] as const;
const CREDITS = `${SENTINEL} ${tx.creditsFire}`;
const FILE_KINDS: Kind[] = ['photo', 'ndvi', 'fire', 'nbr', 'custom'];
const phone = () => innerWidth <= 760;

const button = (textContent: string, onclick: () => void, className = '') => el('button', { type: 'button', textContent, onclick, className });
const tick = (text: string | Node, checked: boolean, set: (on: boolean) => void) => { const i = el('input', { type: 'checkbox', checked }); i.onchange = () => set(i.checked); return el('label', { className: 'choice' }, i, el('span', {}, text)); };
const MARKS = tx.marksNote;
const UNKNOWN = tx.burnUnknown;
const ONE_DATE = tx.burnCompare;

export const mb = (v: number) => num(v < 10 ? Math.max(1, Math.round(v)) : Math.round(v / 5) * 5, 0, 0);
const busy = (text: string) => { const p = note(text); p.classList.add('busy'); p.setAttribute('role', 'status'); return p; };

export class SeriesPanel {
  readonly box = el('div', { className: 'series' });
  private step: 'form' | 'finding' | 'choose' | 'loading' | 'done' = 'form';
  private worker: Worker | null = null;
  private from = monthsBack(today(), 6); private to = today();
  private way: Way = 'every';
  private wants: Wants = { plants: false, fire: true };
  /** The place and period of the dates that were found, so that other ticks need no new search. */
  private foundFor = '';
  /** What was ticked when the dates were loaded. */
  parts: Part[] = [];
  private list: Checklist | null = null;
  private resum = () => {};
  grid: Grid | null = null;
  tile: MgrsTile | null = null;
  private days: DayImage[] = [];
  private small = new Map<string, string>();
  private picked = new Set<string>();
  private frames: Frame[] = [];
  /** Radar flies on other days, so it has its own list. */
  private echoes: { day: string; track: number; pic: Blob }[] = []; private echoesOf = 0;
  /** Colours of the visitor's own map. */
  private mine: Own | null = null;
  private scale: { ends: [number, number]; above: number } | null = null;
  private asked = 0; private skipped: string[] = []; private failed = 0; private bytes = 0; private began = 0;
  private problem = ''; private stopped = false;
  private marks = true; private film1: View = 'photo'; private speed: number = SPEEDS[1][1];
  private left = new Set<string>();
  private live: { rows: Map<View, HTMLElement>; status: HTMLElement; fires: HTMLElement; chart: HTMLElement; table: HTMLElement; saved: HTMLElement } | null = null;
  /** Pictures are drawn while they are in sight only, so that many dates do not fill the memory of a phone. */
  private eye: IntersectionObserver | null = null;
  private cards = new Map<Element, () => Promise<void>>();
  private saving: { stop: boolean } | null = null;

  /** What this part adds under "Save and share". */
  readonly extras = el('div', { className: 'series' });

  /** `fixed` shows the one or two dates that the report was asked for, without a choice of its own. */
  constructor(private around: Around, private fixed = false) { if (fixed) this.parts = ['fire']; else this.list = new Checklist({ dates: () => 2, own: () => around.own()?.formula ?? null, fires: around.fires, changed: () => this.resum() }); this.render(); }

  /** Whether the report asks for fires at all. Without them this part adds nothing, on the page or on paper. */
  only(fire: boolean) { this.parts = fire ? ['fire'] : []; this.wants = { plants: false, fire }; }

  /** Reads these dates at once. */
  read(grid: Grid, tile: MgrsTile, days: DayImage[]) {
    this.reset();
    Object.assign(this, { grid, tile, days: [...days] });
    this.picked = new Set(days.map((d) => d.scene.id));
    this.load();
  }
  /** False while images are on their way. */
  get idle() { return this.step !== 'loading' && this.step !== 'finding'; }
  get done() { return this.step === 'done'; }
  /** A report of many dates, not of the one or two on the map. */
  get several() { return !this.fixed; }
  /** What the report is about, in words. */
  get period() { const d = this.dates.map((x) => x.image.scene.date); return `${tx.datesN(d.length)}, ${d.length > 1 ? tx.toDate(longDate(d[0]), longDate(d.at(-1)!)) : longDate(d[0])}`; }
  /** What was chosen, oldest first. Numbers are there when photos were read. */
  get dates(): { day?: Day; image: DayImage }[] { const byId = new Map(this.frames.map((f) => [f.day.id, f.day])), read = needsPhotos(this.wants); return this.chosen.map((image) => ({ day: byId.get(image.scene.id), image })).filter((d) => !read || d.day); }

  /** The place changed or the panel closed: downloads end and pictures go. The chosen dates stay. */
  reset() {
    this.end();
    this.step = 'form'; this.problem = '';
    this.forget();
    this.render();
    this.around.changed?.(this);
  }

  /** Back to the dates and the list of parts, which stay as they were. */
  back() { this.end(); this.frames = []; this.echoes = []; this.step = 'form'; this.problem = ''; this.render(); this.around.changed?.(this); }

  private forget() {
    this.foundFor = '';
    if (this.saving) this.saving.stop = true;
    for (const u of this.small.values()) URL.revokeObjectURL(u);
    this.small.clear(); this.days = []; this.picked.clear(); this.frames = []; this.grid = null; this.tile = null; this.skipped = []; this.left.clear(); this.echoes = []; this.live = null; this.failed = 0;
  }
  private end() { this.worker?.terminate(); this.worker = null; }

  private work(task: Task, got: (m: Told) => void) {
    this.end();
    this.bytes = 0; this.problem = '';
    const w = this.worker = new Worker(new URL('./series.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<Told>) => {
      if (this.worker !== w) return;
      if (data.type === 'bytes') { this.bytes = data.bytes; this.progress(); return; }
      if (data.type === 'end') { this.end(); if (data.why) this.problem = tx[data.why]; }
      got(data);
    };
    w.onerror = (e) => { console.error(e.message); if (this.worker === w) { this.end(); this.problem = tx.seriesUnread; got({ type: 'end', why: 'seriesUnread' }); } };
    w.postMessage(task);
  }

  // Finding dates

  /** From the dates and ticks to the pictures. Dates that were found before are used again. */
  private make() {
    const aoi = this.around.aoi();
    if (!aoi || this.wrong() || !this.list!.parts.length) return;
    const key = [aoi.lat, aoi.lon, aoi.size, this.from, this.to, this.way].join();
    if (this.foundFor === key && this.days.length && this.grid) return this.next();
    this.find(aoi);
    this.foundFor = key;
  }
  /** Loads at once, unless there is something to choose or to know first. */
  private next() {
    this.step = 'choose';
    if (this.way !== 'pictures' && this.chosen.length && !this.failed && !this.stopped && this.megabytes() <= MUCH_DATA) this.load(); else this.render();
  }

  private find(aoi: Aoi) {
    this.forget();
    this.step = 'finding'; this.stopped = false;
    this.render();
    const res = boxRes(aoi.size), got = (m: Told) => {
      if (m.type === 'place') { this.grid = m.place.grid; this.tile = m.place.tile; }
      if (m.type === 'found') {
        this.days.push(m.day);
        if (m.small) void this.thumb(m.day.scene.id, m.small);
        this.progress();
      }
      if (m.type !== 'end') return;
      this.failed = m.failed ?? 0;
      this.settle(m.picked);
    };
    this.work({ type: 'list', aoi, from: this.from, to: this.to, res, pictures: this.way === 'pictures', monthly: this.way === 'monthly' }, got);
  }

  private settle(picked?: string[]) {
    this.days.sort((a, b) => a.scene.date.localeCompare(b.scene.date));
    if (!this.days.length || !this.grid) { this.step = 'form'; this.render(); return; }
    this.picked = new Set(this.way === 'monthly' ? picked ?? [] : this.way === 'every' ? this.days.map((d) => d.scene.id) : []);
    this.next();
  }

  private stop() {
    this.stopped = true;
    this.end();
    if (this.step === 'finding') { if (this.way === 'monthly') { this.step = 'form'; this.forget(); this.render(); } else this.settle(); } else { this.step = this.frames.length || this.echoes.length || this.fixed ? 'done' : 'form'; this.render(); this.around.changed?.(this); }
  }

  private get chosen() { return this.days.filter((d) => this.picked.has(d.scene.id)); }
  /** Months of the period without a usable image. They stay empty. */
  private get gaps() { return this.way === 'monthly' && !this.fixed ? monthsIn(this.from, this.to).filter((m) => !this.chosen.some((d) => d.scene.date.startsWith(m))) : []; }

  private load() {
    const some = this.chosen;
    if (!some.length || !this.grid) return;
    this.mine = this.around.own();
    if (this.list) { if (!this.list.parts.length) return; this.parts = this.list.parts; this.wants = this.wanted(); }
    this.frames = []; this.echoes = []; this.echoesOf = 0; this.scale = null; this.skipped = []; this.left.clear(); this.asked = needsPhotos(this.wants) ? some.length : 0; this.stopped = false; this.began = performance.now();
    if (!this.views.includes(this.film1)) this.film1 = this.views[0];
    this.step = 'loading';
    // Land cover, height and tree loss have no picture for every date.
    if (!needsPhotos(this.wants) && !this.wants.maps?.includes('radar')) { this.step = 'done'; this.render(); this.around.changed?.(this); return; }
    this.render();
    this.around.changed?.(this);
    const own = this.mine;
    this.work({ type: 'load', grid: this.grid, days: some, wants: this.wants, today: today(), own: own ? { text: own.formula.text, ends: own.ends, above: own.above } : undefined, shape: this.around.shape() ?? undefined, lanes: phone() ? 2 : 4 }, (m) => {
      if (m.type === 'skipped') { this.skipped.push(m.date); this.progress(); }
      if (m.type === 'scale') { this.scale = m; for (const v of this.views) this.legend(v); }
      if (m.type === 'echo') { this.echoes.push(m); this.echoesOf = m.of; this.progress(); this.card('radar', this.shots('radar').at(-1)!); }
      if (m.type === 'day') {
        this.frames.push({ day: m.day, pics: m.pics, marks: m.marks });
        this.progress();
        for (const v of this.views) if (m.pics[v]) this.card(v, this.shots(v).at(-1)!);
        this.numbers();
      }
      if (m.type === 'end') { const any = this.frames.length || this.echoes.length; this.step = any ? 'done' : this.fixed ? 'choose' : 'form'; if (!any && !this.problem) this.problem = tx.imagesFailed; this.render(); this.around.changed?.(this); }
    });
  }

  /** Layers with a row of pictures, in the order of the report. */
  private get views(): View[] { return this.parts.length ? DATED.filter((v) => (this.parts as string[]).includes(v)) : []; }
  private shots(v: View): Shot[] {
    if (v === 'radar') return this.echoes.map((e) => ({ id: `radar ${e.day}`, date: e.day, pic: e.pic }));
    return this.frames.filter((f) => f.pics[v]).map((f) => ({ id: `${v} ${f.day.id}`, date: f.day.date, pic: f.pics[v]!, day: f.day, marks: v === 'fire' ? f.marks : undefined }));
  }
  private nameOf(v: View) { const own = this.mine; return v === 'custom' && own ? titleOf(own.formula).name : LAYERS.find((l) => l.id === v)!.name; }
  private helpOf(v: View) {
    const own = this.mine;
    if (v === 'custom') return own ? `${titleOf(own.formula).what} ${tx.formulaIs('', own.formula.text)} ${detailOf(own.formula.bands)}`.trim() : '';
    return LAYERS.find((l) => l.id === v)!.help + (v === 'ndvi' || v === 'ndwi' || v === 'ndbi' ? tx.gapsCloud : '');
  }

  private wrong() {
    if (!isDay(this.from) || !isDay(this.to)) return tx.chooseDatesFrom(longDate(FIRST_DAY));
    if (this.from >= this.to) return tx.firstBeforeLast;
    return monthsBack(this.to, 36) > this.from ? tx.mostThree : '';
  }

  // Drawing the page

  private progress() {
    const p = this.box.querySelector('.busy');
    if (!p) return;
    const all = this.asked, radar = this.echoesOf || (!all && this.echoes.length), done = this.frames.length + this.skipped.length, size = `${Math.round(this.bytes / 1e6)} MB`;
    p.textContent = this.step === 'finding' ? tx.lookingDates(this.days.length, size) : radar ? tx.readRadar(this.echoes.length, this.echoesOf, size) : all ? tx.readDates(Math.min(done, all), all, size) : tx.findingRadarMb(size);
    const bar = this.box.querySelector('progress');
    if (bar && this.step === 'loading') { bar.max = radar ? this.echoesOf : Math.max(1, all); bar.value = radar ? this.echoes.length : done; }
  }

  private render() {
    this.eye?.disconnect(); this.eye = null; this.cards.clear();
    if (this.step !== 'loading' && this.step !== 'done') this.live = null;
    const more = this.problem ? [warn(this.problem)] : [];
    if (this.step !== 'done') this.extras.replaceChildren();
    if (this.fixed && this.step !== 'loading' && this.step !== 'done') { this.box.replaceChildren(...(this.step === 'choose' ? [el('h2', { textContent: tx.fireBurned }), ...more, button(tx.again, () => this.load())] : [])); return; }
    this.box.replaceChildren(...(this.step === 'form' ? [...more, ...this.form()] : this.step === 'finding' ? this.waiting() : this.step === 'choose' ? [...more, ...this.choosing()] : this.results(more)));
    this.progress();
    if (this.live) { for (const v of this.views) for (const s of this.shots(v)) this.card(v, s); this.numbers(); }
  }

  private waiting(): Node[] {
    const b = button(tx.stop, () => this.stop());
    return [el('section', { className: 'checker' }, busy(tx.lookingFor), b, ...(this.way === 'pictures' ? [note(tx.foundStay)] : []))];
  }

  private dateField(label: string, value: string, set: (v: string) => void) {
    const i = el('input', { type: 'date', value, min: FIRST_DAY, max: today() });
    // A date being typed changes with every key, so it counts once the field is left.
    const done = () => { if (i.value !== value) { set(i.value); requestAnimationFrame(() => this.render()); } };
    i.onblur = done; i.onchange = () => { if (document.activeElement !== i || phone()) done(); };
    i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); };
    return el('label', { className: 'field' }, label, i);
  }

  /** What to read of every date. */
  private wanted(fine = this.megabytes(true) <= MUCH_DATA): Wants {
    const p = this.list!.parts, own = this.around.own();
    return { plants: p.includes('ndvi') || p.includes('ndwi'), fire: p.includes('fire'), maps: DATED.filter((v) => v !== 'fire' && (p as string[]).includes(v)), bands: own?.formula.bands, fine };
  }
  /** For all of it: the dates, and what comes once. Maps have full detail only where that is not too much. */
  private megabytes(fine?: boolean): number { const p = this.list!.parts; return megabytesPerDate(this.grid!, this.wanted(fine)) * this.chosen.length + megabytesForReport(this.grid!, p.includes('change') ? 2 : 1) + megabytesForExtras(p.filter((x) => x !== 'radar'), 1); }

  private form(): Node[] {
    const wrong = this.wrong(), go = button('', () => this.make(), 'main');
    this.resum = () => { go.disabled = !!wrong || !this.list!.parts.length; go.textContent = this.way === 'pictures' ? tx.showPictures : tx.makeReport; };
    this.resum(); this.list!.draw();
    const spans = el('div', { className: 'three' }, ...SPANS.map((n) => {
      const b = button(tx.monthsN(n), () => { this.to = today(); this.from = monthsBack(today(), n); this.render(); });
      b.setAttribute('aria-pressed', String(this.to === today() && this.from === monthsBack(today(), n)));
      return b;
    }));
    const ways = el('fieldset', {}, el('legend', { textContent: tx.howChooseThem }), ...(Object.keys(WAYS) as Way[]).map((w) => {
      const i = el('input', { type: 'radio', name: 'way', checked: this.way === w });
      i.onchange = () => { this.way = w; this.render(); };
      return el('label', { className: 'choice' }, i, el('span', {}, el('b', { textContent: WAYS[w].name }), el('small', { textContent: WAYS[w].about })));
    }));
    return [el('section', { className: 'checker' }, el('b', { textContent: tx.whichDates }), spans, el('div', { className: 'pair' }, this.dateField(tx.from, this.from, (v) => { this.from = v; }), this.dateField(tx.to, this.to, (v) => { this.to = v; })), ways, ...(wrong ? [warn(wrong)] : [])),
      el('section', { className: 'checker' }, this.list!.box, go, note(tx.nothingLoaded(MUCH_DATA)))];
  }

  private choosing(): Node[] {
    const { days, chosen } = this, back = button(tx.backDates, () => this.back(), 'back');
    const out: Node[] = [back, el('p', {}, el('b', { textContent: tx.datesN(days.length) }), tx.withImage(shortDate(this.from), shortDate(this.to)))];
    if (this.stopped) out.push(note(tx.stoppedSearch));
    if (this.failed) out.push(warn(tx.notLooked(this.failed)));
    if (this.way === 'pictures') {
      const all = (on: boolean) => { this.picked = new Set(on ? days.map((d) => d.scene.id) : []); this.render(); };
      out.push(note(tx.noDateHidden), el('div', { className: 'buttons' }, button(tx.tickAll, () => all(true)), button(tx.tickNone, () => all(false))),
        el('ul', { className: 'picks' }, ...days.map((d) => {
          const i = el('input', { type: 'checkbox', checked: this.picked.has(d.scene.id) }), src = this.small.get(d.scene.id);
          i.onchange = () => { if (i.checked) this.picked.add(d.scene.id); else this.picked.delete(d.scene.id); sum(); };
          return el('li', {}, el('label', {}, src ? el('img', { src, alt: '' }) : el('span', { className: 'none', textContent: tx.noPicture }), i, el('span', {}, el('b', { textContent: shortDate(d.scene.date) }), ` ${tx.clearShare(percent(d.clear))}${d.held < 0.98 ? `, ${tx.covers(percent(d.held))}` : ''}`)));
        })));
    }
    if (this.way === 'monthly') {
      out.push(warn(WAYS.monthly.about), el('ul', { className: 'months' }, ...monthsIn(this.from, this.to).map((m) => { const d = chosen.find((x) => x.scene.date.startsWith(m)); return el('li', {}, el('b', { textContent: monthName(m) }), d ? ` ${shortDate(d.scene.date)}, ${tx.clearShare(percent(d.clear))}` : tx.noUsable); })), note(tx.usable(USABLE * 100)));
    }
    const size = el('p'), heavy = warn(''), go = button('', () => this.load(), 'main');
    const sum = () => {
      const n = this.chosen.length, v = n ? this.megabytes() : 0;
      size.replaceChildren(...(n ? [el('b', { textContent: `${tx.datesN(n)}, ${tx.someMb(mb(v))}` })] : [this.way === 'pictures' ? tx.tickDate : tx.noneInMonths]));
      heavy.textContent = tx.moreThan(MUCH_DATA);
      heavy.hidden = v <= MUCH_DATA; go.disabled = !n;
      go.textContent = n ? tx.makeReportOf(n) : tx.makeReport;
    };
    out.push(note(tx.inReport(namesOf(this.list!.parts))));
    sum();
    out.push(el('section', { className: `checker${this.way === 'pictures' ? ' sticky' : ''}` }, size, heavy, go));
    return out;
  }

  private results(more: Node[]): Node[] {
    const saved = el('p', { className: 'note' }), status = el('div');
    saved.setAttribute('role', 'status');
    this.live = { rows: new Map(), status, fires: el('div'), chart: el('div'), table: el('div'), saved };
    const loading = this.step === 'loading', out: Node[] = [], n = this.frames.length + this.echoes.length;
    if (loading) out.push(el('section', { className: 'checker' }, el('progress', { max: Math.max(1, this.asked), value: 0 }), busy(tx.reading), button(tx.stop, () => this.stop()), ...(this.asked > 1 ? [note(tx.readStay)] : [])));
    else {
      if (!this.fixed) out.push(el('div', { className: 'chosen' }, el('p', { textContent: tx.inReport(namesOf(this.parts)) }), button(tx.chooseAgain, () => this.back())));
      const s = Math.max(1, Math.round((performance.now() - this.began) / 1000));
      if (this.stopped || (!this.fixed && n)) out.push(note(this.stopped ? tx.stoppedDates(this.frames.length, this.asked) : tx.readWith(listed([...(this.frames.length ? [tx.datesN(this.frames.length)] : []), ...(this.echoes.length ? [tx.radarN(this.echoes.length)] : [])]), Math.max(1, Math.round(this.bytes / 1e6)), s < 7200 && this.finished ? 0 : s)));
      this.finished = true;
      out.push(...this.lost.map(warn));
    }
    out.push(...more);
    if (this.gaps.length && needsPhotos(this.wants)) out.push(note(tx.emptyMonths(this.gaps.map(monthName).join(', '))));
    if (!this.fixed && this.wants.maps?.some((v) => v !== 'photo' && v !== 'radar') && !this.wants.fine && this.grid!.res <= 10) out.push(note(tx.twentyM));
    for (const v of this.views) out.push(this.row(v));
    out.push(this.live.table);
    if (!loading) this.extras.replaceChildren(...this.saver(), saved);
    return out;
  }
  private finished = false;

  /** What did not load, in words. */
  private get lost(): string[] {
    const days = this.skipped.filter((d) => d !== 'radar'), radar = this.parts.includes('radar') && this.step === 'done';
    return [...(days.length ? [`${tx.notRead(days.map(shortDate).join(', '))}${this.fixed ? '' : tx.makeAgain}`] : []),
      ...(radar && !this.echoes.length ? [this.skipped.includes('radar') ? tx.radarAgain : tx.radarNothing] : [])];
  }

  /** One layer on all dates: the oldest left, the newest right. */
  private row(v: View): HTMLElement {
    const live = this.live!, few = this.fixed, list = el('ul', { className: few ? 'shots few' : 'shots' }), key = el('div', { className: 'legend' }), step = (d: number) => { const b = button(d < 0 ? '‹' : '›', () => list.scrollBy({ left: d * (list.firstElementChild?.clientWidth ?? 250), behavior: 'smooth' })); b.ariaLabel = d < 0 ? tx.earlier : tx.later; return b; };
    if (!few) { list.tabIndex = 0; list.ariaLabel = tx.onEach(this.nameOf(v)); }
    live.rows.set(v, list);
    const out = el('section', { className: 'layer' }, el('div', { className: 'head' }, el('h2', { textContent: v === 'fire' ? tx.fireBurned : this.nameOf(v) }), ...(few ? [] : [step(-1), step(1)])),
      ...(v === 'fire' ? [tick(tx.markFires, this.marks, (on) => { this.marks = on; this.legend('fire'); for (const draw of this.cards.values()) void draw(); })] : []), list, key, ...(v === 'fire' ? [live.fires] : v === 'ndvi' ? [live.chart] : []));
    out.dataset.view = v;
    this.legend(v, key);
    return out;
  }

  private legend(v: View, box = this.box.querySelector<HTMLElement>(`.layer[data-view="${v}"] .legend`)) {
    if (!box) return;
    const ramp: Ramp | null = v === 'ndvi' || v === 'ndwi' || v === 'ndbi' || v === 'radar' ? RAMPS[v] : v === 'custom' && this.scale ? { ...RAMPS.custom, min: this.scale.ends[0], max: this.scale.ends[1] } : null, bar = el('i');
    if (ramp) bar.style.background = cssRamp(ramp);
    box.replaceChildren(...(ramp ? [el('div', { className: 'scale' }, bar, ...[ramp.min, (ramp.min + ramp.max) / 2, ramp.max].map((n) => el('span', { textContent: `${three(n)}${v === 'radar' ? ' dB' : ''}` })))] : []), note(this.helpOf(v)), ...(v === 'fire' && this.marks ? [note(MARKS)] : []));
  }

  private look(view: View): Look { return { grid: this.grid!, view, layer: this.nameOf(view), help: this.helpOf(view), marks: this.marks && view === 'fire', shape: this.around.shape(), name: this.title }; }
  private get title() { const a = this.around.aoi(); return this.around.name() || (a ? coords(a.lat, a.lon, 4) : ''); }

  /** The small picture of a date. That of a plot is cut to the plot, like all its pictures. */
  private async thumb(id: string, pic: Blob) {
    const shape = this.around.shape(), { grid } = this;
    if (shape && grid) try {
      const image = await createImageBitmap(pic), c = el('canvas', { width: 240, height: 240 });
      paintLand(c.getContext('2d')!, 240, grid, shape, [{ image, smooth: true }], 0, 0.5);
      image.close();
      pic = (await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'))) ?? pic;
    } catch (e) { console.warn(e); }
    if (grid !== this.grid) return;
    this.small.set(id, URL.createObjectURL(pic));
    if (this.way === 'pictures' && this.days.some((d) => d.scene.id === id)) this.render();
  }

  /** Adds one picture to the row of its layer. */
  private card(v: View, s: Shot) {
    const row = this.live?.rows.get(v);
    if (!row) return;
    const c = el('canvas', { width: 1, height: 1 }), b = el('button', { type: 'button', onclick: () => this.enlarge(v, s) }, c, el('b', { textContent: shortDate(s.date) }), ...(s.day ? [el('small', { textContent: `${clearWords(s.day)}, ${QUALITIES[s.day.quality].toLowerCase()}` })] : []));
    b.ariaLabel = `${this.nameOf(v)}, ${longDate(s.date)}${s.day ? `, ${clearWords(s.day)}` : ''}. ${tx.enlarge}`;
    const li = el('li', {}, b);
    li.dataset.day = s.date;
    row.append(li);
    this.eye ??= new IntersectionObserver((seen) => { for (const e of seen) { const k = e.target as HTMLCanvasElement; if (e.isIntersecting) void this.cards.get(k)?.(); else k.width = k.height = 1; } }, { root: this.box.closest('.panel'), rootMargin: '400px' });
    this.cards.set(c, async () => {
      const S = 640, t = document.createElement('canvas');
      t.width = t.height = S;
      try { await paintPlace(t.getContext('2d')!, S, s, this.look(v)); } catch (e) { console.warn(e); return; }
      c.width = c.height = S;
      c.getContext('2d')!.drawImage(t, 0, 0);
    });
    this.eye.observe(c);
  }

  /** One picture as large as the screen allows, with its words. */
  private enlarge(v: View, s: Shot) {
    const d = el('dialog', { className: 'full film' }), c = el('canvas'), shut = button('×', () => d.close(), 'shut');
    shut.ariaLabel = tx.close;
    d.append(el('h2', { textContent: `${this.nameOf(v)}, ${longDate(s.date)}` }), shut, c);
    d.onclose = () => d.remove();
    d.onclick = (e) => { if (e.target === d) d.close(); };
    document.body.append(d);
    d.showModal();
    void paintFrame(c, s, this.look(v)).catch((e) => console.warn(e));
  }

  // Numbers

  private chart(): HTMLElement | null {
    const all = this.frames.filter((f) => f.day.ndvi).map((f) => f.day);
    if (!this.parts.includes('ndvi') || all.length < 2) return null;
    let period = 0, last = '';
    const clear: TrendPoint[] = [], unclear: TrendPoint[] = [];
    for (const d of all) {
      if (d.quality !== 'clear') { unclear.push({ period: 0, date: d.date, ...d.ndvi! }); continue; }
      // Dashed over a missing month, or over 45 days without a clear date.
      if (last) period += (this.way === 'monthly' ? monthsIn(last, d.date).length > 2 : Date.parse(d.date) - Date.parse(last) > 45 * 86_400_000) ? 2 : 1;
      last = d.date;
      clear.push({ period, date: d.date, ...d.ndvi! });
    }
    return trendChart(clear, all[0].date, all.at(-1)!.date, unclear);
  }
  static readonly CHART = tx.chartNote;

  private numbers() {
    const live = this.live;
    if (!live) return;
    const c = this.chart(), many = this.asked > 1;
    live.chart.replaceChildren(...(c ? [el('h3', { textContent: tx.averageDates }), c, note(SeriesPanel.CHART)] : []));
    if (this.step !== 'done') { live.fires.replaceChildren(); return; }
    const fires = this.fires, sure = fires.filter((f) => f.sure), rest = fires.filter((f) => !f.sure);
    if (this.wants.fire) live.fires.replaceChildren(
      ...(many ? [el('p', {}, ...(this.compared ? [tx.burnedOnce, el('b', { textContent: hectares(this.total) }), ` ${tx.ofTotal(hectares(this.around.hectares()))}.`] : [UNKNOWN]))] : []),
      sure.length ? this.fireList(sure) : el('p', { textContent: tx.noFireDates }),
      ...(rest.length ? [el('details', {}, el('summary', { textContent: tx.showUncertain(rest.length) }), this.fireList(rest))] : []),
      note(FIRE_NOTE), note(many ? BURN_NOTE : ONE_DATE));
    if (this.tabled) live.table.replaceChildren(el('details', { open: true }, el('summary', { textContent: tx.numbersDates }), el('div', { className: 'scroll', tabIndex: 0 }, this.table())));
  }
  /** Whether the ticks give numbers for every date. */
  private get tabled() { return !this.fixed && this.frames.length > 0 && (this.wants.plants || this.wants.fire || this.parts.includes('custom')); }
  private get fires(): Fire[] { return this.frames.flatMap((f) => f.day.fires ?? []); }
  /** False when no two dates showed the same ground, so that nothing is known about burned land. */
  private get compared() { return this.frames.some((f) => f.day.burned !== null); }
  private get total() { return this.frames.at(-1)?.day.total ?? 0; }

  private fireList(fires: Fire[]) {
    return el('ul', { className: 'firelist' }, ...[...fires].sort((a, b) => a.date.localeCompare(b.date) || b.hectares - a.hectares).slice(0, 60).map((f) => el('li', {}, el('button', { type: 'button', onclick: () => { this.live?.rows.get('fire')?.querySelector(`[data-day="${f.date}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' }); this.around.go(f.lon, f.lat); } },
      el('b', { textContent: `${shortDate(f.date)}, ${hectares(f.hectares)}` }), el('span', { textContent: `${f.lat.toFixed(4)}, ${f.lon.toFixed(4)}` }), ...(f.doubt ? [el('span', { textContent: tx[f.doubt] })] : [])))), ...(fires.length > 60 ? [el('li', {}, note(tx.moreCsv(fires.length - 60)))] : []));
  }

  private table(): HTMLTableElement {
    const { fire } = this.wants, plants = this.parts.includes('ndvi'), wet = this.parts.includes('ndwi'), own = this.parts.includes('custom') && this.scale ? this.mine : null, short = own ? titleOf(own.formula).short : '', t = table(this.frames.map(({ day: d }): Line => [shortDate(d.date), percent(d.clear), QUALITIES[d.quality], ...(plants ? [d.ndvi ? index(d.ndvi.mean) : tx.hidden, d.cover ? hectares(d.cover.green) : tx.hidden] : []), ...(wet ? [d.cover ? hectares(d.cover.water) : tx.hidden] : []), ...(own ? [d.custom ? three(d.custom.mean) : tx.hidden, d.custom ? hectares(d.custom.above) : tx.hidden] : []), ...(fire ? [sureFires(d).length ? `${sureFires(d).length} (${hectares(hectaresOnFire(d))})` : '0', d.burned === null ? tx.unknown : hectares(d.burned), hectares(d.total)] : [])]),
      [tx.dateWord, tx.clearWord, tx.quality, ...(plants ? ['NDVI', tx.greenVegShort] : []), ...(wet ? [tx.openWaterRow] : []), ...(own ? [tx.averageOf(short), tx.aboveValue(short, num(this.scale!.above, 0, 9))] : []), ...(fire ? [tx.possibleFires, tx.newlyBurned, tx.burnedOnceShort] : [])]);
    t.className = 'whole dates';
    return t;
  }

  // Saving

  private told(text: string) { if (this.live) this.live.saved.textContent = text; }
  private download(b: Blob, name: string) {
    const url = URL.createObjectURL(b), a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    this.told(tx.savedPlot(name, !!this.around.shape()));
  }
  private get span() { const d = this.frames.map((f) => f.day.date); return d.length > 1 ? tx.toDate(d[0], d.at(-1)!) : d[0]; }
  private file(...more: string[]) { return fileName(this.around.name(), this.span, ...more); }

  private saver(): Node[] {
    const box = el('div', { hidden: true, className: 'checker' }), open = (make: () => Node[]) => () => { if (this.saving) return; box.hidden = false; box.replaceChildren(...make()); box.scrollIntoView({ block: 'nearest' }); }, many = !this.fixed && this.views.some((v) => this.shots(v).length > 1), all = [
      ...(many ? [button(tx.timelapse, open(() => this.filmBox()))] : []),
      ...(this.fixed || !this.frames.length ? [] : [button(tx.everyCsv, () => this.csv()), button(tx.everyFiles, open(() => this.fileBox()))]),
      ...(this.fires.length ? [button(tx.firesCsv, () => this.download(new Blob([firesCsv(this.fires, [FIRE_NOTE])], { type: 'text/csv;charset=utf-8' }), `${this.file('possible-fires')}.csv`)), button(tx.firesGeo, () => this.download(new Blob([firesGeoJson(this.fires, [FIRE_NOTE])], { type: 'application/geo+json' }), `${this.file('possible-fires')}.geojson`))] : []),
    ];
    return all.length ? [el('div', { className: 'buttons' }, ...all), box] : [];
  }

  /** What was measured, for the CSV of the whole report. */
  rows(): Row[] {
    const out: Row[] = [];
    for (const { day: d } of this.frames) {
      const add = (item: string, value: number | null | undefined, unit = '') => { if (value !== null && value !== undefined) out.push({ section: tx.eachDate, item, date: d.date, value, unit }); };
      if (!this.fixed) {
        out.push({ section: tx.eachDate, item: tx.quality, date: d.date, value: QUALITIES[d.quality] });
        if (this.parts.includes('ndvi')) { add(tx.ndviLand, d.ndvi?.mean); add(tx.greenVeg, d.cover?.green, 'ha'); } if (this.parts.includes('ndwi')) add(tx.openWaterRow, d.cover?.water, 'ha'); if (d.custom && this.scale) { add(tx.cAverage, d.custom.mean); add(tx.cLowest, d.custom.min); add(tx.cHighest, d.custom.max); add(tx.cAbove(num(this.scale.above, 0, 5)), d.custom.above, 'ha'); } add(tx.snow, d.cover?.snow, 'ha');
      }
      if (!d.fires) continue;
      add(tx.firePlaces, sureFires(d).length); add(tx.fireActive, hectaresOnFire(d), 'ha'); add(tx.uncertainHot, d.fires.length - sureFires(d).length);
      add(tx.burnedSince, d.burned, 'ha'); if (this.compared) add(tx.burnedOnceRow, d.total, 'ha');
    }
    for (const e of this.echoes) out.push({ section: tx.eachDate, item: tx.radarImage, date: e.day, value: tx.radarPath(e.track) });
    const own = this.mine;
    if (this.scale && own) out.push({ section: tx.aboutWord, item: tx.customMap, value: own.formula.text });
    if (this.wants.fire && this.frames.length) out.push({ section: tx.aboutWord, item: tx.fireActive, value: FIRE_NOTE }, { section: tx.aboutWord, item: tx.burnedMaybe, value: this.asked > 1 ? BURN_NOTE : ONE_DATE });
    return out;
  }

  private about(): [string, string][] {
    const a = this.around.aoi()!;
    return [[tx.place, this.title], [tx.centreLat, a.lat.toFixed(6)], [tx.centreLon, a.lon.toFixed(6)], [tx.hectaresWord, num(this.around.hectares(), 2, 2)], [tx.datesWord, `${WAYS[this.way].name}, ${tx.toDate(this.from, this.to)}`],
      ...(this.gaps.length ? [[tx.monthsWithout, this.gaps.join(' ')] as [string, string]] : []), ...(this.skipped.length ? [[tx.datesUnread, this.skipped.join(' ')] as [string, string]] : []), ...(this.stopped ? [[tx.stoppedEarly, tx.someOf(this.frames.length, this.asked)] as [string, string]] : []),
      ...(this.wants.fire ? [[tx.fireActive, FIRE_NOTE], [tx.burnedMaybe, BURN_NOTE]] as [string, string][] : []), [tx.sourcesWord, CREDITS], [tx.noteWord, CAUTION]];
  }
  private csvText() { return seriesCsv(this.frames.map((f) => f.day), this.about()); }
  private csv() { this.download(new Blob([this.csvText()], { type: 'text/csv;charset=utf-8' }), `${this.file('dates')}.csv`); }

  private filmBox(): Node[] {
    const views = this.views.filter((v) => this.shots(v).length > 1);
    if (!views.includes(this.film1)) this.film1 = views[0];
    const own = el('fieldset', { className: 'dates' }), sum = note(''), used = () => this.shots(this.film1).filter((s) => !this.left.has(s.id));
    const hide = () => { for (const s of this.shots(this.film1)) if (s.day?.quality === 'hidden') this.left.add(s.id); };
    // Under full cloud these maps are blank, so such dates are left out until they are ticked.
    const open = () => { if (!['photo', 'infrared', 'fire', 'radar'].includes(this.film1)) hide(); list(); };
    const add = () => { const n = used().length; sum.textContent = `${this.nameOf(this.film1)}, ${tx.datesN(n)}, ${tx.secondsN(Math.round((n + 1) * this.speed))}.${this.film1 === 'fire' && this.marks ? tx.withMarks : ''}`; make.disabled = n < 2; };
    const make = button(tx.makeFilm, () => void this.film(gif.querySelector('input')!.checked), 'main'), gif = tick(tx.gifInstead, false, () => {}), clearer = button(tx.leaveHidden, () => { hide(); list(); });
    const list = () => { clearer.hidden = this.film1 === 'radar'; own.replaceChildren(el('legend', { textContent: tx.filmDates }), ...this.shots(this.film1).map((s) => tick(`${shortDate(s.date)}${s.day ? `, ${clearWords(s.day)}, ${QUALITIES[s.day.quality].toLowerCase()}` : ''}`, !this.left.has(s.id), (on) => { if (on) this.left.delete(s.id); else this.left.add(s.id); add(); }))); add(); };
    const layer = el('div', { className: 'three', role: 'group', ariaLabel: tx.filmLayer }, ...views.map((v) => { const b = button(this.nameOf(v), () => { this.film1 = v; layer.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); open(); }); b.setAttribute('aria-pressed', String(v === this.film1)); return b; }));
    const speed = el('div', { className: 'three' }, ...SPEEDS.map(([name, s]) => { const b = button(name, () => { this.speed = s; speed.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); add(); }); b.setAttribute('aria-pressed', String(s === this.speed)); return b; }));
    open();
    return [el('b', { textContent: tx.whichLayer }), layer, el('b', { textContent: tx.speed }), speed, el('div', { className: 'buttons' }, clearer, button(tx.useAll, () => { this.left.clear(); list(); })), own, gif, sum, make];
  }

  /** Runs one saving job at a time, with a way to stop it. */
  private async job(text: string, work: (say: (t: string) => void, stopped: () => boolean) => Promise<void>) {
    if (this.saving) return;
    const me: { stop: boolean } = { stop: false }, live = this.live!, words = busy(text), wait = el('div', { className: 'checker' }, words, button(tx.stop, () => { me.stop = true; this.end(); wait.remove(); this.saving = null; this.told(tx.stopped); }));
    this.saving = me;
    live.saved.textContent = '';
    live.saved.before(wait);
    try { await work((t) => { words.textContent = t; }, () => me.stop); } catch (e) { if (!me.stop) { console.error(e); this.told(tx.jobFailed); } } finally { wait.remove(); if (this.saving === me) this.saving = null; }
  }

  private film(gif: boolean) {
    const some = this.shots(this.film1).filter((s) => !this.left.has(s.id)), look = this.look(this.film1);
    return this.job(tx.makingFilm, async (say, stopped) => {
      const r = await film(some, look, this.speed, gif, (n) => say(tx.makingFilmN(n, some.length)), stopped);
      if (!r || stopped()) return;
      const name = `${this.file(look.layer, 'timelapse')}.${r.ending}`, url = URL.createObjectURL(r.blob), d = el('dialog', { className: 'full film' }), shut = button('×', () => d.close(), 'shut'), file = new File([r.blob], name, { type: r.blob.type });
      shut.ariaLabel = tx.close;
      const share = navigator.canShare?.({ files: [file] }) ? [button(tx.share, () => void navigator.share({ files: [file] }).catch(() => {}))] : [];
      d.append(el('h2', { textContent: `${tx.timelapse}, ${look.layer}` }), shut, r.ending === 'mp4' ? el('video', { src: url, controls: true, loop: true, muted: true, autoplay: true, playsInline: true }) : el('img', { src: url, alt: tx.timelapse }),
        note(`${r.ending === 'mp4' ? 'MP4' : gif ? 'GIF' : tx.gifBecause}, ${num(r.blob.size / 1e6, 1, 1)} MB.${this.around.shape() ? tx.showsPlot : ''}`), el('div', { className: 'buttons' }, button(tx.save, () => this.download(r.blob, name), 'main'), ...share));
      d.onclose = () => { d.remove(); URL.revokeObjectURL(url); };
      document.body.append(d);
      d.showModal();
    });
  }

  private fileBox(): Node[] {
    const f: Formula | null = this.mine?.formula ?? null, kinds = FILE_KINDS.filter((k) => k !== 'custom' || f), on = new Set<Kind>([kinds.find((k) => (this.parts as string[]).includes(k)) ?? 'photo']), sum = note(''), make = button(tx.saveFiles, () => void this.files(kinds.filter((k) => on.has(k)), f), 'main'), g = this.grid!;
    const add = () => {
      const some = kinds.filter((k) => on.has(k)), n = this.frames.length, size = some.reduce((s, k) => s + tiffSize(g, kindOf(k).bytes), 0) * n / 1e6;
      const bands = new Set(some.flatMap((k) => (k === 'photo' ? ['B02', 'B03', 'B04', 'B08'] : k === 'fire' ? FIRE_VIEW.bands : k === 'ndvi' ? ['B04', 'B08'] : k === 'nbr' ? ['B8A', 'B12'] : f!.bands))), load = blocksOf(g) * n * [...bands].reduce((s, b) => s + (['B02', 'B03', 'B04', 'B08'].includes(b) && g.res <= 10 ? 1.3 : 0.35), 0.05);
      const huge = size > 1500;
      sum.textContent = !some.length ? tx.tickMap : huge ? tx.tooMuch(mb(size)) : tx.filesSize(some.length * n, mb(size), mb(load), load > MUCH_DATA);
      make.disabled = !some.length || huge;
    };
    add();
    return [note(tx.filesIntro(g.res)), ...kinds.map((k) => tick(k === 'custom' ? titleOf(f!).name : kindOf(k).name, on.has(k), (v) => { if (v) on.add(k); else on.delete(k); add(); })), sum, make];
  }

  private files(kinds: Kind[], f: Formula | null) {
    const byId = new Map(this.days.map((d) => [d.scene.id, d])), some = this.frames.map((x) => byId.get(x.day.id)!);
    const words = Object.fromEntries(kinds.map((k) => { const m = kindOf(k), own = k === 'custom' && f; return [k, { name: own ? titleOf(f).name : m.name.replace(/ \(\d bands?\)/, ''), about: [own ? tx.formulaAbout(f.text, detailOf(f.bands)).trim() : m.about, m.bands ? '' : GAPS, this.around.shape() ? OUTSIDE : ''].filter(Boolean).join(' '), bands: m.bands }]; }));
    return this.job(tx.readingAgain, (say, stopped) => new Promise<void>((ok, no) => {
      const out: (Kept | Packed)[] = [], about: string[] = [], lost: string[] = [], text = new TextEncoder(), total = some.length * kinds.length;
      this.work({ type: 'files', grid: this.grid!, days: some, kinds, words, image: tx.imageWord_, rights: SENTINEL, formula: f?.text, shape: this.around.shape() ?? undefined }, (m) => {
        if (stopped()) return ok();
        if (m.type === 'skipped') lost.push(m.date);
        if (m.type === 'file') {
          const name = `${fileName(this.around.name(), m.date, m.short)}.tif`;
          out.push({ name, data: m.data, crc: m.crc }); about.push(`${name}\n  ${m.about}`);
          say(tx.makingFileMb(out.length, total, Math.round(this.bytes / 1e6)));
        }
        if (m.type !== 'end') return;
        if (m.why || !out.length) { this.problem = ''; return no(new Error(m.why ?? 'No file')); }
        out.sort((a, b) => a.name.localeCompare(b.name));
        out.push({ name: `${this.file('dates')}.csv`, data: text.encode(this.csvText()) });
        const read = [`${tx.filesFrom(this.title)}, ${this.span}`, tx.samePixels(epsgOf(this.grid!)), '', ...about, '', ...(lost.length ? [tx.notRead(lost.join(', ')), ''] : []), tx.sources, SENTINEL, '', CAUTION, ''].join('\r\n');
        out.push({ name: 'about-these-files.txt', data: text.encode(`\ufeff${read}`) });
        this.download(new Blob(zip(out), { type: 'application/zip' }), `${this.file('maps')}.zip`);
        if (lost.length) this.told(tx.savedWithout(lost.map(shortDate).join(', ')));
        ok();
      });
    }));
  }

  /** Pictures for paper, with marks. At most twelve of each layer. */
  async pictures(): Promise<HTMLElement[]> {
    const telling = new Set(pictured(this.frames.map((f) => f.day)).map((d) => d.id)), rows: HTMLElement[] = [];
    for (const view of this.views) {
      const all = this.shots(view), some = view === 'radar' ? spread(all) : all.filter((s) => telling.has(s.day!.id)), few = some.length < 3, pics: HTMLElement[] = [], look = this.look(view);
      if (!some.length) continue;
      for (const s of some) {
        const c = document.createElement('canvas');
        if (few) await paintFrame(c, s, look); else { c.width = c.height = 480; await paintPlace(c.getContext('2d')!, 480, s, look); }
        pics.push(el<'figure'>('figure', {}, el('img', { src: c.toDataURL('image/jpeg', 0.88), alt: '' }), el('figcaption', {}, el('b', { textContent: shortDate(s.date) }), s.day ? ` ${clearWords(s.day)}` : '')));
      }
      const key = el('div', { className: 'legend' });
      this.legend(view, key);
      rows.push(el('section', { className: 'loose' }, el('h2', { textContent: this.fixed ? this.nameOf(view) : `${this.nameOf(view)}, ${tx.someOf(some.length, all.length)}` }), el('div', { className: few ? 'figures' : 'pictures' }, ...pics), key,
        ...(some.length < all.length ? [note(tx.leftOut(all.length - some.length))] : [])));
    }
    return rows;
  }

  /** The words and tables for paper. */
  paper(): { warnings: string[]; numbers: HTMLElement[]; tables: HTMLElement[] } {
    const days = this.frames.map((f) => f.day);
    if (!days.length && this.echoes.length) return { warnings: this.lost, numbers: [], tables: [] };
    if (!days.length) return { warnings: this.fixed && this.wants.fire ? [tx.fireUnread] : [], numbers: [], tables: [] };
    const chart = this.chart(), sure = this.fires.filter((f) => f.sure), rest = this.fires.length - sure.length, size = (a: Fire[]) => a.reduce((s, f) => s + f.hectares, 0), big = [...sure].sort((p, q) => q.hectares - p.hectares).slice(0, 12), many = days.length > 1;
    chart?.querySelectorAll('.tip, .cross, .dot:not(.small)').forEach((n) => n.remove());
    const fire = this.wants.fire ? [el('section', {}, el('h2', { textContent: tx.fireBurned }), table([
      ...(many ? [[tx.datesWithFire, tx.someOf(days.filter((d) => sureFires(d).length).length, days.length)] as Line] : []), [many ? tx.fireAdded : tx.fireActive, `${tx.placesN(sure.length)}, ${hectares(size(sure))}`], [tx.uncertainNot, String(rest)],
      ...(many ? [[tx.burnedOnceRow, this.compared ? `${hectares(this.total)} ${tx.ofTotal(hectares(this.around.hectares()))}` : tx.cannotTell] as Line] : []),
    ]), note(FIRE_NOTE), note(many ? BURN_NOTE : ONE_DATE)), ...(big.length ? [el('section', {}, el('h2', { textContent: sure.length > big.length ? tx.largestFires(big.length) : tx.possibleActive }), table(big.map((f): Line => [shortDate(f.date), `${f.lat.toFixed(4)}, ${f.lon.toFixed(4)}`, hectares(f.hectares)]), [tx.dateWord, tx.position, tx.size]))] : [])] : [];
    return {
      warnings: [...(this.gaps.length ? [tx.noUsableIn(this.gaps.map(monthName).join(', '))] : []), ...(this.way === 'monthly' && this.wants.fire && !this.fixed ? [WAYS.monthly.about.split('. ')[0] + '.'] : []), ...(this.stopped ? [tx.readStopped(days.length, this.asked)] : []), ...this.lost],
      numbers: [...fire, ...(chart ? [el('section', {}, el('h2', { textContent: tx.vegDates }), chart, note(SeriesPanel.CHART))] : [])],
      tables: !this.tabled ? [] : [el('section', { className: 'loose' }, el('h2', { textContent: tx.allDates }), this.table())],
    };
  }
}
