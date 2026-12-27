/** Pictures, fires and burned land of one place on one, two or many dates. Many dates are chosen here first. The full report shows and saves it all. */
import { trendChart } from './chart';
import { el, note } from './dom';
import { hectares, longDate, percent, shortDate } from './format';
import { Checklist } from './choose';
import { boxRes } from './lib/box';
import { fileName, type Row } from './lib/csv';
import type { DayImage } from './lib/days';
import { FIRE_LEGEND, FIRE_VIEW } from './lib/fire';
import { titleOf, type Formula } from './lib/formula';
import { epsgOf, tiffSize } from './lib/geotiff';
import type { Aoi, Grid, MgrsTile } from './lib/grid';
import { CAUTION, kindOf, SENTINEL, type Kind } from './lib/mapkinds';
import { blocksOf, BURN_NOTE, FIRE_NOTE, firesCsv, firesGeoJson, hectaresOnFire, megabytesForExtras, megabytesForReport, megabytesPerDate, monthsBack, monthsIn, MUCH_DATA, pictured, QUALITIES, seriesCsv, SPANS, sureFires, USABLE, type Day, type Fire, type Wants } from './lib/series';
import type { Part } from './lib/parts';
import type { Shape } from './lib/shape';
import type { TrendPoint } from './lib/trend';
import { zip, type Kept, type Packed } from './lib/zip';
import { FIRST_DAY, isDay, today } from './link';
import { table, warn, type Line } from './report';
import type { Task, Told } from './series.worker';
import { clearWords, film, paintFrame, paintPlace, VIEWS, type Frame, type Look, type View } from './timelapse';

/** What the page around it knows. The name and the boundary never leave this device. */
export interface Around {
  aoi(): Aoi | null; shape(): Shape | null; name(): string; formula(): Formula | null;
  /** Hectares of the plot or box. */
  hectares(): number;
  /** Shows a spot on the map. */
  go(lon: number, lat: number): void;
  /** Dates are being read, are all here, or went away. */
  changed?(p: SeriesPanel): void;
}

type Way = 'pictures' | 'monthly' | 'every';
const WAYS: Record<Way, { name: string; about: string }> = {
  pictures: { name: 'Pick from pictures', about: 'Small pictures of every date. Tick the ones you want.' },
  monthly: { name: 'Clearest of each month', about: 'This can miss short events such as fires. Use every date for those.' },
  every: { name: 'Every date', about: 'Whatever the quality. Best for fires.' },
};
const SPEEDS = [['Slow', 1.6], ['Normal', 0.9], ['Fast', 0.4]] as const;
const CREDITS = `${SENTINEL} Built-up land: Impact Observatory, Microsoft and Esri, CC BY 4.0. Slope: Terrain Tiles on AWS, from SRTM and others.`;
const FILE_KINDS: Kind[] = ['photo', 'ndvi', 'fire', 'nbr', 'custom'];
const phone = () => innerWidth <= 760;

const button = (textContent: string, onclick: () => void, className = '') => el('button', { type: 'button', textContent, onclick, className });
const tick = (text: string | Node, checked: boolean, set: (on: boolean) => void) => { const i = el('input', { type: 'checkbox', checked }); i.onchange = () => set(i.checked); return el('label', { className: 'choice' }, i, el('span', {}, text)); };
const UNKNOWN = 'Burned land cannot be told: the ground is hidden on too many of these dates.';
const ONE_DATE = 'Burned land is found by comparing dates. Choose "Two dates" or "Several dates" to see it.';

export const mb = (v: number) => (v < 10 ? Math.max(1, Math.round(v)) : Math.round(v / 5) * 5).toLocaleString('en');
const busy = (text: string) => { const p = note(text); p.classList.add('busy'); p.setAttribute('role', 'status'); return p; };
const monthName = (m: string) => new Date(`${m}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export class SeriesPanel {
  readonly box = el('div', { className: 'series' });
  private step: 'form' | 'finding' | 'choose' | 'loading' | 'done' = 'form';
  private worker: Worker | null = null;
  private from = monthsBack(today(), 6); private to = today();
  private way: Way = 'every';
  private wants: Wants = { plants: false, fire: true };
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
  private asked = 0; private skipped: string[] = []; private failed = 0; private bytes = 0; private began = 0;
  private problem = ''; private stopped = false;
  private at = 0; private view: View = 'photo'; private marks = true; private speed: number = SPEEDS[1][1]; private playing = 0;
  private left = new Set<string>();
  private live: { canvas: HTMLCanvasElement; line: HTMLElement; bar: HTMLInputElement; strip: HTMLElement; play: HTMLButtonElement; status: HTMLElement; fires: HTMLElement; chart: HTMLElement; saved: HTMLElement } | null = null;
  private saving: { stop: boolean } | null = null;

  /** What this part adds under "Save and share". */
  readonly extras = el('div', { className: 'series' });

  /** `fixed` shows the one or two dates that the report was asked for, without a choice of its own. */
  constructor(private around: Around, private fixed = false) { if (fixed) this.parts = ['fire']; else this.list = new Checklist({ dates: () => this.chosen.length, own: () => around.formula(), changed: () => this.resum() }); this.render(); }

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
  /** What was read, oldest first, with the image of each date. */
  get dates(): { day: Day; image: DayImage }[] { const byId = new Map(this.days.map((d) => [d.scene.id, d])); return this.frames.map((f) => ({ day: f.day, image: byId.get(f.day.id)! })); }

  /** The place changed or the panel closed: downloads end and pictures go. The chosen dates stay. */
  reset() {
    this.end();
    this.step = 'form'; this.problem = '';
    this.forget();
    this.render();
    this.around.changed?.(this);
  }

  /** Back to the list of dates and parts, which stay as they were. */
  back() { this.pause(); this.frames = []; this.step = this.days.length ? 'choose' : 'form'; this.problem = ''; this.render(); this.around.changed?.(this); }

  private forget() {
    this.pause();
    if (this.saving) this.saving.stop = true;
    for (const u of this.small.values()) URL.revokeObjectURL(u);
    this.small.clear(); this.days = []; this.picked.clear(); this.frames = []; this.grid = null; this.tile = null; this.skipped = []; this.left.clear(); this.at = 0; this.live = null; this.failed = 0;
  }
  private end() { this.worker?.terminate(); this.worker = null; }

  private work(task: Task, got: (m: Told) => void) {
    this.end();
    this.bytes = 0; this.problem = '';
    const w = this.worker = new Worker(new URL('./series.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<Told>) => {
      if (this.worker !== w) return;
      if (data.type === 'bytes') { this.bytes = data.bytes; this.progress(); return; }
      if (data.type === 'end') { this.end(); if (data.why) this.problem = data.why; }
      got(data);
    };
    w.onerror = (e) => { console.error(e.message); if (this.worker === w) { this.end(); this.problem = 'This browser could not read the images. The dates so far stay.'; got({ type: 'end', why: this.problem }); } };
    w.postMessage(task);
  }

  // Finding dates

  private find() {
    const aoi = this.around.aoi();
    if (!aoi || this.wrong()) return;
    this.forget();
    this.step = 'finding'; this.stopped = false;
    this.render();
    const res = boxRes(aoi.size), got = (m: Told) => {
      if (m.type === 'place') { this.grid = m.place.grid; this.tile = m.place.tile; }
      if (m.type === 'found') {
        this.days.push(m.day);
        if (m.small) this.small.set(m.day.scene.id, URL.createObjectURL(m.small));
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
    this.step = 'choose';
    this.render();
  }

  private stop() {
    this.stopped = true;
    this.end();
    if (this.step === 'finding') { if (this.way === 'monthly') { this.step = 'form'; this.forget(); this.render(); } else this.settle(); } else { this.step = this.frames.length ? 'done' : 'choose'; this.render(); this.around.changed?.(this); }
  }

  private get chosen() { return this.days.filter((d) => this.picked.has(d.scene.id)); }
  /** Months of the period without a usable image. They stay empty. */
  private get gaps() { return this.way === 'monthly' && !this.fixed ? monthsIn(this.from, this.to).filter((m) => !this.chosen.some((d) => d.scene.date.startsWith(m))) : []; }

  private load() {
    const some = this.chosen;
    if (!some.length || !this.grid) return;
    if (this.list) { if (!this.list.parts.length) return; this.parts = this.list.parts; this.wants = this.wanted(); }
    this.pause();
    this.frames = []; this.skipped = []; this.left.clear(); this.at = 0; this.asked = some.length; this.stopped = false; this.began = performance.now();
    if (!this.wants.fire) this.view = 'photo'; else if (this.fixed) this.view = 'fire';
    this.step = 'loading';
    this.render();
    this.around.changed?.(this);
    this.work({ type: 'load', grid: this.grid, days: some, wants: this.wants, shape: this.around.shape() ?? undefined, lanes: phone() ? 2 : 4 }, (m) => {
      if (m.type === 'skipped') { this.skipped.push(m.date); this.progress(); }
      if (m.type === 'day') {
        this.frames.push({ day: m.day, photo: m.photo, fire: m.fire, marks: m.marks });
        this.progress();
        const last = this.frames.length - 1, follow = this.at === last - 1 && !this.playing;
        void this.thumb(last);
        if (last === 0 || follow) this.go(last); else this.live!.bar.max = String(last);
        this.numbers();
      }
      if (m.type === 'end') { this.step = this.frames.length ? 'done' : 'choose'; if (!this.frames.length && !this.problem) this.problem = 'These images could not be read. Check your connection and try again.'; this.at = this.telling(); this.render(); this.around.changed?.(this); }
    });
  }

  /** Opens with the date that has most to tell: the most burned or burning, or else the newest clear one. */
  private telling() {
    const worth = (d: Day) => (d.burned ?? 0) + 5 * hectaresOnFire(d), best = this.frames.reduce((b, f, i) => (worth(f.day) > worth(this.frames[b].day) ? i : b), 0);
    if (!this.frames.length) return 0;
    const clear = this.frames.map((f) => f.day.quality).lastIndexOf('clear');
    return worth(this.frames[best].day) > 0 ? best : clear < 0 ? this.frames.length - 1 : clear;
  }

  private wrong() {
    if (!isDay(this.from) || !isDay(this.to)) return `Choose dates from ${longDate(FIRST_DAY)} to today.`;
    if (this.from >= this.to) return 'The first day must be before the last one.';
    return monthsBack(this.to, 36) > this.from ? 'Choose at most three years at a time.' : '';
  }

  // Drawing the page

  private progress() {
    const p = this.box.querySelector('.busy');
    if (!p) return;
    const all = this.asked, done = this.frames.length + this.skipped.length, size = `${Math.round(this.bytes / 1e6)} MB`;
    p.textContent = this.step === 'finding' ? `Looking at each date… ${this.days.length} found, ${size}` : `Read ${done} of ${all} date${all === 1 ? '' : 's'}, ${size}`;
    const bar = this.box.querySelector('progress');
    if (bar && this.step === 'loading') bar.value = done;
  }

  private render() {
    if (this.step !== 'loading' && this.step !== 'done') this.live = null;
    const more = this.problem ? [warn(this.problem)] : [];
    if (this.step !== 'done') this.extras.replaceChildren();
    if (this.fixed && this.step !== 'loading' && this.step !== 'done') { this.box.replaceChildren(...(this.step === 'choose' ? [el('h2', { textContent: 'Fire and burned land' }), ...more, button('Try again', () => this.load())] : [])); return; }
    this.box.replaceChildren(...(this.step === 'form' ? [...more, ...this.form()] : this.step === 'finding' ? this.waiting() : this.step === 'choose' ? [...more, ...this.choosing()] : this.results(more)));
    this.progress();
    if (this.live && this.frames.length) { this.frames.forEach((_, i) => void this.thumb(i)); this.go(this.at); this.numbers(); }
  }

  private waiting(): Node[] {
    const b = button('Stop', () => this.stop());
    return [el('section', { className: 'checker' }, busy('Looking for dates…'), b, ...(this.way === 'pictures' ? [note('Dates found so far stay when you stop.')] : []))];
  }

  private dateField(label: string, value: string, set: (v: string) => void) {
    const i = el('input', { type: 'date', value, min: FIRST_DAY, max: today() });
    // A date being typed changes with every key, so it counts once the field is left.
    const done = () => { if (i.value !== value) { set(i.value); requestAnimationFrame(() => this.render()); } };
    i.onblur = done; i.onchange = () => { if (document.activeElement !== i || phone()) done(); };
    i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); };
    return el('label', { className: 'field' }, label, i);
  }

  /** What to measure on every date. */
  private wanted(): Wants { const p = this.list!.parts; return { plants: p.includes('ndvi') || p.includes('ndwi'), fire: p.includes('fire') }; }

  private form(): Node[] {
    const wrong = this.wrong(), go = button('Find the dates', () => this.find(), 'main');
    go.disabled = !!wrong;
    const spans = el('div', { className: 'three' }, ...SPANS.map((n) => {
      const b = button(`${n} months`, () => { this.to = today(); this.from = monthsBack(today(), n); this.render(); });
      b.setAttribute('aria-pressed', String(this.to === today() && this.from === monthsBack(today(), n)));
      return b;
    }));
    const ways = el('fieldset', {}, el('legend', { textContent: 'Which dates' }), ...(Object.keys(WAYS) as Way[]).map((w) => {
      const i = el('input', { type: 'radio', name: 'way', checked: this.way === w });
      i.onchange = () => { this.way = w; this.render(); };
      return el('label', { className: 'choice' }, i, el('span', {}, el('b', { textContent: WAYS[w].name }), el('small', { textContent: WAYS[w].about })));
    }));
    // A satellite passes about every four days here.
    const n = (Date.parse(this.to) - Date.parse(this.from)) / 86_400_000 / 4;
    return [el('section', { className: 'checker' }, spans, el('div', { className: 'pair' }, this.dateField('From', this.from, (v) => { this.from = v; }), this.dateField('To', this.to, (v) => { this.to = v; })), ways, ...(wrong ? [warn(wrong)] : []), go,
      ...(wrong ? [] : [note(`First the dates are listed, with about ${mb(this.way === 'pictures' ? n * 0.6 : n * 0.1 + 1)} MB. Before the images load, you see how many there are and how large.`)]))];
  }

  private choosing(): Node[] {
    const { days, chosen } = this, report = megabytesForReport(this.grid!, 2), back = button('‹ Other dates', () => { this.reset(); }, 'back');
    const out: Node[] = [back, el('p', {}, el('b', { textContent: `${days.length} date${days.length === 1 ? '' : 's'}` }), ` with an image of this place, ${shortDate(this.from)} to ${shortDate(this.to)}.`)];
    if (this.stopped) out.push(note('You stopped the search, so some dates may be missing.'));
    if (this.failed) out.push(warn(`${this.failed} date${this.failed === 1 ? '' : 's'} could not be looked at. Find the dates again to retry.`));
    if (this.way === 'pictures') {
      const all = (on: boolean) => { this.picked = new Set(on ? days.map((d) => d.scene.id) : []); this.render(); };
      out.push(note('No date is hidden. "0% clear" comes from the cloud map, which also counts smoke, so look at the picture itself.'), el('div', { className: 'buttons' }, button('Tick all', () => all(true)), button('Tick none', () => all(false))),
        el('ul', { className: 'picks' }, ...days.map((d) => {
          const i = el('input', { type: 'checkbox', checked: this.picked.has(d.scene.id) }), src = this.small.get(d.scene.id);
          i.onchange = () => { if (i.checked) this.picked.add(d.scene.id); else this.picked.delete(d.scene.id); sum(); this.list!.draw(); };
          return el('li', {}, el('label', {}, src ? el('img', { src, alt: '' }) : el('span', { className: 'none', textContent: 'No picture' }), i, el('span', {}, el('b', { textContent: shortDate(d.scene.date) }), ` ${percent(d.clear)} clear${d.held < 0.98 ? `, covers ${percent(d.held)}` : ''}`)));
        })));
    }
    if (this.way === 'monthly') {
      out.push(warn(WAYS.monthly.about), el('ul', { className: 'months' }, ...monthsIn(this.from, this.to).map((m) => { const d = chosen.find((x) => x.scene.date.startsWith(m)); return el('li', {}, el('b', { textContent: monthName(m) }), d ? ` ${shortDate(d.scene.date)}, ${percent(d.clear)} clear` : ` No usable image, stays empty`); })), note(`A usable image shows at least ${USABLE * 100}% of the place and is not hazy.`));
    }
    const size = el('p'), heavy = warn(''), go = button('', () => this.load(), 'main');
    const sum = () => {
      const n = this.chosen.length, parts = this.list!.parts, v = megabytesPerDate(this.grid!, this.wanted()) * n + (n ? report + megabytesForExtras(parts, n) : 0);
      size.replaceChildren(...(n ? [el('b', { textContent: `${n} date${n === 1 ? '' : 's'}, about ${mb(v)} MB with the report` })] : [this.way === 'pictures' ? 'Tick at least one date.' : 'No usable image in any month. Try every date.']));
      heavy.textContent = `That is more than ${MUCH_DATA} MB. On a mobile plan it can be costly. Use Wi-Fi, or choose fewer dates.`;
      heavy.hidden = v <= MUCH_DATA; go.disabled = !n || !parts.length;
      go.textContent = n ? `Load ${n} date${n === 1 ? '' : 's'}` : 'Load';
    };
    this.resum = sum;
    this.list!.draw();
    out.push(this.list!.box);
    sum();
    out.push(el('section', { className: `checker${this.way === 'pictures' ? ' sticky' : ''}` }, size, heavy, go));
    return out;
  }

  private results(more: Node[]): Node[] {
    const canvas = el('canvas', { width: 720, height: 720 }), line = el('p', { className: 'dayline' }), bar = el('input', { type: 'range', min: '0', max: String(Math.max(0, this.frames.length - 1)), value: String(this.at), className: 'slide' });
    canvas.setAttribute('role', 'img');
    bar.ariaLabel = 'Date'; bar.oninput = () => { this.pause(); this.go(Number(bar.value)); };
    const play = button('Play', () => (this.playing ? this.pause() : this.play())), strip = el('ul', { className: 'strip' }), fires = el('div'), chart = el('div'), saved = el('p', { className: 'note' }), status = el('div', { className: 'checker' });
    saved.setAttribute('role', 'status');
    this.live = { canvas, line, bar, strip, play, status, fires, chart, saved };
    const loading = this.step === 'loading', out: Node[] = this.fixed ? [el('h2', { textContent: 'Pictures, fire and burned land' })] : [];
    if (loading) out.push(el('section', { className: 'checker' }, el('progress', { max: this.asked, value: 0 }), busy('Reading…'), button('Stop', () => this.stop()), ...(this.asked > 1 ? [note('Dates already read stay when you stop.')] : [])));
    else {
      if (!this.fixed) out.push(button('‹ Other dates', () => this.back(), 'back'));
      const s = Math.max(1, Math.round((performance.now() - this.began) / 1000));
      if (!this.fixed || this.stopped) out.push(note(this.stopped ? `Stopped after ${this.frames.length} of ${this.asked} dates. They stay.` : `Read ${this.frames.length} date${this.frames.length === 1 ? '' : 's'} with ${Math.max(1, Math.round(this.bytes / 1e6))} MB${s < 7200 && this.finished ? '' : `, in ${s} s`}.`));
      this.finished = true;
      if (this.skipped.length) out.push(warn(`Could not be read: ${this.skipped.map(shortDate).join(', ')}. Load the dates again to retry.`));
    }
    out.push(...more);
    if (this.gaps.length) out.push(note(`No usable image in ${this.gaps.map(monthName).join(', ')}. These months stay empty.`));
    const views = el('div', { className: 'three' }, ...(['photo', ...(this.wants.fire ? ['fire' as const] : [])] as View[]).map((v) => { const b = button(VIEWS[v], () => { this.view = v; views.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); this.legend(); this.frames.forEach((_, i) => void this.thumb(i)); void this.draw(); }); b.setAttribute('aria-pressed', String(v === this.view)); return b; }));
    out.push(...(this.wants.fire ? [views, tick('Mark possible fires and burned land', this.marks, (on) => { this.marks = on; this.legend(); void this.draw(); })] : []), canvas, ...(this.asked > 1 ? [el('div', { className: 'player' }, play, bar), strip] : []), line, this.key, fires, chart);
    this.legend();
    if (!loading) this.extras.replaceChildren(...this.saver(), saved);
    return out;
  }
  private finished = false;
  private key = el('div');

  private legend() {
    this.key.replaceChildren(...(this.view === 'fire' ? [note(FIRE_LEGEND)] : []), ...(this.wants.fire && this.marks ? [note('Red ring: possible active fire. Yellow: possibly burned since the last clear date.')] : []));
  }

  private look(): Look { return { grid: this.grid!, view: this.view, marks: this.marks && this.wants.fire, shape: this.around.shape(), name: this.title }; }
  private get title() { const a = this.around.aoi(); return this.around.name() || (a ? `${Math.abs(a.lat).toFixed(4)}° ${a.lat < 0 ? 'S' : 'N'}, ${Math.abs(a.lon).toFixed(4)}° ${a.lon < 0 ? 'W' : 'E'}` : ''); }

  private async thumb(i: number) {
    const f = this.frames[i], live = this.live, view = this.view;
    if (!f || !live || this.asked < 2) return;
    let li = live.strip.children[i] as HTMLElement | undefined;
    if (!li) {
      const b = button('', () => { this.pause(); this.go(this.frames.indexOf(f)); });
      b.append(el('canvas', { width: 96, height: 96 }), el('span', { textContent: this.fixed ? shortDate(f.day.date) : shortDate(f.day.date).replace(/ \d{4}$/, '') }), el('small', { textContent: `${percent(f.day.clear)} clear` }));
      if (sureFires(f.day).length) b.append(el('i', { className: 'hot', title: 'Possible active fire' }));
      b.ariaLabel = `${longDate(f.day.date)}, ${clearWords(f.day)}, ${QUALITIES[f.day.quality]}${sureFires(f.day).length ? ', possible active fire' : ''}`;
      li = el('li', {}, b);
      live.strip.append(li);
    }
    try {
      // Kept small, so that many dates do not fill the memory of a phone.
      const pic = await createImageBitmap((view === 'fire' && f.fire) || f.photo, { resizeWidth: 96, resizeHeight: 96, resizeQuality: 'medium' });
      if (this.view === view) li.querySelector('canvas')!.getContext('2d')!.drawImage(pic, 0, 0);
      pic.close();
    } catch (e) { console.warn(e); }
  }

  private go(i: number) {
    const live = this.live, f = this.frames[i];
    if (!live || !f) return;
    this.at = i;
    live.bar.max = String(this.frames.length - 1); live.bar.value = String(i);
    live.bar.setAttribute('aria-valuetext', longDate(f.day.date));
    [...live.strip.children].forEach((li, k) => li.firstElementChild!.setAttribute('aria-current', String(k === i)));
    const li = live.strip.children[i] as HTMLElement | undefined;
    if (li) live.strip.scrollLeft = li.offsetLeft - live.strip.clientWidth / 2 + li.offsetWidth / 2;
    const d = f.day;
    live.line.replaceChildren(el('b', { textContent: longDate(d.date) }), ` ${clearWords(d)} · ${QUALITIES[d.quality]}`, ...(d.ndvi ? [el('br'), `Average NDVI ${d.ndvi.mean.toFixed(2)}`] : []), ...(d.cover ? [el('br'), this.groundWords(d.cover)] : []),
      ...(d.fires ? [el('br'), sureFires(d).length ? `Possible active fire: ${sureFires(d).length} place${sureFires(d).length === 1 ? '' : 's'}, ${hectares(hectaresOnFire(d))}` : 'No possible active fire found', ...(this.asked < 2 ? [] : [el('br'), this.burnWords(d)])] : []));
    live.canvas.ariaLabel = `${VIEWS[this.view]} of ${longDate(d.date)}`;
    void this.draw();
  }
  private groundWords = (c: NonNullable<Day['cover']>) => `Green vegetation ${hectares(c.green)}, open water ${hectares(c.water)}${c.snow >= 0.1 ? `, snow ${hectares(c.snow)}` : ''}`;
  private burnWords = (d: Day) => (d.burned === null ? 'Newly burned: cannot be told, the ground is hidden or this is the first date' : d.burned > 0 ? `Possibly burned since the last clear date: ${hectares(d.burned)}` : 'No newly burned land seen');

  private drawing = 0;
  private async draw() {
    const live = this.live, f = this.frames[this.at], me = ++this.drawing;
    if (!live || !f) return;
    const c = document.createElement('canvas');
    c.width = c.height = live.canvas.width;
    try { await paintPlace(c.getContext('2d')!, c.width, f, this.look()); } catch (e) { console.warn(e); return; }
    if (me === this.drawing) live.canvas.getContext('2d')!.drawImage(c, 0, 0);
  }

  private play() {
    if (this.frames.length < 2) return;
    this.live!.play.textContent = 'Pause';
    const next = () => { const i = (this.at + 1) % this.frames.length; this.go(i); };
    if (this.at === this.frames.length - 1) this.go(0);
    this.playing = window.setInterval(() => { if (this.box.isConnected && this.box.offsetParent) next(); else this.pause(); }, this.speed * 1000);
  }
  private pause() { clearInterval(this.playing); this.playing = 0; if (this.live) this.live.play.textContent = 'Play'; }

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
  private static CHART = 'Average NDVI of the land in sight, a measure of green leaves. The band holds most of it. Open grey dots are dates that are partly hidden, hazy or smoky: their values are less sure and are left out of the line. Dashed means a long time without a clear date.';

  private numbers() {
    const live = this.live;
    if (!live) return;
    const c = this.chart(), many = this.asked > 1;
    live.chart.replaceChildren(...(c ? [el('section', {}, el('h2', { textContent: 'Vegetation on these dates' }), c, note(SeriesPanel.CHART))] : []));
    if (this.step !== 'done') { live.fires.replaceChildren(); return; }
    const out: Node[] = [], fires = this.fires, sure = fires.filter((f) => f.sure), rest = fires.filter((f) => !f.sure);
    if (this.wants.fire) {
      out.push(el('h2', { textContent: 'Fire and burned land' }), ...(many ? [el('p', {}, ...(this.compared ? ['Possibly burned at least once: ', el('b', { textContent: hectares(this.total) }), ` of ${hectares(this.around.hectares())}.`] : [UNKNOWN]))] : []));
      if (sure.length) out.push(this.fireList(sure)); else out.push(el('p', { textContent: 'No possible active fire found on these dates.' }));
      if (rest.length) out.push(el('details', {}, el('summary', { textContent: `Show uncertain ones (${rest.length})` }), this.fireList(rest)));
      out.push(note(FIRE_NOTE), note(many ? BURN_NOTE : ONE_DATE));
    }
    if (many && !this.fixed) out.push(el('details', {}, el('summary', { textContent: 'All dates in a table' }), el('div', { className: 'scroll', tabIndex: 0 }, this.table())));
    live.fires.replaceChildren(el('section', {}, ...out));
  }
  private get fires(): Fire[] { return this.frames.flatMap((f) => f.day.fires ?? []); }
  /** False when no two dates showed the same ground, so that nothing is known about burned land. */
  private get compared() { return this.frames.some((f) => f.day.burned !== null); }
  private get total() { return this.frames.at(-1)?.day.total ?? 0; }

  private fireList(fires: Fire[]) {
    return el('ul', { className: 'firelist' }, ...[...fires].sort((a, b) => a.date.localeCompare(b.date) || b.hectares - a.hectares).slice(0, 60).map((f) => el('li', {}, el('button', { type: 'button', onclick: () => { this.pause(); this.go(this.frames.findIndex((x) => x.day.date === f.date)); this.around.go(f.lon, f.lat); } },
      el('b', { textContent: `${shortDate(f.date)}, ${hectares(f.hectares)}` }), el('span', { textContent: `${f.lat.toFixed(4)}, ${f.lon.toFixed(4)}` }), ...(f.doubt ? [el('span', { textContent: f.doubt })] : [])))), ...(fires.length > 60 ? [el('li', {}, note(`And ${fires.length - 60} more in the CSV.`))] : []));
  }

  private table(): HTMLTableElement {
    const { fire } = this.wants, plants = this.parts.includes('ndvi'), wet = this.parts.includes('ndwi'), t = table(this.frames.map(({ day: d }): Line => [shortDate(d.date), percent(d.clear), QUALITIES[d.quality], ...(plants ? [d.ndvi ? d.ndvi.mean.toFixed(2) : 'hidden', d.cover ? hectares(d.cover.green) : 'hidden'] : []), ...(wet ? [d.cover ? hectares(d.cover.water) : 'hidden'] : []), ...(fire ? [sureFires(d).length ? `${sureFires(d).length} (${hectares(hectaresOnFire(d))})` : '0', d.burned === null ? 'unknown' : hectares(d.burned), hectares(d.total)] : [])]),
      ['Date', 'Clear', 'Quality', ...(plants ? ['NDVI', 'Green vegetation'] : []), ...(wet ? ['Open water'] : []), ...(fire ? ['Possible fires', 'Newly burned', 'Burned at least once'] : [])]);
    t.className = 'whole dates';
    return t;
  }

  // Saving

  private told(text: string) { if (this.live) this.live.saved.textContent = text; }
  private download(b: Blob, name: string) {
    const url = URL.createObjectURL(b), a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    this.told(`Saved ${name} to your downloads.${this.around.shape() ? ' It shows your plot, so share it with care.' : ''}`);
  }
  private get span() { const d = this.frames.map((f) => f.day.date); return d.length > 1 ? `${d[0]} to ${d.at(-1)}` : d[0]; }
  private file(...more: string[]) { return fileName(this.around.name(), this.span, ...more); }

  private saver(): Node[] {
    const box = el('div', { hidden: true, className: 'checker' }), open = (make: () => Node[]) => () => { if (this.saving) return; box.hidden = false; box.replaceChildren(...make()); box.scrollIntoView({ block: 'nearest' }); }, many = this.frames.length > 1, all = [
      ...(many ? [button('Timelapse', open(() => this.filmBox()))] : []),
      ...(this.fixed ? [] : [button('Every date (CSV)', () => this.csv()), button('Map files of every date', open(() => this.fileBox()))]),
      ...(this.fires.length ? [button('Fires (CSV)', () => this.download(new Blob([firesCsv(this.fires, [FIRE_NOTE])], { type: 'text/csv;charset=utf-8' }), `${this.file('possible-fires')}.csv`)), button('Fires (GeoJSON)', () => this.download(new Blob([firesGeoJson(this.fires, [FIRE_NOTE])], { type: 'application/geo+json' }), `${this.file('possible-fires')}.geojson`))] : []),
    ];
    return all.length ? [el('div', { className: 'buttons' }, ...all), box] : [];
  }

  /** What was measured, for the CSV of the whole report. */
  rows(): Row[] {
    const out: Row[] = [];
    for (const { day: d } of this.frames) {
      const add = (item: string, value: number | null | undefined, unit = '') => { if (value !== null && value !== undefined) out.push({ section: 'Each date', item, date: d.date, value, unit }); };
      if (!this.fixed) {
        out.push({ section: 'Each date', item: 'Quality', date: d.date, value: QUALITIES[d.quality] });
        if (this.parts.includes('ndvi')) { add('Average NDVI on land', d.ndvi?.mean); add('Green vegetation (NDVI over 0.4)', d.cover?.green, 'ha'); } if (this.parts.includes('ndwi')) add('Open water', d.cover?.water, 'ha'); add('Snow', d.cover?.snow, 'ha');
      }
      if (!d.fires) continue;
      add('Possible active fire, places', sureFires(d).length); add('Possible active fire', hectaresOnFire(d), 'ha'); add('Uncertain hot places', d.fires.length - sureFires(d).length);
      add('Possibly burned since the last clear date', d.burned, 'ha'); if (this.compared) add('Possibly burned at least once', d.total, 'ha');
    }
    if (this.wants.fire && this.frames.length) out.push({ section: 'About', item: 'Possible active fire', value: FIRE_NOTE }, { section: 'About', item: 'Possibly burned', value: this.asked > 1 ? BURN_NOTE : ONE_DATE });
    return out;
  }

  private about(): [string, string][] {
    const a = this.around.aoi()!;
    return [['Place', this.title], ['Centre latitude', a.lat.toFixed(6)], ['Centre longitude', a.lon.toFixed(6)], ['Hectares', this.around.hectares().toFixed(2)], ['Dates', `${WAYS[this.way].name}, ${this.from} to ${this.to}`],
      ...(this.gaps.length ? [['Months without a usable image', this.gaps.join(' ')] as [string, string]] : []), ...(this.skipped.length ? [['Dates that could not be read', this.skipped.join(' ')] as [string, string]] : []), ...(this.stopped ? [['Stopped early', `${this.frames.length} of ${this.asked} dates`] as [string, string]] : []),
      ...(this.wants.fire ? [['Possible active fire', FIRE_NOTE], ['Possibly burned', BURN_NOTE]] as [string, string][] : []), ['Sources', CREDITS], ['Note', CAUTION]];
  }
  private csvText() { return seriesCsv(this.frames.map((f) => f.day), this.about()); }
  private csv() { this.download(new Blob([this.csvText()], { type: 'text/csv;charset=utf-8' }), `${this.file('dates')}.csv`); }

  private filmBox(): Node[] {
    const own = el('fieldset', { className: 'dates' }), sum = note(''), add = () => { const n = this.frames.length - this.left.size; sum.textContent = `${n} date${n === 1 ? '' : 's'}, ${Math.round((n + 1) * this.speed)} seconds. ${VIEWS[this.view]}${this.marks && this.wants.fire ? ' with marks' : ''}, as on show above.`; make.disabled = n < 2; };
    const make = button('Make the timelapse', () => void this.film(gif.querySelector('input')!.checked), 'main'), gif = tick('GIF instead of video (MP4)', false, () => {});
    const list = () => own.replaceChildren(el('legend', { textContent: 'Dates in the timelapse' }), ...this.frames.map((f) => tick(`${shortDate(f.day.date)}, ${clearWords(f.day)}, ${QUALITIES[f.day.quality].toLowerCase()}`, !this.left.has(f.day.id), (on) => { if (on) this.left.delete(f.day.id); else this.left.add(f.day.id); add(); })));
    const speed = el('div', { className: 'three' }, ...SPEEDS.map(([name, s]) => { const b = button(name, () => { this.speed = s; speed.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); add(); }); b.setAttribute('aria-pressed', String(s === this.speed)); return b; }));
    list(); add();
    return [el('b', { textContent: 'Speed' }), speed, el('div', { className: 'buttons' }, button('Leave out hidden dates', () => { this.left = new Set(this.frames.filter((f) => f.day.quality === 'hidden').map((f) => f.day.id)); list(); add(); }), button('Use all dates', () => { this.left.clear(); list(); add(); })), own, gif, sum, make];
  }

  /** Runs one saving job at a time, with a way to stop it. */
  private async job(text: string, work: (say: (t: string) => void, stopped: () => boolean) => Promise<void>) {
    if (this.saving) return;
    const me: { stop: boolean } = { stop: false }, live = this.live!, words = busy(text), wait = el('div', { className: 'checker' }, words, button('Stop', () => { me.stop = true; this.end(); wait.remove(); this.saving = null; this.told('Stopped.'); }));
    this.saving = me;
    live.saved.textContent = '';
    live.saved.before(wait);
    try { await work((t) => { words.textContent = t; }, () => me.stop); } catch (e) { if (!me.stop) { console.error(e); this.told('That did not work in this browser. Try again with fewer dates, or use Chrome or Safari.'); } } finally { wait.remove(); if (this.saving === me) this.saving = null; }
  }

  private film(gif: boolean) {
    const some = this.frames.filter((f) => !this.left.has(f.day.id)), look = this.look();
    return this.job('Making the timelapse…', async (say, stopped) => {
      const r = await film(some, look, this.speed, gif, (n) => say(`Making the timelapse, date ${n} of ${some.length}…`), stopped);
      if (!r || stopped()) return;
      const name = `${this.file(look.view === 'fire' ? 'fire-view' : 'photo', 'timelapse')}.${r.ending}`, url = URL.createObjectURL(r.blob), d = el('dialog', { className: 'full film' }), shut = button('×', () => d.close(), 'shut'), file = new File([r.blob], name, { type: r.blob.type });
      shut.ariaLabel = 'Close';
      const share = navigator.canShare?.({ files: [file] }) ? [button('Share', () => void navigator.share({ files: [file] }).catch(() => {}))] : [];
      d.append(el('h2', { textContent: 'Timelapse' }), shut, r.ending === 'mp4' ? el('video', { src: url, controls: true, loop: true, muted: true, autoplay: true, playsInline: true }) : el('img', { src: url, alt: 'Timelapse' }),
        note(`${r.ending === 'mp4' ? 'MP4 video' : gif ? 'GIF' : 'GIF, because this browser cannot make MP4'}, ${(r.blob.size / 1e6).toFixed(1)} MB.${this.around.shape() ? ' It shows the name and outline of your plot.' : ''}`), el('div', { className: 'buttons' }, button('Save', () => this.download(r.blob, name), 'main'), ...share));
      d.onclose = () => { d.remove(); URL.revokeObjectURL(url); };
      document.body.append(d);
      d.showModal();
    });
  }

  private fileBox(): Node[] {
    const f = this.around.formula(), kinds = FILE_KINDS.filter((k) => k !== 'custom' || f), on = new Set<Kind>([this.view === 'fire' ? 'fire' : 'photo']), sum = note(''), make = button('Save the files', () => void this.files(kinds.filter((k) => on.has(k)), f), 'main'), g = this.grid!;
    const add = () => {
      const some = kinds.filter((k) => on.has(k)), n = this.frames.length, size = some.reduce((s, k) => s + tiffSize(g, kindOf(k).bytes), 0) * n / 1e6;
      const bands = new Set(some.flatMap((k) => (k === 'photo' ? ['B02', 'B03', 'B04', 'B08'] : k === 'fire' ? FIRE_VIEW.bands : k === 'ndvi' ? ['B04', 'B08'] : k === 'nbr' ? ['B8A', 'B12'] : f!.bands))), load = blocksOf(g) * n * [...bands].reduce((s, b) => s + (['B02', 'B03', 'B04', 'B08'].includes(b) && g.res <= 10 ? 1.3 : 0.35), 0.05);
      const huge = size > 1500;
      sum.textContent = !some.length ? 'Tick at least one map.' : huge ? `${mb(size)} MB is too much for a browser. Choose fewer dates or maps.` : `${some.length * n} file${some.length * n === 1 ? '' : 's'}, about ${mb(size)} MB in one zip. Loads up to ${mb(load)} MB again.${load > MUCH_DATA ? ' That is a lot on a mobile plan.' : ''}`;
      make.disabled = !some.length || huge;
    };
    add();
    return [note(`For QGIS, ArcGIS and other map software. One file for each map and date, with ${g.res} m pixels. Cloud and smoke stay in the photo and Fire view files.`), ...kinds.map((k) => tick(k === 'custom' ? titleOf(f!).name : kindOf(k).name, on.has(k), (v) => { if (v) on.add(k); else on.delete(k); add(); })), sum, make];
  }

  private files(kinds: Kind[], f: Formula | null) {
    const byId = new Map(this.days.map((d) => [d.scene.id, d])), some = this.frames.map((x) => byId.get(x.day.id)!);
    return this.job('Reading the images again…', (say, stopped) => new Promise<void>((ok, no) => {
      const out: (Kept | Packed)[] = [], about: string[] = [], lost: string[] = [], text = new TextEncoder(), total = some.length * kinds.length;
      this.work({ type: 'files', grid: this.grid!, days: some, kinds, formula: f?.text, shape: this.around.shape() ?? undefined }, (m) => {
        if (stopped()) return ok();
        if (m.type === 'skipped') lost.push(m.date);
        if (m.type === 'file') {
          const name = `${fileName(this.around.name(), m.date, m.short)}.tif`;
          out.push({ name, data: m.data, crc: m.crc }); about.push(`${name}\n  ${m.about}`);
          say(`Making file ${out.length} of ${total}, ${Math.round(this.bytes / 1e6)} MB read…`);
        }
        if (m.type !== 'end') return;
        if (m.why || !out.length) { this.problem = ''; return no(new Error(m.why ?? 'No file')); }
        out.sort((a, b) => a.name.localeCompare(b.name));
        out.push({ name: `${this.file('dates')}.csv`, data: text.encode(this.csvText()) });
        const read = [`Map files from GeoMata for ${this.title}, ${this.span}`, `EPSG:${epsgOf(this.grid!)}. All dates have the same pixels.`, '', ...about, '', ...(lost.length ? [`Could not be read: ${lost.join(', ')}`, ''] : []), 'Source and licence', SENTINEL, '', CAUTION, ''].join('\r\n');
        out.push({ name: 'about-these-files.txt', data: text.encode(`\ufeff${read}`) });
        this.download(new Blob(zip(out), { type: 'application/zip' }), `${this.file('maps')}.zip`);
        if (lost.length) this.told(`Saved, but without ${lost.map(shortDate).join(', ')}, which could not be read.`);
        ok();
      });
    }));
  }

  /** Pictures for paper, with marks. At most one page of them for each view. */
  async pictures(): Promise<HTMLElement[]> {
    const days = this.frames.map((f) => f.day), some = pictured(days), byId = new Map(this.frames.map((f) => [f.day.id, f])), rows: HTMLElement[] = [];
    // The report itself holds the photos of one or two dates.
    for (const view of [...(!this.fixed && this.parts.includes('photo') ? ['photo'] : []), ...(this.wants.fire ? ['fire'] : [])] as View[]) {
      const pics: HTMLElement[] = [];
      for (const d of some) {
        const c = document.createElement('canvas'), look = { ...this.look(), view };
        if (some.length > 2) { c.width = c.height = 480; await paintPlace(c.getContext('2d')!, 480, byId.get(d.id)!, look); } else await paintFrame(c, byId.get(d.id)!, look);
        pics.push(el<'figure'>('figure', {}, el('img', { src: c.toDataURL('image/jpeg', 0.88), alt: '' }), el('figcaption', {}, el('b', { textContent: shortDate(d.date) }), ` ${clearWords(d)}`)));
      }
      rows.push(el('section', { className: 'loose' }, el('h2', { textContent: this.fixed ? VIEWS[view] : `${VIEWS[view]}, ${some.length} of ${days.length} dates` }), el('div', { className: some.length > 2 ? 'pictures' : 'figures' }, ...pics),
        ...(view === 'fire' ? [note(FIRE_LEGEND)] : []), ...(view === 'photo' && some.length < days.length ? [note(`${days.length - some.length} pictures were left out. The table lists all dates.`)] : []),
        ...(this.wants.fire && this.marks ? [note('Red ring: possible active fire. Yellow: possibly burned since the last clear date.')] : [])));
    }
    return rows;
  }

  /** The words and tables for paper. */
  paper(): { warnings: string[]; numbers: HTMLElement[]; tables: HTMLElement[] } {
    const days = this.frames.map((f) => f.day);
    if (!days.length) return { warnings: this.fixed && this.wants.fire ? ['Fire and burned land could not be read.'] : [], numbers: [], tables: [] };
    const chart = this.chart(), sure = this.fires.filter((f) => f.sure), rest = this.fires.length - sure.length, size = (a: Fire[]) => a.reduce((s, f) => s + f.hectares, 0), big = [...sure].sort((p, q) => q.hectares - p.hectares).slice(0, 12), many = days.length > 1;
    chart?.querySelectorAll('.tip, .cross, .dot:not(.small)').forEach((n) => n.remove());
    const fire = this.wants.fire ? [el('section', {}, el('h2', { textContent: 'Fire and burned land' }), table([
      ...(many ? [['Dates with possible active fire', `${days.filter((d) => sureFires(d).length).length} of ${days.length}`] as Line] : []), [many ? 'Possible active fire, all dates added' : 'Possible active fire', `${sure.length} place${sure.length === 1 ? '' : 's'}, ${hectares(size(sure))}`], ['Uncertain hot places, not counted', String(rest)],
      ...(many ? [['Possibly burned at least once', this.compared ? `${hectares(this.total)} of ${hectares(this.around.hectares())}` : 'cannot be told'] as Line] : []),
    ]), note(FIRE_NOTE), note(many ? BURN_NOTE : ONE_DATE)), ...(big.length ? [el('section', {}, el('h2', { textContent: sure.length > big.length ? `The ${big.length} largest possible fires` : 'Possible active fires' }), table(big.map((f): Line => [shortDate(f.date), `${f.lat.toFixed(4)}, ${f.lon.toFixed(4)}`, hectares(f.hectares)]), ['Date', 'Position', 'Size']))] : [])] : [];
    return {
      warnings: [...(this.gaps.length ? [`No usable image in ${this.gaps.map(monthName).join(', ')}.`] : []), ...(this.way === 'monthly' && !this.fixed ? [WAYS.monthly.about.split('. ')[0] + '.'] : []), ...(this.stopped ? [`Reading was stopped after ${days.length} of ${this.asked} dates.`] : []), ...(this.skipped.length ? [`Could not be read: ${this.skipped.map(shortDate).join(', ')}.`] : [])],
      numbers: [...fire, ...(chart ? [el('section', {}, el('h2', { textContent: 'Vegetation on these dates' }), chart, note(SeriesPanel.CHART))] : [])],
      tables: this.fixed || !(this.wants.plants || this.wants.fire) ? [] : [el('section', { className: 'loose' }, el('h2', { textContent: 'All dates' }), this.table())],
    };
  }
}
