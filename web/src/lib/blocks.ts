/**
 * Reads the blocks of cloud-optimised GeoTIFFs for the draggable map. Only the wanted blocks are
 * downloaded, coarse ones first, and a download nobody waits for any more is stopped.
 */
import { getDecoder } from 'geotiff';
import { spread, tiff } from './raster';
import { toStored } from './echo';
import { save, saved } from './saved';

interface Level { /** Metres per pixel. */ res: number; w: number; h: number; block: number; across: number; /** Where a block starts and its size in the file. */ find: (i: number) => Promise<[number, number]>; bits: number; /** Numbers per pixel: 3 in the colour file, 1 in all others. */ per: number; packing: number; steps: boolean; /** Radar echo as decimal numbers. They are kept as whole ones, see `toStored`. */ echo?: boolean }
export interface Cog { url: string; /** Top-left corner in metres. */ x0: number; y1: number; levels: Level[] }

const DEFLATE = new Set([8, 32946]), LZW = 5;
const cogs = new Map<string, Promise<Cog>>();

/** Layouts that are known without reading the file. See `daily.ts`. */
let known = (_: string): Cog | undefined => undefined;
export const useLayouts = (get: typeof known) => { known = get; };

export function openCog(url: string): Promise<Cog> {
  let c = cogs.get(url);
  const here = c ? undefined : known(url);
  if (here) cogs.set(url, c = Promise.resolve(here));
  if (!c) {
    c = (async () => {
      const t = await tiff(url), n = await t.getImageCount(), box = (await t.getImage(0)).getBoundingBox();
      const levels = await Promise.all(Array.from({ length: n }, async (_, i) => {
        const img = await t.getImage(i), d = img.fileDirectory;
        const [bits, packing, predictor, planes] = await Promise.all((['BitsPerSample', 'Compression', 'Predictor', 'PlanarConfiguration'] as const).map((k) => (d.hasTag(k) ? d.loadValue(k) : 1)));
        if (!DEFLATE.has(packing as number) && packing !== LZW) throw new Error('This image is packed in an unknown way.');
        const depth = (bits as ArrayLike<number>)[0] ?? (bits as unknown as number), echo = depth === 32 && predictor === 3;
        if (!echo && ((predictor !== 1 && predictor !== 2) || depth > 16)) throw new Error('This image is stored in an unknown way.');
        const per = img.getSamplesPerPixel();
        if (per > 1 && planes !== 1) throw new Error('This image is stored in an unknown way.');
        const w = img.getWidth(), h = img.getHeight(), block = img.getTileWidth(), across = Math.ceil(w / block);
        // Land cover files have an index of 90,000 blocks, so only the entries needed are read.
        const long = across * Math.ceil(h / block) > 2000;
        const all = long ? null : Promise.all([d.loadValue('TileOffsets'), d.loadValue('TileByteCounts')]) as Promise<ArrayLike<number>[]>;
        all?.catch(() => {});
        const find = async (n: number): Promise<[number, number]> => {
          const pair = all ? (await all).map((v) => v[n]) : await Promise.all([d.loadValueIndexed('TileOffsets', n), d.loadValueIndexed('TileByteCounts', n)]);
          return [Number(pair[0] ?? 0), Number(pair[1] ?? 0)];
        };
        return { res: (box[2] - box[0]) / w, w, h, block, across, find, bits: depth, per, packing: packing as number, steps: predictor === 2, echo };
      }));
      return { url, x0: box[0], y1: box[3], levels };
    })();
    c.catch(() => cogs.delete(url));
    cogs.set(url, c);
    if (cogs.size > 400) cogs.delete(cogs.keys().next().value!);
  }
  return c;
}

/** Undoes the storage trick where each number holds the step from its left neighbour. `per` is how many numbers a pixel has. */
export function undoSteps(v: Uint16Array | Uint8Array, width: number, per = 1) {
  for (let r = 0; r < v.length; r += width * per) for (let i = r + per; i < r + width * per; i++) v[i] += v[i - per];
  return v;
}

/** Undoes the storage trick for decimal numbers: the four bytes of all numbers in a row are kept apart, each as the step from its left neighbour. */
export function readEcho(b: Uint8Array, width: number): Uint16Array {
  const n = b.length / 4, whole = new Uint32Array(n), out = new Uint16Array(n), v = new Float32Array(whole.buffer), row = width * 4;
  for (let s = 0, o = 0; s < b.length; s += row, o += width) {
    for (let i = s + 1; i < s + row; i++) b[i] += b[i - 1];
    for (let x = 0, p = s; x < width; x++, p++) whole[o + x] = (b[p] << 24) | (b[p + width] << 16) | (b[p + 2 * width] << 8) | b[p + 3 * width];
  }
  for (let i = 0; i < n; i++) out[i] = toStored(v[i]);
  return out;
}

type Pixels = Uint16Array | Uint8Array;
interface Entry { done?: Pixels; result: Promise<Pixels>; waiting: number; stop: AbortController }
interface Job { rank: number; run: () => void; signal: AbortSignal }

const kept = new Map<string, Entry>();
const queue: Job[] = [];
let active = 0, held = 0, limit = 96e6;

/** How much memory finished blocks may take, in bytes. */
export const keepUpTo = (bytes: number) => { limit = bytes; };

/** Two addresses with six downloads each. The rest waits here, so that coarse blocks can go first. */
const LANES = 12;

function next() {
  while (active < LANES && queue.length) {
    let best = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].rank > queue[best].rank) best = i;
    const [job] = queue.splice(best, 1);
    if (!job.signal.aborted) job.run();
  }
}

const inLine = (rank: number, signal: AbortSignal, work: () => Promise<ArrayBuffer>) => new Promise<ArrayBuffer>((ok, no) => {
  signal.addEventListener('abort', () => no(signal.reason));
  queue.push({ rank, signal, run: () => { active++; work().then(ok, no).finally(() => { active--; next(); }); } });
  next();
});

async function download(c: Cog, level: number, i: number, signal: AbortSignal): Promise<Pixels> {
  const l = c.levels[level], [from, size] = await l.find(i);
  signal.throwIfAborted();
  const long = l.block ** 2 * l.per, make = (b?: ArrayBuffer): Pixels => (l.bits === 8 ? (b ? new Uint8Array(b) : new Uint8Array(long)) : b ? new Uint16Array(b) : new Uint16Array(long));
  // Blocks without any data may be left out of the file.
  if (!size) return make();
  const name = `${c.url}|${from}`, here = await saved(name, size);
  signal.throwIfAborted();
  const packed = here ?? await inLine(level, signal, async () => {
    for (let again = false; ; again = true) {
      try {
        // Chrome lets pieces of one file wait for each other when its own cache takes part. `saved` keeps them instead.
        const r = await fetch(spread(c.url, i % l.across + Math.floor(i / l.across)), { headers: { Range: `bytes=${from}-${from + size - 1}` }, signal, cache: 'no-store' });
        if (r.status !== 206) throw new Error(`The satellite archive answered with error ${r.status}.`);
        return await r.arrayBuffer();
      } catch (e) { if (again || signal.aborted) throw e; }
    }
  });
  if (!here) void save(name, packed);
  const plain = l.packing === LZW
    ? await (await getDecoder(LZW, { tileWidth: l.block, tileHeight: l.block, predictor: 1, bitsPerSample: l.bits, planarConfiguration: 1 } as never)).decodeBlock(packed) as ArrayBuffer
    : await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
  if (l.echo) return readEcho(new Uint8Array(plain), l.block);
  return l.steps ? undoSteps(make(plain), l.block, l.per) : make(plain);
}

function readBlock(c: Cog, level: number, i: number, signal: AbortSignal): Promise<Pixels> {
  signal.throwIfAborted();
  const key = `${c.url}|${level}|${i}`;
  let e = kept.get(key);
  if (e) { kept.delete(key); kept.set(key, e); } else {
    const stop = new AbortController(), entry: Entry = { result: download(c, level, i, stop.signal), waiting: 0, stop };
    e = entry;
    kept.set(key, e);
    entry.result.then((v) => {
      entry.done = v;
      held += v.byteLength;
      // The oldest go first. Blocks still on their way stay.
      for (const [k, old] of kept) { if (held <= limit) break; if (old.done && old !== entry) { held -= old.done.byteLength; kept.delete(k); } }
    }, () => { if (kept.get(key) === entry) kept.delete(key); });
  }
  if (e.done) return Promise.resolve(e.done);
  const entry = e;
  entry.waiting++;
  return new Promise<Pixels>((ok, no) => {
    const leave = () => { if (!--entry.waiting && !entry.done) { if (kept.get(key) === entry) kept.delete(key); entry.stop.abort(); } no(signal.reason); };
    signal.addEventListener('abort', leave, { once: true });
    entry.result.then(ok, no).finally(() => signal.removeEventListener('abort', leave));
  });
}

/** A block that may be wanted soon. */
export interface Soon { c: Cog; level: number; i: number; /** Bytes to download. */ size: number; /** Metres from the middle of the screen to its nearest edge. */ away: number }

/** The blocks of a window that are not here yet. `mx` and `my` are the middle of the screen in metres. */
export async function missing(c: Cog, level: number, x: number, y: number, w: number, h: number, mx: number, my: number): Promise<Soon[]> {
  const l = c.levels[level], side = l.block * l.res, out: Promise<Soon>[] = [];
  for (let by = Math.max(0, Math.floor(y / l.block)); by * l.block < Math.min(y + h, l.h); by++) for (let bx = Math.max(0, Math.floor(x / l.block)); bx * l.block < Math.min(x + w, l.w); bx++) {
    const i = by * l.across + bx, west = c.x0 + bx * side, north = c.y1 - by * side;
    if (kept.has(`${c.url}|${level}|${i}`)) continue;
    const away = Math.hypot(Math.max(west - mx, 0, mx - west - side), Math.max(north - side - my, 0, my - north));
    out.push(l.find(i).then(([, size]) => ({ c, level, i, size, away })));
  }
  return (await Promise.all(out)).filter((s) => s.size > 0);
}

/** The nearest blocks that fit in so many bytes. Bands of the same place stay together, as one alone is of no use. */
export function affordable<T extends { size: number; away: number }>(all: T[], bytes: number, most = 12): T[] {
  const out: T[] = [], sorted = [...all].sort((a, b) => a.away - b.away);
  for (let i = 0, j = 0; i < sorted.length; i = j) {
    while (j < sorted.length && sorted[j].away === sorted[i].away) j++;
    const group = sorted.slice(i, j);
    bytes -= group.reduce((n, s) => n + s.size, 0);
    if (bytes < 0 || out.length + group.length > most) break;
    out.push(...group);
  }
  return out;
}

/** Downloads blocks before they are asked for, a few at a time, so there is always room for what is on screen. No new one starts once `go` says no. */
export async function readAhead(list: Soon[], go: () => boolean, signal: AbortSignal, started: (bytes: number) => void) {
  const left = [...list];
  await Promise.all([1, 2, 3, 4].map(async () => {
    while (left.length && go()) {
      const s = left.shift()!;
      started(s.size);
      await readBlock(s.c, s.level, s.i, signal).catch(() => {});
    }
  }));
}

export interface Window { data: Pixels; x: number; y: number; w: number; h: number }

/**
 * The colour file holds red, green and blue as 1 to 255 in equal steps, the same for all years. This
 * gives the stored number of the band itself. 0 is no data, and 255 is anything brighter than `WHITE`.
 */
export const fromColour = (v: number) => (v ? Math.max(1, Math.round(v * 9.833 - 4.8)) : 0);
export const WHITE = 2500;
const COLOUR = Uint16Array.from({ length: 256 }, (_, v) => fromColour(v));

/** Pixels `x` to `x + w` and `y` to `y + h` of one level. Outside the file they are 0, which means no data. In the colour file, `part` is 0 for red, 1 for green and 2 for blue. */
export async function readWindow(c: Cog, level: number, x: number, y: number, w: number, h: number, signal: AbortSignal, part = 0): Promise<Window> {
  const l = c.levels[level], B = l.block, data = l.bits === 8 && l.per === 1 ? new Uint8Array(w * h) : new Uint16Array(w * h);
  const jobs: Promise<void>[] = [];
  for (let by = Math.max(0, Math.floor(y / B)); by * B < Math.min(y + h, l.h); by++) for (let bx = Math.max(0, Math.floor(x / B)); bx * B < Math.min(x + w, l.w); bx++) {
    jobs.push(readBlock(c, level, by * l.across + bx, signal).then((v) => {
      const a = Math.max(x, bx * B), b = Math.min(x + w, (bx + 1) * B, l.w), end = Math.min(y + h, (by + 1) * B, l.h);
      if (l.per > 1) for (let r = Math.max(y, by * B); r < end; r++) for (let c = a, from = ((r - by * B) * B + a - bx * B) * l.per + part, to = (r - y) * w + a - x; c < b; c++, from += l.per) data[to++] = COLOUR[v[from]];
      else for (let r = Math.max(y, by * B); r < end; r++) data.set(v.subarray((r - by * B) * B + a - bx * B, (r - by * B) * B + b - bx * B), (r - y) * w + a - x);
    }));
  }
  await Promise.all(jobs);
  return { data, x, y, w, h };
}
