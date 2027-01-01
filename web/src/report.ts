/** The site numbers, in hectares first. */
import { el, note } from './dom';
import { hectares, index, longDate, percent, shortDate, three } from './format';
import type { Row } from './lib/csv';
import { CLEAR_CHANGE, differentSeasons } from './lib/change';
import { stats } from './lib/indices';
import type { Part } from './lib/parts';
import { detailOf, titleOf } from './lib/formula';
import { CLASSES } from './lib/landcover';
import { SNOW } from './lib/scenes';
import { area, sampleOn, SLOPES, type Area } from './lib/surface';
import { LOSS_NOTE } from './lib/plotout';
import { FIRST_COUNTED, LAST_LOSS, recentLoss } from './lib/treeloss';
import { swatch, type Shot, type SiteData } from './data';
import { listed, num, tx } from './lib/text';

export type Line = [name: string | Node, ...values: string[]];

/** The numbers on show, unrounded, for the CSV. Filled while the report is drawn, so the two always agree. */
export let rows: Row[] = [];
const keep = (section: string, date?: string) => (item: string, value: number | string, unit = '', share?: number) => { rows.push({ section, item, date, value, unit, share }); };

const both = (a: Area) => [hectares(a.ha), percent(a.share)];

export function table(lines: Line[], head?: string[]) {
  return el('table', {},
    ...(head ? [el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { scope: 'col', textContent: h }))))] : []),
    el('tbody', {}, ...lines.map(([name, ...values]) => el('tr', {}, el('th', { scope: 'row' }, name), ...values.map((v) => el('td', { textContent: v }))))));
}

export const block = (title: string, ...kids: Node[]) => el('section', {}, el('h2', { textContent: title }), ...kids);

/** Plants, water and snow on one date. Null while loading, or text when there is nothing to measure. */
function ground(l: SiteData, s: Shot) {
  const p = s.photo, ndvi = l.index('ndvi', s), water = l.water(s), { res } = p.grid;
  if (s.failed.has('nir')) return tx.numbersFailed;
  if (!ndvi || !water) return null;
  const plants = l.only(ndvi), wetness = l.only(water), known = l.only(p.mask);
  const seen = l.only(Float32Array.from(p.classes, (v, i) => (p.mask[i] ? v : NaN)));
  let hidden = 0;
  for (let i = 0; i < known.length; i++) if (known[i] === 0) hidden++;
  return {
    date: p.scene.date, any: !!stats(plants), land: stats(Float32Array.from(plants, (v, i) => (wetness[i] === 1 ? NaN : v))),
    green: area(plants, res, (v) => v > 0.4), wet: area(wetness, res, (v) => v === 1), snow: area(seen, res, (v) => v === SNOW), hidden: (hidden * res * res) / 10_000,
  };
}

/** One date with hectares and shares, or both dates next to each other. */
function surface(l: SiteData, plants: boolean, wet: boolean): Node | null {
  if (!l.now) return null;
  const shots = l.comparing ? l.pair() : [l.now];
  if (!shots) return block(tx.vegWater, note(tx.measuring));
  const two = shots.length > 1, title = tx.onDate(plants && wet ? tx.vegWater : plants ? tx.vegetation : tx.water, two ? tx.bothDates : longDate(shots[0].photo.scene.date)), all = shots.map((s) => ground(l, s)), bad = all.find((g) => typeof g === 'string');
  if (typeof bad === 'string') return block(title, note(bad));
  if (all.some((g) => !g)) return block(title, note(tx.measuring));
  const days = all.filter((g) => !!g && typeof g !== 'string');
  if (!days.some((g) => g.any)) return block(title, note(tx.siteHidden(two)));
  for (const g of days) {
    const add = keep(tx.surface, g.date);
    if (g.any) {
      if (plants) add(tx.greenVeg, g.green.ha, 'ha', g.green.share);
      if (wet) add(tx.openWaterRow, g.wet.ha, 'ha', g.wet.share);
      add(tx.snow, g.snow.ha, 'ha', g.snow.share);
      if (plants && g.land) add(tx.ndviLand, g.land.mean);
    }
    add(tx.hiddenBy, g.hidden, 'ha');
  }
  const line = (name: string, of: (g: (typeof days)[number]) => Area): Line => [name, ...(two ? days.map((g) => (g.any ? `${hectares(of(g).ha)}, ${percent(of(g).share)}` : tx.hidden)) : both(of(days[0])))];
  const snowy = days.some((g) => g.snow.share > 0.005), land = plants && days.some((g) => g.land), covered = days.filter((g) => g.hidden >= 0.5);
  return block(title,
    table([
      ...(plants ? [line(tx.greenVeg, (g) => g.green)] : []), ...(wet ? [line(tx.openWaterRow, (g) => g.wet)] : []), ...(snowy ? [line(tx.snow, (g) => g.snow)] : []),
      ...(land ? [[tx.ndviLand, ...(two ? [] : ['']), ...days.map((g) => (g.land ? index(g.land.mean) : tx.hidden))] as Line] : []),
    ], two ? ['', ...days.map((g) => shortDate(g.date))] : undefined),
    ...(covered.length ? [note(tx.notCounted(listed(covered.map((g) => (two ? tx.onDate(hectares(g.hidden), longDate(g.date)) : hectares(g.hidden))))))] : []),
    ...(snowy && plants ? [note(tx.snowCovers)] : []));
}

/** The name of the site, at the top of every paper report. */
export const maker = () => el('p', { className: 'maker' }, el('img', { src: './icon.svg', alt: '' }), 'GeoMata');

export const warn = (text: string) => el('p', { className: 'warn', textContent: text });

function change(l: SiteData): Node | null {
  if (!l.now) return null;
  if (!l.comparing) return block(tx.change, note(tx.changeNeedsTwo));
  const pair = l.pair();
  if (!pair) return block(tx.change, note(tx.measuring));
  const [a, b] = pair.map((s) => s.photo), [from, to] = [a.scene.date, b.scene.date];
  const title = tx.changeTitle(longDate(from), longDate(to));
  if (pair.some((s) => s.failed.has('nir'))) return block(title, note(tx.changeFailed));
  const delta = l.change(), d = delta && l.only(delta);
  if (!d) return block(title, note(tx.measuring));
  const { res } = a.grid, less = area(d, res, (v) => v < -CLEAR_CHANGE), more = area(d, res, (v) => v > CLEAR_CHANGE), all = area(d, res, () => true);
  if (!all.ha) return block(title, note(tx.changeHidden));
  const add = keep(tx.change, tx.toDate(from, to)), same = all.ha - less.ha - more.ha;
  add(tx.lessGreenRow, less.ha, 'ha', less.share);
  add(tx.greenerRow, more.ha, 'ha', more.share);
  add(tx.littleChange, same, 'ha', same / all.ha);
  add(tx.visibleBoth, all.ha, 'ha');
  const hazy = [a, b].filter((p) => p.hazy).map((p) => longDate(p.scene.date));
  return block(title,
    ...(hazy.length ? [warn(tx.hazyNumbers(listed(hazy)))] : []),
    ...(differentSeasons(from, to) ? [warn(tx.seasonsLong)] : []),
    table([
      [tx.lessGreenRow, ...both(less)],
      [tx.greenerRow, ...both(more)],
      [tx.littleChange, hectares(same), percent(same / all.ha)],
    ]),
    note(tx.comparesLand(hectares(all.ha))));
}

/** The numbers of a custom map, for each date on show. */
function custom(l: SiteData): Node | null {
  if (!l.own || !l.now) return null;
  const { formula } = l.own, { name, short } = titleOf(formula), shots = l.pair() ?? [l.now], code = el('p', { className: 'note' }, el('code', { textContent: formula.text }));
  if (shots.some((s) => l.ownFailed(s))) return block(name, code, note(tx.ownFailed));
  const values = shots.map((s) => { const v = l.custom(s); return v && l.only(v); });
  if (!values.every((v) => !!v)) return block(name, code, note(tx.measuring));
  const all = values.map((v) => stats(v)), { res } = l.now.photo.grid, above = l.ownAbove(), days = shots.map((s) => s.photo.scene.date);
  if (!all.some((s) => s)) return block(name, code, note(tx.noValue));
  const over = values.map((v) => area(v, res, (x) => x > above)), known = values.map((v) => area(v, res, () => true).ha);
  keep(tx.customMap)(tx.formula, formula.text);
  all.forEach((s, i) => {
    if (!s) return;
    const add = keep(tx.customMap, days[i]);
    add(tx.averageOf(short), s.mean); add(tx.lowestOf(short), s.min); add(tx.highestOf(short), s.max);
    add(tx.aboveValue(short, num(above, 0, 9)), over[i].ha, 'ha', over[i].share); add(tx.groundValue, known[i], 'ha');
  });
  const limit = el('input', { type: 'text', value: String(above) });
  limit.setAttribute('aria-label', tx.countAbove);
  limit.setAttribute('autocomplete', 'off');
  limit.onchange = () => { const v = Number(limit.value.replace(',', '.').replace('−', '-')); if (limit.value.trim() && Number.isFinite(v)) l.onAbove(v); else limit.value = String(above); };
  limit.onkeydown = (e) => { if (e.key === 'Enter') limit.blur(); };
  const line = (title: string | Node, of: (s: NonNullable<(typeof all)[number]>, i: number) => string): Line => [title, ...all.map((s, i) => (s ? of(s, i) : tx.hidden))];
  return block(name, code,
    ...(shots.some((s) => s.photo.hazy) ? [warn(tx.hazyValues)] : []),
    table([
      line(tx.average, (s) => three(s.mean)), line(tx.lowest, (s) => three(s.min)), line(tx.highest, (s) => three(s.max)),
      line(el('label', { className: 'above' }, tx.aboveWord, limit), (_, i) => hectares(over[i].ha)),
      line(tx.shareGround, (_, i) => percent(over[i].share)),
    ], ['', ...days.map(shots.length > 1 ? shortDate : longDate)]),
    note(tx.waterToo(detailOf(formula.bands))));
}

function cover(l: SiteData): Node {
  if (l.failed.has('cover')) return block(tx.landCover, note(tx.coverFailed));
  const years = l.coverYears, maps = years.map((y) => l.cover.get(y));
  if (!years.length || maps.some((m) => !m)) return block(tx.landCover, note(tx.loading));
  const { res } = l.grid!, seen = maps.map((m) => l.only(m!)), inside = l.inside(l.grid!), whole = ((inside ? inside.reduce((n, v) => n + v, 0) : seen[0].length) * res * res) / 10_000, ha = (v: ArrayLike<number>, id: number) => area(v, res, (x) => x === id).ha;
  const found = CLASSES.map((c) => ({ c, ha: seen.map((v) => ha(v, c.id)) })).filter((r) => r.ha.some((v) => v)).sort((x, y) => y.ha.at(-1)! - x.ha.at(-1)!);
  if (!found.length) return block(tx.landCover, note(tx.notOnCover));
  for (const r of found) years.forEach((y, i) => keep(tx.landCover, String(y))(r.c.name, r.ha[i], 'ha', r.ha[i] / whole));
  const newest = l.years[l.years.length - 1], late = !!l.coverSpan && l.coverSpan[1] > newest;
  return block(tx.landCover,
    table(found.map((r) => [el('span', {}, swatch(r.c.color), r.c.name), ...r.ha.map(hectares)]), [tx.classWord, ...years.map(String)]),
    ...(late ? [note(tx.noCoverAfter(newest))] : []),
    note(tx.coverNote));
}

function terrain(l: SiteData): Node {
  const t = l.terrain;
  if (!t) return block(tx.terrain, note(l.failed.has('terrain') ? tx.heightFailed : tx.loading));
  // The elevation data holds sea-floor depths offshore, so water is left out.
  const map = l.cover.get(l.coverYears[l.coverYears.length - 1]);
  const g = l.grid!;
  const inside = l.inside(g), land = (v: Float32Array) => sampleOn(g, t.grid, v).map((x, i) => (map?.[i] === 1 || inside?.[i] === 0 ? NaN : x));
  const e = stats(land(t.elevation)), slope = land(t.slope), s = stats(slope);
  if (!e || !s) return block(tx.terrain, note(tx.allWater));
  const add = keep(tx.terrain), steps = SLOPES.map((c): [typeof c, Area] => [c, area(slope, g.res, (v) => v >= c.from && v < c.to)]).filter(([, x]) => x.ha > 0);
  add(tx.lowestElevation, e.min, 'm'); add(tx.highestElevation, e.max, 'm'); add(tx.averageSlope, s.mean, tx.degrees);
  for (const [c, x] of steps) add(c.name, x.ha, 'ha', x.share);
  return block(tx.terrain,
    table([
      [tx.elevation, '', `${tx.toDate(num(e.min, 0, 0), num(e.max, 0, 0))} m`],
      [tx.averageSlope, '', `${num(s.mean, 1, 1)}°`],
      ...steps.map(([c, x]): Line => [c.name, ...both(x)]),
    ]),
    note(tx.terrainNote));
}

/** Tree loss of every year. Undefined while loading, null when it did not load. */
export function lossBlock(loss: number[] | null | undefined): HTMLElement {
  if (!loss) return block(tx.treeLoss, note(loss === null ? tx.lossFailed : tx.loading));
  return block(tx.treeLoss, table([
    [el('b', { textContent: tx.toDate(String(FIRST_COUNTED), String(LAST_LOSS)) }), hectares(recentLoss(loss))],
    ...Array.from({ length: LAST_LOSS - FIRST_COUNTED + 1 }, (_, i): Line => [String(LAST_LOSS - i), hectares(loss[LAST_LOSS - i - 2001])]),
    [tx.toDate('2001', String(FIRST_COUNTED - 1)), hectares(loss.slice(0, FIRST_COUNTED - 2001).reduce((s, v) => s + v, 0))],
  ]), note(LOSS_NOTE));
}
function treeLoss(loss: number[] | null | undefined) {
  loss?.forEach((v, i) => keep(tx.treeLoss, String(2001 + i))(tx.treeLoss, v, 'ha'));
  return lossBlock(loss);
}

/** The numbers of the chosen parts. Vegetation and water share one table. */
export function renderReport(l: SiteData, loss: number[] | null | undefined, parts: Part[]): Map<Part, HTMLElement> {
  rows = [];
  const out = new Map<Part, HTMLElement>(), has = (p: Part) => parts.includes(p), add = (p: Part, n: Node | null) => { if (n) out.set(p, n as HTMLElement); };
  if (!l.grid) return out;
  if (has('change')) add('change', change(l));
  if (has('ndvi') || has('ndwi')) add(has('ndwi') ? 'ndwi' : 'ndvi', surface(l, has('ndvi'), has('ndwi')));
  if (has('custom')) add('custom', custom(l));
  if (has('cover')) add('cover', cover(l));
  if (has('ground')) add('ground', terrain(l));
  if (has('loss')) add('loss', treeLoss(loss));
  return out;
}
