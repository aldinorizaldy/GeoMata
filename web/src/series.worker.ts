/**
 * Reads many dates of one place, one after the other, and looks for possible fires. It runs away from the page,
 * so that never freezes. It gets a boundary but no names. Ending this worker stops its downloads and frees its memory.
 */
import { fromColour } from './lib/blocks';
import { BURNED, BurnSeries, HIDDEN } from './lib/burn';
import { findImages } from './lib/catalogue';
import { clearestOf, eachDay, squareFor, type DayImage } from './lib/days';
import { filesFor, spotsIn, type File } from './lib/files';
import { DOUBTS, FIRE_RES, FIRE_VIEW, hotPixels, judge, near, paintFire, SAME_PLACE, type Judged } from './lib/fire';
import { rangeOf, readFormula, runFormula, titleOf, type Formula, type FormulaBand } from './lib/formula';
import { asWhole, epsgOf, NO_DATA, withoutGaps, writeTiff } from './lib/geotiff';
import { toLonLat, toUtm, withRes, type Aoi, type Grid, type MgrsTile } from './lib/grid';
import { echoOn, radarSeries } from './lib/radar';
import { paintEcho } from './lib/echo';
import { hazeOf, HAZY, masked, normDiff, paintRamp, paintRgb, RAMPS, stats, stretchFor, type Stretch } from './lib/indices';
import { landcoverYears, readLandcover } from './lib/landcover';
import type { Kind } from './lib/mapkinds';
import { countBytes } from './lib/meter';
import { inside, xOf, yOf, type Box } from './lib/mosaic';
import { keepFiles, letGo, readSamples } from './lib/raster';
import { isoDay, lookRes, maskFrom, pixelShift, readBand, readClasses, sceneMeta, shareOf, SNOW, WATER, withCloud, withSnow, type Scene, type SceneMeta } from './lib/scenes';
import { monthsIn, needsPhotos, qualityOf, visibleShare, type Day, type Fire, type View, type Wants } from './lib/series';
import { cutOff, maskOn, type Shape } from './lib/shape';
import { area, openWater, sampleOn } from './lib/surface';
import { readTerrain } from './lib/terrain';
import { crc32 } from './lib/zip';
import type { Key } from './lib/text';

export interface Place { grid: Grid; tile: MgrsTile }
export type Task =
  /** The dates of a period, with small pictures, or with the clearest of each month picked. */
  | { type: 'list'; aoi: Aoi; from: string; to: string; res: number; pictures: boolean; monthly: boolean }
  | { type: 'load'; grid: Grid; days: DayImage[]; wants: Wants; shape?: Shape; today: string; /** The visitor's own map: its formula, the ends of its colours and the value to count above, where chosen. */ own?: { text: string; ends: [number, number] | null; above: number | null }; /** Dates read at the same time. */ lanes: number }
  | { type: 'files'; grid: Grid; days: DayImage[]; kinds: Kind[]; /** Name and meaning of each map, in the language of the page. */ words: Partial<Record<Kind, { name: string; about: string; /** Names of the bands, where there are several. */ bands?: string[] }>>; image: string; rights: string; formula?: string; shape?: Shape }
  | { type: 'search'; west: number; south: number; east: number; north: number; date: string };
export type Told =
  | { type: 'bytes'; bytes: number }
  | { type: 'place'; place: Place }
  | { type: 'found'; day: DayImage; small?: Blob }
  | { type: 'day'; day: Day; pics: Partial<Record<View, Blob>>; /** Land that burned since the last clear date. */ marks?: Blob }
  /** A radar image, and how many there will be. */
  | { type: 'echo'; day: string; track: number; pic: Blob; of: number }
  /** Colours of the visitor's own map, the same on every date. */
  | { type: 'scale'; ends: [number, number]; above: number }
  | { type: 'skipped'; date: string }
  | { type: 'file'; kind: Kind; short: string; date: string; id: string; data: Blob; crc: number; about: string; rights: string }
  | { type: 'fires'; fires: Fire[]; checked: string[]; built: boolean; part: number }
  | { type: 'end'; /** Images of the clearest dates. */ picked?: string[]; failed?: number; why?: Key };

const send = (t: Told) => (self as unknown as Worker).postMessage(t);
countBytes((bytes) => send({ type: 'bytes', bytes }));
keepFiles(48);

class Plain extends Error { constructor(readonly why: Key) { super(why); } }

async function twice<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch { await new Promise((ok) => setTimeout(ok, 1200)); return work(); }
}

async function jpeg(px: Uint8ClampedArray, w: number, h: number, type = 'image/jpeg'): Promise<Blob> {
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d')!;
  x.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  // Missing data is light grey, as JPEG has no gaps.
  if (type === 'image/jpeg') { x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#eef0f3'; x.fillRect(0, 0, w, h); }
  // A plot can be a few pixels of this, and JPEG would blur them into each other.
  return c.convertToBlob({ type: w * h <= 90_000 ? 'image/png' : type, quality: 0.88 });
}

/** Red, green and blue from ESA's colour file, as reflectance. A third of the size of the three bands. */
const colour = async (s: Scene, grid: Grid) => (await readSamples(`${s.url}TCI.tif`, grid, [0, 1, 2])).map((b) => Float32Array.from(b, (v) => (v ? fromColour(v) / 10_000 : NaN)));

async function list(t: Extract<Task, { type: 'list' }>) {
  const at = await squareFor(t.aoi, t.from, t.to, t.res);
  if (!at) throw new Plain('noSatellite');
  const { grid, tile } = at;
  send({ type: 'place', place: { grid, tile } });
  const small = withRes(grid, Math.max(40, Math.ceil((grid.w * grid.res) / 160 / 20) * 20));
  const { days, failed } = await eachDay(at.list, grid, async (day) => {
    const picture = t.pictures ? await twice(async () => jpeg(paintRgb(await colour(day.scene, small), { lo: 0, hi: 0.2 }), small.w, small.h)).catch(() => undefined) : undefined;
    letGo(day.scene.url);
    send({ type: 'found', day, small: picture });
  });
  if (!days.length) throw new Plain(failed ? 'archiveSilent2' : 'noneInPeriod');
  if (!t.monthly) return send({ type: 'end', failed });
  const picked = await Promise.all(monthsIn(t.from, t.to).map((m) => clearestOf(days.filter((d) => d.scene.date.startsWith(m)), grid)));
  send({ type: 'end', failed, picked: picked.filter((d) => !!d).map((d) => d.scene.id) });
}

/** Where people live, on a grid. Null when the land cover map does not load. */
async function buildings(g: Grid): Promise<Uint8Array | null> {
  try {
    return await twice(async () => { const years = await landcoverYears(g), v = await readLandcover(g, years[years.length - 1]); return v.map((c) => (c === 7 ? 1 : 0)); });
  } catch (e) { console.warn('Land cover did not load.', e); return null; }
}

const fireAt = (g: Grid, date: string) => (q: Judged): Fire => {
  const [lon, lat] = toLonLat(g.zone, g.south, g.x0 + q.x * g.res, g.y1 - q.y * g.res);
  return { lon, lat, date, pixels: q.cells.length, hectares: (q.cells.length * g.res ** 2) / 10_000, sure: !q.doubt, doubt: q.doubt ? DOUBTS[q.doubt] : '' };
};

async function load(t: Extract<Task, { type: 'load' }>) {
  const { grid, wants, shape } = t, days = [...t.days].sort((a, b) => a.scene.date.localeCompare(b.scene.date));
  const land = withRes(grid, Math.max(FIRE_RES, grid.res)), heat = withRes(grid, FIRE_RES), n = heat.w * heat.h;
  const maps = wants.maps ?? [], has = (v: View) => maps.includes(v), fine = wants.fine ? grid : land;
  const read1 = t.own ? readFormula(t.own.text) : null, formula = has('custom') && read1 && typeof read1 !== 'string' ? read1 : null, onFine = maskOn(shape, fine);
  let ends: [number, number] = t.own?.ends ?? [0, 1], above = 0;
  if (!needsPhotos(wants)) { await echoes(t); return send({ type: 'end' }); }
  const onLand = maskOn(shape, land), onHeat = maskOn(shape, heat), of = (v: Float32Array) => (onLand ? v.filter((_, i) => onLand[i]) : v), classesOf = (v: Uint16Array) => (onLand ? v.filter((_, i) => onLand[i]) : v);
  const [slope, built, tone] = await Promise.all([
    // Without elevation data, water is judged by the other tests alone, as in the report.
    wants.plants ? readTerrain(grid).then((r) => sampleOn(land, r.grid, r.slope)).catch(() => new Float32Array(land.w * land.h)) : null,
    wants.fire ? buildings(heat) : null,
    // One brightness for all dates, from the clearest, so that nothing flickers.
    (async (): Promise<Stretch> => {
      const { scene } = days.reduce((a, b) => (b.clear > a.clear ? b : a)), g = withRes(grid, lookRes(grid));
      const [rgb, classes] = await twice(() => Promise.all([colour(scene, g), readClasses(scene, g)]));
      if (formula) {
        const m = (await sceneMeta(scene))!, v = await twice(() => Promise.all(formula.bands.map((b) => readBand(m, b, g)))), all = masked(runFormula(formula, v), maskFrom(classes));
        // As on the map, water does not set the colours of plant maps.
        if (!t.own!.ends) ends = (titleOf(formula).plants ? rangeOf(all.map((x, i) => (classes[i] === WATER ? NaN : x))) : null) ?? rangeOf(all) ?? [0, 1];
        above = t.own!.above ?? Number(((ends[0] + ends[1]) / 2).toPrecision(3));
        send({ type: 'scale', ends, above });
      }
      const mask = maskFrom(classes), brightest = fromColour(255) / 10_000;
      // Nothing but smoke or cloud: its own brightness would paint the ground black, so a usual one is taken.
      if (shareOf(mask) < 0.1) return { lo: 0, hi: brightest };
      const s = stretchFor(rgb, mask);
      // Room at the bright end, so that smoke does not turn plain white, but white stays white.
      return { lo: s.lo, hi: Math.min(brightest, Math.max(0.16, s.hi * 1.2)) };
    })(),
  ]);
  const read = async ({ scene }: DayImage) => {
    const m = await sceneMeta(scene);
    if (!m) throw new Error('The scene file did not load.');
    // The same file is asked for once, also when several maps need it.
    const asked = new Map<string, Promise<Float32Array>>(), band = (b: FormulaBand, g: Grid) => { const k = `${b} ${g.res} ${g.w}`; if (!asked.has(k)) asked.set(k, readBand(m, b, g)); return asked.get(k)!; };
    const same = land.res === heat.res, sameFine = land.res === fine.res, blue = band('B02', land), red = band('B04', land), classes = readClasses(m, land);
    return Promise.all([
      m, pixelShift(m), has('photo') ? colour(m, grid) : null, classes, blue, red,
      wants.plants ? Promise.all([band('B03', land), band('B08', land)]) : null,
      wants.fire ? Promise.all([band('B8A', heat), band('B11', heat), band('B12', heat), same ? blue : band('B02', heat), same ? red : band('B04', heat), same ? classes : readClasses(m, heat)]) : null,
      Promise.all([
        has('infrared') ? Promise.all([band('B08', fine), band('B04', fine), band('B03', fine)]) : null,
        ...([['ndvi', 'B08', 'B04'], ['ndwi', 'B03', 'B08'], ['ndbi', 'B11', 'B08']] as const).map(([v, a, b]) => (has(v) ? Promise.all([band(a, fine), band(b, fine)]) : null)),
        formula ? Promise.all(formula.bands.map((b) => band(b, fine))) : null,
      ] as const),
      maps.some((v) => v === 'ndvi' || v === 'ndwi' || v === 'ndbi' || v === 'custom') ? (sameFine ? classes : readClasses(m, fine)) : null,
    ]);
  };
  const burn = wants.fire ? new BurnSeries(heat.w, heat.h) : null;
  /** Hot on an earlier date, without a burn there since. A fire leaves burned land behind, a roof does not. */
  const before = new Uint8Array(n);
  let total = 0;
  const next = days.map(() => null as Promise<Awaited<ReturnType<typeof read>>> | null);
  for (let k = 0; k < days.length; k++) {
    for (let j = k; j < Math.min(days.length, k + t.lanes); j++) if (!next[j]) { next[j] = twice(() => read(days[j])); next[j]!.catch(() => {}); }
    const { scene } = days[k];
    try {
      const [meta, shift, rgb, classes, blue, red, plants, hot, made, fineClasses] = await next[k]!, mask = maskFrom(classes);
      const nir = plants?.[1] ?? (hot && land.res === heat.res ? hot[0] : null);
      const inSight = (v: Uint8Array) => shareOf(onLand ? v.filter((_, i) => onLand[i]) : v);
      let seen = inSight(mask);
      const haze = nir ? hazeOf(blue, red, nir, mask) : 0, visible = visibleShare(of(blue), of(red), classesOf(classes));
      let ndvi: Day['ndvi'] = null, cover: Day['cover'] = null;
      // With under a tenth in sight, an average says nothing about the place.
      const all = plants && await withCloud(meta, land, withSnow(classes, blue, red, plants[1]), blue, red), ground = all && maskFrom(all);
      if (ground) seen = inSight(ground);
      if (plants && ground && seen >= 0.1) {
        const water = openWater(masked(normDiff(plants[0], plants[1]), ground), all, slope!);
        const green = of(masked(normDiff(plants[1], red), ground)), wet = of(water), s = stats(green.map((v, i) => (wet[i] === 1 ? NaN : v))), ha = (v: ArrayLike<number>, test: (x: number) => boolean) => area(v, land.res, test).ha;
        cover = { green: ha(green, (v) => v > 0.4), water: ha(wet, (v) => v === 1), snow: ha(classesOf(all), (v) => v === SNOW) };
        ndvi = s && { mean: s.mean, p10: s.p10, p90: s.p90 };
      }
      let fires: Fire[] | null = null, burned: number | null = null, marks: Blob | undefined;
      const pics: Partial<Record<View, Blob>> = {};
      if (hot && burn) {
        const [b8a, b11, b12, b02, b04, scl] = hot, on = hotPixels(b8a, b11, b12), known = b02.some((_, i) => burn.known(i) && (!onHeat || !!onHeat[i])), state = burn.add({ b02, b8a, b11, b12, classes: scl });
        const groups = judge(on, heat.w, heat.h, built, before).filter((g) => !onHeat || g.cells.some((i) => onHeat[i]));
        fires = groups.map(fireAt(heat, scene.date));
        const isNew = state.map((v) => (v === BURNED ? 1 : 0));
        for (const g of judge(on, heat.w, heat.h, null, null)) if (!near(g, burn.ever, heat.w, heat.h, SAME_PLACE)) for (const i of g.cells) before[i] = 1;
        let fresh = 0, ever = 0, visibleNow = 0, inside = 0;
        for (let i = 0; i < n; i++) if (!onHeat || onHeat[i]) { inside++; fresh += isNew[i]; ever += burn.ever[i]; if (state[i] !== HIDDEN) visibleNow++; }
        total = (ever * heat.res ** 2) / 10_000;
        // With almost nothing in sight, "none" would say too much.
        burned = known && (fresh || visibleNow >= 0.1 * inside) ? (fresh * heat.res ** 2) / 10_000 : null;
        const px = new Uint8ClampedArray(n * 4);
        for (let i = 0; i < n; i++) if (isNew[i] && (!onHeat || onHeat[i])) px.set([255, 208, 0, 140], i * 4);
        [pics.fire, marks] = await Promise.all([jpeg(paintFire([b12, b8a, b04]), heat.w, heat.h), fresh ? jpeg(px, heat.w, heat.h, 'image/png') : undefined]);
      }
      const [red4, ...others] = made as [Float32Array[] | null, ...(Float32Array[] | null)[]], own = others[3], open = fineClasses && maskFrom(fineClasses), W = fine.w, H = fine.h;
      if (rgb) pics.photo = await jpeg(paintRgb(rgb, tone), grid.w, grid.h);
      // Plants reflect far more infrared than visible light, so it is toned down to match.
      if (red4) pics.infrared = await jpeg(paintRgb([red4[0].map((v) => v * 0.45), red4[1], red4[2]], tone), W, H);
      for (const [i, v] of (['ndvi', 'ndwi', 'ndbi'] as const).entries()) { const p = others[i]; if (p) pics[v] = await jpeg(paintRamp(masked(normDiff(p[0], p[1]), open!), RAMPS[v]), W, H); }
      let custom: Day['custom'];
      if (own && formula) {
        const v = masked(runFormula(formula, own), open!), mine = onFine ? v.filter((_, i) => onFine[i]) : v, s = stats(mine);
        custom = s && { mean: s.mean, min: s.min, max: s.max, above: area(mine, fine.res, (x) => x > above).ha };
        pics.custom = await jpeg(paintRamp(v, { ...RAMPS.custom, min: ends[0], max: ends[1] }), W, H);
      }
      const clear = shape ? seen : ground ? Math.min(seen, days[k].clear) : days[k].clear;
      const day: Day = { id: scene.id, date: scene.date, clear, visible, haze: haze || (nir ? hazeOf(blue, red, nir, maskFrom(classes, (c) => c === 0)) : 0), hazy: haze > HAZY, sure: shift !== null, quality: qualityOf(clear, visible, haze > HAZY), ndvi, cover, ...(custom === undefined ? {} : { custom }), fires, burned, total };
      send({ type: 'day', day, pics, marks });
    } catch (e) { console.warn(e); send({ type: 'skipped', date: scene.date }); }
    // Only a few dates are ever in memory.
    next[k] = null;
    letGo(scene.url);
  }
  if (has('radar')) await echoes(t);
  send({ type: 'end' });
}

/** Radar images near the dates. They are extra, so a failure does not end the rest. */
async function echoes({ grid, days, today }: Extract<Task, { type: 'load' }>) {
  const list = await twice(() => radarSeries(grid, days.map((d) => d.scene.date), today)).catch((e) => { console.warn(e); return null; });
  if (!list) return send({ type: 'skipped', date: 'radar' });
  for (const { day, track } of list) {
    try {
      const v = await twice(() => echoOn(grid, day, track));
      if (v.some((x) => x > 0)) send({ type: 'echo', day, track, pic: await jpeg(paintEcho(v), grid.w, grid.h), of: list.length });
    } catch (e) { console.warn(e); send({ type: 'skipped', date: day }); }
  }
}

/** What a map needs, and how its pixels are made. Photo and Fire view keep their clouds, as everywhere on the site. */
function recipe(kind: Kind, formula: Formula | null): { bands: FormulaBand[]; make: (v: Float32Array[], mask: Uint8Array) => { bands: (Float32Array | Uint16Array)[]; empty: number }; short: string; names: string[] } {
  const index = (a: Float32Array, m: Uint8Array) => ({ bands: [withoutGaps(masked(a, m))], empty: NO_DATA }), whole = (v: Float32Array[]) => ({ bands: v.map(asWhole), empty: 0 });
  if (kind === 'photo') return { bands: ['B04', 'B03', 'B02', 'B08'], make: whole, short: 'photo', names: [] };
  if (kind === 'fire') return { bands: [...FIRE_VIEW.bands], make: whole, short: 'fire', names: [] };
  if (kind === 'ndvi') return { bands: ['B08', 'B04'], make: ([a, b], m) => index(normDiff(a, b), m), short: 'ndvi', names: ['NDVI'] };
  if (kind === 'nbr') return { bands: ['B8A', 'B12'], make: ([a, b], m) => index(normDiff(a, b), m), short: 'nbr', names: ['NBR'] };
  const title = titleOf(formula!);
  return { bands: formula!.bands, make: (v, m) => index(runFormula(formula!, v), m), short: title.short, names: [title.short] };
}

async function files(t: Extract<Task, { type: 'files' }>) {
  const f = t.formula ? readFormula(t.formula) : null, { grid } = t, on = maskOn(t.shape, grid);
  const all = t.kinds.filter((k) => k !== 'custom' || (f && typeof f !== 'string')).map((k) => ({ k, r: recipe(k, typeof f === 'string' ? null : f) }));
  for (const { scene } of t.days) {
    try {
      const m = (await twice(() => sceneMeta(scene)))!, need = [...new Set(all.flatMap((x) => x.r.bands))];
      const [mask, ...bands] = await Promise.all([twice(() => readClasses(m, grid)).then((c) => maskFrom(c)), ...need.map((b) => twice(() => readBand(m, b, grid)))]);
      for (const { k, r } of all) {
        const w = t.words[k]!;
        const { bands: out, empty } = r.make(r.bands.map((b) => bands[need.indexOf(b)]), mask), about = `${w.name}, ${scene.date}. ${w.about} ${t.image} ${scene.id}.`;
        const data = writeTiff({ grid, bands: out.map((b) => cutOff(b, on, empty)), empty, bandNames: w.bands ?? r.names, about, rights: t.rights });
        send({ type: 'file', kind: k, short: r.short, date: scene.date, id: scene.id, data: new Blob([data], { type: 'image/tiff' }), crc: crc32(data), about: `${about} EPSG:${epsgOf(grid)}, ${grid.res} m.`, rights: t.rights });
      }
    } catch (e) { console.warn(e); send({ type: 'skipped', date: scene.date }); }
    letGo(scene.url);
  }
  send({ type: 'end' });
}

/** Clear earlier dates that a hot place is compared with, at least this many days before, so that a long fire is not mistaken for a roof. */
const EARLIER = 2, GAP = 20, BACK = 150;

/** Possible fires on a part of the map, on one day, at full 20 m detail. */
async function search(t: Extract<Task, { type: 'search' }>) {
  const box: Box = { x0: xOf(t.west), x1: xOf(t.east), y0: yOf(t.north), y1: yOf(t.south) }, spots = spotsIn(box), lon = (t.west + t.east) / 2, lat = (t.south + t.north) / 2;
  const all = await filesFor(box, t.date), owner = (x: number, y: number) => all.find((f) => inside(f.outline, x, y));
  const mine = new Map<File, [number, number][]>();
  for (const s of spots) { const f = owner(...s); if (f) mine.set(f, [...(mine.get(f) ?? []), s]); }
  if (!mine.size) throw new Plain('noImageDate');
  const out: Fire[] = [], checked = new Set<string>();
  let builtKnown = true;
  const day = 86_400_000, past = await findImages(+lon.toFixed(2), +lat.toFixed(2), isoDay(Date.parse(t.date) - BACK * day), isoDay(Date.parse(t.date) - GAP * day));
  for (const [f, own] of mine) {
    // The part of the screen that comes from this file, with room for the step between two points.
    const step = [(t.east - t.west) / 16, (t.north - t.south) / 16], xy = own.flatMap(([x, y]) => [-1, 1].flatMap((i) => [-1, 1].map((j) => toUtm(f.zone, f.south, Math.min(t.east, Math.max(t.west, x + i * step[0])), Math.min(t.north, Math.max(t.south, y + j * step[1]))))));
    const x = xy.map((p) => p[0]), y = xy.map((p) => p[1]), x0 = Math.floor(Math.min(...x) / 20) * 20, y1 = Math.ceil(Math.max(...y) / 20) * 20, n = Math.ceil(Math.max(Math.max(...x) - x0, y1 - Math.min(...y)) / 20);
    const g: Grid = { zone: f.zone, south: f.south, x0, y1, res: FIRE_RES, w: n, h: n };
    const homes = buildings(g), [b8a, b11, b12] = await Promise.all((['B8A', 'B11', 'B12'] as const).map((b) => twice(() => readBand(f.scene, b, g))));
    const hot = hotPixels(b8a, b11, b12), here = (q: Judged) => { const p = toLonLat(g.zone, g.south, g.x0 + q.x * 20, g.y1 - q.y * 20); return p[0] >= t.west && p[0] <= t.east && p[1] >= t.south && p[1] <= t.north && owner(...p) === f; };
    letGo(f.scene.url);
    if (!judge(hot, n, n, null, null).some(here)) continue;
    const built = await homes;
    builtKnown &&= !!built;
    // Only places that are still in question are looked up on earlier dates, so this costs little.
    const open = judge(hot, n, n, built, null).filter((q) => !q.doubt && here(q)), before = new Uint8Array(n * n);
    if (open.length) {
      const square = /^S2[A-Z]_(\d{1,2})([A-Z])([A-Z]{2})_/.exec(f.scene.id)!, tile = { zone: Number(square[1]), band: square[2], square: square[3] };
      const old = (past?.in(tile) ?? []).filter((h) => own.some((s) => inside(h.outline, ...s))).sort((a, b) => a.cloud - b.cloud).slice(0, EARLIER);
      await Promise.all(old.map(async ({ scene }) => {
        const m: SceneMeta | null = await sceneMeta(scene);
        if (!m) return;
        await Promise.all(open.map(async (q) => {
          const r = 8, c0 = Math.max(0, Math.round(q.x) - r - 8), r0 = Math.max(0, Math.round(q.y) - r - 8), w = Math.min(n - Math.max(c0, r0), 2 * r + 16 + Math.ceil(Math.sqrt(q.cells.length)) * 2), part: Grid = { ...g, x0: g.x0 + c0 * 20, y1: g.y1 - r0 * 20, w, h: w };
          const [p, s, u] = await Promise.all((['B8A', 'B11', 'B12'] as const).map((b) => readBand(m, b, part)));
          hotPixels(p, s, u).forEach((v, i) => { if (v) before[(r0 + Math.floor(i / w)) * n + c0 + (i % w)] = 1; });
        }));
        checked.add(scene.date);
      })).catch((e) => console.warn('An earlier date did not load.', e));
      for (const { scene } of old) letGo(scene.url);
    }
    out.push(...judge(hot, n, n, built, before).filter(here).map(fireAt(g, t.date)));
  }
  const covered = spots.filter((s) => owner(...s)).length / spots.length;
  send({ type: 'fires', fires: out.sort((a, b) => Number(b.sure) - Number(a.sure) || b.hectares - a.hectares), checked: [...checked].sort(), built: builtKnown, part: covered });
  send({ type: 'end' });
}

self.onmessage = async ({ data: t }: MessageEvent<Task>) => {
  try {
    if (t.type === 'list') await list(t); else if (t.type === 'load') await load(t); else if (t.type === 'files') await files(t); else await search(t);
  } catch (e) {
    console.warn(e);
    send({ type: 'end', why: e instanceof Plain ? e.why : 'archiveSilent2' });
  }
};
