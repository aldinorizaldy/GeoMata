/** Reads a window of a cloud-optimised GeoTIFF over HTTP range requests. */
import { BaseClient, BaseResponse, fromCustomClient, type GeoTIFF, type GeoTIFFImage } from 'geotiff';
import type { Grid } from './grid';

const open = new Map<string, Promise<GeoTIFF>>();
let most = 200;
/** How many files stay open, each with the parts of it that were read. */
export const keepFiles = (n: number) => { most = n; };

/** Adds what an archive wants to see with each request. See `radar.ts`. */
let sign = (url: string) => url;
export const signWith = (how: typeof sign) => { sign = how; };

/**
 * Browsers allow six downloads at a time per host. The satellite bucket answers on two addresses, so
 * its files are split between them to load twice as many at once. Pieces of one file are split too, by
 * `turn`. The same piece always gets the same address, so the browser finds it again.
 */
export function spread(url: string, turn = 0): string {
  const odd = ([...url].reduce((n, c) => n + c.charCodeAt(0), 0) + turn) % 2;
  return sign(odd ? url.replace('https://sentinel-cogs.s3.us-west-2.amazonaws.com/', 'https://s3.us-west-2.amazonaws.com/sentinel-cogs/') : url);
}

class Answer extends BaseResponse {
  constructor(private r: Response) { super(); }
  get status() { return this.r.status; }
  getHeader(name: string) { return this.r.headers.get(name) ?? undefined; }
  getData() { return this.r.arrayBuffer(); }
}
/** The start of a file may stay in the browser's cache. For the rest it is left out, as it makes pieces of one file wait for each other. */
class Client extends BaseClient {
  async request({ headers, signal }: RequestInit = {}) {
    const range = new Headers(headers).get('range') ?? '';
    return new Answer(await fetch(spread(this.url), { headers, signal, cache: /^bytes=0-/.test(range) ? 'default' : 'no-store' }));
  }
}

export function tiff(url: string): Promise<GeoTIFF> {
  let t = open.get(url);
  if (!t) {
    t = fromCustomClient(new Client(url), { blockSize: 16384, cacheSize: 200 } as object);
    t.catch(() => open.delete(url));
    open.set(url, t);
    if (open.size > most) open.delete(open.keys().next().value!);
  }
  return t;
}

/** Fetches the start of a file early, so a later read has one step less to wait for. */
export const prepare = (url: string) => { void tiff(url).then((t) => t.getImage(0)).catch(() => {}); };

/** The image (full size or overview) whose pixel size is closest to `res` without being coarser. */
async function level(t: GeoTIFF, res: number): Promise<{ img: GeoTIFFImage; res: number; box: number[] }> {
  const full = await t.getImage(0);
  const box = full.getBoundingBox();
  let img = full, best = (box[2] - box[0]) / full.getWidth();
  const n = await t.getImageCount();
  for (let i = 1; i < n; i++) {
    const c = await t.getImage(i);
    const r = (box[2] - box[0]) / c.getWidth();
    if (r > res * 1.01) break;
    img = c; best = r;
  }
  return { img, res: best, box };
}

/**
 * Band 1 of `url` on `grid`, nearest neighbour. The file must be in the grid's UTM zone.
 * Pixels outside the file are 0, which every dataset used here defines as "no data".
 */
export const readGrid = async (url: string, grid: Grid, signal?: AbortSignal): Promise<Uint16Array> => (await readSamples(url, grid, [0], signal))[0];

/** The same for several bands of one file, such as red, green and blue of the colour file. */
export const readSamples = (url: string, grid: Grid, samples: number[], signal?: AbortSignal) => readAs(url, grid, samples, (n) => new Uint16Array(n), signal);
/** The same for files with decimal numbers. */
export const readDecimals = async (url: string, grid: Grid) => (await readAs(url, grid, [0], (n) => new Float32Array(n)))[0];

async function readAs<T extends Uint16Array | Float32Array>(url: string, grid: Grid, samples: number[], make: (n: number) => T, signal?: AbortSignal): Promise<T[]> {
  const { img, res, box } = await level(await tiff(url), grid.res);
  signal?.throwIfAborted();
  const out = samples.map(() => make(grid.w * grid.h));
  const x0 = Math.max(0, Math.floor((grid.x0 - box[0]) / res + 1e-6));
  const y0 = Math.max(0, Math.floor((box[3] - grid.y1) / res + 1e-6));
  const x1 = Math.min(img.getWidth(), Math.ceil((grid.x0 + grid.w * grid.res - box[0]) / res - 1e-6));
  const y1 = Math.min(img.getHeight(), Math.ceil((box[3] - grid.y1 + grid.h * grid.res) / res - 1e-6));
  if (x1 <= x0 || y1 <= y0) return out;
  const src = (await img.readRasters({ window: [x0, y0, x1, y1], samples, signal })) as unknown as ArrayLike<number>[];
  const sw = x1 - x0;
  for (let r = 0; r < grid.h; r++) {
    const sy = Math.floor((box[3] - grid.y1 + (r + 0.5) * grid.res) / res) - y0;
    if (sy < 0 || sy >= y1 - y0) continue;
    for (let c = 0; c < grid.w; c++) {
      const sx = Math.floor((grid.x0 + (c + 0.5) * grid.res - box[0]) / res) - x0;
      if (sx >= 0 && sx < sw) for (let b = 0; b < out.length; b++) out[b][r * grid.w + c] = src[b][sy * sw + sx];
    }
  }
  return out;
}

/** 1st percentile of the coarsest overview, ignoring no-data. */
export async function darkest(url: string): Promise<number> {
  const t = await tiff(url);
  const img = await t.getImage((await t.getImageCount()) - 1);
  const [a] = (await img.readRasters({ samples: [0] })) as unknown as ArrayLike<number>[];
  const v = Array.from(a).filter((x) => x > 0).sort((p, q) => p - q);
  return v.length ? v[Math.floor(v.length * 0.01)] : 0;
}

/** Closes files whose address starts like this, and frees what was read of them. */
export const letGo = (start: string) => { for (const url of open.keys()) if (url.startsWith(start)) open.delete(url); };
