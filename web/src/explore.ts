/** The front page: explore satellite maps freely, on one date or with a slider between two. */
import '@fontsource-variable/instrument-sans';
import './style.css';
import { AttributionControl, Map as GlMap, NavigationControl, ScaleControl } from 'maplibre-gl';
import { $, el, note } from './dom';
import { EXAMPLES, FIRE_PLACE, type Example } from './examples';
import { longDate, percent, shortDate } from './format';
import { swatch, LAYERS } from './data';
import { differentSeasons, yearsBefore } from './lib/change';
import { MAX_LAT, type Aoi } from './lib/grid';
import { cssRamp, RAMPS } from './lib/indices';
import { CLASSES } from './lib/landcover';
import { clearSaved, savedBytes } from './lib/saved';
import { askDate, type DateChoice } from './askdate';
import { dateForm } from './dateform';
import { nearestPass, trackOf } from './lib/passes';
import { isoDay, spanAround } from './lib/scenes';
import { FIRST_DAY, fromHash, isDay, toHash, today, type Dated } from './link';
import { addStreets, BLANK, readyMap, streetMap } from './map';
import type { Plots } from './plots';
import type { Area } from './area';
import type { Finder } from './finder';
import { bindCustom } from './custom';
import { detailOf, readFormula, titleOf, type Formula } from './lib/formula';
import { coarseRes, Engine, MIN_ZOOM, Satellite } from './satellite';
import { bindSearch } from './search';
import { keepSheet, roomBeside } from './room';
import type { FullHooks } from './full';
import type { MapLayer } from './tiles.worker';

interface Place {
  name?: string; lat: number; lon: number; zoom: number;
  /** Opens this very day. Without it, the clearest near `near`, or near the last date asked for, is found. */
  date?: string; near?: string;
  compare?: string; compareNear?: string;
  layer?: MapLayer; year?: number;
  /** The path of the radar satellite. */
  track?: number;
  /** Of a custom map. */
  formula?: string; range?: [number, number]; above?: number;
  /** The report box to open with. */
  box?: Aoi;
  /** Where the line between the dates starts, in pixels from the middle. */
  line?: number;
  /** Middle latitude of the ready-made pictures. The view itself depends on the height of the screen. */
  picture?: { wide: number; phone: number; /** Their middle longitude on a computer, if not that of the place. */ lon?: number };
  /** What it is an example of, and its small picture. */
  theme?: string; thumb?: string;
  /** Name of the ready-made pictures, and the land cover year in them. */
  still?: string; stillYear?: string;
}
/** The kinds of file with plots that can be opened. */
const PLOT_FILES = '.kml,.kmz,.geojson,.json,.zip,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,application/geo+json,application/zip';
/** The layers as they stand in their menu, each with a few words. */
const GROUPS: [string, [MapLayer, string][]][] = [
  ['Map and satellite', [['map', 'Streets and place names'], ['photo', 'As the eye sees it'], ['radar', 'Sees through cloud'], ['infrared', 'Plants in red'], ['change', 'Between the two dates']]],
  ['Land', [['ndvi', 'How green it is'], ['cover', 'Trees, crops, towns'], ['ndwi', 'Open water'], ['ndbi', 'Built and bare ground']]],
  ['Fire and ground', [['fire', 'Heat and burn marks'], ['elevation', 'Height'], ['slope', 'Steepness'], ['custom', 'Ready or own formula']]],
];
const CLOSE = 12;
/** The latitude for a screen this many pixels high that keeps everything from `top` northwards out of view. */
const below = (lat: number, top: number | undefined, height: number) => (top === undefined ? lat : Math.min(lat, top - ((height / 2 + 25) * 360) / (512 * 2 ** CLOSE)));
/** The middle longitude of an example, for a screen this many pixels wide. */
const across = (x: Example, width: number) => (width <= 760 ? x.lon : Math.max(x.view ?? x.lon, x.left ? x.left.edge + ((width / 2) * 360) / (512 * 2 ** CLOSE) : -180));
const PLACES: Place[] = EXAMPLES.map((x) => ({
  name: x.name, theme: x.theme, thumb: x.thumb, lat: below(x.lat, x.top, innerHeight), lon: across(x, innerWidth), zoom: x.zoom ?? CLOSE, date: x.date, compare: x.compare, layer: x.layer, track: x.track, line: x.line,
  picture: { wide: below(x.lat, x.top, 1080), phone: below(x.lat, x.top, 932), lon: x.left?.still }, still: x.still, stillYear: x.stillYear,
}));
/** Near Palangka Raya, during the fires of October 2026. */
const FIRES: Place = { ...FIRE_PLACE, theme: 'Wildfire 2026', thumb: 'fire', layer: 'fire', still: `${FIRE_PLACE.date}-fire`, picture: { wide: FIRE_PLACE.lat, phone: FIRE_PLACE.lat } };
const OPENING = PLACES.find((p) => p.thumb === 'nusantara')!;

const linkedPlace = (): Place | null => {
  const v = fromHash(location.hash);
  return v && { ...v, date: v.now.day, near: v.now.near, compare: v.then?.day, compareNear: v.then?.near };
};

const linked = linkedPlace(), start = linked ?? OPENING, phone = innerWidth <= 760;
const still = { maxZoom: 18, dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false as const, maxTileCacheSize: phone ? 40 : 150 };
// Before the map, which takes a moment to start. What the first view needs can load meanwhile.
const engine = new Engine(phone ? 96e6 : 300e6, phone ? 50e6 : 200e6);
if (!start.layer || !['map', 'cover', 'elevation', 'slope'].includes(start.layer)) engine.ask({ type: 'soon', layer: start.layer ?? 'photo', date: start.date ?? '', near: start.near ?? today(), today: today(), lon: start.lon, lat: start.lat, res: coarseRes(start.zoom, start.lat) });
const map = new GlMap({ container: 'map', style: BLANK, center: [start.lon, start.lat], zoom: start.zoom, ...still });
map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();
map.addControl(new ScaleControl({}), 'bottom-left');
map.addControl(new AttributionControl({ compact: true, customAttribution: ['Contains modified Copernicus Sentinel data, hosted by Element 84', 'Land cover: Impact Observatory, Microsoft, Esri, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>', 'Tree loss: <a href="https://developers.google.com/earth-engine/datasets/catalog/UMD_hansen_global_forest_change_2025_v1_13" target="_blank" rel="noopener">Hansen, University of Maryland</a>, CC BY 4.0', 'Radar: Sentinel-1 RTC by <a href="https://planetarycomputer.microsoft.com/dataset/sentinel-1-rtc" target="_blank" rel="noopener">Microsoft Planetary Computer</a>, CC BY 4.0', 'Elevation: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain Tiles</a>, SRTM and others', 'A first look, not a survey', '<a href="https://github.com/aldinorizaldy/GeoMata" target="_blank" rel="noopener">Source code</a>'] }), 'bottom-right');
if (!phone) map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');

const base = new Satellite(map, engine);

/** One date on show. Only the visitor's own choice changes it, never a drag. */
interface Shown { day: string; mode: 'clearest' | 'exact'; /** The date to look near, or the exact day. */ asked: string; clear: number | null; hazy: boolean; /** The path of the radar satellite, once known. */ track?: number }
let now: Shown = { day: '', mode: 'clearest', asked: today(), clear: null, hazy: false };
/** The date to compare with, once Compare is open. */
let then: Shown | null = null;
/** The date the panel is about. */
let editing: 'now' | 'then' = 'now';
const at = (which: 'now' | 'then') => (which === 'then' && then ? then : now);
const side = () => at(editing);
const blank = (): Shown => ({ day: '', mode: 'clearest', asked: '', clear: null, hazy: false });
/** True once the visitor asks for exact dates. Examples have a fixed day without changing this. */
let keepExact = false;

let layer: MapLayer = 'photo';
/** What was on show before the street map. Its dates wait there, and reports go on with it. */
let under: MapLayer = 'photo';
const onMap = () => layer === 'map';
const beneath = () => (onMap() ? under : layer);
/** Radar flies on other days than the photo satellite, so it has dates of its own. The photo dates wait here meanwhile. */
const radar = () => beneath() === 'radar';
let photos: { now: Shown; then: Shown | null; /** The radar dates that belong to them. */ with: string } | null = null;
const daysNow = () => `${now.day}|${then?.day ?? ''}`;
/** The photo dates, also while radar is on show. Reports and possible fires are made from photos. */
const photoDates = (): { now: Shown; then: Shown | null } => (!radar() ? { now, then } : photos && (photos.with ? photos.with === daysNow() : searching || !now.day) ? photos : { now: { day: '', mode: 'clearest', asked: now.day || now.asked, clear: null, hazy: false }, then: null });
/** Maps of the ground itself. They need no photo and no date. */
const onGround = (l = layer) => l === 'map' || l === 'cover' || l === 'elevation' || l === 'slope';
let years: number[] = [], year = 0;
/** Lowest and highest height of the colours. Set once per place, so they do not shift while dragging. */
let heights: [number, number] | null = null;
/** The map of your own formula. Its colour ends are set by the first view, and stay while dragging. */
let formula: Formula | null = null, range: [number, number] | null = null, ownRange = false;
/** Hectares are counted above this value in a report. Null is the middle of the colours. */
let above: number | null = null;
let offerFormula = (_: string) => {};
let drawn = false, drawing: AbortController | undefined;

/** The second map, only there while comparing. It lies over the first and is cut off at the slider. */
let over: { map: GlMap; photo: Satellite; ready: Promise<void> } | null = null;
const follow = () => { over?.map.jumpTo({ center: map.getCenter(), zoom: map.getZoom() }); over?.map.redraw(); };
function openOver() {
  if (over) return over;
  $('over').hidden = false;
  const m = new GlMap({ container: 'over', style: BLANK, interactive: false, center: map.getCenter(), zoom: map.getZoom(), ...still });
  over = { map: m, photo: new Satellite(m, engine), ready: new Promise((ok) => { m.once('style.load', () => ok()); }) };
  m.on('render', measure);
  map.on('move', follow);
  return over;
}
function closeOver() {
  if (!over) return;
  map.off('move', follow);
  over.photo.end();
  over.map.remove();
  over = null;
  $('over').hidden = true;
  $('over').replaceChildren();
}

let split = 0.5;
/** Two dates side by side: not on the ground maps, which have no date, nor on Change, which holds both. */
const sliding = () => !!(then?.day && now.day) && !onGround() && layer !== 'change';
function placeSlider() {
  const s = $('swipe'), on = sliding() && drawn && map.getZoom() >= MIN_ZOOM, first = !!then && then.day < now.day;
  s.hidden = $('tags').hidden = !on;
  $('over').style.visibility = on ? 'visible' : 'hidden';
  if (!on) { base.look(0, 1); return; }
  s.style.left = `${split * 100}%`;
  s.setAttribute('aria-valuenow', String(Math.round(split * 100)));
  // The earlier date is always on the left.
  $('over').style.clipPath = first ? `inset(0 ${(1 - split) * 100}% 0 0)` : `inset(0 0 0 ${split * 100}%)`;
  $('tag-a').textContent = shortDate(first ? then!.day : now.day);
  $('tag-b').textContent = shortDate(first ? now.day : then!.day);
  // Only the side in sight loads in full. The rest stays coarse until the slider uncovers it.
  base.look(first ? split : 0, first ? 1 : split);
  over?.photo.look(first ? 0 : split, first ? split : 1);
}

/** The coloured street map is there only while it is chosen. */
const streets = () => void streetMap(map, onMap()).catch((e) => { console.warn(e); if (onMap()) notice('The coloured map did not load. Check your connection and choose Map again.'); });
const FAR = 'Zoom in, or tap a place, to see satellite images';
/** Puts the chosen map on screen. Nothing of the others is loaded. */
async function draw() {
  drawing?.abort();
  const stop = drawing = new AbortController(), l = layer;
  drawn = false;
  // What was finished before is not what loads now.
  coarse = sharp = 0;
  base.hide(); over?.photo.hide();
  placeSlider();
  if (!searching) say();
  streets();
  if (onMap()) { legend(); return; }
  if (map.getZoom() < MIN_ZOOM && !searching) say(FAR);
  if (!onGround() && !now.day) { legend(); return; }
  base.begin(l);
  try {
    legend('Loading…');
    if (l === 'cover') {
      years = await engine.question({ what: 'years', ...middle() }, stop.signal);
      if (!years.length) { legend('No land cover here.'); return; }
      if (!years.includes(year)) year = years[years.length - 1];
    }
    if (l === 'elevation' && !heights) {
      const b = map.getBounds();
      heights = await engine.question({ what: 'heights', west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() }, stop.signal);
    }
    if (l === 'custom' && !range) {
      const b = map.getBounds(), keys = sliding() ? [base.key, over!.photo.key] : [base.key];
      // Nothing to see, such as a fully cloudy screen, still needs a scale.
      range = map.getZoom() < MIN_ZOOM ? [0, 1] : await engine.question({ what: 'range', formula: formula!.text, keys, west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth(), width: map.getContainer().clientWidth }, stop.signal) ?? [0, 1];
    }
    if (sliding()) await over!.ready;
    if (stop.signal.aborted) return;
    drawn = true;
    // The slider goes first, so that neither date loads what the other one covers.
    placeSlider();
    const mine = l === 'custom' ? [...range!, formula!.text].join('_') : '0';
    base.show(l, l === 'cover' ? String(year) : l === 'elevation' ? heights!.join('_') : l === 'change' ? over!.photo.key : mine);
    if (sliding()) { follow(); over!.photo.show(l, mine); }
    settle();
    legend();
    // The first view has set the colours, which the report and the link use too.
    if (l === 'custom') { syncReport(); remember(); }
    if (map.getZoom() >= MIN_ZOOM) say('Loading…', true);
  } catch (e) { if (!stop.signal.aborted) { console.warn(e); legend('This map could not be loaded. Try again.'); } }
}

/** Says what the colours mean. */
function legend(text = '') {
  const box = $('key'), info = LAYERS.find((x) => x.id === layer);
  $('to-layers').querySelector('span')!.textContent = info?.name ?? (formula ? titleOf(formula).name : 'Custom');
  $('maps').querySelectorAll('button').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.id === layer)); if (b.dataset.id === 'change') { const p = photoDates(); b.hidden = !(p.then?.day && p.now.day); } });
  box.hidden = layer === 'photo' || onMap() || (!text && !drawn);
  if (text) { box.replaceChildren(el('p', { textContent: text })); return; }
  if (layer === 'cover') {
    const pick = document.createElement('select');
    pick.setAttribute('aria-label', 'Land cover year');
    pick.append(...[...years].reverse().map((y) => new Option(String(y), String(y), false, y === year)));
    pick.onchange = () => { year = Number(pick.value); begin('New map'); void draw(); syncReport(); remember(); };
    box.replaceChildren(pick, el('ul', {}, ...CLASSES.filter((c) => base.seen.has(c.id)).map((c) => el('li', {}, swatch(c.color), c.name))));
    return;
  }
  if (layer === 'custom') { if (drawn && range) box.replaceChildren(...customKey()); return; }
  const kids: Node[] = [];
  if (layer !== 'infrared' && layer !== 'photo' && layer !== 'fire' && layer !== 'map') {
    const r = layer === 'elevation' ? { ...RAMPS.elevation, min: heights![0], max: heights![1] } : RAMPS[layer], bar = el('i');
    bar.style.background = cssRamp(r);
    const mark = (v: number) => (layer === 'elevation' ? `${Math.round(v).toLocaleString('en')} m` : layer === 'slope' ? (v >= 40 ? '40°+' : `${v}°`)
      : layer === 'radar' ? (v === r.min ? 'Calm water' : v === r.max ? 'Buildings' : '')
      : layer === 'change' ? (v < 0 ? 'Less green' : v > 0 ? 'Greener' : 'Same') : String(+v.toFixed(2)));
    kids.push(el('div', { className: 'scale' }, bar, ...[r.min, (r.min + r.max) / 2, r.max].map((v) => el('span', { textContent: mark(v) }))));
  }
  if (layer === 'change') {
    const [a, b] = [now, then!].sort((p, q) => p.day.localeCompare(q.day)), hazy = [a, b].filter((s) => s.hazy).map((s) => shortDate(s.day));
    kids.push(el('p', { textContent: `Change in NDVI from ${shortDate(a.day)} to ${shortDate(b.day)}. Grey is cloud, shadow, snow or water.` }));
    const warn = [hazy.length && `The image of ${hazy.join(' and ')} is hazy, which can look like change.`, differentSeasons(a.day, b.day) && 'Different seasons: part of the change may be normal growth, harvest or dry season.'].filter(Boolean).join(' ');
    if (warn) kids.push(el('p', { className: 'warn', textContent: warn }));
  } else {
    const more = layer === 'slope' ? (map.getZoom() < 11.5 ? ' From this far out slopes look gentler than they are. Zoom in.' : '') : ['ndvi', 'ndwi', 'ndbi'].includes(layer) ? ' Grey is cloud or shadow.' : '';
    kids.push(el('p', { textContent: info!.help + more }));
  }
  if (layer === 'radar' && then?.day && now.track && then.track && now.track !== then.track) kids.push(el('p', { className: 'warn', textContent: 'These two images look from different sides, so hills and buildings differ without real change.' }));
  if (layer === 'fire') {
    const days = then?.day ? [now.day, then.day].sort() : [now.day];
    kids.push(el('div', { className: 'finds' }, ...days.map((d) => el('button', { type: 'button', textContent: `Find possible fires on this screen${days.length > 1 ? `, ${shortDate(d)}` : ''}`, onclick: () => void findFires(d) }))));
  }
  if (layer === 'elevation') kids.push(el('button', { type: 'button', textContent: 'Fit colours to this view', onclick: () => { heights = null; begin('New map'); void draw(); } }));
  box.replaceChildren(...kids);
}

/** Name, colours and formula of a custom map. The two ends of the colours can be typed. */
function customKey(): Node[] {
  const { name, what: means } = titleOf(formula!), bar = el('i'), wrong = el('p', { className: 'warn', hidden: true });
  bar.style.background = cssRamp(RAMPS.custom);
  const ends = range!.map((v, i) => {
    const e = el('input', { type: 'text', value: String(v) });
    e.setAttribute('autocomplete', 'off');
    e.setAttribute('aria-label', i ? 'Highest value of the colours' : 'Lowest value of the colours');
    e.onchange = () => {
      const [lo, hi] = ends.map((x) => (x.value.trim() ? Number(x.value.replace(',', '.').replace('−', '-')) : NaN));
      wrong.textContent = !Number.isFinite(lo) || !Number.isFinite(hi) ? 'Type a number, such as 0.5.' : lo >= hi ? 'The left value must be lower than the right one.' : '';
      wrong.hidden = !wrong.textContent;
      if (wrong.hidden && (lo !== range![0] || hi !== range![1])) { range = [lo, hi]; ownRange = true; begin('New colours'); void draw(); }
    };
    e.onkeydown = (k) => { if (k.key === 'Enter') e.blur(); };
    return e;
  });
  const hazy = [now, then].some((s) => s?.hazy);
  return [
    el('div', { className: 'scale own' }, bar, ends[0], el('button', { type: 'button', textContent: 'Fit to view', onclick: () => { range = null; ownRange = false; begin('New colours'); void draw(); } }), ends[1]),
    el('div', { className: 'about' }, el('b', { textContent: name }), el('code', { textContent: formula!.text }),
      el('p', { textContent: [means, detailOf(formula!.bands), 'Grey is cloud, shadow or thick smoke. Thinner smoke and haze can make values wrong.'].filter(Boolean).join(' ') })),
    wrong, ...(hazy ? [el('p', { className: 'warn', textContent: 'This image is hazy, so these values may be off.' })] : []),
  ];
}

/** Opens or closes the list of formulas. The map on show stays until one is picked. */
function toggleCustom(open: boolean) {
  $('custom').hidden = !open; $('maps').hidden = open;
  if (open) { hideIntro(); if (opened !== 'layers') menu('layers'); $('layers').scrollTop = 0; }
}

/** Shows a formula as a map, on one date or on both. Answers with what is wrong with it, or nothing. Without `ends` the view sets the colours. */
function showFormula(text: string, ends?: [number, number]): string {
  const f = readFormula(text);
  if (typeof f === 'string') return f;
  toggleCustom(false);
  if (layer === 'custom' && formula?.text === f.text && !ends) return '';
  const last = [formula, range, ownRange, above] as const;
  formula = f; range = ends ?? null; ownRange = !!ends; above = null;
  if (layer === 'custom') { begin('New map'); void draw(); } else void choose('custom').then((ok) => { if (!ok) [formula, range, ownRange, above] = last; });
  return '';
}

/** Counts the changes of place, map and date, so that a longer step can tell that it is out of date. */
let turn = 0;
/** Goes to radar or away from it. The dates change with it, as the two satellites fly on different days. */
async function swap(l: MapLayer) {
  const me = ++turn, from = photoDates();
  search?.abort(); searching = false; say(); notice();
  begin('New map');
  const near = (s: Shown): Shown => ({ day: '', mode: 'clearest', asked: s.day || s.asked, clear: null, hazy: false });
  let left: Shown | null;
  if (l === 'radar') {
    photos = { ...from, with: '' };
    layer = l;
    left = then?.day ? near(then) : null;
    now = near(now);
  } else {
    // Radar dates that were not changed lead back to the same photos.
    const back = from.now.day ? from : null;
    left = back || !then?.day ? null : near(then);
    const was = now;
    photos = null; layer = l; editing = 'now';
    if (!back?.then) { then = null; closeOver(); }
    if (back) {
      if (back.then) setDay('then', back.then);
      setDay('now', back.now);
      drawDate(); void draw(); if (l !== 'fire') checkSoon();
      return;
    }
    now = near(was);
  }
  then = null; closeOver(); editing = 'now';
  base.hide(); drawn = false; placeSlider(); legend(); drawDate();
  // The ground needs no date. It is looked for when a map asks for one.
  if (onGround()) { base.place('', middle().lon, middle().lat); void draw(); return; }
  await findClearest(now.asked);
  if (me === turn && left && now.day) {
    then = left; editing = 'then';
    await findClearest(left.asked);
    if (me !== turn) return;
    const alone = !then?.day;
    if (alone) { then = null; closeOver(); }
    editing = 'now'; drawDate();
    if (alone && !radar()) notice(`Only one clear photo was found near both dates, ${longDate(now.day)}. To compare, choose a second date.`, 'Choose a second date', askSecond);
  }
  if (me === turn && radar() && photos) photos.with = daysNow();
}

/** Asks which photo dates to take, when the map on show has none that can be used. */
function askPhotos(from: MapLayer): Promise<DateChoice> {
  const dated = radar() && !!now.day, days = [...new Set((dated ? [now.day, then?.day] : [now.asked]).filter((d): d is string => !!d))].sort(), here = middle();
  const name = (l: MapLayer) => LAYERS.find((x) => x.id === l)?.name ?? 'Custom';
  return askDate({ days, dated, from: name(from), of: name(layer), taken: async () => (await Promise.all(days.map((d) => engine.question({ what: 'days', from: d, to: d, ...here })))).flat() });
}

/** Goes to a map made from photos, on the very dates of the map on show, or with the date box open and nothing chosen yet. */
function takeDates(l: MapLayer, how: 'keep' | 'own') {
  turn++;
  search?.abort(); searching = false; say(); notice();
  begin('New map');
  const [a, b] = [now, then];
  photos = null; layer = l; editing = 'now';
  if (how === 'keep') {
    if (b?.day) setDay('then', exactly(b.day)); else { then = null; closeOver(); }
    setDay('now', exactly(a.day));
    drawDate(); void draw(); if (l !== 'fire') checkSoon();
    return;
  }
  const open = (s: Shown): Shown => ({ ...exactly(''), asked: s.day || s.asked });
  now = open(a); then = b?.day ? open(b) : null;
  closeOver(); base.hide(); drawn = false; placeSlider(); legend();
  notice('Choose a date to see this map.');
  togglePanel(true, 'now');
}

/** Shows another map. Answers false when the visitor stays on the one that is there. */
async function choose(l: MapLayer): Promise<boolean> {
  toggleCustom(false);
  if (phone) menu();
  if (l === layer) return true;
  if (l === 'map') {
    // Everything stays as it is beneath, so that the way back needs no search.
    turn++; search?.abort(); searching = false; hideIntro(); notice();
    under = layer; layer = l;
    begin('New map'); void draw(); drawDate();
    return true;
  }
  const from = layer;
  layer = beneath();
  if (l === layer && (now.day || onGround() || radar())) {
    begin('New map');
    if (now.day || onGround()) { void draw(); if (l !== 'fire') checkSoon(); } else { streets(); legend(); editing = 'now'; void findClearest(now.asked); }
    drawDate();
    return true;
  }
  // The date never changes to another photo without asking.
  if (l !== 'radar' && !onGround(l) && (radar() ? !photoDates().now.day : !now.day && !searching)) {
    const how = await askPhotos(from);
    if (!how) { layer = from; return false; }
    if (how !== 'find') { takeDates(l, how); streets(); return true; }
  }
  if (from === 'map') void streetMap(map, false);
  if (l === 'radar' || radar()) { await swap(l); return true; }
  const was = onGround();
  layer = l;
  begin('New map');
  // While the ground is on show no photo is looked for, so that may still be to do.
  if (!onGround() && !now.day && !searching) { legend(); editing = 'now'; void findClearest(now.asked); } else void draw();
  if (onGround() !== was) { if (onGround()) notice(); }
  // Fire view does not ask for a clearer date, and the other maps do.
  if (l === 'fire') notice(); else if (!onGround()) checkSoon();
  drawDate();
  return true;
}

// Times since the page opened, a place was chosen or a drag ended. Shown when the address has "?speed".
const timing = new URLSearchParams(location.search).has('speed');
let since = 0, before = 0, what = 'Opening', coarse = 0, sharp = 0, ready = Infinity;
const times: Record<string, string> = {};
function begin(name: string, at = performance.now()) { delete times[name]; what = name; since = at; before = engine.bytes; coarse = sharp = 0; drawTimes(); settle(); }
const drawTimes = () => { if (timing) $('speed').replaceChildren(...Object.entries(times).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v })))); };
/** Right after a change the map has not asked for the new pieces yet, and would look complete. */
function settle() { ready = performance.now() + 100; setTimeout(() => map.triggerRepaint(), 120); }
function measure() {
  const t = performance.now();
  // During a search the old photo is still on show. It must not count as the new one.
  if (sharp || (searching && !guessed) || !drawn || t < ready || map.getZoom() < MIN_ZOOM) return;
  const s = (v: number) => ((v - since) / 1000).toFixed(1), all = sliding() && over ? [base, over.photo] : [base];
  if (!coarse && all.every((m) => m.visible())) coarse = t;
  if (all.every((m) => m.complete('sharp'))) { sharp = t; coarse ||= t; clearTimeout(soon); soon = window.setTimeout(loadAhead, 500); }
  if (coarse && $('status').textContent === 'Loading…') say();
  if (coarse) times[what] = `first ${s(coarse)} s, ${sharp ? `sharp ${s(sharp)} s, ${((engine.bytes - before) / 1e6).toFixed(1)} MB` : 'sharpening…'}`;
  drawTimes();
}

let soon = 0;
/** Loads what may be wanted next, once all on screen is here. Much less on phones, and nothing when the browser is asked to save data. */
function loadAhead() {
  const net = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (net?.saveData || /2g/.test(net?.effectiveType ?? '') || document.hidden || !sharp || !drawn || searching || sliding() || map.isMoving() || map.getZoom() < MIN_ZOOM) return;
  if (phone) base.ahead(2e6, 20e6); else base.ahead(4e6, 60e6);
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
  // On a phone the open date box covers the message, so it says it as well.
  if (text && phone && opened === 'dates') forms[editing].info.textContent = text;
}

/** What the report needs to know, for a box as for a plot. */
const reportHooks: FullHooks = {
  showing: () => { const p = photoDates(); return { radar: radar(), day: p.now.day, asked: p.now.asked, then: p.then?.day || undefined, layer: radar() ? 'photo' : beneath(), year, own: formula && { formula, ends: range, above } }; },
  above: (v) => { above = v; remember(); },
  link: () => linkNow(),
  go: (lng, lat) => { map.easeTo({ center: [lng, lat], zoom: Math.max(14, map.getZoom()), padding: roomBeside($($('plots').hidden ? 'area' : 'plots')) }); },
};
/** The report follows the map that is on show. */
const syncReport = () => { area?.sync(); plots?.sync(); };

/** The report box. Its code loads when first asked for. */
let area: Area | undefined;
async function report(at?: Aoi, make = false) {
  hideIntro(); notice(); menu();
  plots?.close(); finder?.close(); closeHub();
  if (!area) {
    const { Area: Made } = await import('./area');
    area ??= new Made(map, {
      ...reportHooks,
      found: (d, clear, hazy) => { if (radar()) { photos = { now: { ...photoDates().now, day: d, clear, hazy }, then: null, with: daysNow() }; drawDate(); return; } const { lon, lat } = middle(); now = { ...now, day: d, clear, hazy }; base.place(d, lon, lat); drawDate(); },
      moved: () => { remember(); if (!area?.aoi) checkSoon(); },
      compare: () => { if (radar()) void choose('photo').then((ok) => { if (ok && !then?.day && opened !== 'dates') askSecond(); }); else askSecond(); },
    });
  }
  area.open(at);
  if (make) void area.make();
}

/** Looks for possible fires on the screen. Its code loads when first asked for. */
let finder: Finder | undefined;
async function findFires(day: string) {
  if (!finder) { const { Finder: Made } = await import('./finder'); finder ??= new Made(map); }
  hideIntro(); notice(); menu(); toggleCustom(false); area?.close(); plots?.close(); closeHub();
  finder.open(day);
}

/** The place that was opened last, for its name on the button. Dragging far away from it clears the name. */
let home: { lat: number; lon: number; name?: string } = start;
function nameHome(p: typeof home) {
  home = p;
  $('to-place').querySelector('span')!.textContent = p.name ?? 'Search or upload';
}

/** The start of Analyse: which land, or the fires on this screen. */
function openHub() {
  hideIntro(); notice(); menu(); toggleCustom(false);
  area?.close(); plots?.close(); finder?.close();
  $('hub').hidden = false;
  document.body.classList.add('reporting');
  drawHub();
  $('hub').scrollTop = 0;
  $('hub-title').focus();
}
function closeHub() {
  if ($('hub').hidden) return;
  $('hub').hidden = true;
  document.body.classList.remove('reporting');
  checkSoon();
}
function drawHub() {
  const p = photoDates(), days = [p.now.day, p.then?.day].filter((d): d is string => !!d).sort();
  $('hub-fires').replaceChildren(...(days.length ? days.map((d) => el('button', { type: 'button', onclick: () => void findFires(d) }, el('b', { textContent: 'Find possible fires' }), el('span', { textContent: longDate(d) })))
    : [note(radar() ? 'Possible fires are found in photos, not in radar. Choose the Photo or Fire view layer first.' : 'Choose a date first to look for possible fires.')]));
}
/** Goes on where the visitor was: with their plots, or else with the choice of land. */
function analyse() {
  menu();
  if (area?.aoi || !$('plots').hidden || !$('fires').hidden) return;
  if (!$('hub').hidden) return closeHub();
  if (plots?.any) plots.open(); else openHub();
}

/** Opens the choice of a second date. */
function askSecond() { then ??= blank(); hideIntro(); togglePanel(true, 'then'); }

/** "My plots". Its code loads when first asked for. */
let plots: Plots | undefined;
async function myPlots(): Promise<Plots> {
  if (plots) return plots;
  const { Plots: Made } = await import('./plots');
  if (plots) return plots;
  const made = plots = new Made(map, {
    opening: () => { hideIntro(); notice(); menu(); toggleCustom(false); area?.close(); finder?.close(); closeHub(); },
    ...reportHooks,
    show: ([w, s, e, n], padding, images) => {
      const same = !!images && now.day === images.now.date && (then?.day ?? '') === (images.before?.date ?? '');
      const from = middle(), far = Math.hypot(((w + e) / 2 - from.lon) * Math.cos((s * Math.PI) / 180), (n + s) / 2 - from.lat) > 0.3;
      const still = (!images && !far) || same ? !matchMedia('(prefers-reduced-motion: reduce)').matches : false;
      map.fitBounds([[w, s], [e, n]], { padding, maxZoom: 16, duration: still ? 500 : 0 });
      // The dates on show belong to another place, and may not have an image here.
      if (!images && far && map.getZoom() >= MIN_ZOOM) { begin('Opening'); void openHere({ ...middle(), zoom: map.getZoom(), near: today() }); }
      if (!images || same || images.now.date === images.before?.date) return;
      search?.abort(); searching = false;
      begin('Opening');
      // The slider goes to the middle of the plot, not under the panel.
      split = (padding.left + map.getContainer().clientWidth - padding.right) / 2 / map.getContainer().clientWidth;
      if (onGround() || layer === 'change' || radar()) layer = 'photo';
      photos = null; turn++;
      const { before } = images;
      if (before) setDay('then', exactly(before.date), before.platform); else if (then) { then = null; closeOver(); placeSlider(); }
      editing = 'now';
      setDay('now', { ...exactly(images.now.date), hazy: images.now.hazy }, images.now.platform);
      if (before) then!.hazy = before.hazy;
      shown();
    },
  });
  return made;
}

const hideIntro = () => { $('intro-line').hidden = true; remember(); };

/** The address of exactly this view. */
function hashNow(): string {
  const dated = (d: Shown): Dated => ({ day: d.day || undefined, near: d.mode === 'clearest' || !d.day ? d.asked || undefined : undefined });
  // Radar dates under the street map would be read as photo dates.
  const hidden = onMap() && radar();
  return toHash({ ...middle(), zoom: map.getZoom(), now: hidden ? { near: now.day || now.asked } : dated(now), then: then && !hidden ? dated(then) : undefined, layer, track: now.track, year, formula: formula?.text, range: range ?? undefined, above: above ?? undefined, box: area?.aoi ?? undefined });
}
const linkNow = () => new URL(`./${hashNow()}`, location.href).href;

let writing = 0;
/** Keeps the address in step. Browsers allow only so many changes, so it waits a moment. A first visit keeps the plain one. */
function remember() {
  clearTimeout(writing);
  writing = window.setTimeout(() => { if ($('intro-line').hidden) history.replaceState(null, '', location.pathname + location.search + hashNow()); }, 400);
}

/** What the date box says under one of its dates. */
function aboutDate(which: 'now' | 'then'): string {
  const s = at(which);
  if (onMap()) return 'The street map does not depend on a date.';
  if (onGround()) return 'The map on show is of the ground itself. It does not depend on a date.';
  if (searching && editing === which) return radar() ? 'Finding a radar image…' : 'Finding a clear image…';
  if (!s.day) return s.mode === 'exact' ? 'Choose one of these days.' : `Choose a day. The ${radar() ? 'nearest radar' : 'clearest'} image is found for you.`;
  if (s.mode === 'exact') return `On show: ${longDate(s.day)}.`;
  return radar() ? `On show: ${longDate(s.day)}, the radar image nearest to ${longDate(s.asked)}.` : `On show: ${longDate(s.day)}, the clearest near ${longDate(s.asked)}${s.clear === null ? '' : `, ${percent(s.clear)} clear`}.`;
}

function drawDate() {
  const both = !!then, line = (text: string) => el('span', { textContent: text });
  // The earlier date comes first, as on the map.
  const days = then?.day && now.day && !onGround() ? [now.day, then.day].sort() : [];
  $('to-date').querySelector('span')!.replaceChildren(...(days.length ? days.map((d) => line(shortDate(d))) : [line(onGround() ? 'No date needed' : now.day ? shortDate(now.day) : searching ? 'Finding…' : 'Choose a date')]));
  $('to-date').classList.toggle('two', days.length > 0);
  for (const which of ['now', 'then'] as const) forms[which].draw({ mode: at(which).mode, asked: at(which).asked, info: aboutDate(which), most: most[which], radar: radar(), busy: searching && editing !== which });
  $('date-then').hidden = $('uncompare').hidden = !both;
  const year = then && now.day ? [1, 3, 5].find((n) => yearsBefore(now.day, n) === then!.asked) : undefined;
  $('before').querySelectorAll('button').forEach((b) => { b.disabled = !now.day || searching; b.setAttribute('aria-pressed', String(both && b.dataset.years === String(year ?? ''))); });
  syncReport();
  const p = photoDates();
  finder?.sync([p.now.day, p.then?.day ?? '']);
  if (!$('hub').hidden) drawHub();
  remember();
}

const middle = () => { const c = map.getCenter().wrap(); return { lon: c.lng, lat: c.lat }; };

/** Sets a date at the middle of the map without drawing yet. */
function setDay(which: 'now' | 'then', s: Shown, platform?: string) {
  const { lon, lat } = middle();
  if (which === 'now') { now = s; base.place(s.day, lon, lat, platform); } else { then = s; openOver().photo.place(s.day, lon, lat, platform); }
  closed.delete(s.day);
}
/** How the path of the radar satellite is told to the map. */
const path = (track?: number) => (track ? `r${track}` : undefined);

const exactly = (day: string): Shown => ({ day, mode: 'exact', asked: day, clear: null, hazy: false });
/** A date from a link. */
const dated = (day: string, near?: string): Shown => (near ? { ...exactly(day), mode: 'clearest', asked: near } : exactly(day));

/** Shows a date that was chosen or found, on the side the panel is about. */
function showDay(s: Shown, platform?: string) {
  setDay(editing, s, platform);
  shown();
}

function shown() {
  search?.abort();
  searching = false;
  say(); notice(); drawDate();
  void draw();
  void drawMonth(editing, side().day.slice(0, 7));
  // The other calendar marks this day as taken.
  void drawMonth(editing === 'now' ? 'then' : 'now');
  checkSoon();
}

let search: AbortController | undefined, searching = false;
/** The most likely image, as day and satellite, while the search still checks it. */
let guessed = '';
/** The share of cloud that is allowed, or 0 to weigh clear against near by itself. */
const most = { now: 0, then: 0 };

/** Finds the clearest image near a date at the middle of the map, or one clearer than the share `above`. The photo on show stays until then. */
async function findClearest(near: string, above?: number, size?: number) {
  if (radar()) return findPass(near);
  search?.abort();
  const which = editing, limit = most[which];
  let s = side();
  const stop = search = new AbortController(), had = s.day, other = editing === 'then' ? now.day : then?.day;
  searching = true; guessed = '';
  s.mode = 'clearest'; s.asked = near;
  notice(); drawDate();
  say('Finding a clear image…', true);
  try {
    const f = await engine.question({ what: 'find', date: near, today: today(), ...middle(), above, size, most: above === undefined && limit ? limit : undefined }, stop.signal, () => say('Cloudy near this date. Looking further…', true), (day, platform) => {
      // With nothing on show yet, the likely image comes at once. It changes only if the check finds a better one.
      if (had || limit || stop.signal.aborted || !searching || day === other) return;
      guessed = `${day} ${platform}`;
      setDay(which, { day, mode: 'clearest', asked: near, clear: null, hazy: false }, platform);
      s = at(which);
      drawDate(); void draw().then(() => { if (searching && !stop.signal.aborted) say('Checking for the clearest image…', true); });
    });
    if (stop.signal.aborted) return;
    searching = false;
    say();
    if (f === 'no images') return notice('No satellite images here. Sentinel-2 covers land and coasts, not open ocean.');
    if (!f && above !== undefined) { closed.add(had); return notice('No clearer image here within six months.'); }
    if (!f) return notice(`No clear image within six months of ${longDate(near)}. Try another date.`);
    if (f.date === other) return notice(`The clearest image near that date is ${longDate(f.date)}, already on show. Pick a date further away.`);
    // Nothing is as clear as asked. With a photo on show, the visitor decides about the next best one.
    if (limit && above === undefined && (f.clear < 1 - limit || f.hazy)) {
      const best = () => { editing = which; showDay({ day: f.date, mode: 'clearest', asked: near, clear: f.clear, hazy: f.hazy }, f.platform); }, says = `No image within six months has at most ${percent(limit)} cloud and no haze here. The best is ${longDate(f.date)}, ${percent(f.clear)} clear${f.hazy ? ' but hazy' : ''}.`;
      if (had && had !== f.date) return notice(says, `Show ${longDate(f.date)}`, best);
      if (had) { s.clear = f.clear; s.hazy = f.hazy; drawDate(); } else best();
      // The look at the clouds would take this message away again.
      checking?.abort(); clearTimeout(timer);
      return notice(says);
    }
    if (guessed === `${f.date} ${f.platform}`) {
      s.clear = f.clear; s.hazy = f.hazy;
      notice(); drawDate(); void drawMonth(which, f.date.slice(0, 7)); checkSoon();
      if (!sharp) { say('Loading…', true); settle(); }
      return;
    }
    if (f.date === had) { s.clear = f.clear; s.hazy = f.hazy; drawDate(); return notice('This is the clearest image near this date.'); }
    editing = which;
    showDay({ day: f.date, mode: 'clearest', asked: near, clear: f.clear, hazy: f.hazy }, f.platform);
  } catch (e) {
    if (stop.signal.aborted) return;
    console.error(e);
    searching = false;
    say();
    notice('The satellite archive is not answering. Check your connection and try again.', 'Try again', () => { editing = which; void findClearest(near, above, size); });
  }
}

/** Finds the radar image nearest to a date. Cloud does not matter to radar. */
async function findPass(near: string) {
  search?.abort();
  const s = side(), stop = search = new AbortController(), other = editing === 'then' ? now : then, which = editing;
  searching = true; guessed = '';
  s.mode = 'clearest'; s.asked = near;
  notice(); drawDate();
  say('Finding a radar image…', true);
  try {
    let p: { day: string; track: number } | undefined;
    for (const days of [15, 60]) {
      const [from, to] = spanAround(near, days, today());
      p = nearestPass(await engine.question({ what: 'passes', from, to, ...middle() }, stop.signal), near, other?.track, other?.day);
      if (p || stop.signal.aborted) break;
    }
    if (stop.signal.aborted) return;
    searching = false; say(); drawDate();
    if (!p) return notice(`No radar image here within two months of ${longDate(near)}. Try another date.`);
    editing = which;
    showDay({ day: p.day, mode: 'clearest', asked: near, clear: null, hazy: false, track: p.track }, path(p.track));
  } catch (e) {
    if (stop.signal.aborted) return;
    console.error(e);
    searching = false; say(); drawDate();
    notice('The radar archive is not answering. Check your connection and try again.', 'Try again', () => { editing = which; void findPass(near); });
  }
}

/** Offers another radar image where the one on show does not reach. */
async function checkPasses(stop: AbortController) {
  const at = middle();
  for (const which of ['now', 'then'] as const) {
    const s = which === 'now' ? now : then;
    if (!s?.day) continue;
    const here = await engine.question({ what: 'passes', from: s.day, to: s.day, ...at }, stop.signal);
    if (!s.track && here.length) { s.track = trackOf(here, (which === 'now' ? then : now)?.track); legend(); remember(); }
    if (here.some((p) => p.track === s.track)) continue;
    const [from, to] = spanAround(s.day, 60, today()), other = which === 'now' ? then : now;
    const p = here[0] ?? nearestPass(await engine.question({ what: 'passes', from, to, ...at }, stop.signal), s.day, other?.track, other?.day);
    $('notice-close').onclick = () => notice();
    if (!p) return notice('No radar images here around this date.');
    return notice(`The radar image of ${longDate(s.day)} does not reach here.${p.day === s.day ? '' : ` Nearest: ${longDate(p.day)}.`}`, p.day === s.day ? 'Show the one that does' : `Show ${longDate(p.day)}`, () => { editing = which; turn++; begin('New date'); showDay({ ...exactly(p.day), track: p.track }, path(p.track)); });
  }
  if (now.track && then?.track) legend();
  notice();
}

/** Ends the comparison. The second date's downloads stop, and the first one stays as it is. */
function stopComparing() {
  if (!then) return;
  turn++;
  if (editing === 'then' && searching) { search?.abort(); searching = false; say(); }
  then = null; editing = 'now'; most.then = 0;
  closeOver();
  hideIntro(); notice(); menu();
  if (under === 'change') under = 'photo';
  if (layer === 'change') { layer = 'photo'; begin('New map'); void draw(); } else { placeSlider(); legend(); }
  drawDate(); checkSoon();
}

function openPlace(p: Place) {
  if (Math.abs(p.lat) > MAX_LAT) return notice('Satellite images stop near the poles. Pick a place closer to the equator.');
  for (const k in times) delete times[k];
  begin('Opening');
  hideIntro();
  map.jumpTo({ center: [p.lon, p.lat], zoom: p.zoom });
  // Some of the earlier date stays in sight, also on a phone.
  if (p.picture) split = Math.max(0.2, 0.5 + (p.line ?? 0) / innerWidth);
  void openHere(p);
}

const stillUrl = (name: string) => `./opening/${name}-${phone ? 'phone' : 'wide'}.webp?4`;
/** Examples have ready-made pictures, taken from this very map, so they start at once. */
function giveStills(p: Place) {
  if (!p.picture) return;
  const kind = phone ? 'phone' : 'wide', shape = phone ? { w: 480, h: 960 } : { w: 2048, h: 1280 };
  for (const [m, name] of [[base, p.still ?? (p.compare && p.date)], [over?.photo, p.compare]] as const) if (m && name) m.still = { layer: p.layer!, extra: p.stillYear, url: stillUrl(name), lon: (phone ? undefined : p.picture.lon) ?? p.lon, lat: p.picture[kind], zoom: p.zoom, ...shape };
}
let opening = 0;
async function openHere(p: Place) {
  const me = ++opening;
  turn++; photos = null;
  nameHome(p);
  search?.abort(); searching = false; say(); notice(); menu();
  area?.close(); finder?.close(); closeHub();
  heights = null; closed.clear(); toggleCustom(false);
  if (p.layer) layer = p.layer;
  if (p.year) year = p.year;
  // A link to the street map does not say what was beneath it.
  if (p.layer === 'map') under = 'photo';
  if (under === 'change' && !p.compare) under = 'photo';
  if (layer === 'change' && !p.compare) layer = 'photo';
  let broken = '';
  if (p.layer === 'custom') {
    const f = readFormula(p.formula ?? '');
    if (typeof f === 'string') { layer = 'photo'; broken = p.formula ?? ''; } else { formula = f; range = p.range ?? null; ownRange = !!p.range; above = p.above ?? null; }
  } else if (!ownRange) range = null;
  if (!p.compare) { then = null; closeOver(); }
  editing = 'now';
  if (p.date) {
    const way = radar() && p.track ? { track: p.track } : {};
    if (p.compare) setDay('then', { ...dated(p.compare, p.compareNear), ...way }, path(way.track));
    editing = 'now';
    setDay('now', { ...dated(p.date, p.near), ...way }, path(way.track));
    giveStills(p);
    shown();
  } else if (keepExact && !p.near) showDay(exactly(now.day || now.asked));
  // The last photo belongs to another place, so it goes while the search runs.
  else {
    now = { day: '', mode: 'clearest', asked: p.near ?? (now.mode === 'clearest' ? now.asked : today()), clear: null, hazy: false };
    base.hide(); drawn = false; placeSlider(); streets();
    if (onGround()) { base.place('', p.lon, p.lat); giveStills(p); drawDate(); void draw(); } else { legend(); await findClearest(now.asked, undefined, p.box?.size); }
  }
  // An old link can hold a date to compare with whose image still has to be found.
  if (me === opening && !p.compare && p.compareNear && now.day) {
    then = { ...exactly(''), mode: 'clearest', asked: p.compareNear };
    editing = 'then';
    await findClearest(p.compareNear, undefined, p.box?.size);
    if (me === opening && p.layer === 'change' && then?.day) void choose('change');
  }
  // The link's formula does not work. Its box says why, and lets it be mended.
  if (me === opening && broken) { toggleCustom(true); offerFormula(broken); }
  if (me === opening && p.box) void report(p.box, true);
}

/** Days whose cloud message was closed, so it does not come back after every drag. */
const closed = new Set<string>();
let checking: AbortController | undefined, timer = 0;
function checkSoon() { checking?.abort(); clearTimeout(timer); timer = window.setTimeout(() => void check(), 500); }

/** Explains an empty or cloudy middle of the screen. It offers another date but never takes it. */
async function check() {
  if (!now.day || searching || onGround() || map.getZoom() < MIN_ZOOM) return;
  const stop = checking = new AbortController(), at = middle(), b = map.getBounds();
  if (radar()) { await checkPasses(stop).catch((e) => { if (!stop.signal.aborted) console.warn(e); }); return; }
  const width = (b.getEast() - b.getWest()) * 111_320 * Math.cos((at.lat * Math.PI) / 180);
  try {
    for (const which of ['now', 'then'] as const) {
      const date = which === 'now' ? now.day : then?.day;
      if (!date) continue;
      const here = await engine.question({ what: 'here', date, ...at, size: Math.min(10_000, Math.max(1000, width)) }, stop.signal);
      // Fires are often under smoke, and Fire view says itself that smoke hides the ground.
      if (here.covered && (layer === 'fire' || here.clear >= 0.8 || closed.has(date) || !$('intro-line').hidden)) continue;
      if (here.covered) {
        notice(`Cloud or smoke hides ${percent(1 - here.clear)} of this area${then?.day ? ` on ${longDate(date)}` : ''}.`, 'Find a clearer date here', () => { editing = which; begin('New date'); void findClearest(date, here.clear); });
        $('notice-close').onclick = () => { closed.add(date); notice(); checkSoon(); };
        return;
      }
      $('notice-close').onclick = () => notice();
      const near = await engine.question({ what: 'nearest', date, today: today(), ...at }, stop.signal);
      if (near) notice(`No image here on ${longDate(date)}. Nearest: ${longDate(near)}.`, `Show ${longDate(near)}`, () => { editing = which; begin('New date'); showDay(exactly(near)); });
      else notice('No satellite images here. Sentinel-2 covers land and coasts, not open ocean.');
      return;
    }
    notice();
  } catch (e) { if (!stop.signal.aborted) console.warn(e); }
}

const month = { now: '', then: '' }, listing: { now?: AbortController; then?: AbortController } = {};
/** The days of a month with an image over the middle of the map. */
async function drawMonth(which: 'now' | 'then', m = '') {
  const s = at(which), f = forms[which], box = f.days;
  if ($('dates').hidden || s.mode !== 'exact' || (which === 'then' && !then)) return;
  m = month[which] = m || month[which] || (s.day || s.asked || yearsBefore(now.day || today(), 1)).slice(0, 7);
  listing[which]?.abort();
  const stop = listing[which] = new AbortController(), last = isoDay(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0));
  f.title.textContent = new Date(m).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  f.earlier.disabled = m <= FIRST_DAY.slice(0, 7);
  f.later.disabled = m >= today().slice(0, 7);
  box.replaceChildren(el('span', { className: 'note', textContent: 'Finding days with an image here…' }));
  try {
    const span = { from: `${m}-01`, to: last > today() ? today() : last, ...middle() };
    const days = radar() ? [...new Set((await engine.question({ what: 'passes', ...span }, stop.signal)).map((p) => p.day))].sort() : await engine.question({ what: 'days', ...span }, stop.signal);
    const other = which === 'then' ? now.day : then?.day;
    box.replaceChildren(...(days.length ? days.map((d) => {
      const b = el('button', { type: 'button', textContent: String(Number(d.slice(8))), ariaLabel: d === other ? `${longDate(d)}, already the other date` : longDate(d), disabled: d === other, onclick: () => { editing = which; pickDay(d); } });
      b.setAttribute('aria-pressed', String(d === at(which).day));
      return b;
    }) : [el('span', { className: 'note', textContent: 'No images here this month.' })]));
  } catch { if (!stop.signal.aborted) box.replaceChildren(el('span', { className: 'note', textContent: 'The days could not be loaded. Try again.' })); }
}

/** The two dates of the date box. Each has all the controls. */
const formOf = (which: 'now' | 'then') => dateForm(which === 'now' ? 'first date' : 'second date', {
  mode: (to) => {
    const s = at(which);
    if (to === s.mode) return;
    editing = which;
    if (which === 'now') keepExact = to === 'exact';
    if (to === 'clearest' && s.asked) { begin('New date'); void findClearest(s.asked); return; }
    if (searching) { search?.abort(); searching = false; say(); }
    s.mode = to;
    if (to === 'exact') s.asked = s.day || s.asked;
    month[which] = '';
    drawDate(); void drawMonth(which);
  },
  date: (day) => {
    if (!isDay(day)) return;
    editing = which;
    if (at(which).mode === 'exact' || layer === 'fire') { pickDay(day); return; }
    hideIntro(); begin('New date'); void findClearest(day);
  },
  most: (v) => {
    if (v === most[which]) return;
    editing = which;
    most[which] = v; drawDate();
    if (side().asked) { hideIntro(); begin('New date'); void findClearest(side().asked); }
  },
  month: (n) => { const [y, m] = month[which].split('-').map(Number); void drawMonth(which, isoDay(Date.UTC(y, m - 1 + n, 1)).slice(0, 7)); },
});
const forms = { now: formOf('now'), then: formOf('then') };

function pickDay(d: string) {
  if (d === (editing === 'then' ? now.day : then?.day)) return notice('That date is already on show. Pick another one.');
  if (editing === 'now') keepExact = true;
  hideIntro();
  if (phone) menu();
  begin('New date'); turn++;
  // The path is known once the check has seen which one flew here that day.
  showDay(exactly(d), radar() ? path((editing === 'then' ? now : then)?.track) : undefined);
}

/** The menus of the top row. Only one is open at a time. */
const MENUS = { where: 'to-place', dates: 'to-date', layers: 'to-layers', more: 'to-more' };
let opened: keyof typeof MENUS | '' = '';
function menu(name: typeof opened = '') {
  const last = opened;
  opened = name;
  document.body.classList.toggle('choosing', !!name);
  for (const [id, by] of Object.entries(MENUS)) {
    // Closed from inside, the keyboard goes on at the button.
    if (id === last && id !== name && $(id).contains(document.activeElement)) $(by).focus({ preventScroll: true });
    $(id).hidden = id !== name;
    $(by).setAttribute('aria-expanded', String(id === name));
  }
  if (!name) return;
  placeMenu();
  $(name).scrollTop = 0;
  if (name === 'more') void drawSaved();
  if (name === 'layers') void readyMap().catch(() => {});
}
/** Under its own button, where there is room. On a phone it comes up from below. */
function placeMenu() {
  if (!opened) return;
  const m = $(opened), at = $(MENUS[opened]).getBoundingClientRect().left;
  m.style.left = `${Math.max(12, Math.min(at, innerWidth - m.offsetWidth - 12))}px`;
}

/** Opens or closes the date box. For the second date it goes down to that one. */
function togglePanel(open: boolean, which: 'now' | 'then' = 'now') {
  // A search that runs belongs to the date it was started for.
  if (!searching) editing = which;
  if (!open) { menu(); drawDate(); return; }
  if (opened !== 'dates') menu('dates');
  for (const w of ['now', 'then'] as const) {
    const s = at(w);
    // The clearest image skips smoke, and so the fires. In Fire view the day that is picked is the day on show.
    if (layer === 'fire' && !searching && s.mode === 'clearest' && s.day) { s.mode = 'exact'; s.asked = s.day; s.clear = null; }
    month[w] = '';
  }
  drawDate();
  void drawMonth('now'); void drawMonth('then');
  if (which === 'then') $('dates').scrollTo({ top: $('compare').offsetTop - 12, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

/** How much satellite data this device keeps, with a way to remove it. */
async function drawSaved() {
  const mb = Math.round(await savedBytes().catch(() => 0) / 1e6), p = $('saved').querySelector('p')!;
  $('saved').hidden = !mb;
  $('saved-clear').hidden = false;
  p.textContent = `${mb} MB of images you viewed are saved on this device, so the same places open faster next time.`;
}
async function removeSaved() {
  const p = $('saved').querySelector('p')!;
  try {
    await clearSaved();
    $('saved-clear').hidden = true;
    p.textContent = 'Saved images were cleared. New images you view will be saved again.';
  } catch { p.textContent = 'This browser did not clear the images. Clear the data of this site in the browser settings.'; }
}

function bindSlider() {
  const s = $('swipe'), set = (v: number) => { split = Math.min(1, Math.max(0, v)); placeSlider(); };
  s.onpointerdown = (e) => { s.setPointerCapture(e.pointerId); e.preventDefault(); };
  s.onpointermove = (e) => { if (s.hasPointerCapture(e.pointerId)) set(e.clientX / innerWidth); };
  s.onpointerup = () => { if (!$('intro-line').hidden) { hideIntro(); checkSoon(); } };
  s.onkeydown = (e) => { const d = { ArrowLeft: -0.05, ArrowRight: 0.05 }[e.key]; if (d) { set(split + d); e.preventDefault(); } };
}

/** A plot file dropped anywhere on the page. */
function bindDrop() {
  const box = $('drop'), files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  addEventListener('dragover', (e) => { if (files(e)) { e.preventDefault(); box.hidden = false; } });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) box.hidden = true; });
  addEventListener('drop', (e) => { if (!files(e)) return; e.preventDefault(); box.hidden = true; const all = [...e.dataTransfer!.files]; void myPlots().then((p) => p.add(all)); });
}

function bind() {
  const card = (id: string, name: string, what: string, onclick: () => void) => el('button', { type: 'button', className: 'card', onclick }, el('img', { loading: 'lazy', src: `./thumbs/${id}.webp`, alt: '', width: 320, height: 132 }), el('b', { textContent: name }), el('span', { textContent: what }));
  const [first, ...others] = PLACES;
  $('places').append(...[first, FIRES, ...others].map((p) => card(p.thumb!, p.theme!, p.name!, () => openPlace(p))), card('plots', 'Example plots', 'Invented, to try the plot tools', () => void myPlots().then((p) => p.examples())));
  $('maps').append(...GROUPS.map(([name, ids]) => el('div', {}, el('h3', { textContent: name }), el('div', { className: 'cards' }, ...ids.map(([id, what]) => {
    const own = id === 'custom', b = card(id === 'fire' ? 'firelayer' : id, own ? 'Custom' : LAYERS.find((l) => l.id === id)!.name, what, () => { if (own) toggleCustom(true); else void choose(id); });
    b.dataset.id = id;
    return b;
  })))));
  offerFormula = bindCustom(showFormula);
  $('custom-close').onclick = () => toggleCustom(false);
  legend();
  base.onSeen = () => { if (layer === 'cover' && drawn) legend(); };
  bindSearch((lat, lon, name) => openPlace({ lat, lon, name, zoom: CLOSE }));
  bindSlider();
  $('saved-clear').onclick = () => void removeSaved();
  $('to-place').onclick = () => { menu(opened === 'where' ? '' : 'where'); if (opened && !phone) $('q').focus(); };
  $('to-date').onclick = () => togglePanel(opened !== 'dates');
  $('to-layers').onclick = () => { toggleCustom(false); menu(opened === 'layers' ? '' : 'layers'); };
  $('to-more').onclick = () => menu(opened === 'more' ? '' : 'more');
  $('to-analyse').onclick = analyse;
  document.querySelectorAll<HTMLElement>('.menu > .shut').forEach((b) => { b.onclick = () => menu(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && opened) menu(); });
  // The row can take two lines on a narrow screen. What hangs under it moves along.
  new ResizeObserver(() => { document.body.style.setProperty('--bar', `${$('bar').offsetTop + $('bar').offsetHeight}px`); placeMenu(); }).observe($('bar'));
  addEventListener('resize', placeMenu);
  $('date-now').append(forms.now.root); $('date-then').append(forms.then.root);
  $('uncompare').onclick = stopComparing;
  keepSheet($('hub'));
  $('hub-close').onclick = closeHub;
  document.querySelectorAll<HTMLElement>('.to-hub').forEach((b) => { b.onclick = openHub; });
  const file = el('input', { type: 'file', multiple: true, accept: PLOT_FILES, className: 'sr', tabIndex: -1, ariaHidden: 'true' });
  file.onchange = () => { const f = [...file.files ?? []]; file.value = ''; void myPlots().then((p) => p.add(f)); };
  document.body.append(file);
  const all = (name: string, act: () => void) => document.querySelectorAll<HTMLElement>(name).forEach((b) => { b.onclick = act; });
  all('.do-upload', () => file.click());
  all('.do-draw', () => void myPlots().then((p) => p.startDrawing()));
  all('.do-box', () => void report());
  all('.my-plots', () => void myPlots().then((p) => p.open()));
  $('forget').onclick = () => void myPlots().then((p) => { p.open(); void p.forget(); });
  bindDrop();
  // Only set after the visitor asked to remember plots on this device.
  if (localStorage.getItem('geomata-plots')) void myPlots().then((p) => p.restore());
  $('share-view').onclick = async () => {
    const says = $('share-view').querySelector('span')!;
    if (plots?.any) notice('The link shows only the map position and dates. Your plots are not in it.');
    try { await navigator.clipboard.writeText(linkNow()); says.textContent = 'Link copied'; } catch { says.textContent = 'Copy it from the address bar'; }
    setTimeout(() => { says.textContent = ''; }, 2500);
  };
  $('intro-close').onclick = () => { hideIntro(); checkSoon(); };
  // The same day of an earlier year keeps the season equal, so real change stands out.
  $('before').append(...[1, 3, 5].map((n) => { const b = el('button', { type: 'button', textContent: `${n} year${n > 1 ? 's' : ''}`, onclick: () => {
    const d = yearsBefore(now.day, n);
    then ??= blank();
    editing = 'then';
    hideIntro(); if (phone) menu();
    begin('New date'); void findClearest(d < FIRST_DAY ? FIRST_DAY : d);
  } }); b.dataset.years = String(n); return b; }), el('button', { type: 'button', textContent: 'Other', onclick: askSecond }));
  ($('before').lastElementChild as HTMLElement).dataset.years = '';
}

bind();
map.once('style.load', () => {
  void openHere(start);
  // Set after opening, which would hide it. A link to a place needs no introduction.
  $('intro-line').hidden = !!linked;
  void addStreets(map);
  map.on('moveend', (e) => {
    const far = map.getZoom() < MIN_ZOOM;
    map.getCanvas().style.cursor = far && !onMap() ? 'crosshair' : '';
    if (far) { checking?.abort(); clearTimeout(timer); notice(); } else checkSoon();
    if (far && !searching && !onMap()) say(FAR);
    else if (/^Zoom/.test($('status').textContent!)) say();
    placeSlider(); drawDate();
    if (layer === 'slope' && drawn) legend();
    if (home.name && (far || Math.hypot(middle().lon - home.lon, middle().lat - home.lat) > 0.3)) nameHome({ ...home, name: undefined });
    if ((e as { originalEvent?: Event }).originalEvent) { begin('Moving'); if (!far) { void drawMonth('now'); void drawMonth('then'); } }
  });
  // Close in, a tap could change the date by accident, so it only opens places from far out.
  map.on('click', (e) => { if (opened) return menu(); if (finder?.tapped(e.point) || plots?.tapped(e)) return; if (map.getZoom() < MIN_ZOOM && !onMap()) { const p = e.lngLat.wrap(); openPlace({ lat: p.lat, lon: p.lng, zoom: CLOSE }); } });
  map.on('render', measure);
  // The credits open for a few seconds, then stay one tap away. Where they would cover the buttons, they start folded.
  const fold = () => document.querySelector('#map .maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  if (innerWidth <= 1200) { fold(); map.once('sourcedata', () => setTimeout(fold)); map.once('idle', fold); }
  else setTimeout(fold, 5000);
});
addEventListener('hashchange', () => { const p = linkedPlace(); if (p) openPlace(p); });
