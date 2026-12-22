/** Test page for free exploring: draggable maps of one day, with loading times on screen. */
import '@fontsource-variable/instrument-sans';
import './style.css';
import { AttributionControl, Map as GlMap, NavigationControl, ScaleControl } from 'maplibre-gl';
import { $, el } from './dom';
import { longDate, percent } from './format';
import { swatch, LAYERS } from './layers';
import { MAX_LAT, parseLatLon } from './lib/grid';
import { cssRamp, RAMPS } from './lib/indices';
import { CLASSES } from './lib/landcover';
import { isoDay } from './lib/scenes';
import { FIRST_DAY, isDay, today } from './link';
import { addStreets, BLANK } from './map';
import { MIN_ZOOM, Satellite } from './satellite';
import { bindSearch } from './search';
import type { MapLayer } from './tiles.worker';

interface Place { name?: string; lat: number; lon: number; zoom: number; /** Opens this very day. Without it, the clearest is found. */ date?: string }
const PLACES: Place[] = [
  { name: 'Nusantara', lat: -0.982, lon: 116.685, zoom: 12, date: '2026-04-21' },
  { name: 'Siak', lat: 0.79, lon: 102.05, zoom: 12, date: '2026-08-07' },
  { name: 'Palangka Raya', lat: -2.21, lon: 113.92, zoom: 12, date: '2026-10-01' },
  { name: 'Berlin', lat: 52.4731, lon: 13.4015, zoom: 12, date: '2026-06-26' },
];
const CLOSE = 12;

/** "#at=-0.98,116.68&zoom=13&date=2026-04-21" opens a place, for testing. Without a date it finds the clearest. */
function fromHash(): Place | null {
  const p = new URLSearchParams(location.hash.slice(1)), at = parseLatLon(p.get('at') ?? ''), date = p.get('date');
  return at ? { ...at, zoom: Number(p.get('zoom')) || CLOSE, date: isDay(date) ? date : undefined } : null;
}

const start = fromHash() ?? PLACES[0], phone = innerWidth <= 760;
const map = new GlMap({
  container: 'map', style: BLANK, center: [start.lon, start.lat], zoom: start.zoom, maxZoom: 18,
  dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false, maxTileCacheSize: phone ? 40 : 150,
});
map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();
if (!phone) map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
map.addControl(new ScaleControl({}), 'bottom-left');
map.addControl(new AttributionControl({ compact: true, customAttribution: ['Contains modified Copernicus Sentinel data, hosted by Element 84', 'Land cover: Impact Observatory, Microsoft, Esri, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>', 'Elevation: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain Tiles</a>, SRTM and others'] }), 'bottom-right');

const photo = new Satellite(map, phone ? 96e6 : 300e6);

/** The day on show. Only the visitor's own choice changes it, never a drag. */
let day = '';
let mode: 'clearest' | 'exact' = 'clearest';
/** True once the visitor asks for exact dates. Examples have a fixed day without changing this. */
let keepExact = false;
/** The date to look near, or the exact day. */
let asked = today();
let clear: number | null = null;

let layer: MapLayer = 'photo';
/** Maps of the ground itself. They need no photo and no date. */
const onGround = (l = layer) => l === 'cover' || l === 'elevation' || l === 'slope';
let years: number[] = [], year = 0;
/** Lowest and highest height of the colours. Set once per place, so they do not shift while dragging. */
let heights: [number, number] | null = null;
let drawn = false, drawing: AbortController | undefined;

/** Puts the chosen map on screen. Nothing of the others is loaded. */
async function draw() {
  drawing?.abort();
  const stop = drawing = new AbortController(), l = layer;
  drawn = false;
  photo.hide();
  if (!searching) say();
  if (!onGround() && !day) { legend(); return; }
  try {
    legend('Loading…');
    if (l === 'cover') {
      years = await photo.question({ what: 'years', ...middle() }, stop.signal);
      if (!years.length) { legend('No land cover here.'); return; }
      if (!years.includes(year)) year = years[years.length - 1];
    }
    if (l === 'elevation' && !heights) {
      const b = map.getBounds();
      heights = await photo.question({ what: 'heights', west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() }, stop.signal);
    }
    if (stop.signal.aborted) return;
    photo.show(l, l === 'cover' ? String(year) : l === 'elevation' ? heights!.join('_') : '0');
    drawn = true;
    settle();
    legend();
    if (map.getZoom() >= MIN_ZOOM) say('Loading…', true);
  } catch (e) { if (!stop.signal.aborted) { console.warn(e); legend('This map could not be loaded. Try again.'); } }
}

/** Says what the colours mean. */
function legend(text = '') {
  const box = $('key'), info = LAYERS.find((x) => x.id === layer)!;
  $('maps').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === layer)));
  box.hidden = layer === 'photo' || (!text && !drawn);
  if (text) { box.replaceChildren(el('p', { textContent: text })); return; }
  if (layer === 'cover') {
    const pick = document.createElement('select');
    pick.setAttribute('aria-label', 'Land cover year');
    pick.append(...[...years].reverse().map((y) => new Option(String(y), String(y), false, y === year)));
    pick.onchange = () => { year = Number(pick.value); begin('New map'); void draw(); };
    box.replaceChildren(pick, el('ul', {}, ...CLASSES.filter((c) => photo.seen.has(c.id)).map((c) => el('li', {}, swatch(c.color), c.name))));
    return;
  }
  const kids: Node[] = [];
  if (layer !== 'infrared' && layer !== 'photo') {
    const r = layer === 'elevation' ? { ...RAMPS.elevation, min: heights![0], max: heights![1] } : RAMPS[layer], bar = el('i');
    bar.style.background = cssRamp(r);
    const mark = (v: number) => (layer === 'elevation' ? `${Math.round(v).toLocaleString('en')} m` : layer === 'slope' ? (v >= 40 ? '40°+' : `${v}°`) : String(+v.toFixed(2)));
    kids.push(el('div', { className: 'scale' }, bar, ...[r.min, (r.min + r.max) / 2, r.max].map((v) => el('span', { textContent: mark(v) }))));
  }
  const more = layer === 'slope' ? (map.getZoom() < 11.5 ? ' From this far out slopes look gentler than they are. Zoom in.' : '') : ['ndvi', 'ndwi', 'ndbi'].includes(layer) ? ' Grey is cloud or shadow.' : '';
  kids.push(el('p', { textContent: info.help + more }));
  if (layer === 'elevation') kids.push(el('button', { type: 'button', textContent: 'Fit colours to this view', onclick: () => { heights = null; begin('New map'); void draw(); } }));
  box.replaceChildren(...kids);
}

function choose(l: MapLayer) {
  if (l === layer) return;
  const was = onGround();
  layer = l;
  begin('New map');
  // While the ground is on show no photo is looked for, so that may still be to do.
  if (!onGround() && !day && !searching) { legend(); void findClearest(asked); } else void draw();
  if (onGround() !== was) { if (onGround()) notice(); else checkSoon(); }
  drawDate();
}

// Times since the page opened, a place was chosen or a drag ended.
let since = 0, before = 0, what = 'Opening', coarse = 0, sharp = 0, ready = Infinity;
const times: Record<string, string> = {};
function begin(name: string, at = performance.now()) { delete times[name]; what = name; since = at; before = photo.bytes; coarse = sharp = 0; drawTimes(); settle(); }
const drawTimes = () => $('speed').replaceChildren(...Object.entries(times).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
/** Right after a change the map has not asked for the new pieces yet, and would look complete. */
function settle() { ready = performance.now() + 100; setTimeout(() => map.triggerRepaint(), 120); }
function measure() {
  const now = performance.now();
  if (sharp || !drawn || now < ready || map.getZoom() < MIN_ZOOM) return;
  const s = (t: number) => ((t - since) / 1000).toFixed(1);
  if (!coarse && photo.complete('coarse')) coarse = now;
  if (photo.complete('sharp')) { sharp = now; coarse ||= now; }
  if (coarse && $('status').textContent === 'Loading…') say();
  if (coarse) times[what] = `first ${s(coarse)} s, ${sharp ? `sharp ${s(sharp)} s, ${((photo.bytes - before) / 1e6).toFixed(1)} MB` : 'sharpening…'}`;
  drawTimes();
}

function say(text = '', busy = false) {
  const s = $('status');
  s.hidden = !text; s.textContent = text; s.classList.toggle('busy', busy);
}

function notice(text = '', button = '', act = () => {}) {
  const box = $('notice'), b = $('notice-do');
  box.hidden = !text;
  box.querySelector('p')!.textContent = text;
  b.hidden = !button; b.textContent = button; b.onclick = act;
}

function drawDate() {
  $('day').hidden = false;
  $('day').querySelector('b')!.textContent = day ? longDate(day) : 'Choose a date';
  $('day').querySelector('span')!.textContent = onGround() ? 'Photo date. This map does not use it' : !day ? '' : mode === 'exact' ? 'Exact date' : `Clearest near ${longDate(asked)}${clear === null ? '' : `, ${percent(clear)} clear`}`;
  $('modes').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('date-label').textContent = mode === 'exact' ? 'Day' : 'Find the clearest image near';
  $<HTMLInputElement>('date').value = asked;
  $('month').hidden = mode !== 'exact';
}

const middle = () => { const c = map.getCenter().wrap(); return { lon: c.lng, lat: c.lat }; };

/** Shows exactly this day at the middle of the map. */
function showDay(d: string, how: 'clearest' | 'exact' = 'exact', platform?: string, share: number | null = null) {
  search?.abort();
  searching = false;
  if (d !== day) closed = '';
  day = d; mode = how; clear = share;
  if (how === 'exact') asked = d;
  const { lon, lat } = middle();
  photo.place(d, lon, lat, platform);
  say(); notice(); drawDate();
  void draw();
  drawMonth(d.slice(0, 7));
  checkSoon();
}

let search: AbortController | undefined, searching = false;

/** Finds the clearest image near a date at the middle of the map, or one clearer than the share `above`. The photo on show stays until then. */
async function findClearest(near: string, above?: number) {
  search?.abort();
  const stop = search = new AbortController(), had = day;
  searching = true;
  mode = 'clearest'; asked = near;
  notice(); drawDate();
  say('Finding a clear image…', true);
  try {
    const f = await photo.question({ what: 'find', date: near, today: today(), ...middle(), above }, stop.signal, () => say('Cloudy near this date. Looking further…', true));
    if (stop.signal.aborted) return;
    searching = false;
    say();
    if (f === 'no images') return notice('No satellite images here. Sentinel-2 covers land and coasts, not open ocean.');
    if (!f && above !== undefined) { closed = had; return notice('No clearer image here within six months.'); }
    if (!f) return notice(`No clear image within six months of ${longDate(near)}. Try another date.`);
    if (f.date === had) { clear = f.clear; drawDate(); return notice('This is the clearest image near this date.'); }
    showDay(f.date, 'clearest', f.platform, f.clear);
  } catch (e) {
    if (stop.signal.aborted) return;
    console.error(e);
    searching = false;
    say();
    notice('The satellite archive is not answering. Check your connection and try again.', 'Try again', () => void findClearest(near, above));
  }
}

function openPlace(p: Place) {
  if (Math.abs(p.lat) > MAX_LAT) return notice('Satellite images stop near the poles. Pick a place closer to the equator.');
  for (const k in times) delete times[k];
  begin('Opening');
  $('speed').replaceChildren();
  map.jumpTo({ center: [p.lon, p.lat], zoom: p.zoom });
  openHere(p);
}

function openHere(p: Place) {
  $('places').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === p.name)));
  heights = null;
  if (p.date) showDay(p.date);
  else if (keepExact) showDay(asked);
  // The last photo belongs to another place, so it goes while the search runs.
  else {
    const near = mode === 'clearest' ? asked : today();
    search?.abort(); searching = false; say(); notice();
    photo.hide(); drawn = false; day = '';
    if (onGround()) { mode = 'clearest'; asked = near; photo.place('', p.lon, p.lat); drawDate(); void draw(); } else void findClearest(near);
  }
}

/** The day whose cloud message was closed, so it does not come back after every drag. */
let closed = '';
let checking: AbortController | undefined, timer = 0;
function checkSoon() { checking?.abort(); clearTimeout(timer); timer = window.setTimeout(() => void check(), 500); }

/** Explains an empty or cloudy middle of the screen. It offers another date but never takes it. */
async function check() {
  if (!day || searching || onGround() || map.getZoom() < MIN_ZOOM) return;
  const stop = checking = new AbortController(), date = day, at = middle(), b = map.getBounds();
  const width = (b.getEast() - b.getWest()) * 111_320 * Math.cos((at.lat * Math.PI) / 180);
  try {
    const here = await photo.question({ what: 'here', date, ...at, size: Math.min(10_000, Math.max(1000, width)) }, stop.signal);
    if (here.covered) {
      if (here.clear < 0.8 && closed !== date) notice(`Cloud or smoke hides ${percent(1 - here.clear)} of this area.`, 'Find a clearer date here', () => { begin('New date'); void findClearest(date, here.clear); });
      else if (closed !== date) notice();
      return;
    }
    const near = await photo.question({ what: 'nearest', date, today: today(), ...at }, stop.signal);
    if (near) notice(`No image here on ${longDate(date)}. Nearest: ${longDate(near)}.`, `Show ${longDate(near)}`, () => { begin('New date'); showDay(near); });
    else notice('No satellite images here. Sentinel-2 covers land and coasts, not open ocean.');
  } catch (e) { if (!stop.signal.aborted) console.warn(e); }
}

let month = '', listing: AbortController | undefined;
/** The days of a month with an image over the middle of the map. */
async function drawMonth(m = month) {
  month = m;
  if ($('dates').hidden || mode !== 'exact') return;
  listing?.abort();
  const stop = listing = new AbortController(), box = $('days'), last = isoDay(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0));
  $('month-bar').querySelector('b')!.textContent = new Date(m).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  $<HTMLButtonElement>('earlier').disabled = m <= FIRST_DAY.slice(0, 7);
  $<HTMLButtonElement>('later').disabled = m >= today().slice(0, 7);
  box.replaceChildren(el('span', { className: 'note', textContent: 'Finding days with an image here…' }));
  try {
    const days = await photo.question({ what: 'days', from: `${m}-01`, to: last > today() ? today() : last, ...middle() }, stop.signal);
    box.replaceChildren(...(days.length ? days.map((d) => {
      const b = el('button', { type: 'button', textContent: String(Number(d.slice(8))), ariaLabel: longDate(d), onclick: () => { keepExact = true; begin('New date'); showDay(d); } });
      b.setAttribute('aria-pressed', String(d === day));
      return b;
    }) : [el('span', { className: 'note', textContent: 'No images here this month.' })]));
  } catch { if (!stop.signal.aborted) box.replaceChildren(el('span', { className: 'note', textContent: 'The days could not be loaded. Try again.' })); }
}

function bind() {
  $('places').append(...PLACES.map((p) => el('button', { type: 'button', textContent: p.name, onclick: () => openPlace(p) })));
  $('maps').append(...LAYERS.filter((l) => l.id !== 'change').map((l) => { const b = el('button', { type: 'button', textContent: l.name, onclick: () => choose(l.id as MapLayer) }); b.dataset.id = l.id; return b; }));
  legend();
  photo.onSeen = () => { if (layer === 'cover' && drawn) legend(); };
  bindSearch((lat, lon) => openPlace({ lat, lon, zoom: CLOSE }));
  $('day').onclick = () => {
    const open = $('dates').hidden;
    $('dates').hidden = !open;
    $('day').setAttribute('aria-expanded', String(open));
    if (open) void drawMonth((day || asked).slice(0, 7));
  };
  $('modes').querySelectorAll('button').forEach((b) => { b.onclick = () => {
    if (b.dataset.mode === mode) return;
    keepExact = b.dataset.mode === 'exact';
    if (!keepExact) { begin('New date'); void findClearest(asked); return; }
    search?.abort(); searching = false; say();
    mode = 'exact'; asked = day || asked;
    drawDate();
    void drawMonth(asked.slice(0, 7));
  }; });
  $('notice-close').onclick = () => { closed = day; notice(); };
  const input = $<HTMLInputElement>('date');
  Object.assign(input, { min: FIRST_DAY, max: today() });
  input.onchange = () => {
    if (!isDay(input.value)) return;
    if (mode === 'clearest') { begin('New date'); void findClearest(input.value); return; }
    keepExact = true;
    begin('New date');
    showDay(input.value);
  };
  const step = (n: number) => { const [y, m] = month.split('-').map(Number); void drawMonth(isoDay(Date.UTC(y, m - 1 + n, 1)).slice(0, 7)); };
  $('earlier').onclick = () => step(-1);
  $('later').onclick = () => step(1);
}

bind();
map.once('style.load', () => {
  openHere(start);
  void addStreets(map);
  map.on('moveend', (e) => {
    const far = map.getZoom() < MIN_ZOOM;
    map.getCanvas().style.cursor = far ? 'crosshair' : '';
    if (far) { checking?.abort(); clearTimeout(timer); notice(); } else checkSoon();
    if (far && !searching) say('Zoom in, or tap a place, to see satellite images');
    else if (/^Zoom/.test($('status').textContent!)) say();
    if (layer === 'slope' && drawn) legend();
    if ((e as { originalEvent?: Event }).originalEvent) { begin('Moving'); if (!far) void drawMonth(); }
  });
  // Close in, a tap could change the date by accident, so it only opens places from far out.
  map.on('click', (e) => { if (map.getZoom() < MIN_ZOOM) { const p = e.lngLat.wrap(); openPlace({ lat: p.lat, lon: p.lng, zoom: CLOSE }); } });
  map.on('render', measure);
  if (phone) map.once('idle', () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
});
