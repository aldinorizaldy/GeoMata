/** Makes the pieces of the draggable satellite photo, away from the page so that dragging stays smooth. */
import { keepUpTo, openCog, readWindow } from './lib/blocks';
import { isSouth, makeGrid } from './lib/grid';
import { stretchFor, type Stretch } from './lib/indices';
import { boxAround, boxOf, inside, latOf, levelFor, lonOf, mesh, metresPerPixel, needed, squaresFor, type Box, type Ring } from './lib/mosaic';
import { daysBetween, findClear, findClearer, hints, listScenes, maskFrom, pixelShift, resolveTile, sceneMeta, shareOf, spanAround, type SceneMeta } from './lib/scenes';

export type Ask =
  | { type: 'start'; memory: number }
  | { type: 'place'; key: string; date: string; lon: number; lat: number; /** Metres per pixel of the coarse photo, which also sets the brightness. */ res: number; /** The satellite to prefer, when known. */ first?: string }
  | { type: 'tile'; id: number; key: string; coarse: boolean; /** Pixels along one side. Fewer means coarser data. */ size: number; z: number; x: number; y: number }
  | { type: 'stop'; id: number }
  | ({ type: 'ask'; id: number } & Question);
export type Question =
  /** How the middle of the screen looks on a day. */
  | { what: 'here'; date: string; lon: number; lat: number; size: number }
  /** Days with an image over a point, between two dates. */
  | { what: 'days'; from: string; to: string; lon: number; lat: number }
  | { what: 'nearest'; date: string; today: string; lon: number; lat: number }
  /** The clearest image near a date. With `above`, one that shows clearly more than that share, even if further away. */
  | { what: 'find'; date: string; today: string; lon: number; lat: number; above?: number };
export interface Replies {
  here: { covered: boolean; clear: number };
  days: string[];
  nearest: string | null;
  find: { date: string; platform: string; clear: number } | 'no images' | null;
}
export type Answer = { type: 'tile'; id: number; image?: ImageBitmap; error?: string } | { type: 'bytes'; bytes: number } | { type: 'reply'; id: number; value?: unknown; error?: string } | { type: 'cloudy'; id: number };

const send = (a: Answer, move: Transferable[] = []) => (self as unknown as Worker).postMessage(a, move);

// Counts what is downloaded, so the page can show it.
let bytes = 0;
const plainFetch = self.fetch.bind(self);
self.fetch = async (...a: Parameters<typeof fetch>) => {
  const r = await plainFetch(...a);
  bytes += Number(r.headers.get('content-length') ?? 0);
  send({ type: 'bytes', bytes });
  return r;
};

/** One date, with the brightness and the satellite that stay the same while dragging. */
interface Look { date: string; first: Promise<string>; stretch: Promise<Stretch> }
const looks = new Map<string, Look>();

interface File { scene: SceneMeta; zone: number; south: boolean; outline?: Ring[] }
const BANDS = ['B04', 'B03', 'B02'];
const at = (b: Box, x: number, y: number): [number, number] => [lonOf(b.x0 + (b.x1 - b.x0) * x), latOf(b.y0 + (b.y1 - b.y0) * y)];
/** 17 by 17 points over a box, to see which files it needs. */
const spotsIn = (b: Box) => Array.from({ length: 289 }, (_, i) => at(b, (i % 17) / 16, Math.floor(i / 17) / 16));

/** Files of that day over a box, best first. One satellite goes first everywhere, so the photo does not switch between two at each square. */
async function filesFor(box: Box, date: string, first = '', early = BANDS): Promise<File[]> {
  const squares = squaresFor(box), lists = squares.map((t) => listScenes(t, date, date));
  for (const l of lists) l.catch(() => {});
  const own = squares[0]?.zone, out: File[] = [];
  // The next zone only matters where the own zone has no image.
  for (const same of [true, false]) {
    const found = await Promise.all(squares.map(async (t, i) => {
      if ((t.zone === own) !== same) return [];
      const metas = await Promise.all((await lists[i]).map((s) => {
        // The start of each file is needed next, so it need not wait for the details.
        for (const b of early) void openCog(`${s.url}${b}.tif`).catch(() => {});
        return sceneMeta(s);
      }));
      return metas.filter((m): m is SceneMeta => !!m).sort((a, b) => b.covers - a.covers || b.seq - a.seq).map((scene) => ({ scene, zone: t.zone, south: isSouth(t.band), outline: scene.outline }));
    }));
    out.push(...found.flat());
    if (spotsIn(box).every(([lon, lat]) => out.some((f) => inside(f.outline, lon, lat)))) break;
  }
  return [...out.filter((f) => f.scene.platform === first), ...out.filter((f) => f.scene.platform !== first)];
}

/**
 * Bands of one day over a box, `n` by `n` pixels, as stored numbers with ESA's shift removed. 0 is no data.
 * Later files only fill what the earlier ones leave empty.
 */
async function read(box: Box, n: number, date: string, bands: string[], first: string, signal: AbortSignal): Promise<{ data: Uint16Array[]; empty: number }> {
  const out = bands.map(() => new Uint16Array(n * n)), wanted = metresPerPixel(box, n);
  const files = await filesFor(box, date, first);
  signal.throwIfAborted();
  const open = async (f: File) => {
    const m = mesh(box, f.zone, f.south);
    const west = Math.min(...m.x), east = Math.max(...m.x), low = Math.min(...m.y), high = Math.max(...m.y);
    const [shift, ...parts] = await Promise.all([pixelShift(f.scene), ...bands.map(async (b) => {
      const c = await openCog(`${f.scene.url}${b}.tif`), i = levelFor(c.levels.map((l) => l.res), wanted), l = c.levels[i];
      const x = Math.floor((west - c.x0) / l.res) - 1, y = Math.floor((c.y1 - high) / l.res) - 1;
      const w = Math.ceil((east - west) / l.res) + 4, h = Math.ceil((high - low) / l.res) + 4;
      if (x >= l.w || y >= l.h || x + w <= 0 || y + h <= 0) return null;
      return { c, res: l.res, win: await readWindow(c, i, x, y, w, h, signal) };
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
          if (bands[b] !== 'SCL') {
            // Blend the four nearest pixels, unless one has no data.
            const sx = px - 0.5, sy = py - 0.5, ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy, q = iy * win.w + ix;
            const p0 = win.data[q], p1 = win.data[q + 1], p2 = win.data[q + win.w], p3 = win.data[q + win.w + 1];
            if (p0 && p1 && p2 && p3) value = (p0 * (1 - fx) + p1 * fx) * (1 - fy) + (p2 * (1 - fx) + p3 * fx) * fy;
            value = Math.max(1, value - shift);
          }
          out[b][i] = value;
        }
        if (ok) empty--; else for (const o of out) o[i] = 0;
      }
    }
  };
  // Outlines are known, so the files that matter load together.
  const now = needed(files, spotsIn(box));
  for (const part of await Promise.all(now.map(open))) fill(part);
  // Outlines are a little rough. Other files may still fill a strip along the edge.
  if (empty) {
    const holes: [number, number][] = [];
    for (let i = 0; i < n * n; i += 7) if (!out[0][i]) holes.push(at(box, ((i % n) + 0.5) / n, (Math.floor(i / n) + 0.5) / n));
    for (const part of await Promise.all(needed(files.filter((f) => !now.includes(f)), holes).map(open))) fill(part);
  }
  return { data: out, empty };
}

/** Sets the brightness by the middle 10 km, once for a place and date. */
function lookFor(date: string, lon: number, lat: number, res: number, wish = ''): Look {
  // The square under the place comes first, and there the satellite that covers most of it.
  const first = filesFor(boxAround(lon, lat, 100), date, '', [...BANDS, 'SCL']).then((f) => (f.some((x) => x.scene.platform === wish) ? wish : f[0]?.scene.platform ?? ''));
  const stretch = first.then(async (f) => {
    const { data } = await read(boxAround(lon, lat, 10_000), Math.round(10_000 / res), date, [...BANDS, 'SCL'], f, new AbortController().signal);
    const [r, g, b] = data.map((d) => Float32Array.from(d, (v) => (v ? v / 10_000 : NaN)));
    return stretchFor([r, g, b], maskFrom(data[3]));
  });
  return { date, first, stretch };
}

async function paint(look: Look, box: Box, size: number, signal: AbortSignal): Promise<ImageBitmap> {
  const [{ data: [r, g, b], empty }, { lo, hi }] = await Promise.all([look.first.then((f) => read(box, size, look.date, BANDS, f, signal)), look.stretch]);
  if (empty === size * size) return createImageBitmap(new ImageData(1, 1));
  const img = new ImageData(size, size), px = new Uint32Array(img.data.buffer);
  const tone = (v: number) => Math.round(255 * Math.min(1, Math.max(0, (v / 10_000 - lo) / (hi - lo))) ** 0.75);
  for (let i = 0; i < px.length; i++) if (r[i]) px[i] = 0xff000000 | (tone(b[i]) << 16) | (tone(g[i]) << 8) | tone(r[i]);
  return createImageBitmap(img);
}

/** Days with ground in the image at a point. Reads only the start of each scene file. */
async function daysAt(lon: number, lat: number, from: string, to: string): Promise<string[]> {
  if (from > to) return [];
  const lists = await Promise.all(squaresFor(boxAround(lon, lat, 100)).map((t) => listScenes(t, from, to)));
  const found = await Promise.all((await hints(lists.flat())).map(async (h) => (inside(h.outline ?? (await sceneMeta(h.scene))?.outline, lon, lat) ? h.scene.date : '')));
  return [...new Set(found.filter(Boolean))].sort();
}

async function answer(q: Question, signal: AbortSignal, cloudy: () => void): Promise<Replies[keyof Replies]> {
  const { lon, lat } = q;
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
    const { data: [scl] } = await read(boxAround(lon, lat, q.size), 100, q.date, ['SCL'], '', signal);
    const known = scl.filter((v) => v > 0);
    return { covered: true, clear: known.length ? shareOf(maskFrom(known)) : 0 };
  }
  const aoi = { lon, lat, size: 10_000 }, tile = await resolveTile(aoi);
  if (!tile) return 'no images';
  const grid = makeGrid(aoi, tile, 20), stale = () => signal.aborted;
  const look = q.above === undefined ? await findClear(tile, grid, q.date, q.today, stale, cloudy) : await findClearer(tile, grid, q.date, q.today, q.above, stale);
  return look && look.clear >= 0.05 ? { date: look.scene.date, platform: look.scene.platform, clear: look.clear } : null;
}

const running = new Map<number, AbortController>();
const coarse = new Set<Promise<unknown>>();

self.onmessage = async ({ data: m }: MessageEvent<Ask>) => {
  if (m.type === 'start') keepUpTo(m.memory);
  if (m.type === 'place') { const l = lookFor(m.date, m.lon, m.lat, m.res, m.first); l.stretch.catch(() => {}); looks.clear(); looks.set(m.key, l); }
  if (m.type === 'stop') running.get(m.id)?.abort();
  if (m.type === 'ask') {
    const stop = new AbortController();
    running.set(m.id, stop);
    try { send({ type: 'reply', id: m.id, value: await answer(m, stop.signal, () => send({ type: 'cloudy', id: m.id })) }); } catch (e) { send({ type: 'reply', id: m.id, error: String(e) }); } finally { running.delete(m.id); }
  }
  if (m.type !== 'tile') return;
  const stop = new AbortController();
  running.set(m.id, stop);
  try {
    const look = looks.get(m.key);
    if (!look) throw new Error('No date chosen.');
    // Sharp blocks are over 1 MB each. Started together, they would hold up the coarse photo.
    if (!m.coarse) { await look.stretch; while (coarse.size) await Promise.allSettled(coarse); stop.signal.throwIfAborted(); }
    const work = paint(look, boxOf(m.z, m.x, m.y), m.size, stop.signal);
    if (m.coarse) { coarse.add(work); void work.catch(() => {}).finally(() => coarse.delete(work)); }
    const image = await work;
    send({ type: 'tile', id: m.id, image }, [image]);
  } catch (e) { send({ type: 'tile', id: m.id, error: String(e) }); } finally { running.delete(m.id); }
};
