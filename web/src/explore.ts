/** Test page for free exploring: one fixed date per place, with loading times on screen. */
import '@fontsource-variable/instrument-sans';
import './style.css';
import { AttributionControl, Map as GlMap, NavigationControl, ScaleControl } from 'maplibre-gl';
import { $, el } from './dom';
import { longDate } from './format';
import { parseLatLon } from './lib/grid';
import { isDay } from './link';
import { addStreets, BLANK } from './map';
import { MIN_ZOOM, Satellite } from './satellite';

interface Place { name: string; lat: number; lon: number; zoom: number; date: string }
const PLACES: Place[] = [
  { name: 'Nusantara', lat: -0.982, lon: 116.685, zoom: 12, date: '2026-04-21' },
  { name: 'Siak', lat: 0.79, lon: 102.05, zoom: 12, date: '2026-08-07' },
  { name: 'Palangka Raya', lat: -2.21, lon: 113.92, zoom: 12, date: '2026-10-01' },
  { name: 'Berlin', lat: 52.4731, lon: 13.4015, zoom: 12, date: '2026-06-26' },
];

/** "#at=-0.98,116.68&zoom=13&date=2026-04-21" opens any place, for testing. */
function fromHash(): Place | null {
  const p = new URLSearchParams(location.hash.slice(1)), at = parseLatLon(p.get('at') ?? ''), date = p.get('date');
  return at && isDay(date) ? { name: '', ...at, zoom: Number(p.get('zoom')) || 12, date } : null;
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

// Times since the page opened, a place was chosen or a drag ended.
let since = 0, before = 0, what = 'Opening', coarse = 0, sharp = 0;
const times: Record<string, string> = {};
function begin(name: string, at = performance.now()) { what = name; since = at; before = photo.bytes; coarse = sharp = 0; setTimeout(() => map.triggerRepaint(), 120); }
function measure() {
  const now = performance.now();
  // Right after a move the map has not asked for the new pieces yet, and would look complete.
  if (sharp || !map.getSource('sharp') || now - since < 100) return;
  const s = (t: number) => ((t - since) / 1000).toFixed(1);
  if (!coarse && map.isSourceLoaded('coarse')) coarse = now;
  if (map.isSourceLoaded('sharp')) { sharp = now; coarse ||= now; }
  if (coarse) times[what] = `first ${s(coarse)} s, ${sharp ? `sharp ${s(sharp)} s, ${((photo.bytes - before) / 1e6).toFixed(1)} MB` : 'sharpening…'}`;
  $('speed').replaceChildren(...Object.entries(times).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
}

function open(p: Place) {
  photo.show(p.date, p.lon, p.lat);
  $('day').textContent = longDate(p.date);
  $('layers').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === p.name)));
}

function showZoomNote() {
  const s = $('status');
  s.hidden = map.getZoom() >= MIN_ZOOM;
  s.textContent = 'Zoom in to see satellite images';
}

$('layers').append(...PLACES.map((p) => el('button', { type: 'button', textContent: p.name, onclick: () => {
  begin('Opening');
  delete times.Moving;
  map.jumpTo({ center: [p.lon, p.lat], zoom: p.zoom });
  open(p);
} })));
map.once('style.load', () => {
  open(start);
  void addStreets(map);
  map.on('moveend', (e) => { if ((e as { originalEvent?: Event }).originalEvent || sharp) begin(e.originalEvent ? 'Moving' : what); });
  map.on('render', measure);
  map.on('move', showZoomNote);
  if (phone) map.once('idle', () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
});
