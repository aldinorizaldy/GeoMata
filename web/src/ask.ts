/** Asks what a report should hold: how many dates, and which layers. It is one page for a box, a drawn plot and an uploaded plot. */
import { Checklist } from './choose';
import { $, el, note } from './dom';
import { longDate } from './format';
import { fullReport, landRes, type Full, type FullHooks, type Land, type Showing } from './full';
import { boxGrid } from './lib/box';
import { helperFor } from './lib/catalogue';
import { CUT_OFF, CUT_OFF_DAYS } from './lib/cutoff';
import { ENOUGH_SEEN, type Shown } from './lib/plots';
import { shownOf } from './measure';
import { makeGrid, withRes } from './lib/grid';
import { megabytesForExtras, megabytesForReport, megabytesPerDate } from './lib/series';
import { clearShare, findClear, imagesFor, resolveTile, withPart, type Look } from './lib/scenes';
import { today } from './link';
import { boundsOf, type Bounds } from './lib/shape';
import { mb, SeriesPanel } from './series';
import { listed, tx } from './lib/text';

export interface AskHooks extends FullHooks {
  /** The clearest image was looked up, because the map had none yet. */
  found(day: string, clear: number, hazy: boolean): void;
  /** Asks for a second date. */
  compare(): void;
  /** Puts two images side by side on the map, which stays where it is. */
  pair(now: Shown, before: Shown): void;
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
const WAYS: Record<Ways, string> = { one: tx.oneDate, two: tx.twoDates, several: tx.manyDates };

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
  /** A plot has no second date yet: the end of 2020, or a date of the visitor's own. */
  private second: HTMLElement;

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
    this.second = el('div', { id: 'second', hidden: true }, el('button', { type: 'button', className: 'main', textContent: tx.compare2020, onclick: () => void this.since2020() }), el('button', { type: 'button', textContent: tx.ownSecond, onclick: () => hooks.compare() }));
    $('area-two').after(this.second);
    $('area-make').onclick = () => void this.make();
    $('clearer').append(el('button', { type: 'button', className: 'main', textContent: tx.findSeen, onclick: () => void this.inSight() }), note(tx.findSeenWhy));
    $('offer').append(el('button', { type: 'button', textContent: tx.compare2020, onclick: () => void this.since2020() }), note(tx.compare2020Why(longDate(CUT_OFF))));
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
    if (w === 'two' && !pairOn(this.hooks.showing()) && this.second.hidden) this.hooks.compare();
  }

  /** The land has another size or place. */
  moved() { if (this.full.made || this.ways === 'several') this.reset(); else this.showWays(); }

  /** Marks the choice of dates, and says what will be read. */
  private showWays() {
    const s = this.hooks.showing(), land = this.around?.land(), several = this.ways === 'several';
    $('area-ways').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.way === this.ways)));
    $('area-series').hidden = !several;
    $('area-parts').hidden = several || this.shown;
    this.second.hidden = this.ways !== 'two' || this.shown || pairOn(s) || !land?.shape || !s.day;
    $('area-make').hidden = several || this.shown || !this.second.hidden;
    this.list.draw();
    const { parts } = this.list;
    $<HTMLButtonElement>('area-make').disabled = !parts.length || (this.ways === 'two' && !pairOn(s));
    $('area-two').hidden = several || this.shown || (this.ways === 'one' && !s.day && !s.radar);
    const on = s.radar ? tx.askRadarDays(listed(this.radarOf(s).map((r) => r.day).sort().map(longDate))) : tx.asOnMap;
    $('area-two').textContent = this.ways === 'one' ? s.day ? tx.imageOf(longDate(s.day), on) : tx.clearestNear(longDate(s.asked || today()), s.radar ? on : '.') : s.then ? `${listed([s.day, s.then].sort().map(longDate))}${on}` : s.radar?.length === 2 ? tx.clearestNearDays(listed(this.radarOf(s).map((r) => r.day).sort().map(longDate)), on) : this.second.hidden ? tx.chooseSecond : tx.compare2020Why(longDate(CUT_OFF));
    if (land && !several && (this.ways === 'one' || pairOn(s))) { const g = withRes(boxGrid(land.aoi), landRes(land)), n = this.ways === 'one' ? 1 : 2; $('area-two').append(tx.aboutMb(mb(megabytesForReport(g, n) + n * megabytesPerDate(g, { plants: false, fire: true }) * Number(parts.includes('fire')) + megabytesForExtras(parts, n)))); }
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

  /** Compares the plot on show with the clear image nearest to the end of 2020. */
  private async since2020() {
    const land = this.around?.land(), { full } = this, { day } = this.hooks.showing();
    if (!land || !day) return;
    const { aoi } = land, again = () => void this.since2020(), stale = full.start(land, tx.finding2020, this.list.parts);
    if (this.around) this.around.panel.scrollTop = 0;
    try {
      const first = await resolveTile(aoi), box = land.shape ? boundsOf(land.shape.flat()) : undefined;
      const find = (plot?: Bounds) => imagesFor(aoi, first!, landRes(land), [{ date: day, exact: true }, { date: CUT_OFF, exact: false, near: CUT_OFF_DAYS }], today(), stale, helperFor(aoi.lon, aoi.lat, today()), plot);
      let best = first && !stale() ? await find() : null;
      // As in the list of plots: when a cloud hides the plot itself, one more search for an image in which it is clear.
      if (best && box && !stale() && await clearShare(best.looks[1].scene, withPart(best.at.grid, box)).catch(() => 1) < ENOUGH_SEEN) best = await find(box) ?? best;
      if (stale()) return;
      if (!best || best.looks[1].clear < 0.05 || best.looks[1].scene.date >= day) return full.fail(tx.none2020, again);
      const [now, before] = best.looks.map(shownOf);
      this.hooks.pair(now, before);
      this.ways = 'two'; this.compared = true;
      await this.make();
    } catch (e) {
      if (stale()) return;
      console.error(e);
      full.fail(tx.reportFailed, again);
    }
  }

  /** A cloud hides the plot. Finds the nearest image in which the plot itself is in sight, for each date that does not show it. */
  private async inSight() {
    const land = this.around?.land(), { full } = this, { looks, seen } = full;
    if (!land?.shape || !looks.length) return;
    const { aoi } = land, box = boundsOf(land.shape.flat()), again = () => void this.make(), stale = full.start(land, tx.findingSeen, this.list.parts);
    if (this.around) this.around.panel.scrollTop = 0;
    try {
      const first = await resolveTile(aoi);
      const best = first && await imagesFor(aoi, first, landRes(land), looks.map((l, i) => ({ date: l.scene.date, exact: seen[i] >= ENOUGH_SEEN })), today(), stale, helperFor(aoi.lon, aoi.lat, today()), box);
      if (stale()) return;
      const days = best?.looks.map((l) => l.scene.date) ?? [];
      if (!best || best.looks.some((l) => l.clear < ENOUGH_SEEN) || new Set(days).size < looks.length) return full.fail(tx.noneSeen, again);
      const [a, b] = [...best.looks].sort((p, q) => q.scene.date.localeCompare(p.scene.date));
      if (b) { this.hooks.pair(shownOf(a), shownOf(b)); this.ways = 'two'; this.compared = true; } else this.hooks.found(a.scene.date, a.clear, a.hazy);
      await this.make();
    } catch (e) {
      if (stale()) return;
      console.error(e);
      full.fail(tx.reportFailed, again);
    }
  }

  /** Finds the images on show over the land, and reports them. */
  async make() {
    const land = this.around?.land(), { full } = this;
    if (!land || !this.list.parts.length) return;
    this.reset();
    const { aoi } = land, s = this.hooks.showing(), asked = { ...s, then: this.ways === 'two' ? s.then : undefined }, res = landRes(land), again = () => void this.make();
    this.key = this.keyOf(s);
    const stale = full.start(land, asked.day ? tx.loadingImage : tx.findingClear, this.list.parts, this.radarOf(s));
    this.showWays();
    this.around?.started?.();
    try {
      const first = await resolveTile(aoi);
      if (stale()) return;
      if (!first) return full.fail(tx.noSatellite, again);
      let at = { tile: first, grid: makeGrid(aoi, first, res) }, looks: Look[];
      if (this.ways === 'two' && !asked.then && s.radar) {
        // Only radar dates are known, so the clearest photo near each of them is taken.
        const best = await imagesFor(aoi, first, res, s.radar.map((r) => ({ date: r.day, exact: false })), today(), stale);
        if (stale()) return;
        if (!best) return full.fail(tx.noClearNear, again);
        at = best.at;
        looks = best.looks.filter((l, i, all) => all.findIndex((x) => x.scene.id === l.scene.id) === i);
      } else if (asked.day) {
        const days = [asked.day, ...(asked.then ? [asked.then] : [])], best = await imagesFor(aoi, first, res, days.map((date) => ({ date, exact: true })));
        if (stale()) return;
        if (!best) return full.fail(tx.noSingleImage(listed(days.map(longDate)), !!land.shape), again);
        ({ at, looks } = best);
      } else {
        let l = await findClear(at.tile, at.grid, asked.asked, today(), stale);
        const plot = land.shape && withPart(at.grid, boundsOf(land.shape.flat()));
        if (l && plot && !stale() && await clearShare(l.scene, plot).catch(() => 1) < ENOUGH_SEEN) l = await findClear(at.tile, plot, asked.asked, today(), stale) ?? l;
        if (stale()) return;
        if (!l || l.clear < 0.05) return full.fail(tx.noClearSixMonths(longDate(asked.asked)), again);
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
      full.fail(tx.reportFailed, again);
    }
  }
}

/** The page is there once, and moves to the panel that needs it. */
let only: Ask | undefined;
export const askPage = (hooks: AskHooks) => (only ??= new Ask(hooks));
