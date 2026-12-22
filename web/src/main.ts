import '@fontsource-variable/instrument-sans';
import './style.css';
import { $, el, note } from './dom';
import { makeGrid, MAX_LAT, tileAt, toUtm, isSouth, type Aoi } from './lib/grid';
import { DEFAULT_SIZE, fromHash, SIZES, toHash } from './link';
import { MapView } from './map';
import { bindSearch } from './search';

const EXAMPLES = [
  { name: 'Siak, Riau', what: 'River town among oil palm', lat: 0.79, lon: 102.05, size: 5000 },
  { name: 'Nusantara, East Kalimantan', what: 'Forest turning into a new capital', lat: -0.982, lon: 116.685, size: 5000 },
  { name: 'Mount Merapi, Java', what: 'Steep slopes on an active volcano', lat: -7.5407, lon: 110.4457, size: 5000 },
  { name: 'Tempelhofer Feld, Berlin', what: 'City park on a former airport', lat: 52.4731, lon: 13.4015, size: 2000 },
];

const view = new MapView();
let site: Aoi | null = null;
let size = DEFAULT_SIZE;

const degrees = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(5)}° ${v < 0 ? neg : pos}`;

function showSizes() {
  $('sizes').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.m) === size)));
}

function open(aoi: Aoi) {
  if (Math.abs(aoi.lat) > MAX_LAT) {
    $('results').replaceChildren(note('Satellite images stop near the poles. Pick a place closer to the equator.'));
    return;
  }
  $('results').replaceChildren();
  site = aoi;
  size = aoi.size;
  showSizes();
  const tile = tileAt(aoi.lon, aoi.lat);
  view.showSquare(makeGrid(aoi, tile, 10));
  history.replaceState(null, '', toHash(aoi));
  const [x, y] = toUtm(tile.zone, isSouth(tile.band), aoi.lon, aoi.lat);
  const facts = [
    ['Centre', `${degrees(aoi.lat, 'N', 'S')}, ${degrees(aoi.lon, 'E', 'W')}`],
    [`UTM ${tile.zone}${isSouth(tile.band) ? 'S' : 'N'}`, `${Math.round(x)} E, ${Math.round(y)} N`],
    ['Area', `${(aoi.size ** 2 / 10_000).toLocaleString('en')} ha`],
  ];
  $('facts').replaceChildren(...facts.map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
  $('site').hidden = false;
}

function bind() {
  bindSearch((lat, lon) => open({ lat, lon, size }));
  $('sizes').append(...SIZES.map((m) => {
    const b = el('button', { type: 'button', onclick: () => { size = m; showSizes(); if (site) open({ ...site, size: m }); } },
      `${m / 1000} km`, el('small', { textContent: `${(m ** 2 / 10_000).toLocaleString('en')} ha` }));
    b.dataset.m = String(m);
    return b;
  }));
  showSizes();
  const list = $('examples');
  list.className = 'list';
  list.append(...EXAMPLES.map((x) => el('li', {}, el('button', { type: 'button', onclick: () => { open(x); scrollTo({ top: 0 }); } },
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
  await view.init(linked ? [linked.lon, linked.lat] : [113, -2], linked ? 11 : 3, (lat, lon) => open({ lat, lon, size }));
  if (linked) open(linked);
  addEventListener('hashchange', () => { const a = fromHash(location.hash); if (a) open(a); });
}

void start();
