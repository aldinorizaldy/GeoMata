/** The photo and the other draggable maps: a coarse one first, with the sharp one over it. One at a time. */
import { addProtocol, setMaxParallelImageRequests, type Map as GlMap } from 'maplibre-gl';
import { boxOf, metresPerPixel, yOf } from './lib/mosaic';
import type { Answer, Ask, MapLayer, Question, Replies } from './tiles.worker';

/** Farther out than this, about 150 m per pixel at the equator, one screen needs too many images. */
export const MIN_ZOOM = 9;
/** Web map tiles at this level have pixels of about 10 m. */
const DEEPEST = 14, WIDEST = 10;
/** Pixels along a piece of the coarse photo. The sharp one has 256 over half the width. */
const COARSE = 64;

export class Satellite {
  private worker = new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module' });
  private waiting = new Map<number, { ok: (i: ImageBitmap) => void; no: (e: Error) => void }>();
  private questions = new Map<number, { ok: (v: never) => void; no: (e: Error) => void; cloudy?: () => void }>();
  private count = 0;
  private places = 0;
  private key = '';
  /** Pieces still on their way, and whether any was asked for since the map was chosen. */
  private open = { coarse: 0, sharp: 0 };
  private asked = { coarse: false, sharp: false };
  bytes = 0;
  /** Land cover classes painted since the map was chosen. */
  seen = new Set<number>();
  onSeen = () => {};

  constructor(private map: GlMap, memory: number) {
    // The worker decides the order and shares downloads, so the map need not hold requests back.
    setMaxParallelImageRequests(64);
    this.ask({ type: 'start', memory });
    this.worker.onmessage = ({ data: a }: MessageEvent<Answer>) => {
      if (a.type === 'bytes') { this.bytes = a.bytes; return; }
      if (a.type === 'cloudy') { this.questions.get(a.id)?.cloudy?.(); return; }
      if (a.type === 'reply') {
        const q = this.questions.get(a.id);
        this.questions.delete(a.id);
        if (a.error) q?.no(new Error(a.error)); else q?.ok(a.value as never);
        return;
      }
      if (a.seen && this.waiting.has(a.id)) { const n = this.seen.size; for (const c of a.seen) this.seen.add(c); if (this.seen.size > n) this.onSeen(); }
      const w = this.waiting.get(a.id);
      this.waiting.delete(a.id);
      if (a.image) { if (w) w.ok(a.image); else a.image.close(); } else w?.no(new Error(a.error));
    };
    addProtocol('photo', ({ url }, stop) => new Promise((ok, no) => {
      const [key, layer, extra, size, z, x, y] = url.replace('photo://', '').split('/'), id = ++this.count;
      const part = size === String(COARSE) ? 'coarse' : 'sharp';
      this.asked[part] = true; this.open[part]++;
      const end = () => { this.open[part]--; };
      this.waiting.set(id, { ok: (data) => { end(); ok({ data }); }, no: (e) => { end(); no(e); } });
      stop.signal.addEventListener('abort', () => {
        if (!this.waiting.delete(id)) return;
        end();
        this.ask({ type: 'stop', id });
        no(new DOMException('No longer needed', 'AbortError'));
      });
      this.ask({ type: 'tile', id, key, layer: layer as MapLayer, extra, coarse: size === String(COARSE), size: Number(size), z: Number(z), x: Number(x), y: Number(y) });
    }));
  }

  private ask(a: Ask) { this.worker.postMessage(a); }

  /** Asks about images without showing one. Aborting `signal` drops the question. */
  question<Q extends Question>(q: Q, signal?: AbortSignal, cloudy?: () => void): Promise<Replies[Q['what']]> {
    const id = ++this.count;
    return new Promise((ok, no) => {
      this.questions.set(id, { ok, no, cloudy });
      signal?.addEventListener('abort', () => { if (this.questions.delete(id)) { this.ask({ type: 'stop', id }); no(new DOMException('No longer needed', 'AbortError')); } });
      this.ask({ type: 'ask', id, ...q });
    });
  }

  /** True when every visible piece is here. The coarse map has none at the widest zoom. */
  complete(part: 'coarse' | 'sharp'): boolean {
    const wide = part === 'coarse' && this.map.getZoom() < WIDEST - 0.5;
    return !this.open[part] && (this.asked[part] || wide) && !!this.map.getSource(part) && this.map.isSourceLoaded(part);
  }

  /** Takes the map off the screen and stops its downloads. */
  hide() {
    for (const id of ['coarse', 'sharp']) if (this.map.getSource(id)) { this.map.removeLayer(id); this.map.removeSource(id); }
  }

  /** Sets the day and place. Nothing is downloaded until `show`. The brightness is set by the ground around this point and then stays. */
  place(date: string, lon: number, lat: number, first?: string) {
    this.key = `p${++this.places}`;
    const z = Math.min(DEEPEST, Math.max(WIDEST + 1, Math.round(this.map.getZoom() + 1))) - 1;
    this.ask({ type: 'place', key: this.key, date, lon, lat, res: Math.min(250, metresPerPixel(boxOf(z, 0, Math.floor(yOf(lat) * 2 ** z)), COARSE)), first });
  }

  /** Shows one map. Only the visible pieces of this one are downloaded. */
  show(layer: MapLayer, extra = '0') {
    const { map, key } = this;
    // The old map goes first, so its colours never sit under the new legend.
    this.hide();
    this.seen.clear();
    this.asked = { coarse: false, sharp: false };
    if (layer !== 'photo' && layer !== 'infrared') this.ask({ type: 'quiet' });
    // The coarse photo has pixels eight times larger. Its pieces stay small, so it loads nothing far off screen.
    for (const { id, on, pixels, deepest } of [{ id: 'coarse', on: 512, pixels: COARSE, deepest: DEEPEST - 1 }, { id: 'sharp', on: 256, pixels: 256, deepest: DEEPEST }]) {
      map.addSource(id, { type: 'raster', tiles: [`photo://${key}/${layer}/${extra}/${pixels}/{z}/{x}/{y}`], tileSize: on, minzoom: WIDEST, maxzoom: deepest });
      map.addLayer({ id, type: 'raster', source: id, minzoom: MIN_ZOOM, paint: { 'raster-fade-duration': id === 'sharp' ? 150 : 0, 'raster-resampling': layer === 'cover' ? 'nearest' : 'linear' } });
    }
  }
}
