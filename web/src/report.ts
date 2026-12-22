/** The site numbers, in hectares first. */
import { $, el, note } from './dom';
import { hectares, longDate, percent } from './format';
import { stats } from './lib/indices';
import { CLASSES } from './lib/landcover';
import { SNOW } from './lib/scenes';
import { area, openWater, sampleOn, SLOPES, type Area } from './lib/surface';
import { swatch, type Layers } from './layers';

type Row = [name: string | Node, ...values: string[]];

const both = (a: Area) => [hectares(a.ha), percent(a.share)];

function table(rows: Row[], head?: string[]) {
  return el('table', {},
    ...(head ? [el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { scope: 'col', textContent: h }))))] : []),
    el('tbody', {}, ...rows.map(([name, ...values]) => el('tr', {}, el('th', { scope: 'row' }, name), ...values.map((v) => el('td', { textContent: v }))))));
}

const block = (title: string, ...kids: Node[]) => el('section', {}, el('h2', { textContent: title }), ...kids);

function surface(l: Layers): Node | null {
  const p = l.photo;
  if (!p) return null;
  const title = `Surface on ${longDate(p.scene.date)}`;
  if (l.failed.has('nir')) return block(title, note('The vegetation numbers could not be loaded.'));
  const ndvi = l.index('ndvi'), ndwi = l.index('ndwi');
  if (!ndvi || !ndwi || (!l.terrain && !l.failed.has('terrain'))) return block(title, note('Measuring…'));
  const { res } = p.grid;
  if (!stats(ndvi)) return block(title, note('Cloud hides the whole site on this date.'));
  const slope = l.terrain ? sampleOn(p.grid, l.terrain.grid, l.terrain.slope) : new Float32Array(ndvi.length);
  const water = openWater(ndwi, p.classes, slope), land = stats(ndvi.map((v, i) => (water[i] === 1 ? NaN : v)));
  const seen = Float32Array.from(p.classes, (v, i) => (p.mask[i] ? v : NaN));
  const snow = area(seen, res, (v) => v === SNOW), hidden = p.mask.reduce((n, v) => n + (v ? 0 : 1), 0) * res * res / 10_000;
  return block(title,
    table([
      ['Green vegetation (NDVI over 0.4)', ...both(area(ndvi, res, (v) => v > 0.4))],
      ['Open water', ...both(area(water, res, (v) => v === 1))],
      ...(snow.share > 0.005 ? [['Snow', ...both(snow)] as Row] : []),
      ...(land ? [['Average NDVI on land', '', land.mean.toFixed(2)] as Row] : []),
    ]),
    ...(hidden >= 0.5 ? [note(`Cloud, shadow or missing data hides ${hectares(hidden)}. It is not counted.`)] : []),
    ...(snow.share > 0.005 ? [note('Snow covers plants, so there may be more vegetation than shown.')] : []));
}

function cover(l: Layers): Node {
  if (l.failed.has('cover')) return block('Land cover', note('Land cover could not be loaded for this place.'));
  const first = l.years[0], last = l.years[l.years.length - 1], a = l.cover.get(first), b = l.cover.get(last);
  if (!a || !b) return block('Land cover', note('Loading…'));
  const { res } = l.grid!, ha = (v: Uint8Array, id: number) => area(v, res, (x) => x === id).ha;
  const rows = CLASSES.map((c) => ({ c, from: ha(a, c.id), to: ha(b, c.id) })).filter((r) => r.from || r.to).sort((x, y) => y.to - x.to);
  if (!rows.length) return block('Land cover', note('This place is not on the land cover map.'));
  return block('Land cover',
    table(rows.map((r) => [el('span', {}, swatch(r.c.color), r.c.name), hectares(r.from), hectares(r.to)]), ['Class', String(first), String(last)]),
    note('A yearly map made by a computer model. Small shifts between years are often map noise, and oil palm can count as trees or crops.'));
}

function terrain(l: Layers): Node {
  const t = l.terrain;
  if (!t) return block('Terrain', note(l.failed.has('terrain') ? 'Elevation could not be loaded.' : 'Loading…'));
  // The elevation data holds sea-floor depths offshore, so water is left out.
  const map = l.cover.get(l.years[l.years.length - 1]);
  const g = l.grid!;
  const land = (v: Float32Array) => { const on = sampleOn(g, t.grid, v); return map ? on.map((x, i) => (map[i] === 1 ? NaN : x)) : on; };
  const e = stats(land(t.elevation)), slope = land(t.slope), s = stats(slope);
  if (!e || !s) return block('Terrain', note('This site is all water.'));
  return block('Terrain',
    table([
      ['Elevation', '', `${Math.round(e.min).toLocaleString('en')} to ${Math.round(e.max).toLocaleString('en')} m`],
      ['Average slope', '', `${s.mean.toFixed(1)}°`],
      ...SLOPES.map((c): [typeof c, Area] => [c, area(slope, g.res, (v) => v >= c.from && v < c.to)]).filter(([, a]) => a.ha > 0).map(([c, a]): Row => [c.name, ...both(a)]),
    ]),
    note('Land only, from about 30 m data. Small banks and terraces do not show.'));
}

export function renderReport(l: Layers) {
  $('report').replaceChildren(...(l.grid ? [surface(l), cover(l), terrain(l)].filter((n): n is Node => !!n) : []));
}
