/** The full report of one piece of land, the same for a box and for a boundary, and for one, two and many dates. Only the land itself is counted. */
import { readPhoto, SiteData, type Own } from './data';
import { $, el, note } from './dom';
import { hectares, longDate, percent, shortDate } from './format';
import { figure } from './figure';
import { boxRes } from './lib/box';
import { findImages } from './lib/catalogue';
import type { DayImage } from './lib/days';
import { corners, isSouth, makeGrid, tileAt, toUtm, withRes, type Aoi, type Grid, type MgrsTile } from './lib/grid';
import { mapsOf, namesOf, PARTS, type Part } from './lib/parts';
import { SMALL_PLOT, type Shown } from './lib/plots';
import { FAR, imagesFor, listScenes, lookAt, resolveTile, sceneMeta, shareOf, spanAround, type Look, type Wanted } from './lib/scenes';
import { QUALITIES, type Day } from './lib/series';
import { boundsOf, type Shape } from './lib/shape';
import { lossIn, readLoss } from './lib/treeloss';
import { today, type LayerId } from './link';
import { renderReport } from './report';
import { Save } from './save';
import { SeriesPanel } from './series';
import { TrendPanel } from './trend-panel';

/** What the map shows now. */
export interface Showing { /** The radar images, while the map shows radar. The dates below are those of the photos then. */ radar?: { day: string; track?: number }[]; day: string; /** The date to search near when no photo was chosen yet. */ asked: string; then?: string; layer: LayerId; year: number; own: Own | null }

export interface FullHooks {
  showing(): Showing;
  link(): string;
  /** Another value to count hectares above on the custom map. */
  above(v: number): void;
  /** Shows a spot on the map. */
  go(lon: number, lat: number): void;
}

/** The land to report. The name and the boundary never leave this device. */
export interface Land { aoi: Aoi; shape: Shape | null; hectares: number; /** Null when the visitor can type one in the report. */ name: string | null }
export interface At { tile: MgrsTile; grid: Grid }

const NO_LAND = 'No satellite images here. Sentinel-2 covers land and coasts, not open ocean.';
const degrees = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(5)}° ${v < 0 ? neg : pos}`;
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
  private chooser: HTMLElement | null = null;
  private drawing = 0;

  constructor(private hooks: FullHooks) {
    this.own = new SeriesPanel({ aoi: () => this.land?.aoi ?? null, shape: () => this.land?.shape ?? null, name: () => this.name, formula: () => hooks.showing().own?.formula ?? null, hectares: () => this.land?.hectares ?? 0, go: hooks.go, changed: () => this.soon() }, true);
    $('report-series').append(this.own.box);
    this.save = new Save(this.data, this.trend, {
      land: () => (this.made ? this.land : null), fresh: () => { this.follow(); this.render(); }, name: () => this.name, link: hooks.link, parts: () => this.parts, ready: () => this.ready, series: () => this.many ?? this.own,
    });
    this.data.onAbove = (v) => { hooks.above(v); this.follow(); };
    $('choose-again').onclick = () => this.again();
    $('share').onclick = async () => {
      const b = $('share');
      try { await navigator.clipboard.writeText(hooks.link()); b.textContent = 'Link copied'; } catch { b.textContent = 'Copy it from the address bar'; }
      if (this.land?.shape) $('save-note').textContent = 'The link shows only the map position and dates. Your boundary and its name are not in it.';
      setTimeout(() => { b.textContent = 'Copy link'; }, 2500);
    };
  }

  get name() { return this.land?.name ?? $<HTMLInputElement>('name').value.trim(); }

  /** Moves the report into the panel that asks for it. */
  into(host: HTMLElement, again: () => void) { this.again = again; if ($('area-out').parentElement !== host) host.append($('area-out')); }

  /** Stops the report and clears its numbers. */
  reset() {
    this.run++;
    this.made = false;
    this.land = null; this.at = undefined; this.loss = undefined; this.many = null; this.chooser = null;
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
  private render() {
    clearTimeout(this.drawing); this.drawing = 0;
    const { data, ready } = this, sections = renderReport(data, this.loss, this.parts), maps = mapsOf(this.parts);
    // A picture is made once, and again only when what it shows is another.
    const key = !ready ? '' : [...maps, data.now?.photo.scene.id, data.then?.photo.scene.id, data.shownYear, maps.includes('custom') && [data.own?.formula.text, data.own?.ends]].join('|');
    if (key !== this.drawn) {
      this.drawn = key;
      this.figures.clear();
      if (ready) for (const id of maps) { const c = figure(data, id, 1.8); if (c) this.figures.set(id, el<'figure'>('figure', {}, el('figcaption', { textContent: data.nameOf(id) }), el('img', { src: c.toDataURL('image/jpeg', 0.88), alt: `${data.nameOf(id)}, map` }))); }
    }
    $('report').replaceChildren(...PARTS.flatMap((p) => {
      const n = sections.get(p.id);
      if (n) n.dataset.part = p.id;
      return !this.parts.includes(p.id) ? [] : [...p.maps.flatMap((m) => this.figures.get(m) ?? (ready ? [data.missing(m)].filter((t) => !!t).map((t) => el('p', { className: 'warn', textContent: t! })) : [])), ...(n ? [n] : [])];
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
    $('in-report').textContent = `In this report: ${namesOf(parts)}.`;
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
    $('image').replaceChildren(...(this.chooser ? [this.chooser] : []), el('p', { className: 'warn', textContent: text }), el('button', { type: 'button', textContent: 'Try again', onclick: again }));
  }

  /** Looks for the images of one or two dates, then reports them. */
  async find(land: Land, wanted: Wanted[], parts: Part[], found: (looks: Look[]) => void) {
    const stale = this.start(land, 'Finding the image…', parts), again = () => void this.find(land, wanted, parts, found);
    try {
      const first = await resolveTile(land.aoi), lon = +land.aoi.lon.toFixed(2), lat = +land.aoi.lat.toFixed(2);
      if (stale()) return;
      if (!first) return this.fail(NO_LAND, again);
      // The catalogue is asked about a point near the land, never about a boundary.
      const best = await imagesFor(land.aoi, first, landRes(land), wanted, today(), stale, async (tile, date) => {
        const images = (await findImages(lon, lat, ...spanAround(date, FAR, today())))?.in(tile);
        return images?.length ? { images, hazy: async () => null, expect: () => {} } : undefined;
      });
      if (stale()) return;
      if (!best) return this.fail(wanted.some((w) => w.exact) ? 'No image covers this land on that day. Choose another date, or let the site find the clearest one.' : 'No image was found near this date.', again);
      found(best.looks);
      await this.show(best.at, best.looks, stale, again);
    } catch (e) { if (!stale()) { console.error(e); this.fail('The report could not be loaded. Check your connection and try again.', again); } }
  }

  /** Reports two images that were chosen before, so that the numbers stay those of the check. */
  async images(land: Land, some: Shown[], parts: Part[]) {
    const stale = this.start(land, 'Loading the images…', parts), again = () => void this.images(land, some, parts);
    try {
      const m = /^S2[A-Z]_(\d{1,2})([A-Z])([A-Z]{2})_/.exec(some[0].id)!, tile = { zone: Number(m[1]), band: m[2], square: m[3] }, grid = makeGrid(land.aoi, tile, landRes(land));
      const looks = await Promise.all(some.map(async (s) => { const scene = (await listScenes(tile, s.date, s.date)).find((x) => x.id === s.id), look = scene && await lookAt(scene, grid); if (!look) throw new Error('The image is gone.'); return look; }));
      if (!stale()) await this.show({ tile, grid }, looks, stale, again);
    } catch (e) { if (!stale()) { console.error(e); this.fail('The report could not be loaded. Check your connection and try again.', again); } }
  }

  /** Reports a series: all of its dates, and everything else for two of them. */
  async several(land: Land, series: SeriesPanel) {
    const all = series.dates, tile = series.tile, from = series.grid;
    if (!all.length || !tile || !from) return;
    // Clear dates tell most. Without two of them, others that show some ground are used.
    const good = [(d: Day) => d.quality === 'clear' && d.clear >= 0.9, (d: Day) => d.quality === 'clear', (d: Day) => d.quality !== 'hidden', () => true].map((ok) => all.filter((x) => ok(x.day))).find((a, i) => a.length > 1 || (i === 3 && a.length))!;
    let later = good.at(-1)!, earlier: (typeof all)[number] | undefined = good.length > 1 ? good[0] : undefined;
    this.reset();
    const grid = withRes(from, landRes(land));
    const go = async () => {
      const keep = this.made && this.land === land;
      // The ground stays the same when only a date changes.
      const me = keep ? ++this.run : 0, stale = keep ? () => me !== this.run : this.start(land, 'Loading the images…', series.parts);
      this.many = series;
      const pick = (label: string, value: string, some: typeof all, none: string, set: (v: (typeof all)[number] | undefined) => void) => {
        const s = el('select', {}, ...(none ? [new Option(none, '', false, !value)] : []), ...some.map((x) => new Option(`${shortDate(x.day.date)}, ${QUALITIES[x.day.quality].toLowerCase()}`, x.day.id, false, x.day.id === value)));
        s.onchange = () => { set(all.find((x) => x.day.id === s.value)); void go(); };
        return el('label', { className: 'field' }, label, s);
      };
      const at = all.indexOf(later);
      this.chooser = el('div', { className: 'checker' }, el('b', { textContent: 'The full report' }), note('Land cover, height and tree loss do not depend on the date. Vegetation, water and change are of these two dates, measured with finer pixels than the list of all dates, so they can differ a little.'),
        ...[pick('Earlier date', earlier?.day.id ?? '', all.slice(0, at), 'None', (v) => { earlier = v; }), pick('Later date', later.day.id, all, '', (v) => { later = v!; if (earlier && all.indexOf(earlier) >= all.indexOf(later)) earlier = all[all.indexOf(later) - 1]; })]);
      $('image').replaceChildren(this.chooser);
      this.say('Loading the images…');
      try {
        const looks = await Promise.all([later, ...(earlier ? [earlier] : [])].map(async ({ day, image }): Promise<Look> => { const scene = await sceneMeta(image.scene); if (!scene) throw new Error('A scene file did not load.'); return { scene, clear: day.clear, hazy: day.hazy, sure: day.sure }; }));
        if (!stale()) await this.show({ tile, grid }, looks, stale, () => void go());
      } catch (e) { if (!stale()) { console.error(e); this.fail('The report could not be loaded. Check your connection and try again.', () => void go()); } }
    };
    await go();
  }

  /** Reads the images and fills in the report. The first image is the date on show, the second one to compare with. */
  async show(at: At, looks: Look[], stale: () => boolean, again: () => void) {
    const { data, land } = this;
    if (!land) return;
    try {
      this.at = at;
      this.describe(looks);
      this.say('Loading the numbers…');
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
      if (land.shape) this.describe(looks, [now, then].filter((p) => !!p).map((p) => { const on = data.inside(at.grid)!; return shareOf(p.mask.filter((_, i) => on[i])); }));
      this.follow();
      $('image').querySelector('.busy')?.remove();
    } catch (e) {
      if (stale()) return;
      console.error(e);
      this.fail('The report could not be loaded. Check your connection and try again.', again);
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
    $('image').replaceChildren(...(this.chooser ? [this.chooser] : []), ...looks.map((l, i) => ({ l, clear: land?.shape ? seen?.[i] : l.clear })).sort((a, b) => a.l.scene.date.localeCompare(b.l.scene.date)).flatMap(({ l, clear }) => [
      el('h3', { textContent: longDate(l.scene.date) }),
      note(`${clear === undefined ? '' : `${percent(clear)} of the area is clear · `}${at!.grid.res} m per pixel`),
      ...[
        l.hazy && 'This image is hazy. Haze makes plants look less green than they are, so choose another date to judge vegetation.',
        clear !== undefined && clear < 0.8 && `Cloud, smoke, shadow or missing data hides ${percent(1 - clear)} of the area.`,
        !l.sure && 'The brightness of this image could not be confirmed, so its colours may be off.',
      ].filter((w): w is string => !!w).map((w) => el('p', { className: 'warn', textContent: w })),
    ]), ...(small ? [el('p', { className: 'warn', textContent: 'Small plot, numbers are rough.' })] : []));
  }

  private facts() {
    const { aoi: a, hectares: ha } = this.land!, t = tileAt(a.lon, a.lat), south = isSouth(t.band), [x, y] = toUtm(t.zone, south, a.lon, a.lat);
    $('facts').replaceChildren(...[
      ['Centre', `${degrees(a.lat, 'N', 'S')}, ${degrees(a.lon, 'E', 'W')}`],
      [`UTM ${t.zone}${south ? 'S' : 'N'}`, `${Math.round(x)} E, ${Math.round(y)} N`],
      ['Area', hectares(ha)],
    ].map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
  }
}

let one: Full | undefined;
/** There is one report on the page, and the panels take turns. */
export const fullReport = (hooks: FullHooks) => (one ??= new Full(hooks));
