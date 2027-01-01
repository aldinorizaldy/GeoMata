/** Makes the pieces of the draggable satellite photo, away from the page so that dragging stays smooth. */
import { countBytes } from './lib/meter';
import { affordable, fromColour, keepUpTo, missing, openCog, readAhead, readWindow, useLayouts, WHITE, type Cog, type Soon } from './lib/blocks';
import { findImages } from './lib/catalogue';
import { CLEAR_CHANGE, ndviChange } from './lib/change';
import { doubtOf, REACH } from './lib/doubt';
import { isEmpty, layoutOf, tableFor, useLists } from './lib/daily';
import { FIRE_VIEW, paintFire } from './lib/fire';
import { rangeOf, readFormula, runFormula, titleOf, type Formula } from './lib/formula';
import { isSouth, makeGrid, tileAt, toUtm, type Aoi, type MgrsTile } from './lib/grid';
import { paintRamp, RAMPS, stretchFor, type Stretch } from './lib/indices';
import { paintClasses, yearsFor } from './lib/landcover';
import { boxAround, boxOf, inside, latOf, levelFor, lonOf, mesh, metresPerPixel, needed, squaresFor, xOf, yOf, type Box, type Ring } from './lib/mosaic';
import { daysBetween, FAR, findClear, findClearer, findListed, findWithin, hints, isHidden, isMissedCloud, isoDay, listScenes, maskFrom, once, pixelShift, quickHaze, ranked, resolveTile, sceneMeta, shareOf, SNOW, spanAround, usePrepared, WATER, type Helper, type Hint, type Scene } from './lib/scenes';
import { at, filesFor as filesOf, filesSoon, spotsIn, type File } from './lib/files';
import { paintEcho } from './lib/echo';
import { nearestPass, trackOf } from './lib/passes';
import { allow, passesAt, passesIn, type Seen } from './lib/radar';
import { spread } from './lib/raster';
import { saveUpTo } from './lib/saved';
import { openWater } from './lib/surface';
import { heightWindow, slopeAndShade } from './lib/terrain';
import type { LayerId } from './link';

export type MapLayer = LayerId;
export type Ask =
  | { type: 'start'; memory: number; /** Most bytes to keep on this device. */ disk: number }
  | { type: 'place'; key: string; date: string; lon: number; lat: number; /** Metres per pixel of the coarse photo, which also sets the brightness. */ res: number; /** The satellite to prefer, when known. For radar its path, such as "r143". */ first?: string }
  /** The page will soon show this place. Loads what that needs, before the map is ready. Without a date, only what the search for a clear one needs. */
  | { type: 'soon'; layer: MapLayer; date: string; near: string; today: string; lon: number; lat: number; res: number }
  | { type: 'tile'; id: number; /** Made of the tiny preview of the image, while the rest loads. */ quick?: boolean; key: string; layer: MapLayer; /** Land cover year, the lowest and highest height as "0_500", the colour ends and formula as "0_1_B08 / B04", or the place key of the date to compare with. */ extra: string; coarse: boolean; /** Pixels along one side. Fewer means coarser data. */ size: number; z: number; x: number; y: number }
  | { type: 'stop'; id: number }
  /** Everything on screen is here. Loads what may be wanted next. */
  | ({ type: 'ahead'; key: string; layer: MapLayer; /** Level of the sharp pieces on screen. */ z: number; /** Most bytes for the ground around, and again for zooming in. */ each: number; /** Most bytes since the page opened. */ most: number } & Box)
  /** The map on show needs no photo. */
  | { type: 'quiet'; key: string }
  /** This date is no longer on show. */
  | { type: 'drop'; key: string }
  | ({ type: 'ask'; id: number } & Question);
export type Question =
  /** How the middle of the screen looks on a day. */
  | { what: 'here'; date: string; lon: number; lat: number; size: number }
  /** Days with an image over a point, between two dates. */
  | { what: 'days'; from: string; to: string; lon: number; lat: number }
  /** Radar images over a point, between two dates. */
  | { what: 'passes'; from: string; to: string; lon: number; lat: number }
  | { what: 'nearest'; date: string; today: string; lon: number; lat: number }
  /** The clearest image near a date. With `above`, one that shows clearly more than that share, even if further away. */
  | { what: 'find'; date: string; today: string; lon: number; lat: number; above?: number; /** Share of the area that may be under cloud. The nearest such image wins. Without one, the clearest is found as usual. */ most?: number; /** Metres across the area to judge, 10 km unless told. */ size?: number }
  /** Lowest and highest ground in view. */
  | { what: 'heights'; west: number; south: number; east: number; north: number }
  /** Colour ends for a formula: nearly all of its values in view, on all dates on show. */
  | { what: 'range'; formula: string; keys: string[]; west: number; south: number; east: number; north: number; /** Screen pixels across. */ width: number }
  /** Years with land cover here. */
  | { what: 'years'; lon: number; lat: number };
export interface Replies {
  heights: [number, number];
  range: [number, number] | null;
  years: number[];
  here: { covered: boolean; clear: number };
  days: string[];
  passes: Seen[];
  nearest: string | null;
  find: { date: string; platform: string; clear: number; hazy: boolean } | 'no images' | null;
}
export type Answer = { type: 'tile'; id: number; image?: ImageBitmap; /** Land cover classes in it. */ seen?: number[]; /** Nothing to show. */ blank?: boolean; error?: string } | { type: 'guess'; id: number; date: string; platform: string } | { type: 'bytes'; bytes: number } | { type: 'reply'; id: number; value?: unknown; error?: string } | { type: 'cloudy'; id: number };

const send = (a: Answer, move: Transferable[] = []) => (self as unknown as Worker).postMessage(a, move);

// Where the lists of `scripts/prepare.ts` are, next to the page.
useLists(new URL('../daily/', self.location.href).href);
useLayouts(layoutOf);
usePrepared(tableFor, isEmpty);

// Counts what is downloaded, so the page can show it.
countBytes((bytes) => send({ type: 'bytes', bytes }));

/** One date, with the brightness and the satellite that stay the same while dragging. */
interface Look { date: string; /** Both are worked out only when a map needs them. */ first: () => Promise<string>; stretch: () => Promise<Stretch>; /** The small colour file, or the full bands where it would be too bright to show. Known once `stretch` is. */ from: string[]; /** Stops the brightness step. It starts again if a map asks. */ stop: () => void; /** Whether ESA maps snow on at least 5% of the ground around the place. */ snowy: () => Promise<boolean>; /** Brightness for the tiny preview, close to the real one. */ rough: () => Promise<Stretch>; /** True once a piece of the preview was shown. */ quick: boolean; onQuick: (() => void)[]; /** The path of the radar satellite. */ track: () => Promise<number> }
const looks = new Map<string, Look>();

/** Anything in UTM that can fill part of a map piece. */
interface Source { scene?: Scene; zone: number; south: boolean; outline?: Ring[]; url: (band: string) => string; shift: () => Promise<number | null> }
/** Classes must not be blended. */
const CLASSES = new Set(['SCL', 'cover']);
const sourcesOf = (files: File[]): Source[] => files.map((f) => ({ ...f, url: (b) => `${f.scene.url}${fileOf(b)}.tif`, shift: () => pixelShift(f.scene) }));
const BANDS = ['B04', 'B03', 'B02'];
/** The same three from ESA's colour file, which is less than half the size. */
const COLOUR = ['TCI:0', 'TCI:1', 'TCI:2'];
const fileOf = (band: string) => band.split(':')[0];
/** The start of each file is needed next, so it need not wait for the details. */
const filesFor = (box: Box, date: string, first = '', early = COLOUR) => filesOf(box, date, first, (s) => { for (const b of new Set(early.map(fileOf))) void openCog(`${s.url}${b}.tif`).catch(() => {}); });
/** The copy of a file, and the pixels of it, that a piece needs. Null when the piece is outside. */
function partOf(c: Cog, m: ReturnType<typeof mesh>, wanted: number) {
  const west = Math.min(...m.x), east = Math.max(...m.x), low = Math.min(...m.y), high = Math.max(...m.y);
  const i = levelFor(c.levels.map((l) => l.res), wanted), l = c.levels[i];
  const x = Math.floor((west - c.x0) / l.res) - 1, y = Math.floor((c.y1 - high) / l.res) - 1;
  const w = Math.ceil((east - west) / l.res) + 4, h = Math.ceil((high - low) / l.res) + 4;
  return x >= l.w || y >= l.h || x + w <= 0 || y + h <= 0 ? null : { i, res: l.res, x, y, w, h };
}
/**
 * Bands over a box, `n` by `n` pixels, as stored numbers with ESA's shift removed. 0 is no data.
 * Later files only fill what the earlier ones leave empty.
 */
async function read(box: Box, n: number, bands: string[], files: Source[], signal: AbortSignal, all = false, more?: () => Promise<Source[]>): Promise<{ data: Uint16Array[]; empty: number }> {
  const out = bands.map(() => new Uint16Array(n * n)), wanted = metresPerPixel(box, n);
  signal.throwIfAborted();
  const open = async (f: Source) => {
    const m = mesh(box, f.zone, f.south);
    const [shift, ...parts] = await Promise.all([bands.some((b) => /^B/.test(b)) ? f.shift() : 0, ...bands.map(async (b) => {
      if (b[0] === '~') return previewPart(f, m, Number(b.split(':')[1]));
      const c = await openCog(f.url(b)), p = partOf(c, m, wanted);
      if (!p) return null;
      return { c, res: p.res, win: await readWindow(c, p.i, p.x, p.y, p.w, p.h, signal, Number(b.split(':')[1] ?? 0)) };
    })]);
    return { m, shift: shift ?? 0, parts };
  };
  let empty = n * n;
  const fill = ({ m, shift, parts }: Awaited<ReturnType<typeof open>>) => {
    if (parts.some((p) => !p)) return;
    const step = n / m.n;
    for (let r = 0; r < n; r++) {
      const v = (r + 0.5) / step, mr = Math.min(m.n - 1, Math.floor(v)), fv = v - mr;
      for (let col = 0; col < n; col++) {
        const i = r * n + col;
        if (out[0][i]) continue;
        const u = (col + 0.5) / step, mc = Math.min(m.n - 1, Math.floor(u)), fu = u - mc, k = mr * (m.n + 1) + mc, d = k + m.n + 1;
        const X = (m.x[k] * (1 - fu) + m.x[k + 1] * fu) * (1 - fv) + (m.x[d] * (1 - fu) + m.x[d + 1] * fu) * fv;
        const Y = (m.y[k] * (1 - fu) + m.y[k + 1] * fu) * (1 - fv) + (m.y[d] * (1 - fu) + m.y[d + 1] * fu) * fv;
        let ok = true;
        for (let b = 0; b < parts.length; b++) {
          const { c, res, win } = parts[b]!, px = (X - c.x0) / res - win.x, py = (c.y1 - Y) / res - win.y;
          let value = win.data[Math.floor(py) * win.w + Math.floor(px)];
          if (!value) { ok = false; break; }
          if (!CLASSES.has(bands[b])) {
            // Blend the four nearest pixels, unless one has no data.
            const sx = px - 0.5, sy = py - 0.5, ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy, q = iy * win.w + ix;
            const p0 = win.data[q], p1 = win.data[q + 1], p2 = win.data[q + win.w], p3 = win.data[q + win.w + 1];
            if (p0 && p1 && p2 && p3) value = (p0 * (1 - fx) + p1 * fx) * (1 - fy) + (p2 * (1 - fx) + p3 * fx) * fy;
            if (bands[b][0] === 'B') value = Math.max(1, value - shift);
          }
          out[b][i] = value;
        }
        if (ok) empty--; else for (const o of out) o[i] = 0;
      }
    }
  };
  // Outlines are known, so the files that matter load together.
  const now = all ? files : needed(files, spotsIn(box));
  for (const part of await Promise.all(now.map(open))) fill(part);
  // Outlines are a little rough. Other files may still fill a strip along the edge.
  if (empty) {
    const holes: [number, number][] = [];
    for (let i = 0; i < n * n; i += 7) if (!out[0][i]) holes.push(at(box, ((i % n) + 0.5) / n, (Math.floor(i / n) + 0.5) / n));
    const known = new Set(now.map((f) => f.url('TCI'))), others = more ? await more() : files;
    for (const part of await Promise.all(needed(others.filter((f) => !known.has(f.url('TCI'))), holes).map(open))) fill(part);
  }
  return { data: out, empty };
}

/** The archive has a tiny picture of every image since 2025, in the colours of the colour file: 343 dots of 320 m. */
const PREVIEWS = '2025-01-01', TINY = 343, COLOURS = ['~:0', '~:1', '~:2'];
const previewOf = (scene: Scene) => once(`preview:${scene.id}`, async () => {
  if (scene.date < PREVIEWS) return null;
  const r = await fetch(spread(`${scene.url}preview.jpg`));
  if (!r.ok) return null;
  const image = await createImageBitmap(await r.blob()), c = new OffscreenCanvas(TINY, TINY).getContext('2d', { willReadFrequently: true })!;
  if (image.width !== TINY || image.height !== TINY) return null;
  c.drawImage(image, 0, 0);
  const { data } = c.getImageData(0, 0, TINY, TINY);
  // Nearly black is outside the image. JPEG leaves specks along that edge, so dots close to it are left out too.
  const black = Uint8Array.from({ length: TINY * TINY }, (_, i) => (Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) < 6 ? 1 : 0)), out = new Uint8Array(TINY * TINY);
  for (let y = 0; y < TINY; y++) for (let x = 0; x < TINY; x++) if (black[y * TINY + x]) for (let r = Math.max(0, y - 2); r <= Math.min(TINY - 1, y + 2); r++) out.fill(1, r * TINY + Math.max(0, x - 2), r * TINY + Math.min(TINY, x + 3));
  return [0, 1, 2].map((b) => Uint16Array.from(out, (o, i) => (o ? 0 : fromColour(Math.max(1, data[i * 4 + b])))));
}).catch(() => null);
async function previewPart(f: Source, m: ReturnType<typeof mesh>, band: number) {
  const [file, tiny] = await Promise.all([openCog(f.url('TCI')), f.scene ? previewOf(f.scene) : null]);
  if (!tiny) return null;
  const res = (file.levels[0].res * file.levels[0].w) / TINY, c = { ...file, levels: [{ ...file.levels[0], res, w: TINY, h: TINY }] }, p = partOf(c, m, res);
  if (!p) return null;
  const data = new Uint16Array(p.w * p.h);
  for (let y = Math.max(0, p.y); y < Math.min(TINY, p.y + p.h); y++) for (let x = Math.max(0, p.x); x < Math.min(TINY, p.x + p.w); x++) data[(y - p.y) * p.w + x - p.x] = tiny[band][y * TINY + x];
  return { c, res, win: { data, x: p.x, y: p.y, w: p.w, h: p.h } };
}

/** Opens downloads to both addresses of the archive before they are needed. Each new one takes about half a second. */
let warmed = 0;
function warm() {
  if (Date.now() - warmed < 20_000) return;
  warmed = Date.now();
  for (let i = 0; i < 12; i++) void fetch(`https://${i % 2 ? 's3.us-west-2.amazonaws.com/sentinel-cogs' : 'sentinel-cogs.s3.us-west-2.amazonaws.com/'}?list-type=2&max-keys=0&n=${i}`, { cache: 'no-store', priority: 'low' }).catch(() => {});
}

/** Sets the brightness by the middle 10 km, once for a place and date. */
function lookFor(date: string, lon: number, lat: number, res: number, wish = ''): Look {
  // The square under the place comes first, and there the satellite that covers most of it.
  const wide = boxAround(lon, lat, 10_000);
  const first = lazy(() => {
    // The squares around are needed next, so their lists need not wait.
    for (const t of squaresFor(wide)) void listScenes(t, date, date).catch(() => {});
    return soonFor(boxAround(lon, lat, 100), date, '', [...COLOUR, 'SCL']).then(async ({ files, rest }) => {
      const has = (f: File[]) => f.some((x) => x.scene.platform === wish);
      return wish && (has(files) || has(await rest())) ? wish : files[0]?.scene.platform ?? '';
    });
  });
  let going = new AbortController();
  const stretch = lazy(async () => {
    going = new AbortController();
    const by = async (bands: string[]) => {
      const { data } = await ofDay(wide, Math.round(10_000 / res), date, [...bands, 'SCL'], await first(), going.signal);
      const [r, g, b] = data.map((d) => Float32Array.from(d, (v) => (v ? v / 10_000 : NaN)));
      return stretchFor([r, g, b], maskFrom(data[3]));
    };
    try {
      const s = await by(COLOUR);
      // Anything the colour file cannot tell apart would be plain white here anyway.
      if (s.hi < WHITE / 10_000) { look.from = COLOUR; return s; }
    } catch (e) { if (going.signal.aborted) throw e; }
    look.from = BANDS;
    return by(BANDS);
  });
  const snowy = lazy(async () => {
    const { data: [scl] } = await ofDay(boxAround(lon, lat, 10_000), Math.round(10_000 / res), date, ['SCL'], await first(), new AbortController().signal);
    return scl.filter((v) => v === SNOW).length >= scl.length * 0.05;
  });
  const rough = lazy(async () => {
    const { data } = await ofDay(wide, 40, date, COLOURS, await first(), new AbortController().signal);
    // What is bright in all colours counts as cloud.
    let mask = Uint8Array.from(data[0], (v, i) => (Math.min(v, data[1][i], data[2][i]) > 1100 ? 0 : 1));
    // With a lot of it, ESA's classes tell, as they do for the real photo. Under smoke the brightness is quite different.
    if (shareOf(mask) < 0.7) mask = maskFrom((await ofDay(wide, 40, date, ['SCL'], await first(), new AbortController().signal)).data[0]);
    return stretchFor(data.map((d) => Float32Array.from(d, (v) => (v ? v / 10_000 : NaN))), mask);
  });
  const look: Look = { date, first, stretch, from: BANDS, snowy, stop: () => going.abort(), rough, quick: false, onQuick: [], track: lazy(async () => trackOf(await passesAt(lon, lat, date, date), Number(wish.slice(1)) || 0)) };
  return look;
}

function lazy<T>(make: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | undefined;
  return () => { if (!p) { p = make(); p.catch(() => { p = undefined; }); } return p; };
}

const soonFor = (box: Box, date: string, first: string, bands: string[]) => filesSoon(box, date, first, (s) => { for (const b of new Set(bands.map(fileOf))) void openCog(`${s.url}${b === '~' ? 'TCI' : b}.tif`).catch(() => {}); });
const ofDay = async (box: Box, n: number, date: string, bands: string[], first: string, signal: AbortSignal) => {
  const { files, rest } = await soonFor(box, date, first, bands);
  // The rest of the preview is not worth waiting for.
  return read(box, n, bands, sourcesOf(files), signal, false, bands === COLOURS ? async () => [] : async () => sourcesOf(await rest()));
};

/** Bands of each map made from the photo. The index maps also need ESA's classes, to leave cloud out. */
const NEEDS: Partial<Record<MapLayer, string[]>> = { photo: BANDS, infrared: ['B08', 'B04', 'B03'], ndvi: ['B08', 'B04', 'SCL'], ndwi: ['B03', 'B08', 'SCL'], ndbi: ['B11', 'B08', 'SCL'], fire: [...FIRE_VIEW.bands] };
const CLOUD = [222, 226, 233, 255];

interface Piece { px: Uint8ClampedArray; w: number; seen?: number[] }

/** The first, blurry picture, made of the tiny preview alone. Null when there is none. */
async function paintQuick(look: Look, z: number, x: number, y: number, size: number, signal: AbortSignal): Promise<Piece | null> {
  const { data, empty } = await ofDay(boxOf(z, x, y), size, look.date, COLOURS, await look.first(), signal);
  if (empty === size * size) return null;
  const s = await look.rough();
  // Thick smoke is brighter than the preview can hold, and would be plain white. The real photo comes first then.
  if (s.hi > 0.95 * (WHITE / 10_000)) return null;
  look.quick = true;
  for (const go of look.onQuick.splice(0)) go();
  return { px: tones(data, s), w: size };
}

/** Stored numbers as colours. The red one is toned down for infrared, as plants reflect far more of it than visible light. */
function tones([a, b, c]: ArrayLike<number>[], { lo, hi }: Stretch, red = 1): Uint8ClampedArray {
  const px = new Uint8ClampedArray(a.length * 4), out = new Uint32Array(px.buffer);
  const tone = (v: number) => Math.round(255 * Math.min(1, Math.max(0, (v / 10_000 - lo) / (hi - lo))) ** 0.75);
  for (let i = 0; i < out.length; i++) if (a[i]) out[i] = 0xff000000 | (tone(c[i]) << 16) | (tone(b[i]) << 8) | tone(a[i] * red);
  return px;
}

async function paint(look: Look, layer: MapLayer, extra: string, z: number, x: number, y: number, size: number, signal: AbortSignal): Promise<Piece> {
  const box = boxOf(z, x, y);
  if (layer === 'elevation' || layer === 'slope') return paintGround(layer, extra, z, x, y, size);
  if (layer === 'change') {
    const other = looks.get(extra);
    if (!other) throw new Error('No date to compare with.');
    return paintChange(...(other.date < look.date ? [other, look] : [look, other]) as [Look, Look], z, x, y, size, signal);
  }
  if (layer === 'cover') {
    const { data: [v] } = await read(box, size, ['cover'], await coverFor(box, Number(extra)), signal, true);
    return { px: paintClasses(v), w: size, seen: [...new Set(v)] };
  }
  if (layer === 'radar') {
    const [track, passes] = await Promise.all([look.track(), passesIn(box, look.date), allow()]);
    // Another path on the same day looks from another side, so it does not fill the gaps.
    const files = passes.filter((p) => p.track === (track || trackOf(passes))).map((p) => ({ ...p, url: () => p.url, shift: async () => 0 }));
    const { data: [v] } = files.length ? await read(box, size, ['VV'], files, signal) : { data: [new Uint16Array(size * size)] };
    return { px: paintEcho(v), w: size };
  }
  if (layer === 'custom') {
    const [min, max] = extra.split('_', 2).map(Number), { values, hidden } = await formulaOver(look, box, size, extra.split('_').slice(2).join('_'), signal);
    const px = paintRamp(values, { ...RAMPS.custom, min, max });
    hidden.forEach((h, i) => { if (h) px.set(CLOUD, i * 4); });
    return { px, w: size };
  }
  const coloured = layer === 'photo' || layer === 'infrared', bands = NEEDS[layer]!;
  const first = look.first(), s = coloured ? look.stretch() : null;
  s?.catch(() => {});
  // Which files a photo is made of is only known with its brightness. Until then the colour file is likely.
  if (layer === 'photo') await s;
  const get = async (b: string[]) => ofDay(box, size, look.date, b, await first, signal);
  const { data } = await (layer === 'photo' && look.from === COLOUR ? get(COLOUR).catch((e) => { signal.throwIfAborted(); console.warn(e); return get(BANDS); }) : get(bands));
  // Fixed colours, the same on every date. Cloud and smoke are not taken out.
  if (layer === 'fire') return { px: paintFire(data, 1e-4), w: size };
  const [a, b, c] = data;
  if (s) return { px: tones(data, await s, layer === 'infrared' ? 0.45 : 1), w: size };
  const index = new Float32Array(size * size).fill(NaN);
  for (let i = 0; i < index.length; i++) if (a[i] && !isHidden(c[i])) index[i] = (a[i] - b[i]) / (a[i] + b[i]);
  const px = paintRamp(index, RAMPS[layer as 'ndvi']);
  for (let i = 0; i < index.length; i++) if (a[i] && isHidden(c[i])) px.set(CLOUD, i * 4);
  return { px, w: size };
}

/** A formula worked out over a box. Only its own bands load, and ESA's classes to leave cloud out as for NDVI. */
async function formulaOver(look: Look, box: Box, size: number, text: string, signal: AbortSignal): Promise<{ values: Float32Array; hidden: boolean[]; water: boolean[] }> {
  const f: Formula | string = readFormula(text);
  if (typeof f === 'string') throw new Error(f);
  const { data } = await ofDay(box, size, look.date, [...f.bands, 'SCL'], await look.first(), signal), scl = data[data.length - 1];
  const shown = Array.from(scl, (c) => c > 0 && !isHidden(c));
  return { values: runFormula(f, data.slice(0, -1).map((d) => Float32Array.from(d, (v, i) => (shown[i] ? v / 10_000 : NaN)))), hidden: Array.from(scl, (c) => c > 0 && isHidden(c)), water: Array.from(scl, (c) => c === WATER) };
}

/** Change in vegetation from the earlier to the later date, by the same rules as the numbers in the report. */
async function paintChange(before: Look, after: Look, z: number, x: number, y: number, size: number, signal: AbortSignal): Promise<Piece> {
  const box = boxOf(z, x, y);
  const side = async (l: Look) => {
    // Snow in mountain shade is often labelled as dark ground. The blue band tells, where there is snow at all.
    const snowy = await l.snowy();
    const { data } = await ofDay(box, size, l.date, ['B08', 'B04', 'B03', 'SCL', ...(snowy ? ['B02'] : [])], await l.first(), signal);
    return { data, snowy };
  };
  const [a, b, ground] = await Promise.all([side(before), side(after), groundFor(z, x, y, size)]);
  const step = size / ground.w, slope = Float32Array.from({ length: size * size }, (_, i) => ground.slope[Math.floor(Math.floor(i / size) / step) * ground.w + Math.floor((i % size) / step)]);
  const prepared = [a, b].map(({ data: [nir, red, green, scl, blue], snowy }) => {
    const classes = snowy ? scl.map((c, i) => (!isHidden(c) && c !== WATER && blue[i] > 2000 && nir[i] < red[i] ? SNOW : c)) : scl;
    const index = (p: Uint16Array, q: Uint16Array) => Float32Array.from(p, (v, i) => (v && !isHidden(scl[i]) ? (v - q[i]) / (v + q[i]) : NaN));
    return { ndvi: index(nir, red), classes, water: openWater(index(green, nir), scl, slope) };
  });
  const delta = ndviChange(prepared[0], prepared[1]);
  // Cloud and shadow that ESA's classes missed look like a loss. More bands tell, and they load only where there is one.
  if (delta.some((v) => v < -CLEAR_CHANGE)) {
    const more = async (l: Look, bands: string[]) => (await ofDay(box, size, l.date, bands, await l.first(), signal)).data;
    const [[blueA, swirA], [blueB, swirB, swir2]] = await Promise.all([more(before, ['B02', 'B11']), more(after, ['B02', 'B11', 'B12'])]);
    const [nir, red, , scl] = b.data, share = (v: number) => v / 10_000, dark: number[] = [];
    for (let i = 0; i < delta.length; i++) {
      if (!(delta[i] < -CLEAR_CHANGE) || scl[i] === WATER) continue;
      const now = { blue: share(blueB[i]), red: share(red[i]), nir: share(nir[i]), swir: share(swirB[i]), swir2: share(swir2[i]) };
      const why = isMissedCloud(scl[i], now.blue, now.red, now.nir, now.swir) ? 'cloud' : doubtOf(-delta[i], { blue: share(blueA[i]), swir: share(swirA[i]) }, now);
      if (why === 'cloud') delta[i] = NaN; else if (why) dark.push(i);
    }
    if (dark.length) {
      const reach = REACH * (box.x1 - box.x0) / (metresPerPixel(box, 1)), wide = { x0: box.x0 - reach, x1: box.x1 + reach, y0: box.y0 - reach, y1: box.y1 + reach };
      const { data: [around] } = await ofDay(wide, 128, after.date, ['SCL'], await after.first(), signal);
      if (around.some((c) => c === 8 || c === 9)) for (const i of dark) delta[i] = NaN;
    }
  }
  const px = paintRamp(delta, RAMPS.change);
  for (let i = 0; i < delta.length; i++) if (Number.isNaN(delta[i]) && a.data[0][i] && b.data[0][i]) px.set(CLOUD, i * 4);
  return { px, w: size };
}

/** Land cover files for the corners and middle of a box. They stop at zone edges, so a box can need several. */
async function coverFor(b: Box, year: number): Promise<Source[]> {
  const zones = new Map([[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => { const t = tileAt(...at(b, u, v)); return [gzd(t), t] as const; }));
  return (await Promise.all([...zones].map(async ([id, t]) => {
    const url = (await yearsFor(id)).get(year);
    return url ? [{ zone: t.zone, south: isSouth(t.band), url: () => url, shift: async () => 0 }] : [];
  }))).flat();
}
const gzd = (t: { zone: number; band: string }) => String(t.zone).padStart(2, '0') + t.band;

/** The finest elevation tiles. The data itself is about 30 m in most of the world. */
const GROUND_ZOOM = 13;

/** Heights and steepness. One value is one cell of the elevation tiles, half as many as the piece has. */
async function groundFor(z: number, x: number, y: number, size: number) {
  const zoom = Math.min(GROUND_ZOOM, z - 1 + Math.log2(size / 256)), w = 256 * 2 ** (zoom - z), box = boxOf(z, x, y);
  // One more cell all around, so that steepness has no seams.
  const e = await heightWindow(zoom, x * w - 1, y * w - 1, w + 2, w + 2);
  return { w, e, ...slopeAndShade(e, w, w, metresPerPixel(box, w)) };
}

async function paintGround(layer: 'elevation' | 'slope', range: string, z: number, x: number, y: number, size: number): Promise<Piece> {
  const { w, e, slope, shade } = await groundFor(z, x, y, size);
  if (layer === 'slope') return { px: paintRamp(slope, RAMPS.slope), w };
  const [min, max] = range.split('_').map(Number), height = new Float32Array(w * w);
  for (let r = 0; r < w; r++) height.set(e.subarray((r + 1) * (w + 2) + 1, (r + 1) * (w + 2) + 1 + w), r * w);
  return { px: paintRamp(height, { ...RAMPS.elevation, min, max }, shade), w };
}

/** Lowest and highest ground in view, from a coarse copy. Sea floor counts as sea level. */
async function heightsIn(q: { west: number; south: number; east: number; north: number }): Promise<[number, number]> {
  const x0 = xOf(q.west), x1 = xOf(q.east), y0 = yOf(q.north), y1 = yOf(q.south);
  const zoom = Math.max(0, Math.min(GROUND_ZOOM, Math.floor(Math.log2(384 / 256 / Math.max(x1 - x0, y1 - y0))))), n = 256 * 2 ** zoom;
  const e = await heightWindow(zoom, Math.floor(x0 * n), Math.floor(y0 * n), Math.max(2, Math.ceil((x1 - x0) * n)), Math.max(2, Math.ceil((y1 - y0) * n)));
  let min = Infinity, max = -Infinity;
  for (const v of e) if (v > -430) { if (v < min) min = v; if (v > max) max = v; }
  if (max < min) return [0, 100];
  const low = Math.round(max > 0 ? Math.max(min, -10) : min);
  return [low, Math.max(Math.round(max), low + 10)];
}

/** Days with ground in the image at a point. Reads only the start of each scene file. */
async function daysAt(lon: number, lat: number, from: string, to: string): Promise<string[]> {
  if (from > to) return [];
  const known = await findImages(lon, lat, from, to);
  if (known) return known.days;
  const lists = await Promise.all(squaresFor(boxAround(lon, lat, 100)).map((t) => listScenes(t, from, to)));
  const found = await Promise.all((await hints(lists.flat())).map(async (h) => (inside(h.outline ?? (await sceneMeta(h.scene))?.outline, lon, lat) ? h.scene.date : '')));
  return [...new Set(found.filter(Boolean))].sort();
}

/** Looks at images through the same downloads as the photo, so the one that is chosen shows at once. */
const helper = ({ lon, lat, size }: Aoi, tile: MgrsTile, images: Hint[] | null): Helper => ({
  images,
  expect: (s) => { for (const b of ['TCI', 'B08']) void openCog(`${s.url}${b}.tif`).catch(() => {}); },
  hazy: async (scene, signal = new AbortController().signal) => {
    // This image will probably be shown, so what the photo needs first can load meanwhile.
    void filesFor(boxAround(lon, lat, 10_000), scene.date, '', [...COLOUR, 'SCL']).catch(() => {});
    const file = sourcesOf([{ scene, zone: tile.zone, south: isSouth(tile.band), outline: scene.outline }]);
    const { data } = await read(boxAround(lon, lat, size), Math.round(size / (size > 8000 ? COARSE_HAZE : FINE_HAZE)), [...COLOUR, 'B08', 'SCL'], file, signal, true);
    return quickHaze(data);
  },
});
/** Metres per pixel for judging haze. Large areas use the same coarse copy as the first photo. */
const COARSE_HAZE = 130, FINE_HAZE = 80;

/** The images around a date from the prepared list. `rest` adds the days since it was made. Null where there is no list. */
async function listed(tile: MgrsTile, aoi: Aoi, date: string, today: string): Promise<{ now: Hint[]; rest: () => Promise<Hint[]> } | null> {
  const table = await tableFor(tile), [from, to] = spanAround(date, FAR, today);
  if (!table || from < table.from) return null;
  const { lon, lat } = aoi, here = (l: Hint[]) => l.filter((h) => h.scene.date >= from && h.scene.date <= to && inside(h.outline, lon, lat));
  const now = here(table.hints(makeGrid(aoi, tile, 20)));
  if (!now.length) return null;
  const after = isoDay(Date.parse(table.to) + 86_400_000);
  return { now, rest: async () => {
    if (to < after) return now;
    const ids = new Set(now.map((h) => h.scene.id)), late = (await findImages(lon, lat, after, to))?.in(tile) ?? here(await hints(await listScenes(tile, after, to)));
    return [...now, ...late.filter((h) => !ids.has(h.scene.id))];
  } };
}
/** The image that will most likely be chosen, by the prepared list. */
const surest = (l: Hint[], date: string): Scene | undefined => ranked(l, date)[0]?.scene;

/** Starts on what a photo needs before the map asks for it. */
function begin(date: string, lon: number, lat: number, res: number) {
  void lookFor(date, lon, lat, res).stretch().catch(() => {});
  void soonFor(boxAround(lon, lat, 100), date, '', []).then(({ files }) => files[0] && previewOf(files[0].scene)).catch(() => {});
}

async function answer(q: Question, signal: AbortSignal, cloudy: () => void, guess: (s: Scene) => void): Promise<Replies[keyof Replies]> {
  if (q.what === 'heights') return heightsIn(q);
  if (q.what === 'range') {
    const turn = Math.floor((q.west + q.east + 360) / 720), box = { x0: xOf(q.west) - turn, x1: xOf(q.east) - turn, y0: yOf(q.north), y1: yOf(q.south) };
    // One value for 8 screen pixels, as in the coarse map, so both use the same downloads.
    const all = await Promise.all(q.keys.map((k) => looks.get(k)).filter((l) => !!l).map((l) => formulaOver(l, box, Math.max(32, Math.min(256, Math.round(q.width / 8))), q.formula, signal)));
    const f = readFormula(q.formula), values = all.flatMap(({ values }) => Array.from(values));
    // Water has no plants, and its values would stretch the colours until all plants look alike.
    const land = typeof f !== 'string' && titleOf(f).plants ? all.flatMap(({ values, water }) => Array.from(values, (v, i) => (water[i] ? NaN : v))) : values;
    return rangeOf(land) ?? rangeOf(values);
  }
  if (q.what === 'years') return [...(await yearsFor(gzd(tileAt(q.lon, q.lat)))).keys()].sort((a, b) => a - b);
  const { lon, lat } = q;
  if (q.what === 'passes') return passesAt(lon, lat, q.from, q.to);
  if (q.what === 'days') return daysAt(lon, lat, q.from, q.to);
  if (q.what === 'nearest') {
    for (const days of [12, 60]) {
      const all = await daysAt(lon, lat, ...spanAround(q.date, days, q.today));
      if (all.length) return all.sort((a, b) => daysBetween(a, q.date) - daysBetween(b, q.date))[0];
    }
    return null;
  }
  if (q.what === 'here') {
    const point = boxAround(lon, lat, 100), files = await filesFor(point, q.date, '', []);
    if (!files.some((f) => inside(f.outline, lon, lat))) return { covered: false, clear: 0 };
    const { data: [scl] } = await ofDay(boxAround(lon, lat, q.size), 100, q.date, ['SCL'], '', signal);
    const known = scl.filter((v) => v > 0);
    return { covered: true, clear: known.length ? shareOf(maskFrom(known)) : 0 };
  }
  const aoi = { lon, lat, size: q.size ?? 10_000 }, stale = () => signal.aborted;
  // The catalogue knows the images of half a year around the date in one answer.
  // Where there is no list, the catalogue is asked at the same time.
  void tableFor(tileAt(lon, lat)).then((t) => (t ? null : findImages(lon, lat, ...spanAround(q.date, FAR, q.today))));
  const tile = await resolveTile(aoi);
  if (!tile) return 'no images';
  const list = await listed(tile, aoi, q.date, q.today), sure = list && q.above === undefined && q.most === undefined ? surest(list.now, q.date) : undefined;
  let told = false;
  const tell = (s: Scene) => { if (!told && !signal.aborted) { told = true; guess(s); } };
  if (sure) tell(sure);
  const known = list ? await list.rest() : (await findImages(lon, lat, ...spanAround(q.date, FAR, q.today)))?.in(tile);
  const grid = makeGrid(aoi, tile, 20), help = { ...helper(aoi, tile, known?.length ? known : null), guess: tell };
  const within = q.most === undefined ? null : await findWithin(tile, grid, q.date, q.today, q.most, stale, cloudy, help);
  const look = within ? within : q.above === undefined ? (list && known && await findListed(known, grid, q.date, stale, help)) || await findClear(tile, grid, q.date, q.today, stale, cloudy, help) : await findClearer(tile, grid, q.date, q.today, q.above, stale, help);
  return look && look.clear >= 0.05 ? { date: look.scene.date, platform: look.scene.platform, clear: look.clear, hazy: look.hazy } : null;
}

/** Farthest level of the sharp map, the same as in `satellite.ts`. */
const DEEPEST = 14;
let early: { key: string; go: boolean; stop: AbortController } | undefined, spent = 0;
/** Ends loading ahead. Blocks on their way go on for a moment, because the map may be about to ask for them. */
function endAhead(now = false) {
  if (!early) return;
  early.go = false;
  if (now) { early.stop.abort(); early = undefined; }
}

/** Loads the ground just outside the screen, and the finer copy of its middle, nearest first. */
async function ahead(m: Extract<Ask, { type: 'ahead' }>) {
  endAhead(true);
  const look = looks.get(m.key), mine = early = { key: m.key, go: true, stop: new AbortController() }, signal = mine.stop.signal;
  if (!look || !NEEDS[m.layer] || spent >= m.most) return;
  if (m.layer === 'photo') await look.stretch();
  const bands = m.layer === 'photo' ? look.from : NEEDS[m.layer]!, names = [...new Set(bands.map(fileOf))], first = await look.first();
  const w = m.x1 - m.x0, h = m.y1 - m.y0, x = (m.x0 + m.x1) / 2, y = (m.y0 + m.y1) / 2;
  /** Goes through the pieces the map would ask for, by the same rules, so the same files are chosen. `share` is the part of the screen on each side of its middle. */
  const find = async (share: number, z: number, size: number): Promise<Soon[]> => {
    const n = 2 ** z, boxes: Box[] = [], out = new Map<string, Soon>();
    for (let r = Math.max(0, Math.floor((y - h * share) * n)); r < Math.min(n, (y + h * share) * n); r++) for (let c = Math.floor((x - w * share) * n); c < (x + w * share) * n; c++) if (c >= 0 && c < n) boxes.push(boxOf(z, c, r));
    await Promise.all(boxes.map(async (box) => {
      const files = needed(sourcesOf(await filesFor(box, look.date, first, bands)), spotsIn(box));
      await Promise.all(files.flatMap((f) => names.map(async (b) => {
        const c = await openCog(f.url(b)), part = partOf(c, mesh(box, f.zone, f.south), metresPerPixel(box, size));
        if (part) for (const s of await missing(c, part.i, part.x, part.y, part.w, part.h, ...toUtm(f.zone, f.south, lonOf(x), latOf(y)))) out.set(`${c.url}|${s.level}|${s.i}`, s);
      })));
    }));
    return [...out.values()];
  };
  // The blurry pieces show first, so they must be here too.
  const [blurry, around, closer] = await Promise.all([find(1, Math.max(10, m.z - 1), 64), find(1, m.z, 256), m.z < DEEPEST ? find(0.25, m.z + 1, 256) : []]);
  const a = affordable(around, m.each), b = affordable(closer, m.each), list = affordable(blurry, m.each);
  for (let i = 0; i < Math.max(a.length, b.length); i++) list.push(...[a[i], b[i]].filter((s) => !!s));
  await readAhead(list, () => mine.go && spent < m.most, signal, (n) => { spent += n; });
}

const running = new Map<number, AbortController>();
const coarse = new Set<Promise<unknown>>();

self.onmessage = async ({ data: m }: MessageEvent<Ask>) => {
  if (m.type === 'start') { keepUpTo(m.memory); saveUpTo(m.disk); }
  if (m.type === 'soon') {
    // The page itself has opened the downloads.
    warmed = Date.now();
    const photo = m.layer === 'photo' || m.layer === 'infrared';
    if (m.layer === 'radar') {
      void allow().catch(() => {});
      // The same questions as the search and the map will ask, so their answers are here by then.
      const passes = m.date ? passesIn(boxAround(m.lon, m.lat, 100), m.date) : passesAt(m.lon, m.lat, ...spanAround(m.near, 15, m.today)).then((l) => { const p = nearestPass(l, m.near); return p ? passesIn(boxAround(m.lon, m.lat, 100), p.day) : []; });
      void passes.then(async (l) => { await allow(); for (const p of l) void openCog(p.url).catch(() => {}); }).catch(() => {});
    } else if (m.date && !photo) void soonFor(boxAround(m.lon, m.lat, 100), m.date, '', NEEDS[m.layer] ?? ['SCL']).catch(() => {});
    else if (m.date) begin(m.date, m.lon, m.lat, m.res);
    else {
      const aoi = { lon: m.lon, lat: m.lat, size: 10_000 };
      void tableFor(tileAt(m.lon, m.lat)).then((t) => (t ? null : findImages(m.lon, m.lat, ...spanAround(m.near, FAR, m.today))));
      void resolveTile(aoi).then(async (tile) => {
        const list = tile && await listed(tile, aoi, m.near, m.today), sure = list && surest(list.now, m.near);
        if (list) void list.rest().catch(() => {});
        if (sure && photo) begin(sure.date, m.lon, m.lat, m.res);
      }).catch(() => {});
    }
  }
  if (m.type === 'place' || (m.type === 'ask' && m.what === 'find')) warm();
  if (m.type === 'place') looks.set(m.key, lookFor(m.date, m.lon, m.lat, m.res, m.first));
  if (m.type === 'quiet' || m.type === 'drop') looks.get(m.key)?.stop();
  if (m.type === 'drop') { looks.delete(m.key); if (early?.key === m.key) endAhead(true); }
  if (m.type === 'ahead') ahead(m).catch(() => {});
  if (m.type === 'stop') running.get(m.id)?.abort();
  if (m.type === 'ask') {
    const stop = new AbortController();
    running.set(m.id, stop);
    try { send({ type: 'reply', id: m.id, value: await answer(m, stop.signal, () => send({ type: 'cloudy', id: m.id }), (s) => send({ type: 'guess', id: m.id, date: s.date, platform: s.platform })) }); } catch (e) { send({ type: 'reply', id: m.id, error: String(e) }); } finally { running.delete(m.id); }
  }
  if (m.type !== 'tile') { if ((m.type === 'ask' && m.what === 'find') || m.type === 'place') endAhead(true); return; }
  endAhead();
  const stop = new AbortController();
  running.set(m.id, stop);
  try {
    const look = looks.get(m.key);
    if (!look) throw new Error('No date chosen.');
    if (m.quick) {
      const p = await paintQuick(look, m.z, m.x, m.y, m.size, stop.signal), image = await createImageBitmap(new ImageData((p?.px ?? new Uint8ClampedArray(4)) as Uint8ClampedArray<ArrayBuffer>, p?.w ?? 1, p?.w ?? 1));
      send({ type: 'tile', id: m.id, image, blank: !p }, [image]);
      return;
    }
    // With the preview on show, nothing blurry has to come first, so the sharp blocks start while the brightness is worked out.
    if (!m.coarse && m.layer === 'photo') {
      const go = () => { if (!stop.signal.aborted) void look.first().then((f) => ofDay(boxOf(m.z, m.x, m.y), m.size, look.date, COLOUR, f, stop.signal)).catch(() => {}); };
      if (look.quick) go(); else look.onQuick.push(go);
    }
    // Sharp blocks are over 1 MB each. Started together, they would hold up the coarse photo.
    if (!m.coarse) { if (m.layer === 'photo' || m.layer === 'infrared') await look.stretch(); while (coarse.size) await Promise.allSettled(coarse); stop.signal.throwIfAborted(); }
    const work = paint(look, m.layer, m.extra, m.z, m.x, m.y, m.size, stop.signal);
    if (!m.coarse) { const old = early; if (old) setTimeout(() => { if (early === old && !old.go) endAhead(true); }, 200); }
    if (m.coarse) { coarse.add(work); void work.catch(() => {}).finally(() => coarse.delete(work)); }
    const { px, w, seen } = await work, image = await createImageBitmap(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, w));
    send({ type: 'tile', id: m.id, image, seen }, [image]);
  } catch (e) { send({ type: 'tile', id: m.id, error: String(e) }); } finally { running.delete(m.id); }
};
