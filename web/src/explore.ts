/** Test page for free exploring: a draggable photo of one day, with loading times on screen. */
import '@fontsource-variable/instrument-sans';
import './style.css';
import { AttributionControl, Map as GlMap, NavigationControl, ScaleControl } from 'maplibre-gl';
import { $, el } from './dom';
import { longDate, percent } from './format';
import { MAX_LAT, parseLatLon } from './lib/grid';
import { isoDay } from './lib/scenes';
import { FIRST_DAY, isDay, today } from './link';
import { addStreets, BLANK } from './map';
import { MIN_ZOOM, Satellite } from './satellite';
import { bindSearch } from './search';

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
map.addControl(new AttributionControl({ compact: true, customAttribution: 'Contains modified Copernicus Sentinel data' }), 'bottom-right');

const photo = new Satellite(map, phone ? 96e6 : 300e6);

/** The day on show. Only the visitor's own choice changes it, never a drag. */
let day = '';
let mode: 'clearest' | 'exact' = 'clearest';
/** True once the visitor asks for exact dates. Examples have a fixed day without changing this. */
let keepExact = false;
/** The date to look near, or the exact day. */
let asked = today();
let clear: number | null = null;

// Times since the page opened, a place was chosen or a drag ended.
let since = 0, before = 0, what = 'Opening', coarse = 0, sharp = 0, ready = Infinity;
const times: Record<string, string> = {};
function begin(name: string, at = performance.now()) { what = name; since = at; before = photo.bytes; coarse = sharp = 0; settle(); }
/** Right after a change the map has not asked for the new pieces yet, and would look complete. */
function settle() { ready = performance.now() + 100; setTimeout(() => map.triggerRepaint(), 120); }
function measure() {
  const now = performance.now();
  if (sharp || searching || !day || now < ready || map.getZoom() < MIN_ZOOM) return;
  const s = (t: number) => ((t - since) / 1000).toFixed(1);
  if (!coarse && map.isSourceLoaded('coarse')) coarse = now;
  if (map.isSourceLoaded('sharp')) { sharp = now; coarse ||= now; }
  if (coarse) times[what] = `first ${s(coarse)} s, ${sharp ? `sharp ${s(sharp)} s, ${((photo.bytes - before) / 1e6).toFixed(1)} MB` : 'sharpening…'}`;
  $('speed').replaceChildren(...Object.entries(times).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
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
  $('day').querySelector('span')!.textContent = !day ? '' : mode === 'exact' ? 'Exact date' : `Clearest near ${longDate(asked)}${clear === null ? '' : `, ${percent(clear)} clear`}`;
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
  photo.show(d, lon, lat, platform);
  settle();
  say(); notice(); drawDate();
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
  if (p.date) showDay(p.date);
  else if (keepExact) showDay(asked);
  // The last photo belongs to another place, so it goes while the search runs.
  else { photo.hide(); day = ''; void findClearest(mode === 'clearest' ? asked : today()); }
}

/** The day whose cloud message was closed, so it does not come back after every drag. */
let closed = '';
let checking: AbortController | undefined, timer = 0;
function checkSoon() { checking?.abort(); clearTimeout(timer); timer = window.setTimeout(() => void check(), 500); }

/** Explains an empty or cloudy middle of the screen. It offers another date but never takes it. */
async function check() {
  if (!day || searching || map.getZoom() < MIN_ZOOM) return;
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
    if (!searching) say(far ? 'Zoom in, or tap a place, to see satellite images' : '');
    if ((e as { originalEvent?: Event }).originalEvent) { begin('Moving'); if (!far) void drawMonth(); }
  });
  // Close in, a tap could change the date by accident, so it only opens places from far out.
  map.on('click', (e) => { if (map.getZoom() < MIN_ZOOM) { const p = e.lngLat.wrap(); openPlace({ lat: p.lat, lon: p.lng, zoom: CLOSE }); } });
  map.on('render', measure);
  if (phone) map.once('idle', () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
});
