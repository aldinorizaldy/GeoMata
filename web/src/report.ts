/** The site numbers, in hectares first. */
import { el, note } from './dom';
import { hectares, longDate, percent, shortDate } from './format';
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
  if (s.failed.has('nir')) return 'The vegetation numbers could not be loaded.';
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
  if (!shots) return block('Vegetation and water', note('Measuring…'));
  const two = shots.length > 1, title = `${plants && wet ? 'Vegetation and water' : plants ? 'Vegetation' : 'Water'} on ${two ? 'both dates' : longDate(shots[0].photo.scene.date)}`, all = shots.map((s) => ground(l, s)), bad = all.find((g) => typeof g === 'string');
  if (typeof bad === 'string') return block(title, note(bad));
  if (all.some((g) => !g)) return block(title, note('Measuring…'));
  const days = all.filter((g) => !!g && typeof g !== 'string');
  if (!days.some((g) => g.any)) return block(title, note(`Cloud or smoke hides the whole site on ${two ? 'both dates' : 'this date'}.`));
  for (const g of days) {
    const add = keep('Surface', g.date);
    if (g.any) {
      if (plants) add('Green vegetation (NDVI over 0.4)', g.green.ha, 'ha', g.green.share);
      if (wet) add('Open water', g.wet.ha, 'ha', g.wet.share);
      add('Snow', g.snow.ha, 'ha', g.snow.share);
      if (plants && g.land) add('Average NDVI on land', g.land.mean);
    }
    add('Hidden by cloud, smoke, shadow or missing data', g.hidden, 'ha');
  }
  const line = (name: string, of: (g: (typeof days)[number]) => Area): Line => [name, ...(two ? days.map((g) => (g.any ? `${hectares(of(g).ha)}, ${percent(of(g).share)}` : 'hidden')) : both(of(days[0])))];
  const snowy = days.some((g) => g.snow.share > 0.005), land = plants && days.some((g) => g.land), covered = days.filter((g) => g.hidden >= 0.5);
  return block(title,
    table([
      ...(plants ? [line('Green vegetation (NDVI over 0.4)', (g) => g.green)] : []), ...(wet ? [line('Open water', (g) => g.wet)] : []), ...(snowy ? [line('Snow', (g) => g.snow)] : []),
      ...(land ? [['Average NDVI on land', ...(two ? [] : ['']), ...days.map((g) => g.land?.mean.toFixed(2) ?? 'hidden')] as Line] : []),
    ], two ? ['', ...days.map((g) => shortDate(g.date))] : undefined),
    ...(covered.length ? [note(`Cloud, smoke, shadow or missing data hides ${covered.map((g) => `${hectares(g.hidden)}${two ? ` on ${longDate(g.date)}` : ''}`).join(' and ')}. It is not counted.`)] : []),
    ...(snowy && plants ? [note('Snow covers plants, so there may be more vegetation than shown.')] : []));
}

export const warn = (text: string) => el('p', { className: 'warn', textContent: text });

function change(l: SiteData): Node | null {
  if (!l.now) return null;
  if (!l.comparing) return block('Change', note('Change needs two dates. Choose "Two dates" or "Multiple dates" to see it.'));
  const pair = l.pair();
  if (!pair) return block('Change', note('Measuring…'));
  const [a, b] = pair.map((s) => s.photo), [from, to] = [a.scene.date, b.scene.date];
  const title = `Change, ${longDate(from)} to ${longDate(to)}`;
  if (pair.some((s) => s.failed.has('nir'))) return block(title, note('The change could not be measured, because part of an image did not load.'));
  const delta = l.change(), d = delta && l.only(delta);
  if (!d) return block(title, note('Measuring…'));
  const { res } = a.grid, less = area(d, res, (v) => v < -CLEAR_CHANGE), more = area(d, res, (v) => v > CLEAR_CHANGE), all = area(d, res, () => true);
  if (!all.ha) return block(title, note('Cloud, smoke or water covers the site on one of these dates, so the change cannot be measured.'));
  const add = keep('Change', `${from} to ${to}`), same = all.ha - less.ha - more.ha;
  add('Less green (NDVI down over 0.2)', less.ha, 'ha', less.share);
  add('Greener (NDVI up over 0.2)', more.ha, 'ha', more.share);
  add('Little change', same, 'ha', same / all.ha);
  add('Land visible on both dates', all.ha, 'ha');
  const hazy = [a, b].filter((p) => p.hazy).map((p) => longDate(p.scene.date));
  return block(title,
    ...(hazy.length ? [warn(`The image of ${hazy.join(' and ')} is hazy. Haze looks like plant loss or gain, so do not rely on these numbers.`)] : []),
    ...(differentSeasons(from, to) ? [warn('These dates are in different seasons. Part of the change may be normal growth, harvest or dry season. For a fair comparison, use the same time of year.')] : []),
    table([
      ['Less green (NDVI down over 0.2)', ...both(less)],
      ['Greener (NDVI up over 0.2)', ...both(more)],
      ['Little change', hectares(same), percent(same / all.ha)],
    ]),
    note(`Compares the ${hectares(all.ha)} of land visible on both dates.`));
}

const plain = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en') : String(+v.toPrecision(3)));

/** The numbers of a custom map, for each date on show. */
function custom(l: SiteData): Node | null {
  if (!l.own || !l.now) return null;
  const { formula } = l.own, { name, short } = titleOf(formula), shots = l.pair() ?? [l.now], code = el('p', { className: 'note' }, el('code', { textContent: formula.text }));
  if (shots.some((s) => l.ownFailed(s))) return block(name, code, note('This map could not be loaded for the box. Check your connection, then close the report and make it again.'));
  const values = shots.map((s) => { const v = l.custom(s); return v && l.only(v); });
  if (!values.every((v) => !!v)) return block(name, code, note('Measuring…'));
  const all = values.map((v) => stats(v)), { res } = l.now.photo.grid, above = l.ownAbove(), days = shots.map((s) => s.photo.scene.date);
  if (!all.some((s) => s)) return block(name, code, note('There is no value to show here: cloud or smoke hides the box, or the formula gives no number.'));
  const over = values.map((v) => area(v, res, (x) => x > above)), known = values.map((v) => area(v, res, () => true).ha);
  keep('Custom map')('Formula', formula.text);
  all.forEach((s, i) => {
    if (!s) return;
    const add = keep('Custom map', days[i]);
    add(`Average ${short}`, s.mean); add(`Lowest ${short}`, s.min); add(`Highest ${short}`, s.max);
    add(`${short} above ${above}`, over[i].ha, 'ha', over[i].share); add('Ground with a value', known[i], 'ha');
  });
  const limit = el('input', { type: 'text', value: String(above) });
  limit.setAttribute('aria-label', 'Count hectares above this value');
  limit.setAttribute('autocomplete', 'off');
  limit.onchange = () => { const v = Number(limit.value.replace(',', '.').replace('−', '-')); if (limit.value.trim() && Number.isFinite(v)) l.onAbove(v); else limit.value = String(above); };
  limit.onkeydown = (e) => { if (e.key === 'Enter') limit.blur(); };
  const line = (title: string | Node, of: (s: NonNullable<(typeof all)[number]>, i: number) => string): Line => [title, ...all.map((s, i) => (s ? of(s, i) : 'hidden'))];
  return block(name, code,
    ...(shots.some((s) => s.photo.hazy) ? [warn('This image is hazy, so these values may be off.')] : []),
    table([
      line('Average', (s) => plain(s.mean)), line('Lowest', (s) => plain(s.min)), line('Highest', (s) => plain(s.max)),
      line(el('label', { className: 'above' }, 'Above ', limit), (_, i) => hectares(over[i].ha)),
      line('Share of the ground', (_, i) => percent(over[i].share)),
    ], ['', ...days.map(shots.length > 1 ? shortDate : longDate)]),
    note(`Water is counted too. Ground hidden by cloud or shadow is not. ${detailOf(formula.bands)}`));
}

function cover(l: SiteData): Node {
  if (l.failed.has('cover')) return block('Land cover', note('Land cover could not be loaded for this place.'));
  const years = l.coverYears, maps = years.map((y) => l.cover.get(y));
  if (!years.length || maps.some((m) => !m)) return block('Land cover', note('Loading…'));
  const { res } = l.grid!, seen = maps.map((m) => l.only(m!)), inside = l.inside(l.grid!), whole = ((inside ? inside.reduce((n, v) => n + v, 0) : seen[0].length) * res * res) / 10_000, ha = (v: ArrayLike<number>, id: number) => area(v, res, (x) => x === id).ha;
  const found = CLASSES.map((c) => ({ c, ha: seen.map((v) => ha(v, c.id)) })).filter((r) => r.ha.some((v) => v)).sort((x, y) => y.ha.at(-1)! - x.ha.at(-1)!);
  if (!found.length) return block('Land cover', note('This place is not on the land cover map.'));
  for (const r of found) years.forEach((y, i) => keep('Land cover', String(y))(r.c.name, r.ha[i], 'ha', r.ha[i] / whole));
  const newest = l.years[l.years.length - 1], late = !!l.coverSpan && l.coverSpan[1] > newest;
  return block('Land cover',
    table(found.map((r) => [el('span', {}, swatch(r.c.color), r.c.name), ...r.ha.map(hectares)]), ['Class', ...years.map(String)]),
    ...(late ? [note(`There is no land cover map after ${newest} yet.`)] : []),
    note('A yearly map made by a computer model. Small shifts between years are often map noise, and oil palm can count as trees or crops.'));
}

function terrain(l: SiteData): Node {
  const t = l.terrain;
  if (!t) return block('Terrain', note(l.failed.has('terrain') ? 'Elevation could not be loaded.' : 'Loading…'));
  // The elevation data holds sea-floor depths offshore, so water is left out.
  const map = l.cover.get(l.coverYears[l.coverYears.length - 1]);
  const g = l.grid!;
  const inside = l.inside(g), land = (v: Float32Array) => sampleOn(g, t.grid, v).map((x, i) => (map?.[i] === 1 || inside?.[i] === 0 ? NaN : x));
  const e = stats(land(t.elevation)), slope = land(t.slope), s = stats(slope);
  if (!e || !s) return block('Terrain', note('This site is all water.'));
  const add = keep('Terrain'), steps = SLOPES.map((c): [typeof c, Area] => [c, area(slope, g.res, (v) => v >= c.from && v < c.to)]).filter(([, x]) => x.ha > 0);
  add('Lowest elevation', e.min, 'm'); add('Highest elevation', e.max, 'm'); add('Average slope', s.mean, 'degrees');
  for (const [c, x] of steps) add(c.name, x.ha, 'ha', x.share);
  return block('Terrain',
    table([
      ['Elevation', '', `${Math.round(e.min).toLocaleString('en')} to ${Math.round(e.max).toLocaleString('en')} m`],
      ['Average slope', '', `${s.mean.toFixed(1)}°`],
      ...steps.map(([c, x]): Line => [c.name, ...both(x)]),
    ]),
    note('Land only, from about 30 m data. Small banks and terraces do not show.'));
}

/** Tree loss of every year. Undefined while loading, null when it did not load. */
export function lossBlock(loss: number[] | null | undefined): HTMLElement {
  if (!loss) return block('Tree loss', note(loss === null ? 'Tree loss could not be loaded.' : 'Loading…'));
  return block('Tree loss', table([
    [el('b', { textContent: `${FIRST_COUNTED} to ${LAST_LOSS}` }), hectares(recentLoss(loss))],
    ...Array.from({ length: LAST_LOSS - FIRST_COUNTED + 1 }, (_, i): Line => [String(LAST_LOSS - i), hectares(loss[LAST_LOSS - i - 2001])]),
    [`2001 to ${FIRST_COUNTED - 1}`, hectares(loss.slice(0, FIRST_COUNTED - 2001).reduce((s, v) => s + v, 0))],
  ]), note(LOSS_NOTE));
}
function treeLoss(loss: number[] | null | undefined) {
  loss?.forEach((v, i) => keep('Tree loss', String(2001 + i))('Tree loss', v, 'ha'));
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
