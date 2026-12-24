/** Draggable maps: a coarse one first, with the sharp one over it. One at a time, or two dates side by side. */
import { addProtocol, setMaxParallelImageRequests, type Map as GlMap } from 'maplibre-gl';
import { boxOf, latOf, lonOf, metresPerPixel, xOf, yOf } from './lib/mosaic';
import type { Answer, Ask, MapLayer, Question, Replies } from './tiles.worker';

/** Farther out than this, about 150 m per pixel at the equator, one screen needs too many images. */
export const MIN_ZOOM = 9;
/** Web map tiles at this level have pixels of about 10 m. */
const DEEPEST = 14, WIDEST = 10;
/** Pixels along a piece of the coarse photo. The sharp one has 256 over half the width. */
const COARSE = 64;

type Part = 'coarse' | 'sharp' | 'quick';
/** Metres per pixel of the coarse photo at a zoom of the map. */
export const coarseRes = (zoom: number, lat: number) => {
  const z = Math.min(DEEPEST, Math.max(WIDEST + 1, Math.round(zoom + 1))) - 1;
  return Math.min(250, metresPerPixel(boxOf(z, 0, Math.floor(yOf(lat) * 2 ** z)), COARSE));
};

/** Talks to the worker that downloads and paints. All maps share it, and with it what is in memory. */
export class Engine {
  private worker = new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module' });
  private pieces = new Map<number, { ok: (a: Extract<Answer, { type: 'tile' }>) => void; no: (e: Error) => void }>();
  private questions = new Map<number, { ok: (v: never) => void; no: (e: Error) => void; cloudy?: () => void; guess?: (date: string, platform: string) => void }>();
  private count = 0;
  readonly maps = new Map<string, Satellite>();
  bytes = 0;

  constructor(memory: number, disk: number) {
    // The worker decides the order and shares downloads, so the map need not hold requests back.
    setMaxParallelImageRequests(512);
    this.ask({ type: 'start', memory, disk });
    this.worker.onmessage = ({ data: a }: MessageEvent<Answer>) => {
      if (a.type === 'bytes') { this.bytes = a.bytes; return; }
      if (a.type === 'cloudy') { this.questions.get(a.id)?.cloudy?.(); return; }
      if (a.type === 'guess') { this.questions.get(a.id)?.guess?.(a.date, a.platform); return; }
      if (a.type === 'reply') {
        const q = this.questions.get(a.id);
        this.questions.delete(a.id);
        if (a.error) q?.no(new Error(a.error)); else q?.ok(a.value as never);
        return;
      }
      const w = this.pieces.get(a.id);
      this.pieces.delete(a.id);
      if (!w) a.image?.close(); else if (a.image) w.ok(a); else w.no(new Error(a.error));
    };
    addProtocol('photo', ({ url }, stop) => {
      const [key, layer, extra, size, z, x, y] = url.replace('photo://', '').split('/'), map = this.maps.get(key);
      if (!map) return Promise.reject(new DOMException('No longer needed', 'AbortError'));
      return map.piece({ key, layer: layer as MapLayer, extra: decodeURIComponent(extra), coarse: size === String(COARSE), quick: size === 'quick', size: Number(size) || COARSE, z: Number(z), x: Number(x), y: Number(y) }, stop.signal).then((data) => ({ data }));
    });
  }

  ask(a: Ask) { this.worker.postMessage(a); }

  /** Asks for one piece of a map. Returns how to cancel it. */
  piece(p: Omit<Extract<Ask, { type: 'tile' }>, 'id' | 'type'>, ok: (a: Extract<Answer, { type: 'tile' }>) => void, no: (e: Error) => void): () => void {
    const id = ++this.count;
    this.pieces.set(id, { ok, no });
    this.ask({ type: 'tile', id, ...p });
    return () => { if (this.pieces.delete(id)) this.ask({ type: 'stop', id }); };
  }

  /** Asks about images without showing one. Aborting `signal` drops the question. */
  question<Q extends Question>(q: Q, signal?: AbortSignal, cloudy?: () => void, guess?: (date: string, platform: string) => void): Promise<Replies[Q['what']]> {
    const id = ++this.count;
    return new Promise((ok, no) => {
      this.questions.set(id, { ok, no, cloudy, guess });
      signal?.addEventListener('abort', () => { if (this.questions.delete(id)) { this.ask({ type: 'stop', id }); no(new DOMException('No longer needed', 'AbortError')); } });
      this.ask({ type: 'ask', id, ...q });
    });
  }
}

let places = 0;

/** A ready-made picture of a photo: its middle, and its size in screen pixels at one zoom. */
export interface Still { layer: MapLayer; /** The land cover year it shows. */ extra?: string; url: string; lon: number; lat: number; zoom: number; w: number; h: number }

/** One date on one map. */
export class Satellite {
  /** Shown at once while the real photo loads over it. It belongs to one place and date. */
  still?: Still;
  key = '';
  private layer: MapLayer = 'photo';
  private date = '';
  /** Pieces still on their way, and whether any was asked for since the map was chosen. */
  private open = { coarse: 0, sharp: 0, quick: 0 };
  private asked = { coarse: false, sharp: false, quick: false };
  /** Whether the tiny preview gave a picture. */
  private quick = false;
  /** The share of the screen width in sight, from left to right. The slider hides the rest. */
  private span: [number, number] = [0, 1];
  /** Sharp pieces behind the slider. They wait until it uncovers them. */
  private held = new Set<{ x0: number; x1: number; go: () => void }>();
  /** Land cover classes painted since the map was chosen. */
  seen = new Set<number>();
  onSeen = () => {};
  private release = () => { for (const h of this.held) if (this.inSight(h)) { this.held.delete(h); h.go(); } };

  constructor(private map: GlMap, private engine: Engine) { map.on('move', this.release); }

  private inSight({ x0, x1 }: { x0: number; x1: number }): boolean {
    const w = this.map.getContainer().clientWidth, near = 30, c = this.map.getCenter();
    const left = this.map.project([x0, c.lat]).x, right = this.map.project([x1, c.lat]).x;
    return right > this.span[0] * w - near && left < this.span[1] * w + near;
  }

  look(from: number, to: number) { this.span = [from, to]; this.release(); }

  piece(p: Parameters<Engine['piece']>[0], signal: AbortSignal): Promise<ImageBitmap> {
    const part: Part = p.quick ? 'quick' : p.coarse ? 'coarse' : 'sharp', n = 2 ** p.z;
    this.asked[part] = true;
    return new Promise((ok, no) => {
      let cancel = () => {};
      const h = { x0: lonOf(p.x / n), x1: lonOf((p.x + 1) / n), go: () => {
        this.open[part]++;
        let ended = false;
        const end = () => { if (!ended) { ended = true; this.open[part]--; } };
        const stop = this.engine.piece(p, (a) => {
          end();
          if (p.quick && !a.blank) this.quick = true;
          if (a.seen) { const before = this.seen.size; for (const c of a.seen) this.seen.add(c); if (this.seen.size > before) this.onSeen(); }
          ok(a.image!);
        }, (e) => { end(); no(e); });
        cancel = () => { end(); stop(); };
      } };
      signal.addEventListener('abort', () => { this.held.delete(h); cancel(); no(new DOMException('No longer needed', 'AbortError')); });
      if (p.coarse || p.quick || this.inSight(h)) h.go(); else this.held.add(h);
    });
  }

  /** True when every piece in sight is here. The coarse map has none at the widest zoom. */
  complete(part: Part): boolean {
    const wide = part === 'coarse' && this.map.getZoom() < WIDEST - 0.5;
    return !this.open[part] && (this.asked[part] || wide) && !!this.map.getSource(part) && (this.held.size > 0 || this.map.isSourceLoaded(part));
  }

  /** True once there is a picture to look at, even a blurry one. */
  visible(): boolean {
    if (this.map.getSource('still')) return this.map.isSourceLoaded('still');
    return (this.quick && !this.open.quick && !!this.map.getSource('quick') && this.map.isSourceLoaded('quick')) || this.complete('coarse');
  }

  /** Takes the map off the screen and stops its downloads. */
  hide(but = '') {
    for (const id of ['quick', 'coarse', 'still', 'sharp']) if (id !== but) if (this.map.getSource(id)) { this.map.removeLayer(id); this.map.removeSource(id); }
    this.held.clear();
  }

  /** Sets the day and place. Nothing is downloaded until `show`. The brightness is set by the ground around this point and then stays. */
  place(date: string, lon: number, lat: number, first?: string) {
    this.forget();
    this.still = undefined;
    this.date = date;
    this.key = `p${++places}`;
    this.engine.maps.set(this.key, this);
    this.engine.ask({ type: 'place', key: this.key, date, lon, lat, res: coarseRes(this.map.getZoom(), lat), first });
  }

  private forget() { if (this.key) { this.engine.maps.delete(this.key); this.engine.ask({ type: 'drop', key: this.key }); this.key = ''; } }

  /** Ends this date: off the screen, downloads stopped, nothing kept waiting. */
  end() { this.hide(); this.forget(); this.map.off('move', this.release); }

  /** Puts the ready-made picture on screen, if there is one of this map. The rest follows with `show`. */
  begin(layer: MapLayer) { if (this.still?.layer === layer && !this.map.getSource('still')) this.addStill(this.still); }

  /** Shows one map. Only the visible pieces of this one are downloaded. */
  show(layer: MapLayer, extra = '0') {
    const { map, key } = this;
    // The old map goes first, so its colours never sit under the new legend.
    const still = this.still?.layer === layer && (this.still.extra ?? extra) === extra ? this.still : undefined;
    this.hide(still && 'still');
    this.layer = layer;
    this.seen.clear();
    this.asked = { coarse: false, sharp: false, quick: false };
    this.quick = false;
    if (still) this.begin(layer);
    if (layer !== 'photo' && layer !== 'infrared') this.engine.ask({ type: 'quiet', key });
    // The coarse photo has pixels eight times larger. Its pieces stay small, so it loads nothing far off screen.
    const first = layer === 'photo' && !still && this.date >= '2025' ? [{ id: 'quick', on: 512, pixels: 'quick', deepest: DEEPEST - 1 }] : [];
    for (const { id, on, pixels, deepest } of [...first, { id: 'coarse', on: 512, pixels: COARSE, deepest: DEEPEST - 1 }, { id: 'sharp', on: 256, pixels: 256, deepest: DEEPEST }]) {
      map.addSource(id, { type: 'raster', tiles: [`photo://${key}/${layer}/${encodeURIComponent(extra)}/${pixels}/{z}/{x}/{y}`], tileSize: on, minzoom: WIDEST, maxzoom: deepest });
      map.addLayer({ id, type: 'raster', source: id, minzoom: MIN_ZOOM, paint: { 'raster-fade-duration': id === 'sharp' ? 150 : 0, 'raster-resampling': layer === 'cover' ? 'nearest' : 'linear' } }, id === 'coarse' && still ? 'still' : undefined);
    }
  }

  /** Loads the ground around the screen and the next zoom, so that moving there shows it at once. */
  ahead(each: number, most: number) {
    const b = this.map.getBounds(), turn = Math.floor((b.getCenter().lng + 180) / 360);
    this.engine.ask({ type: 'ahead', key: this.key, layer: this.layer, z: Math.min(DEEPEST, Math.max(WIDEST, Math.round(this.map.getZoom() + 1))), each, most, x0: xOf(b.getWest()) - turn, x1: xOf(b.getEast()) - turn, y0: yOf(b.getNorth()), y1: yOf(b.getSouth()) });
  }

  private addStill({ url, lon, lat, zoom, w, h }: Still) {
    const world = 512 * 2 ** zoom, x = xOf(lon), y = yOf(lat), dx = w / 2 / world, dy = h / 2 / world;
    const at = (u: number, v: number): [number, number] => [lonOf(x + u * dx), latOf(y + v * dy)];
    this.map.addSource('still', { type: 'image', url, coordinates: [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)] });
    this.map.addLayer({ id: 'still', type: 'raster', source: 'still', minzoom: MIN_ZOOM, paint: { 'raster-fade-duration': 0 } });
  }
}
