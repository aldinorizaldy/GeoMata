import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import { coverChart, longDate, trendChart } from './charts';
import { makeGrid, MAX_LAT, parseLatLon, toUtm, type Aoi, type Grid, type MgrsTile } from './lib/grid';
import * as ix from './lib/indices';
import { classOf, classShares, CLASSES, landcoverYears, paintClasses, readLandcover } from './lib/landcover';
import { daysBetween, isoDay, listScenes, looksHazy, metas, pickScene, maskFrom, readBand, readClasses, resolveTile, SNOW, WATER, type SceneMeta } from './lib/scenes';
import { readTerrain, type Terrain } from './lib/terrain';
import { periods, vegetationTrend, type TrendPoint } from './lib/trend';
import { MapView, type Picture } from './map';

type LayerId = 'photo' | 'infrared' | 'ndvi' | 'ndwi' | 'ndbi' | 'change' | 'cover' | 'elevation' | 'slope';
const LAYERS: { id: LayerId; name: string; help: string }[] = [
  { id: 'photo', name: 'Photo', help: 'Natural colour from the satellite, 10 m per pixel.' },
  { id: 'infrared', name: 'Infrared', help: 'Healthy plants show bright red. Water is dark.' },
  { id: 'ndvi', name: 'Vegetation', help: 'NDVI. Darker green means denser, healthier plants.' },
  { id: 'ndwi', name: 'Water', help: 'NDWI. Blue areas above 0 are usually open water.' },
  { id: 'ndbi', name: 'Built-up', help: 'NDBI. High over buildings, but also over dry bare soil.' },
  { id: 'change', name: 'Change', help: 'Vegetation index, later date minus earlier date.' },
  { id: 'cover', name: 'Land cover', help: 'Yearly map with eight classes.' },
  { id: 'elevation', name: 'Elevation', help: 'Height above sea level, with hill shading.' },
  { id: 'slope', name: 'Slope', help: 'Steepness in degrees, about 30 m detail.' },
];
const SIZES = [1000, 2000, 5000, 10000];
const EXAMPLES = [
  { name: 'Nusantara, the new capital', what: 'Forest to city, 2019 and 2026', lat: -0.982, lon: 116.685, size: 5000, date: '2026-04-21', compare: '2019-02-27', layer: 'photo' },
  { name: 'Siak, Riau', what: 'A river town ringed by plantations', lat: 0.79, lon: 102.05, size: 5000, date: '2026-08-07', layer: 'ndvi' },
  { name: 'Mount Merapi', what: 'Slope and lava on an active volcano', lat: -7.5407, lon: 110.4457, size: 5000, layer: 'slope' },
  { name: 'Tempelhofer Feld, Berlin', what: 'A park where an airport was', lat: 52.4731, lon: 13.4015, size: 2000, layer: 'ndvi' },
];

interface SceneData { scene: SceneMeta; rgb: Float32Array[]; nir: Float32Array; swir: Float32Array; mask: Uint8Array; classes: Uint16Array; clear: number; hazy: boolean }

interface Site {
  aoi: Aoi; tile?: MgrsTile; grid?: Grid;
  near: SceneMeta[];
  now?: SceneData; then?: SceneData;
  cover: Map<number, Uint8Array>; coverYears: number[]; shares: Map<number, Map<number, number>>; coverError?: string;
  terrain?: Terrain; terrainError?: string;
  trend?: { from: string; to: string; points: TrendPoint[] };
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const pct = (v: number) => (!Number.isFinite(v) ? 'no data' : v > 0 && v < 0.01 ? 'under 1%' : `${Math.round(v * 100)}%`);
const today = () => isoDay(Date.now());
const message = (e: unknown) =>
  e instanceof TypeError ? 'The data archive could not be reached. Check your connection and try again.' : e instanceof Error ? e.message : String(e);

const view = new MapView();
let site: Site | null = null;
let layer: LayerId = 'photo';
let date = today();
let compare = '';
let forced = ''; // A scene the person picked by hand.
let run = 0;
let trendRun = 0;

/* ---------- link ---------- */

function writeLink() {
  if (!site) return;
  const { lon, lat, size } = site.aoi;
  const p = new URLSearchParams({ at: `${lat.toFixed(5)},${lon.toFixed(5)}`, km: String(size / 1000), date, layer });
  if (compare) p.set('compare', compare);
  if (forced) p.set('image', forced);
  history.replaceState(null, '', `#${p.toString().replace('%2C', ',')}`);
}

function readLink(): Aoi | null {
  const p = new URLSearchParams(location.hash.slice(1));
  const at = parseLatLon(p.get('at') ?? '');
  if (!at) return null;
  const isDay = (v: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));
  const size = Number(p.get('km')) * 1000;
  date = isDay(p.get('date')) ? p.get('date')! : today();
  compare = isDay(p.get('compare')) ? p.get('compare')! : '';
  forced = /^\w+$/.test(p.get('image') ?? '') ? p.get('image')! : '';
  layer = LAYERS.find((l) => l.id === p.get('layer'))?.id ?? 'photo';
  return { ...at, size: SIZES.includes(size) ? size : 2000 };
}

/* ---------- loading ---------- */

const say = (t: string, bad = false) => { $('status').textContent = t; $('status').classList.toggle('bad', bad); };

type Photo = Pick<SceneData, 'rgb' | 'mask' | 'classes'>;
const photos = new Map<string, Promise<Photo>>();
const cache = new Map<string, Promise<SceneData>>();

function remember<T>(store: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
  let p = store.get(key);
  if (!p) {
    p = make();
    p.catch(() => store.delete(key));
    store.set(key, p);
    if (store.size > 4) store.delete(store.keys().next().value!);
  }
  return p;
}

const sceneKey = (scene: SceneMeta, g: Grid) => `${scene.id}:${g.x0}:${g.y1}:${g.res}:${g.w}`;

/** The visible bands alone, so there is something to look at while the rest loads. */
const loadPhoto = (scene: SceneMeta, grid: Grid) => remember(photos, sceneKey(scene, grid), async () => {
  const [classes, ...rgb] = await Promise.all([readClasses(scene, grid), ...(['B04', 'B03', 'B02'] as const).map((b) => readBand(scene, b, grid))]);
  return { rgb, classes, mask: maskFrom(classes) };
});

const loadScene = (scene: SceneMeta, grid: Grid) => remember(cache, sceneKey(scene, grid), async (): Promise<SceneData> => {
  const [{ rgb, mask, classes }, nir, swir] = await Promise.all([loadPhoto(scene, grid), readBand(scene, 'B08', grid), readBand(scene, 'B11', grid)]);
  return { scene, rgb, nir, swir, mask, classes, clear: mask.reduce((n, v) => n + v, 0) / mask.length, hazy: ix.isHazy(rgb[2], rgb[0], nir, mask) };
});

const shift = (d: string, days: number) => isoDay(Date.parse(d) + days * 86_400_000);

async function findScene(s: Site, day: string, id = ''): Promise<{ list: SceneMeta[]; scene: SceneMeta }> {
  let list: SceneMeta[] = [];
  // Look further away only when every image close by is cloudy or hazy.
  for (const reach of [45, 180]) {
    const to = shift(day, reach);
    list = await metas(await listScenes(s.tile!, shift(day, -reach), to > today() ? today() : to));
    if (reach > 45) say(`Cloudy or hazy around ${longDate(day)}. Looking further away…`);
    const asked = list.find((m) => m.id === id);
    if (asked) return { list, scene: asked };
    const best = await pickScene(list, s.grid!, day);
    if (best && (reach > 45 || (best.clear > 0.7 && !(await looksHazy(best, s.grid!))))) return { list, scene: best.scene };
  }
  throw new Error(`No usable image within six months of ${longDate(day)}. Try another date.`);
}

async function openSite(aoi: Aoi, fly = true) {
  if (Math.abs(aoi.lat) > MAX_LAT) { document.body.classList.add('open'); $('site').hidden = false; say('Sentinel-2 images stop near the poles. Pick a place closer to the equator.', true); return; }
  const me = ++run;
  trendRun++;
  const s: Site = { aoi, near: [], cover: new Map(), coverYears: [], shares: new Map() };
  site = s;
  document.body.classList.add('open');
  $('intro').hidden = true;
  $('site').hidden = false;
  $('results').replaceChildren();
  $('layers').hidden = $('legend').hidden = $('tags').hidden = true;
  syncControls(); renderScenes(); renderReport(); renderTrend(); writeLink();
  say('Looking up this place…');
  try {
    s.tile = await resolveTile(aoi);
  } catch (e) { if (me === run) say(message(e), true); return; }
  if (me !== run) return;
  s.grid = makeGrid(aoi, s.tile, aoi.size > 5000 ? 20 : 10);
  view.setGrid(s.grid, fly);
  $('layers').hidden = false;
  renderLayers();
  void loadTerrain(s, me);
  const images = loadImages(me);
  void loadCover(s, images);
  await images;
}

async function loadImages(me = ++run) {
  const s = site!;
  say(`Finding a clear image near ${longDate(date)}…`);
  try {
    const [a, b] = await Promise.all([findScene(s, date, forced), compare ? findScene(s, compare) : null]);
    if (me !== run) return;
    s.near = a.list;
    renderScenes(a.scene.id);
    say(`Reading the image from ${longDate(a.scene.date)}…`);
    if (layer === 'photo' && !b) {
      void loadPhoto(a.scene, s.grid!).then((p) => {
        if (me !== run || s.now?.scene.id === a.scene.id || layer !== 'photo') return;
        view.show({ w: s.grid!.w, h: s.grid!.h, smooth: true, px: ix.paintRgb(p.rgb, ix.stretchFor(p.rgb, p.mask)) });
      }).catch(() => { /* loadScene below reports the same failure. */ });
    }
    const [now, then] = await Promise.all([loadScene(a.scene, s.grid!), b ? loadScene(b.scene, s.grid!) : undefined]);
    if (me !== run) return;
    s.now = now; s.then = then;
    if (!then && layer === 'change') layer = 'photo';
    const hidden = (d: SceneData) => 1 - d.clear, most = Math.max(hidden(now), then ? hidden(then) : 0);
    say(`Image from ${longDate(now.scene.date)}${then ? `, compared with ${longDate(then.scene.date)}` : ''}. ${most < 0.01 ? 'No clouds in the square.' : `Cloud or shadow hides ${pct(hidden(now))} of the square${then ? ` (${pct(hidden(then))} on the earlier image)`.replace('earlier', then.scene.date < now.scene.date ? 'earlier' : 'later') : ''}. Hidden ground is left out of the numbers.`}${now.hazy || then?.hazy ? ' Haze on ' + longDate((now.hazy ? now : then!).scene.date) + ' makes plants look less green than they are. Try another date for vegetation numbers.' : ''}`);
  } catch (e) {
    if (me !== run) return;
    s.now = s.then = undefined;
    say(message(e), true);
  }
  renderLayers(); paint(); renderReport();
}

async function loadTerrain(s: Site, me: number) {
  try { s.terrain = await readTerrain(s.grid!); } catch (e) { s.terrainError = message(e); }
  if (s !== site || me > run) return;
  paint(); renderReport();
}

async function loadCover(s: Site, imagesDone: Promise<void>) {
  const show = () => { if (s === site) { paint(); renderReport(); } };
  try {
    s.coverYears = await landcoverYears(s.grid!);
    const get = async (y: number) => { const a = await readLandcover(s.grid!, y); s.cover.set(y, a); s.shares.set(y, classShares(a)); };
    const ys = s.coverYears, ends = [...new Set([ys[ys.length - 1], ys[0]])];
    await Promise.all(ends.map(get));
    show();
    // The years in between only feed the chart, so they wait for the image to finish.
    await imagesDone;
    if (s !== site) return;
    await Promise.all(ys.filter((y) => !ends.includes(y)).map(get));
  } catch (e) { s.coverError = message(e); }
  show();
}

/* ---------- drawing ---------- */

const coverYear = (s: Site, day: string) => {
  const y = Number(day.slice(0, 4)), have = [...s.cover.keys()].sort((a, b) => a - b);
  return have.filter((v) => v <= y).pop() ?? have[0];
};

const indexOf = (d: SceneData, id: LayerId) =>
  ix.masked(id === 'ndvi' ? ix.normDiff(d.nir, d.rgb[0]) : id === 'ndwi' ? ix.normDiff(d.rgb[1], d.nir) : ix.normDiff(d.swir, d.nir), d.mask);

/** Earlier scene first. */
const ordered = (s: Site) => (s.then!.scene.date < s.now!.scene.date ? [s.then!, s.now!] : [s.now!, s.then!]);

const vegetationChange = (s: Site) => { const [a, b] = ordered(s); return ix.subtract(indexOf(b, 'ndvi'), indexOf(a, 'ndvi')); };

/** Values behind the current layer, for the picture and for reading under the pointer. */
function values(s: Site, id: LayerId, d?: SceneData): ArrayLike<number> | null {
  if (id === 'cover') return s.cover.get(coverYear(s, d?.scene.date ?? date)) ?? null;
  if (id === 'elevation') return s.terrain?.elevation ?? null;
  if (id === 'slope') return s.terrain?.slope ?? null;
  if (id === 'change') return s.now && s.then ? vegetationChange(s) : null;
  return d && id !== 'photo' && id !== 'infrared' ? indexOf(d, id) : null;
}

function elevationRamp(s: Site): ix.Ramp {
  const e = ix.stats(s.terrain!.elevation);
  const lo = e?.min ?? 0, hi = Math.max(e?.max ?? 1, lo + 10);
  return { ...ix.RAMPS.elevation, min: lo, max: hi };
}

function picture(s: Site, id: LayerId, d?: SceneData): Picture | null {
  const g = s.grid!;
  if (id === 'photo' || id === 'infrared') {
    if (!d) return null;
    // Each date gets its own brightness: haze on one would otherwise turn the other black.
    const stretch = ix.stretchFor(d.rgb, d.mask);
    if (id === 'photo') return { w: g.w, h: g.h, smooth: true, px: ix.paintRgb(d.rgb, stretch) };
    const bands = [d.nir, d.rgb[0], d.rgb[1]];
    return { w: g.w, h: g.h, smooth: true, px: ix.paintRgb([d.nir.map((v) => v * 0.45), bands[1], bands[2]], stretch) };
  }
  const v = values(s, id, d);
  if (!v) return null;
  if (id === 'cover') return { w: g.w, h: g.h, smooth: false, px: paintClasses(v) };
  if (id === 'elevation' || id === 'slope') {
    const t = s.terrain!;
    return { w: t.grid.w, h: t.grid.h, smooth: true, px: ix.paintRamp(v as Float32Array, id === 'slope' ? ix.RAMPS.slope : elevationRamp(s), id === 'elevation' ? t.shade : undefined) };
  }
  return { w: g.w, h: g.h, smooth: true, px: ix.paintRamp(v as Float32Array, ix.RAMPS[id]) };
}

const canSwipe = (id: LayerId) => !['change', 'elevation', 'slope'].includes(id);

function paint() {
  const s = site;
  if (!s?.grid) return;
  const two = s.now && s.then && canSwipe(layer);
  const [a, b] = two ? ordered(s) : [undefined, s.now];
  const right = picture(s, layer, b), left = a && picture(s, layer, a);
  if (right) view.show(right, left ?? undefined);
  $('tags').hidden = !two || !right;
  if (two) {
    const tag = (d: SceneData) => (layer === 'cover' ? `Land cover ${coverYear(s, d.scene.date)}` : longDate(d.scene.date));
    $('tagA').textContent = tag(a!); $('tagB').textContent = tag(b!);
  }
  renderLegend(s, !!right);
}

function renderLegend(s: Site, ready: boolean) {
  const box = $('legend'), info = LAYERS.find((l) => l.id === layer)!;
  box.hidden = false;
  box.replaceChildren(el('strong', { textContent: info.name }), el('p', { textContent: ready ? info.help : 'Loading…' }));
  if (!ready) return;
  const bar = (r: ix.Ramp, f: (v: number) => string) => {
    const i = el('i', { className: 'ramp' });
    i.style.background = ix.cssRamp(r);
    box.append(i, el('div', { className: 'ends' }, el('span', { textContent: f(r.min) }), el('span', { textContent: f((r.min + r.max) / 2) }), el('span', { textContent: f(r.max) })));
  };
  if (layer === 'cover') {
    const y = coverYear(s, s.now?.scene.date ?? date), sh = s.shares.get(y);
    if (!s.then) box.querySelector('p')!.textContent = `Mapped for ${y}.`;
    const seen = new Set([...(sh?.keys() ?? []), ...(s.then ? s.shares.get(coverYear(s, s.then.scene.date))?.keys() ?? [] : [])]);
    box.append(el('ul', { className: 'keys' }, ...CLASSES.filter((c) => seen.has(c.id)).map((c) => el('li', {}, swatch(c.color), c.name))));
  } else if (layer === 'elevation') bar(elevationRamp(s), (v) => `${Math.round(v)} m`);
  else if (layer === 'slope') bar(ix.RAMPS.slope, (v) => (v >= 40 ? '40°+' : `${v}°`));
  else if (layer === 'change') bar(ix.RAMPS.change, (v) => (v < 0 ? 'Less green' : v > 0 ? 'Greener' : 'Same'));
  else if (layer !== 'photo' && layer !== 'infrared') bar(ix.RAMPS[layer], (v) => String(+v.toFixed(2)));
  box.append(el('output', { id: 'probe' }));
}

const swatch = (c: string) => { const i = el('i', { className: 'swatch' }); i.style.background = c; return i; };

/** Value under the pointer. */
let probeKey = '', probeValues: ArrayLike<number> | null = null;
function probe(lon: number, lat: number) {
  const out = document.getElementById('probe');
  const s = site;
  if (!out || !s?.grid) return;
  const g = layer === 'elevation' || layer === 'slope' ? s.terrain?.grid : s.grid;
  if (!g) return;
  const [x, y] = toUtm(g.zone, g.south, lon, lat);
  const c = Math.floor((x - g.x0) / g.res), r = Math.floor((g.y1 - y) / g.res);
  if (c < 0 || r < 0 || c >= g.w || r >= g.h) { out.textContent = ''; return; }
  const two = s.now && s.then && canSwipe(layer);
  const d = two ? ordered(s)[c / g.w < view.splitAt ? 0 : 1] : s.now;
  const key = `${layer}:${d?.scene.id}:${s.then?.scene.id}:${g.x0}:${g.y1}:${g.w}:${s.cover.size}`;
  if (key !== probeKey) { probeKey = key; probeValues = values(s, layer, d); }
  const v = probeValues?.[r * g.w + c];
  if (v === undefined) return;
  out.textContent = layer === 'cover' ? `Here: ${classOf(v)?.name ?? 'no data'}`
    : !Number.isFinite(v) ? 'Here: hidden by cloud'
      : `Here: ${layer === 'elevation' ? `${Math.round(v)} m` : layer === 'slope' ? `${v.toFixed(0)}°` : v.toFixed(2)}`;
}

/* ---------- panel ---------- */

function syncControls() {
  const s = site!;
  $('sizes').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.m) === s.aoi.size)));
  for (const [id, v] of [['date', date], ['cdate', compare]] as const) { const i = $<HTMLInputElement>(id); i.value = v; i.max = today(); }
  $('cclear').hidden = !compare;
  $<HTMLAnchorElement>('gmaps').href = `https://www.google.com/maps/@?api=1&map_action=map&basemap=satellite&zoom=17&center=${s.aoi.lat.toFixed(5)},${s.aoi.lon.toFixed(5)}`;
}

function renderScenes(current = '') {
  const s = site!, box = $('scenes');
  if (!s.near.length) { box.replaceChildren(); return; }
  const strip = el('div', { className: 'strip' }, ...s.near.map((m) => {
    const b = el('button', { type: 'button', title: m.id },
      el('b', { textContent: new Date(m.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) }), el('span', { textContent: `${Math.round(m.cloud)}% cloud` }));
    b.setAttribute('aria-pressed', String(m.id === current));
    b.onclick = () => { forced = m.id; date = m.date; syncControls(); writeLink(); void loadImages(); };
    return b;
  }));
  box.replaceChildren(el('p', { className: 'note', textContent: 'Images near this date. Cloud is for the whole 110 km scene.' }), strip);
  const cur = strip.querySelector<HTMLElement>('[aria-pressed=true]');
  if (cur) strip.scrollLeft = cur.offsetLeft - strip.clientWidth / 2 + cur.clientWidth / 2;
}

function renderLayers() {
  $('layers').replaceChildren(...LAYERS.filter((l) => l.id !== 'change' || compare).map((l) => {
    const b = el('button', { type: 'button', textContent: l.name, title: l.help });
    b.setAttribute('aria-pressed', String(l.id === layer));
    b.onclick = () => { layer = l.id; renderLayers(); paint(); writeLink(); };
    return b;
  }));
}

interface Fact { group: string; name: string; value: string }

const SLOPES: [string, number, number][] = [['Flat, under 3°', 0, 3], ['Gentle, 3 to 8°', 3, 8], ['Moderate, 8 to 15°', 8, 15], ['Steep, 15 to 30°', 15, 30], ['Very steep, over 30°', 30, 91]];

function sceneFacts(s: Site, d: SceneData): Fact[] {
  const v = indexOf(d, 'ndvi'), w = openWater(s, d), st = ix.stats(v);
  if (!st) return [];
  const snow = ix.share(d.classes, (x) => x === SNOW);
  const group = `Surface on ${longDate(d.scene.date)}`;
  return [
    { group, name: 'Average vegetation index (NDVI)', value: st.mean.toFixed(2) },
    { group, name: 'Green vegetation (NDVI above 0.4)', value: pct(ix.share(v, (x) => x > 0.4)) },
    { group, name: 'Open water', value: s.terrain || s.terrainError ? pct(ix.share(w, (x) => x === 1)) : '…' },
    ...(snow > 0.01 ? [{ group, name: 'Snow (hides plants, lowers NDVI)', value: pct(snow) }] : []),
  ];
}

/**
 * 1 for open water, 0 for other visible ground. Shadows and wet tarmac also pass the index test, so
 * ESA's classification must agree and the ground must be level.
 */
function openWater(s: Site, d: SceneData): Float32Array {
  const g = s.grid!, t = s.terrain;
  return indexOf(d, 'ndwi').map((v, i) => {
    if (!Number.isFinite(v)) return NaN;
    if (v <= 0 || d.classes[i] !== WATER) return 0;
    if (!t) return 1;
    const c = Math.floor((((i % g.w) + 0.5) * g.res) / t.grid.res), r = Math.floor(((Math.floor(i / g.w) + 0.5) * g.res) / t.grid.res);
    return t.slope[Math.min(r, t.grid.h - 1) * t.grid.w + Math.min(c, t.grid.w - 1)] > 8 ? 0 : 1;
  });
}

/** Terrain cells on land. The elevation data holds sea-floor depths offshore, which would skew the numbers. */
function onLand(s: Site, a: Float32Array): Float32Array {
  const g = s.grid!, t = s.terrain!.grid, lc = s.cover.get(coverYear(s, date));
  if (!lc) return a;
  return a.map((v, i) => {
    const c = Math.floor((((i % t.w) + 0.5) * t.res) / g.res), r = Math.floor(((Math.floor(i / t.w) + 0.5) * t.res) / g.res);
    return lc[Math.min(r, g.h - 1) * g.w + Math.min(c, g.w - 1)] === 1 ? NaN : v;
  });
}

function terrainFacts(s: Site): Fact[] {
  const e = ix.stats(onLand(s, s.terrain!.elevation)), sl = onLand(s, s.terrain!.slope), st = ix.stats(sl), group = 'Terrain';
  if (!e || !st) return [];
  return [
    { group, name: 'Elevation', value: `${Math.round(e.min)} to ${Math.round(e.max)} m` },
    { group, name: 'Average slope', value: `${st.mean.toFixed(1)}°` },
    ...SLOPES.map(([name, a, b]) => ({ group, name, value: pct(ix.share(sl, (v) => v >= a && v < b)) })).filter((f) => f.value !== '0%'),
  ];
}

function changeFacts(s: Site): Fact[] {
  const c = vegetationChange(s), [a, b] = ordered(s), group = `Change, ${longDate(a.scene.date)} to ${longDate(b.scene.date)}`;
  const ha = (s.grid!.res ** 2) / 10_000;
  const area = (t: (v: number) => boolean) => { const n = c.reduce((k, v) => k + (Number.isFinite(v) && t(v) ? 1 : 0), 0); return `${Math.round(n * ha).toLocaleString('en')} ha (${pct(ix.share(c, t))})`; };
  if (!ix.stats(c)) return [{ group, name: 'Clouds hide the square on one of the dates', value: 'no data' }];
  return [
    { group, name: 'Clearly less green (NDVI down over 0.2)', value: area((v) => v < -0.2) },
    { group, name: 'Clearly greener (NDVI up over 0.2)', value: area((v) => v > 0.2) },
    { group, name: 'Ground visible on both dates', value: pct(ix.share(c.map((v) => (Number.isFinite(v) ? 1 : 0)), (v) => v === 1)) },
  ];
}

const table = (facts: Fact[]) => el('table', {}, el('tbody', {}, ...facts.map((f) => el('tr', {}, el('th', { scope: 'row', textContent: f.name }), el('td', { textContent: f.value })))));
const block = (title: string, ...kids: Node[]) => el('div', { className: 'block' }, el('h2', { textContent: title }), ...kids);
const waiting = (t = 'Loading…') => el('p', { className: 'note', textContent: t });

function coverBlock(s: Site): HTMLElement {
  const ys = [...s.shares.keys()].sort((a, b) => a - b), a = ys[0], b = ys[ys.length - 1];
  if (!ys.length) return block('Land cover', waiting(s.coverError));
  const A = s.shares.get(a)!, B = s.shares.get(b)!;
  const rows = CLASSES.filter((c) => A.has(c.id) || B.has(c.id)).sort((p, q) => (B.get(q.id) ?? 0) - (B.get(p.id) ?? 0));
  if (!rows.length) return block('Land cover', waiting('This place is not on the land cover map.'));
  return block('Land cover',
    el('table', { className: 'cover' },
      el('thead', {}, el('tr', {}, el('th', { textContent: 'Class' }), el('th', { textContent: String(a) }), el('th', { textContent: String(b) }))),
      el('tbody', {}, ...rows.map((c) => el('tr', {}, el('th', { scope: 'row' }, swatch(c.color), c.name), el('td', { textContent: pct(A.get(c.id) ?? 0) }), el('td', { textContent: pct(B.get(c.id) ?? 0) }))))),
    ...(ys.length > 2 ? [coverChart(s.shares)] : []),
    waiting('A shift of a few percent between years is often map noise, not real change.'));
}

function renderReport() {
  const s = site!, out: HTMLElement[] = [];
  if (s.now && s.then) { const f = changeFacts(s), [a, b] = ordered(s);
    const gap = daysBetween(a.scene.date, b.scene.date) % 365.25;
    const cautions: string[] = Math.min(gap, 365.25 - gap) > 60 ? ['These dates fall in different seasons, so part of the change may be normal plant growth or dry season. For a fair comparison, pick the same time of year.'] : [];
    if (a.hazy || b.hazy) cautions.unshift('One of these images is hazy, which looks like plant loss. Do not rely on the first number.');
    out.push(block(f[0].group, table(f), ...cautions.map((t) => waiting(t)))); }
  if (s.now) {
    const f = sceneFacts(s, s.now);
    out.push(f.length ? block(f[0].group, table(f)) : block('Surface', waiting('Clouds hide the whole square on this date. Pick another image above.')));
  }
  if (s.grid) {
    out.push(coverBlock(s));
    out.push(block('Terrain', s.terrain ? table(terrainFacts(s)) : waiting(s.terrainError)));
  }
  $('report').replaceChildren(...out);
}

const SPANS = [{ label: '1 year', months: 12, step: 1 }, { label: '2 years', months: 24, step: 1 }, { label: '5 years', months: 60, step: 2 }];

function renderTrend(progress = '') {
  const s = site!, t = s.trend;
  const kids: Node[] = [el('div', { className: 'spans' }, ...SPANS.map((p) => el('button', { type: 'button', textContent: p.label, onclick: () => void runTrend(p.months, p.step) })))];
  if (!t) kids.unshift(waiting('Average vegetation index of the square, up to your chosen date. Reads the clearest image of each period, which takes a little while.'));
  if (progress) kids.push(waiting(progress));
  if (t) {
    kids.push(trendChart(t.points, t.from, t.to));
    if (!progress) {
      kids.push(waiting(t.points.length ? 'Line: average. Band: where most of the square falls. Periods with too much cloud, haze or snow are skipped.' : 'Too cloudy or hazy in every period to draw a trend.'));
      if (t.points.length) kids.push(el('details', {}, el('summary', { textContent: 'Show the numbers' }), table(t.points.map((p) => ({ group: '', name: longDate(p.date), value: p.mean.toFixed(2) })))));
    }
  }
  $('trend').replaceChildren(block('Vegetation over time', ...kids));
}

async function runTrend(months: number, step: number) {
  const s = site!, me = ++trendRun;
  if (!s.tile || !s.grid) return;
  const spans = periods(date, months, step);
  s.trend = { from: spans[0][0], to: spans[spans.length - 1][1], points: [] };
  renderTrend('Reading images…');
  try {
    const points = await vegetationTrend(s.tile, s.grid, spans, (n, p) => {
      if (me === trendRun) { s.trend!.points = p; renderTrend(`Read ${n} of ${spans.length} periods`); }
    }, () => me !== trendRun);
    if (me !== trendRun) return;
    s.trend.points = points;
    renderTrend();
  } catch (e) { if (me === trendRun) { s.trend = undefined; renderTrend(message(e)); } }
}

/* ---------- export ---------- */

function save(name: string, blob: Blob) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const fileName = (ext: string) => `geomata_${site!.aoi.lat.toFixed(4)}_${site!.aoi.lon.toFixed(4)}_${date}.${ext}`;

/** The square with a caption strip. Two dates go side by side. */
function exportCanvas(): HTMLCanvasElement | null {
  const s = site!, snap = view.snapshot();
  if (!snap) return null;
  const side = 1000, pad = 72, both = snap.left ? [snap.left, snap.right] : [snap.right];
  const c = el('canvas', { width: side * both.length + (both.length - 1) * 8, height: side + pad });
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingEnabled = layer !== 'cover';
  both.forEach((p, i) => x.drawImage(p, i * (side + 8), 0, side, side));
  const tag = snap.left ? `${$('tagA').textContent} | ${$('tagB').textContent}`
    : layer === 'cover' ? String(coverYear(s, s.now?.scene.date ?? date)) : ['elevation', 'slope'].includes(layer) ? '' : s.now ? longDate(s.now.scene.date) : '';
  x.fillStyle = '#17332d'; x.font = '600 22px "Archivo Variable", sans-serif';
  x.fillText([LAYERS.find((l) => l.id === layer)!.name, tag, `${s.aoi.lat.toFixed(5)}, ${s.aoi.lon.toFixed(5)}`, `${s.aoi.size / 1000} km square`].filter(Boolean).join('   '), 14, side + 30);
  x.font = '16px "Archivo Variable", sans-serif';
  x.fillText(layer === 'cover' ? 'GeoMata. Land cover: Impact Observatory, Microsoft, Esri (CC BY 4.0)' : ['elevation', 'slope'].includes(layer) ? 'GeoMata. Elevation: Terrain Tiles on AWS' : 'GeoMata. Contains modified Copernicus Sentinel data', 14, side + 56);
  return c;
}

function csv(): string {
  const s = site!, rows: string[][] = [['section', 'item', 'value'], ['Place', 'Latitude', s.aoi.lat.toFixed(5)], ['Place', 'Longitude', s.aoi.lon.toFixed(5)], ['Place', 'Square side (m)', String(s.aoi.size)]];
  const facts = [...(s.now ? sceneFacts(s, s.now) : []), ...(s.then ? sceneFacts(s, s.then) : []), ...(s.now && s.then ? changeFacts(s) : []), ...(s.terrain ? terrainFacts(s) : [])];
  for (const f of facts) rows.push([f.group, f.name, f.value]);
  for (const [y, m] of [...s.shares].sort((a, b) => a[0] - b[0])) for (const [id, v] of m) rows.push([`Land cover ${y}`, classOf(id)!.name, `${(v * 100).toFixed(1)}%`]);
  for (const p of s.trend?.points ?? []) rows.push(['Average NDVI', p.date, p.mean.toFixed(3)]);
  return rows.map((r) => r.map((v) => (/[",]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join(',')).join('\r\n');
}

/* ---------- start ---------- */

async function search(text: string) {
  const box = $('results'), at = parseLatLon(text);
  if (at) { go(at.lat, at.lon); return; }
  if (!text.trim()) return;
  box.replaceChildren(waiting('Searching…'));
  try {
    // One request per submit and no autocomplete, as the Nominatim usage policy asks.
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(text)}`);
    if (!r.ok) throw new Error('Place search is busy. Try again in a moment, or click the map.');
    const hits = (await r.json()) as { display_name: string; lat: string; lon: string }[];
    if (!hits.length) { box.replaceChildren(waiting('No place found. Try a simpler name, or paste coordinates.')); return; }
    box.replaceChildren(el('ul', { className: 'hits' }, ...hits.map((h) => el('li', {}, el('button', { type: 'button', textContent: h.display_name, onclick: () => go(Number(h.lat), Number(h.lon)) })))),
      waiting('Place search © OpenStreetMap contributors'));
  } catch (e) { box.replaceChildren(waiting(e instanceof TypeError ? 'Place search could not be reached. Paste coordinates or click the map.' : message(e))); }
}

function go(lat: number, lon: number) {
  forced = '';
  void openSite({ lat, lon, size: site?.aoi.size ?? 2000 });
}

function bind() {
  $<HTMLFormElement>('search').onsubmit = (e) => { e.preventDefault(); void search($<HTMLInputElement>('q').value); };
  $('examples').append(...EXAMPLES.map((x) => el('li', {}, el('button', {
    type: 'button',
    onclick: () => { layer = x.layer as LayerId; compare = x.compare ?? ''; date = x.date ?? today(); forced = ''; void openSite({ lat: x.lat, lon: x.lon, size: x.size }); },
  }, el('b', { textContent: x.name }), el('span', { textContent: x.what })))));
  $('sizes').append(...SIZES.map((m) => {
    const b = el('button', { type: 'button', textContent: `${m / 1000} km`, onclick: () => { if (site) void openSite({ ...site.aoi, size: m }); } });
    b.dataset.m = String(m);
    return b;
  }));
  $<HTMLInputElement>('date').onchange = (e) => {
    const v = (e.target as HTMLInputElement).value;
    if (!v || v > today()) return;
    date = v; forced = ''; writeLink(); void loadImages();
  };
  const setCompare = (v: string) => {
    if (v > today()) return;
    compare = v;
    if (!v && layer === 'change') layer = 'photo';
    syncControls(); writeLink(); renderLayers(); void loadImages();
  };
  $<HTMLInputElement>('cdate').onchange = (e) => setCompare((e.target as HTMLInputElement).value);
  $('cclear').onclick = () => setCompare('');
  $('share').onclick = async () => {
    const b = $('share');
    try { await navigator.clipboard.writeText(location.href); b.textContent = 'Link copied'; } catch { b.textContent = 'Copy it from the address bar'; }
    setTimeout(() => { b.textContent = 'Copy link'; }, 2500);
  };
  $('png').onclick = () => exportCanvas()?.toBlob((b) => b && save(fileName('png'), b));
  $('csv').onclick = () => save(fileName('csv'), new Blob(['\ufeff', csv()], { type: 'text/csv' }));
  $('print').onclick = async () => {
    document.getElementById('sheet')?.remove();
    $('place').textContent = `${site!.aoi.lat.toFixed(5)}, ${site!.aoi.lon.toFixed(5)}. ${site!.aoi.size / 1000} km square.`;
    const c = exportCanvas();
    if (c) {
      const img = el('img', { id: 'sheet', src: c.toDataURL('image/jpeg', 0.92), alt: 'Current map layer' });
      $('report').before(img);
      await img.decode();
    }
    window.print();
  };
}

async function start() {
  bind();
  const linked = readLink();
  await view.init(linked ? [linked.lon, linked.lat] : [113, -2], linked ? 11 : 3.6, (lon, lat) => go(lat, lon));
  view.map.on('mousemove', (e) => { const p = e.lngLat.wrap(); probe(p.lng, p.lat); });
  if (linked) void openSite(linked);
  window.addEventListener('hashchange', () => { const a = readLink(); if (a) void openSite(a); });
}

void start();
