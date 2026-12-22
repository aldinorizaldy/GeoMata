import '@fontsource-variable/instrument-sans';
import './style.css';
import { $, el, note } from './dom';
import { makeGrid, MAX_LAT, tileAt, toUtm, isSouth } from './lib/grid';
import { yearsBefore } from './lib/change';
import { Images } from './images';
import { Layers } from './layers';
import { renderReport } from './report';
import { DEFAULT_SIZE, FIRST_DAY, fromHash, isDay, SIZES, toHash, today, type View } from './link';
import { MapView } from './map';
import { bindSearch } from './search';
import { Save } from './save';
import { TrendPanel } from './trend-panel';

const EXAMPLES = [
  { name: 'Siak, Riau', what: 'River town among oil palm', lat: 0.79, lon: 102.05, size: 5000, date: '2026-08-07', layer: 'cover' as const },
  { name: 'Nusantara, East Kalimantan', what: 'Forest turning into a new capital, 2019 to 2026', lat: -0.982, lon: 116.685, size: 5000, date: '2026-04-21', image: 'S2B_50MMD_20260421_0_L2A', compare: '2019-02-27', compareImage: 'S2B_50MMD_20190227_0_L2A', layer: 'photo' as const },
  { name: 'Palangka Raya, Central Kalimantan', what: 'Before and during the October 2026 wildfire smoke', lat: -2.21, lon: 113.92, size: 10_000, date: '2026-10-01', image: 'S2B_49MHT_20261001_0_L2A', compare: '2026-08-12', compareImage: 'S2B_49MHT_20260812_0_L2A', layer: 'photo' as const },
  { name: 'Mount Merapi, Java', what: 'Steep slopes on an active volcano', lat: -7.5407, lon: 110.4457, size: 5000, layer: 'slope' as const },
  { name: 'Tempelhofer Feld, Berlin', what: 'City park on a former airport', lat: 52.4731, lon: 13.4015, size: 2000, layer: 'ndvi' as const },
];

const view = new MapView();
const remember = (part: Partial<View>) => { if (site) { site = { ...site, ...part }; history.replaceState(null, '', toHash(site)); } };
const layers: Layers = new Layers(view, (layer) => remember({ layer }), () => { renderReport(layers); save?.update(); });
const images = new Images(view, layers, (image) => remember({ image }),
  (image) => { if (site) { open({ ...site, image }, false); if (innerWidth <= 760) scrollTo({ top: 0 }); } },
  (compareImage) => { remember({ compareImage, ...(compareImage ? {} : { compare: undefined }) }); });
const trend = new TrendPanel(() => images.place());
let site: View | null = null;
const save: Save | undefined = new Save(layers, trend, () => site);
let size = DEFAULT_SIZE;
let date = today();

/** The day in an image id such as "S2B_50MMD_20260421_0_L2A". */
const imageDay = (id: string) => id.replace(/^\w+?_\w+?_(\d{4})(\d\d)(\d\d)_.*$/, '$1-$2-$3');

const degrees = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(5)}° ${v < 0 ? neg : pos}`;

function showSizes() {
  $('sizes').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.m) === size)));
}

/** Opens a site. `move` is false when only the image changes. */
function open(next: View, move = true, name = '') {
  const { aoi } = next;
  if (Math.abs(aoi.lat) > MAX_LAT) {
    $('results').replaceChildren(note('Satellite images stop near the poles. Pick a place closer to the equator.'));
    return;
  }
  $('results').replaceChildren();
  layers.id = next.layer ?? layers.id;
  if (layers.id === 'change' && !next.compare) layers.id = 'photo';
  $<HTMLInputElement>('cdate').value = next.compare ?? '';
  // A new place needs a new name. Another date or size keeps it.
  if (name || !site || site.aoi.lat.toFixed(5) !== aoi.lat.toFixed(5) || site.aoi.lon.toFixed(5) !== aoi.lon.toFixed(5)) $<HTMLInputElement>('name').value = name;
  site = { ...next, layer: layers.id };
  size = aoi.size;
  date = $<HTMLInputElement>('date').value = next.date;
  showSizes();
  const tile = tileAt(aoi.lon, aoi.lat);
  $('legend').hidden = false;
  if (move) view.showSquare(makeGrid(aoi, tile, 10));
  history.replaceState(null, '', toHash(site));
  const [x, y] = toUtm(tile.zone, isSouth(tile.band), aoi.lon, aoi.lat);
  const facts = [
    ['Centre', `${degrees(aoi.lat, 'N', 'S')}, ${degrees(aoi.lon, 'E', 'W')}`],
    [`UTM ${tile.zone}${isSouth(tile.band) ? 'S' : 'N'}`, `${Math.round(x)} E, ${Math.round(y)} N`],
    ['Area', `${(aoi.size ** 2 / 10_000).toLocaleString('en')} ha`],
  ];
  $('facts').replaceChildren(...facts.map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
  $('site').hidden = false;
  trend.reset(`${aoi.lat} ${aoi.lon} ${aoi.size}`, next.date);
  void images.open(next);
}

function bind() {
  bindSearch((lat, lon, name) => open({ aoi: { lat, lon, size }, date }, true, name));
  const day = $<HTMLInputElement>('date');
  Object.assign(day, { min: FIRST_DAY, max: today(), value: date });
  day.onchange = () => { if (site && isDay(day.value)) open({ aoi: site.aoi, date: day.value, compare: site.compare, compareImage: site.compareImage }, false); };
  const other = $<HTMLInputElement>('cdate');
  Object.assign(other, { min: FIRST_DAY, max: today() });
  const compare = (d: string) => {
    if (!site || !isDay(d)) return;
    other.value = d;
    remember({ compare: d, compareImage: undefined });
    void images.compareWith(d);
  };
  other.onchange = () => compare(other.value);
  // The same day of an earlier year keeps the season equal, so real change stands out.
  $('years').append(...[1, 3, 5].map((n) => el('button', { type: 'button', textContent: `${n} year${n > 1 ? 's' : ''} before`,
    onclick: () => { if (site) { const d = yearsBefore(site.image ? imageDay(site.image) : site.date, n); compare(d < FIRST_DAY ? FIRST_DAY : d); } } })));
  $('stop').onclick = () => { other.value = ''; images.stopComparing(); };
  $('sizes').append(...SIZES.map((m) => {
    const b = el('button', { type: 'button', onclick: () => { size = m; showSizes(); if (site) open({ ...site, aoi: { ...site.aoi, size: m }, image: undefined }); } },
      `${m / 1000} km`, el('small', { textContent: `${(m ** 2 / 10_000).toLocaleString('en')} ha` }));
    b.dataset.m = String(m);
    return b;
  }));
  showSizes();
  const list = $('examples');
  list.className = 'list';
  list.append(...EXAMPLES.map((x) => el('li', {}, el('button', { type: 'button', onclick: () => { open({ aoi: { lat: x.lat, lon: x.lon, size: x.size }, date: x.date ?? today(), image: x.image, compare: x.compare, compareImage: x.compareImage, layer: x.layer }, true, x.name); scrollTo({ top: 0 }); } },
    el('b', { textContent: x.name }), el('span', { textContent: x.what })))));
  $('share').onclick = async () => {
    const b = $('share');
    try { await navigator.clipboard.writeText(location.href); b.textContent = 'Link copied'; } catch { b.textContent = 'Copy it from the address bar'; }
    setTimeout(() => { b.textContent = 'Copy link'; }, 2500);
  };
}

async function start() {
  bind();
  const linked = fromHash(location.hash);
  await view.init(linked ? [linked.aoi.lon, linked.aoi.lat] : [113, -2], linked ? 11 : 3, (lat, lon) => open({ aoi: { lat, lon, size }, date }));
  if (linked) open(linked);
  addEventListener('hashchange', () => { const a = fromHash(location.hash); if (a) open(a); });
}

void start();
