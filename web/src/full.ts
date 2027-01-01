/** The full report of one piece of land, the same for a box and for a boundary, and for one, two and many dates. Only the land itself is counted. */
import { readPhoto, SiteData, type Own } from './data';
import { $, el, note } from './dom';
import { hectares, longDate, percent } from './format';
import { figure } from './figure';
import { answerNow, answerOf, cutOffWarning } from './lib/answer';
import { boxRes } from './lib/box';
import { AFTER_CUT_OFF } from './lib/cutoff';
import type { DayImage } from './lib/days';
import { corners, isSouth, tileAt, toUtm, withRes, type Aoi, type Grid, type MgrsTile } from './lib/grid';
import { mapsOf, namesOf, PARTS, STILL, type Part } from './lib/parts';
import { ENOUGH_SEEN, SMALL_PLOT } from './lib/plots';
import { sceneMeta, shareOf, type Look } from './lib/scenes';
import { boundsOf, type Shape } from './lib/shape';
import { lossIn, readLoss } from './lib/treeloss';
import type { LayerId } from './link';
import { cellsOf, resultOf, sidesOf, singleOf } from './measure';
import { renderReport } from './report';
import { Save } from './save';
import { SeriesPanel } from './series';
import { TrendPanel } from './trend-panel';
import { coords, tx } from './lib/text';

/** What the map shows now. */
export interface Showing { /** The radar images, while the map shows radar. The dates below are those of the photos then. */ radar?: { day: string; track?: number }[]; day: string; /** The date to search near when no photo was chosen yet. */ asked: string; then?: string; layer: LayerId; year: number; own: Own | null }

export interface FullHooks {
  showing(): Showing;
  link(): string;
  /** Another value to count hectares above on the custom map. */
  above(v: number): void;
  /** Shows a spot on the map. */
  go(lon: number, lat: number): void;
  /** Dates on the map that can be searched for possible fires on the whole screen. */
  fires(): { day: string; open(): void }[];
}

/** The land to report. The name and the boundary never leave this device. */
export interface Land { aoi: Aoi; shape: Shape | null; hectares: number; /** The area is a circle around a point, not a real boundary. */ approximate?: boolean; /** Null when the visitor can type one in the report. */ name: string | null }
export interface At { tile: MgrsTile; grid: Grid }

/** The check of plots measures at 10 m, so their report does too. */
export const landRes = (l: Pick<Land, 'aoi' | 'shape'>) => (l.shape ? 10 : boxRes(l.aoi.size));

export class Full {
  /** True from the moment a report was asked for until it is cleared. */
  made = false;
  at?: At;
  land: Land | null = null;
  /** What was ticked when the report was asked for. */
  parts: Part[] = [];
  private run = 0;
  /** Hectares of tree loss for each year. Undefined while loading, null when it did not load. */
  private loss: number[] | null | undefined;
  private data: SiteData = new SiteData(() => this.soon());
  private trend = new TrendPanel(() => (this.at && this.land ? { ...this.at, shape: this.land.shape } : null), () => this.soon());
  /** Pictures of the maps for the page, and what they were made of. */
  private figures = new Map<LayerId, HTMLElement>();
  private drawn = '';
  private again = () => {};
  private save?: Save;
  /** Pictures and fires of one or two dates. */
  private own: SeriesPanel;
  /** Many dates, read by the panel that chose them. */
  private many: SeriesPanel | null = null;
  private drawing = 0;

  constructor(private hooks: FullHooks) {
    this.own = new SeriesPanel({ aoi: () => this.land?.aoi ?? null, shape: () => this.land?.shape ?? null, name: () => this.name, own: () => hooks.showing().own, hectares: () => this.land?.hectares ?? 0, go: hooks.go, changed: () => this.soon() }, true);
    $('report-series').append(this.own.box);
    this.save = new Save(this.data, this.trend, {
      land: () => (this.made ? this.land : null), fresh: () => { this.follow(); this.render(); }, name: () => this.name, link: hooks.link, parts: () => this.parts, still: () => this.still, ready: () => this.ready, answer: () => this.answer, series: () => this.many ?? this.own,
    });
    this.data.onAbove = (v) => { hooks.above(v); this.follow(); };
    $('choose-again').onclick = () => this.again();
    $('share').onclick = async () => {
      const b = $('share');
      try { await navigator.clipboard.writeText(hooks.link()); b.textContent = tx.linkCopied; } catch { b.textContent = tx.copyFromBar; }
      if (this.land?.shape) $('save-note').textContent = tx.linkNoBoundary;
      setTimeout(() => { b.textContent = tx.copyLink; }, 2500);
    };
  }

  get name() { return this.land?.name ?? $<HTMLInputElement>('name').value.trim(); }

  /** Moves the report into the panel that asks for it. */
  into(host: HTMLElement, again: () => void) { this.again = again; if ($('area-out').parentElement !== host) host.append($('area-out')); }

  /** Stops the report and clears its numbers. */
  reset() {
    this.run++;
    this.made = false;
    this.land = null; this.at = undefined; this.looks = []; this.seen = []; this.loss = undefined; this.many = null; this.data.coverSpan = null;
    this.parts = []; this.data.want = [];
    this.trend.stop();
    this.data.comparing = false;
    this.data.setThen();
    this.data.begin();
    this.own.reset();
    $('area-out').hidden = true;
    $('image').replaceChildren();
    $('save-note').textContent = '';
    this.render();
  }

  private get ready() { return this.made && !!this.at && this.data.ready() && this.loss !== undefined && (this.many ?? this.own).idle && !this.trend.busy; }

  /** Data comes in many parts, and every one changes the numbers. They are drawn once for a few parts. */
  private soon() { this.drawing ||= window.setTimeout(() => this.render(), 120); }
  /** The plain sentence of a plot, and what it is made of. */
  private said: { key: string; text: string } = { key: '', text: '' };
  looks: Look[] = [];
  /** Shares of the land in sight, for each image. */
  seen: number[] = [];
  get answer() { return this.said.text; }

  /** Works out the sentence once everything is here. The list of plots makes it with the same rules from the same numbers. */
  private answers(ready: boolean) {
    const { data, land, at, looks } = this, key = ready && land?.shape && at ? [...looks.map((l) => l.scene.id), data.comparing, land.hectares].join('|') : '';
    if (key !== this.said.key) {
      this.said = { key, text: '' };
      if (key && data.comparing) {
        const sides = sidesOf(data), pair = [...looks].sort((a, b) => a.scene.date.localeCompare(b.scene.date)) as [Look, Look];
        if (sides) this.said.text = answerOf(resultOf(data, at!.grid, cellsOf(land!.shape!, at!.grid), sides, pair, this.loss ?? null), land!.hectares);
      } else if (key) { const one = singleOf(data, at!.grid, land!.shape!, looks[0]); if (one) this.said.text = answerNow(one); }
    }
    $('answer').hidden = !this.said.text; $('answer').textContent = this.said.text;
    // A plot under a cloud: an image in which it is in sight is worth a search, but the date only changes when asked.
    $('clearer').hidden = !this.said.text || !!this.many || !this.seen.some((s) => s < ENOUGH_SEEN);
    $('offer').hidden = !this.said.text || !$('clearer').hidden || data.comparing || !!this.many || looks[0].scene.date < AFTER_CUT_OFF;
    document.body.classList.toggle('answered', !!this.said.text);
  }

  private render() {
    clearTimeout(this.drawing); this.drawing = 0;
    this.answers(this.ready);
    const { data, ready } = this, sections = renderReport(data, this.loss, this.still), maps = mapsOf(this.still), years = this.many ? data.coverYears : [undefined];
    // A picture is made once, and again only when what it shows is another.
    const key = !ready ? '' : [...maps, data.now?.photo.scene.id, data.then?.photo.scene.id, data.shownYear, ...years, maps.includes('custom') && [data.own?.formula.text, data.own?.ends]].join('|');
    if (key !== this.drawn) {
      this.drawn = key;
      this.figures.clear();
      if (ready) for (const id of maps) {
        const pics = (id === 'cover' ? years : [undefined]).flatMap((y) => { const c = figure(data, id, 1.8, y); return c ? [el('img', { src: c.toDataURL('image/jpeg', 0.88), alt: `${data.nameOf(id)}${y ? `, ${y}` : ''}` })] : []; });
        if (pics.length) this.figures.set(id, el<'figure'>('figure', {}, el('figcaption', { textContent: data.nameOf(id) }), ...(pics.length > 1 ? [el('ul', { className: 'shots', tabIndex: 0 }, ...pics.map((p) => el('li', {}, p)))] : pics)));
      }
    }
    $('report').replaceChildren(...PARTS.flatMap((p) => {
      const n = sections.get(p.id);
      if (n) n.dataset.part = p.id;
      return !this.still.includes(p.id) ? [] : [...p.maps.flatMap((m) => this.figures.get(m) ?? (ready ? [data.missing(m)].filter((t) => !!t).map((t) => el('p', { className: 'warn', textContent: t! })) : [])), ...(n ? [n] : [])];
    }));
    // The numbers of a check make way for a report that holds them all.
    document.body.classList.toggle('full-ready', ready && (['change', 'loss', 'cover'] as Part[]).every((p) => this.parts.includes(p)));
    this.save?.update();
  }

  /** The map changed: another layer, land cover year or formula. */
  follow() {
    if (!this.made) return;
    const s = this.hooks.showing(), { data } = this, id = s.layer === 'change' && !data.comparing ? 'photo' : s.layer, other = data.id !== id;
    if (other) data.select(id);
    data.setOwn(s.own);
    if (id === 'custom' || (data.want.includes('custom') && data.now)) data.askOwn();
    if (id === 'fire') data.askFire();
    // The numbers of a custom map are only there while it is on show.
    if (other) data.changedMap();
    if (id === 'cover' && s.year && data.years.includes(s.year)) data.chooseYear(s.year);
    // Asking for the picture starts the one band that only the built-up map needs.
    if (id === 'ndbi') data.shown();
  }

  /** Parts that come from here. With many dates, the other panel shows a row of pictures for each layer. */
  private get still() { return this.many ? this.parts.filter((p) => STILL.includes(p)) : this.parts; }

  /** Opens the report for a piece of land. The answer tells whether something else was asked for since. */
  start(land: Land, text: string, parts: Part[], radar: SiteData['onMap'] = []): () => boolean {
    this.reset();
    const me = ++this.run;
    this.land = land;
    this.made = true;
    this.parts = parts;
    this.data.want = mapsOf(parts);
    this.data.onMap = radar;
    this.own.only(parts.includes('fire'));
    $('in-report').textContent = tx.inReport(namesOf(parts));
    $('chosen').hidden = false;
    $('trend').hidden = !parts.includes('trend');
    const s = this.hooks.showing();
    this.data.id = s.layer;
    $('area-out').hidden = false;
    $('name').parentElement!.hidden = land.name !== null;
    this.say(text);
    return () => me !== this.run;
  }

  private say(text: string) { const p = note(text); p.classList.add('busy'); p.setAttribute('role', 'status'); $('image').querySelector('.busy')?.remove(); $('image').append(p); }

  fail(text: string, again: () => void) {
    $('image').replaceChildren(el('p', { className: 'warn', textContent: text }), el('button', { type: 'button', textContent: tx.again, onclick: again }));
  }

  /** The rest of a report of many dates: change between the first and the last clear one, land cover of these years, and what has no date. */
  async several(land: Land, series: SeriesPanel) {
    const all = series.dates, tile = series.tile, from = series.grid;
    if (!all.length || !tile || !from) return;
    // Clear dates tell most. Without two of them, others that show some ground are used.
    const quality = (d: (typeof all)[number]) => d.day?.quality ?? 'clear', clear = (d: (typeof all)[number]) => d.day?.clear ?? d.image.clear;
    const good = [(d: (typeof all)[number]) => quality(d) === 'clear' && clear(d) >= 0.9, (d: (typeof all)[number]) => quality(d) === 'clear' && clear(d) >= 0.7, (d: (typeof all)[number]) => quality(d) !== 'hidden', () => true].map((ok) => all.filter(ok)).find((a, i) => a.length > 1 || (i === 3 && a.length))!;
    const later = good.at(-1)!, earlier = series.parts.includes('change') && good.length > 1 ? good[0] : undefined, grid = withRes(from, landRes(land));
    const go = async () => {
      const stale = this.start(land, tx.loadingRest, series.parts);
      this.many = series;
      this.data.want = mapsOf(this.still);
      this.data.coverSpan = [Number(all[0].image.scene.date.slice(0, 4)), Number(all.at(-1)!.image.scene.date.slice(0, 4))];
      $('chosen').hidden = true;
      try {
        const looks = await Promise.all([later, ...(earlier ? [earlier] : [])].map(async ({ day, image }): Promise<Look> => { const scene = await sceneMeta(image.scene); if (!scene) throw new Error('A scene file did not load.'); return { scene, clear: day?.clear ?? image.clear, hazy: day?.hazy ?? false, sure: day?.sure ?? true }; }));
        if (!stale()) await this.show({ tile, grid }, looks, stale, () => void go());
      } catch (e) { if (!stale()) { console.error(e); this.fail(tx.reportFailed, () => void go()); } }
    };
    await go();
  }

  /** Reads the images and fills in the report. The first image is the date on show, the second one to compare with. */
  async show(at: At, looks: Look[], stale: () => boolean, again: () => void) {
    const { data, land } = this;
    if (!land) return;
    try {
      this.at = at; this.looks = looks;
      this.describe(looks);
      this.say(tx.loadingNumbers);
      data.then = undefined;
      data.begin(at.grid, { terrain: true, cover: true }, land.shape);
      data.comparing = looks.length > 1;
      this.facts();
      this.trend.reset(`${land.aoi.lat} ${land.aoi.lon} ${land.aoi.size} ${land.shape ? JSON.stringify(land.shape) : ''}`, looks[0].scene.date);
      if (this.loss === undefined) void this.readLoss(land, at.grid, stale);
      if (this.parts.includes('trend')) this.trend.begin();
      if (!this.many && this.parts.includes('fire')) this.own.read(withRes(at.grid, boxRes(land.aoi.size)), at.tile, looks.map((l): DayImage => ({ scene: l.scene, clear: l.clear, held: 1 })));
      const [now, then] = await Promise.all(looks.map((l) => readPhoto(l.scene, l.hazy, at.grid)));
      if (stale()) return;
      data.setPhoto(now);
      if (then) data.setThen(then);
      data.askWanted();
      const on = data.inside(at.grid);
      this.seen = [now, then].filter((p) => !!p).map((p) => shareOf(on ? p.mask.filter((_, i) => on[i]) : p.mask));
      this.describe(looks, this.seen);
      this.follow();
      $('image').querySelector('.busy')?.remove();
    } catch (e) {
      if (stale()) return;
      console.error(e);
      this.fail(tx.reportFailed, again);
    }
  }

  private async readLoss(land: Land, grid: Grid, stale: () => boolean) {
    const ring = corners(grid), shape: Shape = land.shape ?? [[[...ring, ring[0]]]], bounds = boundsOf(shape.flat());
    const v = await readLoss(bounds).catch(() => readLoss(bounds)).then((l) => lossIn(shape, l), (e) => { console.warn('Tree loss did not load.', e); return null; });
    // Another date of the same land can be on its way by now, and tree loss is the same for it.
    if (stale() && this.land !== land) return;
    this.loss = v;
    this.soon();
  }

  /** `seen` holds the shares of the land in sight. Before it is known, those of the square around it are not told. */
  private describe(looks: Look[], seen?: number[]) {
    const { land, at } = this, small = !!land && land.hectares < SMALL_PLOT;
    $('image').replaceChildren(...(this.many ? [] : looks).map((l, i) => ({ l, clear: seen?.[i] ?? (land?.shape ? undefined : l.clear) })).sort((a, b) => a.l.scene.date.localeCompare(b.l.scene.date)).flatMap(({ l, clear }) => [
      el('h3', { textContent: longDate(l.scene.date) }),
      note(tx.areaClear(clear === undefined ? '' : percent(clear), at!.grid.res)),
      ...[
        l.hazy && tx.hazyImage,
        clear !== undefined && clear < 0.8 && tx.hides(percent(1 - clear)),
        !l.sure && tx.notSure,
      ].filter((w): w is string => !!w).map((w) => el('p', { className: 'warn', textContent: w })),
    ]), ...(looks.length > 1 && land?.shape ? [cutOffWarning(looks.map((l) => l.scene.date).sort()[0])] : []).filter((t): t is string => !!t).map((t) => el('p', { className: 'warn', textContent: t })),
      ...(land?.approximate ? [el('p', { className: 'warn', textContent: tx.approximate })] : []), ...(small ? [el('p', { className: 'warn', textContent: tx.smallPlot })] : []));
  }

  private facts() {
    const { aoi: a, hectares: ha } = this.land!, t = tileAt(a.lon, a.lat), south = isSouth(t.band), [x, y] = toUtm(t.zone, south, a.lon, a.lat);
    $('facts').replaceChildren(...[
      [tx.centre, coords(a.lat, a.lon)],
      [`UTM ${t.zone}${south ? 'S' : 'N'}`, `${Math.round(x)} E, ${Math.round(y)} N`],
      [tx.area, hectares(ha)],
    ].map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
  }
}

let one: Full | undefined;
/** There is one report on the page, and the panels take turns. */
export const fullReport = (hooks: FullHooks) => (one ??= new Full(hooks));
