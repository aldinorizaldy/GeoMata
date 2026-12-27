/** Asks what a report should hold: how many dates, and which layers. It is one page for a box, a drawn plot and an uploaded plot. */
import { Checklist } from './choose';
import { $, el } from './dom';
import { longDate } from './format';
import { fullReport, landRes, type Full, type FullHooks, type Land, type Showing } from './full';
import { boxGrid } from './lib/box';
import { makeGrid, withRes } from './lib/grid';
import { megabytesForExtras, megabytesForReport, megabytesPerDate } from './lib/series';
import { findClear, imagesFor, resolveTile, type Look } from './lib/scenes';
import { today } from './link';
import { mb, SeriesPanel } from './series';

export interface AskHooks extends FullHooks {
  /** The clearest image was looked up, because the map had none yet. */
  found(day: string, clear: number, hazy: boolean): void;
  /** Asks for a second date. */
  compare(): void;
}

/** The panel that shows the page now, and its land. */
interface Around {
  panel: HTMLElement; host: HTMLElement;
  land(): Land | null;
  /** Something on the page changed. */
  changed(): void;
  /** A report was asked for. */
  started?(): void;
}

type Ways = 'one' | 'two' | 'several';
const WAYS: Record<Ways, string> = { one: 'One date', two: 'Two dates', several: 'Multiple dates' };

/** Two dates are on the map, of photos or of radar. */
const pairOn = (s: Showing) => !!s.then || s.radar?.length === 2;

export class Ask {
  readonly full: Full;
  private around: Around | null = null;
  private key = '';
  /** How many dates the report is about. */
  private ways: Ways = 'one';
  private compared = false;
  private series: SeriesPanel;
  private list: Checklist;

  constructor(private hooks: AskHooks) {
    const land = () => this.around?.land() ?? null;
    this.full = fullReport(hooks);
    this.series = new SeriesPanel({
      aoi: () => land()?.aoi ?? null, shape: () => land()?.shape ?? null, name: () => land()?.name ?? this.full.name, own: () => hooks.showing().own, fires: hooks.fires, hectares: () => land()?.hectares ?? 0,
      go: hooks.go, changed: (p) => { const l = land(); if (p.done && l) void this.full.several(l, p); else this.full.reset(); this.showWays(); },
    });
    this.list = new Checklist({ dates: () => (this.ways === 'two' && pairOn(hooks.showing()) ? 2 : 1), own: () => hooks.showing().own?.formula ?? null, changed: () => this.showWays(), fires: hooks.fires });
    $('area-parts').append(this.list.box);
    $('area-series').append(this.series.box);
    $('area-ways').append(...(Object.keys(WAYS) as Ways[]).map((w) => { const b = el('button', { type: 'button', textContent: WAYS[w], onclick: () => this.choose(w) }); b.dataset.way = w; return b; }));
    $('area-make').onclick = () => void this.make();
  }

  /** Moves the page into a panel. It starts with the dates that are on the map. */
  open(around: Around) {
    this.around = around;
    if ($('ask').parentElement !== around.host) around.host.append($('ask'));
    this.full.into(around.host, () => { if (this.ways === 'several') this.series.back(); else this.reset(); around.panel.scrollTop = 0; });
    $('ask').hidden = false;
    this.compared = pairOn(this.hooks.showing());
    this.ways = this.compared ? 'two' : 'one';
    this.reset();
  }

  close() {
    if (!this.around) return;
    this.around = null;
    $('ask').hidden = true;
    this.full.reset();
    this.series.reset();
  }

  /** One or two dates are reported. Many dates have a report of their own once they are read. */
  private get shown() { return this.full.made && this.ways !== 'several'; }
  /** The pixels that were measured. */
  get grid() { return this.full.at?.grid ?? this.series.grid; }

  private choose(w: Ways) {
    this.ways = w;
    this.reset();
    if (w === 'two' && !pairOn(this.hooks.showing())) this.hooks.compare();
  }

  /** The land has another size or place. */
  moved() { if (this.full.made || this.ways === 'several') this.reset(); else this.showWays(); }

  /** Marks the choice of dates, and says what will be read. */
  private showWays() {
    const s = this.hooks.showing(), land = this.around?.land(), several = this.ways === 'several';
    $('area-ways').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.way === this.ways)));
    $('area-series').hidden = !several;
    $('area-make').hidden = $('area-parts').hidden = several || this.shown;
    this.list.draw();
    const { parts } = this.list;
    $<HTMLButtonElement>('area-make').disabled = !parts.length || (this.ways === 'two' && !pairOn(s));
    $('area-two').hidden = several || this.shown || (this.ways === 'one' && !s.day && !s.radar);
    const on = s.radar ? `. Radar, if ticked, is of ${this.radarOf(s).map((r) => r.day).sort().map(longDate).join(' and ')}, as on the map.` : ', as on the map.';
    $('area-two').textContent = this.ways === 'one' ? s.day ? `The image of ${longDate(s.day)}${on}` : `The clearest image near ${longDate(s.asked || today())}${s.radar ? on : '.'}` : s.then ? `${longDate(s.day < s.then ? s.day : s.then)} and ${longDate(s.day < s.then ? s.then : s.day)}${on}` : s.radar?.length === 2 ? `The clearest images near ${this.radarOf(s).map((r) => r.day).sort().map(longDate).join(' and ')}${on}` : 'Choose the second date under the date button.';
    if (land && !several && (this.ways === 'one' || pairOn(s))) { const g = withRes(boxGrid(land.aoi), landRes(land)), n = this.ways === 'one' ? 1 : 2; $('area-two').append(` About ${mb(megabytesForReport(g, n) + n * megabytesPerDate(g, { plants: false, fire: true }) * Number(parts.includes('fire')) + megabytesForExtras(parts, n))} MB of data.`); }
    this.around?.changed();
  }

  /** The date, comparison or map changed. Numbers of another date must not stay on show. */
  sync() {
    if (!this.around) return;
    const s = this.hooks.showing(), pair = pairOn(s);
    if (pair && !this.compared && this.ways === 'one') this.ways = 'two';
    if (!pair && this.compared && this.ways === 'two') this.ways = 'one';
    this.compared = pair;
    if (this.shown && this.key !== this.keyOf(s)) this.reset(); else this.showWays();
    this.full.follow();
  }

  /** One radar image for a report of one date, both for two. */
  private radarOf = (s: Showing) => (s.radar ?? []).slice(0, this.ways === 'two' ? 2 : 1);
  private keyOf = (s: Showing) => `${s.day} ${(this.ways === 'two' && s.then) || ''}${this.radarOf(s).map((r) => ` ${r.day}`).join('')}`;

  /** Stops the report and clears its numbers. The land stays. */
  private reset() {
    this.full.reset();
    this.series.reset();
    this.showWays();
    if (this.around) this.around.panel.scrollTop = 0;
  }

  /** Finds the images on show over the land, and reports them. */
  async make() {
    const land = this.around?.land(), { full } = this;
    if (!land || !this.list.parts.length) return;
    this.reset();
    const { aoi } = land, s = this.hooks.showing(), asked = { ...s, then: this.ways === 'two' ? s.then : undefined }, res = landRes(land), again = () => void this.make();
    this.key = this.keyOf(s);
    const stale = full.start(land, asked.day ? 'Loading the image…' : 'Finding a clear image…', this.list.parts, this.radarOf(s));
    this.showWays();
    this.around?.started?.();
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
        if (!best) return full.fail(`No single image covers this area on ${days.map(longDate).join(' and ')}. ${land.shape ? 'Choose' : 'Move the box, or choose'} another date.`, again);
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
      this.around?.changed();
      await done;
    } catch (e) {
      if (stale()) return;
      console.error(e);
      full.fail('The report could not be loaded. Check your connection and try again.', again);
    }
  }
}

/** The page is there once, and moves to the panel that needs it. */
let only: Ask | undefined;
export const askPage = (hooks: AskHooks) => (only ??= new Ask(hooks));
