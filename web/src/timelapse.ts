/** One picture of a series with its words, used on screen, on paper and as a frame of the timelapse. All made in the browser. */
import { font, scaleBar } from './figure';
import { longDate, percent } from './format';
import { toUtm, type Grid } from './lib/grid';
import { QUALITIES, sureFires, type Day, type View } from './lib/series';
import type { Shape } from './lib/shape';

/** One layer on one date. The picture stays packed until it is drawn. Radar has no numbers, so no `day`. */
export interface Shot { id: string; date: string; pic: Blob; day?: Day; marks?: Blob }
export interface Look { grid: Grid; view: View; /** Name of the layer. */ layer: string; /** What its colours mean. */ help: string; /** Rings around possible fires, yellow over burned land. */ marks: boolean; shape?: Shape | null; name: string }

const INK = '#10131a', SOFT = '#5b6270', WIDE = 960, FOOT = 180;
/** Every frame has the same size, and even numbers, as video needs. */
export const FRAME = { w: WIDE, h: WIDE + FOOT };
export const clearWords = (d: Day) => `${percent(d.clear)} clear`;
/** Photos keep what lies around a boundary. Maps show the land alone, like the numbers. */
const AROUND: View[] = ['photo', 'infrared', 'fire'];

/** The place at one date, always in the same position. */
export async function paintPlace(x: CanvasRenderingContext2D, S: number, f: Shot, l: Look): Promise<void> {
  const { grid: g } = l, k = S / (g.w * g.res), bright = await createImageBitmap(f.pic), over = l.marks && f.marks ? await createImageBitmap(f.marks) : null;
  x.fillStyle = '#eef0f3'; x.fillRect(0, 0, S, S);
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(bright, 0, 0, S, S); bright.close();
  if (over) { x.imageSmoothingEnabled = false; x.drawImage(over, 0, 0, S, S); over.close(); x.imageSmoothingEnabled = true; }
  const at = (lon: number, lat: number) => { const [X, Y] = toUtm(g.zone, g.south, lon, lat); return [(X - g.x0) * k, (g.y1 - Y) * k] as const; }, z = S / WIDE;
  if (l.shape) {
    x.beginPath();
    for (const ring of l.shape.flat()) { ring.forEach(([lon, lat], i) => { const p = at(lon, lat); if (i) x.lineTo(...p); else x.moveTo(...p); }); x.closePath(); }
    if (!AROUND.includes(l.view)) { const p = new Path2D(); p.rect(0, 0, S, S); for (const ring of l.shape.flat()) { ring.forEach(([lon, lat], i) => { const q = at(lon, lat); if (i) p.lineTo(...q); else p.moveTo(...q); }); p.closePath(); } x.fillStyle = '#eef0f3'; x.fill(p, 'evenodd'); }
    x.lineJoin = 'round';
    for (const [w, c] of [[8, '#fff'], [4, '#1f4bff']] as const) { x.lineWidth = w * z; x.strokeStyle = c; x.stroke(); }
  }
  if (l.marks && f.day) for (const q of sureFires(f.day)) {
    const [px, py] = at(q.lon, q.lat), r = Math.max(13 * z, Math.sqrt(q.hectares * 10_000 / Math.PI) * k + 8 * z);
    for (const [w, c] of [[7, '#fff'], [3.5, '#d4003c']] as const) { x.beginPath(); x.arc(px, py, r, 0, 7); x.lineWidth = w * z; x.strokeStyle = c; x.stroke(); }
  }
  const [len, label] = scaleBar(g.w * g.res), bar = len * k;
  x.textBaseline = 'middle'; x.textAlign = 'left'; x.font = font(26 * z, 600);
  x.fillStyle = '#fff'; x.beginPath(); x.roundRect(14 * z, S - 82 * z, Math.max(bar, x.measureText(label).width) + 32 * z, 68 * z, 8 * z); x.fill();
  x.fillStyle = INK; x.fillText(label, 30 * z, S - 56 * z); x.fillRect(30 * z, S - 34 * z, bar, 6 * z);
}

function short(x: CanvasRenderingContext2D, text: string, width: number): string {
  if (x.measureText(text).width <= width) return text;
  let t = text;
  while (t && x.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t}…`;
}

/** The whole frame: the place, and under it the date, how clear it is, the name and the source. */
export async function paintFrame(c: HTMLCanvasElement, f: Shot, l: Look): Promise<void> {
  if (c.width !== FRAME.w) { c.width = FRAME.w; c.height = FRAME.h; }
  const x = c.getContext('2d')!, P = 26, d = f.day;
  await paintPlace(x, WIDE, f, l);
  x.fillStyle = '#fff'; x.fillRect(0, WIDE, FRAME.w, FOOT);
  x.textBaseline = 'middle'; x.textAlign = 'left';
  x.font = font(46, 650); x.fillStyle = INK; x.fillText(longDate(f.date), P, WIDE + 42);
  x.textAlign = 'right'; x.font = font(28, 600); x.fillText(d ? clearWords(d) : l.layer, WIDE - P, WIDE + 30);
  x.font = font(22); x.fillStyle = SOFT; if (d) x.fillText(QUALITIES[d.quality], WIDE - P, WIDE + 62);
  x.textAlign = 'left'; x.font = font(27, 600); x.fillStyle = INK; x.fillText(short(x, l.name, WIDE - 2 * P), P, WIDE + 98);
  x.font = font(20); x.fillStyle = SOFT;
  const words = `${l.layer}: ${l.help}` + (l.marks && d?.fires ? ' Red ring: possible active fire. Yellow: possibly burned since the last clear date.' : '');
  x.font = font(Math.max(15, Math.min(20, (20 * (WIDE - 2 * P)) / x.measureText(words).width))); x.fillText(short(x, words, WIDE - 2 * P), P, WIDE + 130);
  x.font = font(20);
  x.fillText(`Contains modified Copernicus Sentinel data ${f.date.slice(0, 4)}${l.view === 'radar' ? ', from Microsoft Planetary Computer' : ''}. Made with GeoMata.`, P, WIDE + 158);
}

export interface Film { blob: Blob; ending: 'mp4' | 'gif' }

/** Frames per second inside the video. Repeated frames cost little, and some phones play very slow videos badly. */
const RATE = 10;

/** H.264 in MP4, which phones and WhatsApp open. GIF where the browser cannot make that, or when asked for. */
export async function film(frames: Shot[], look: Look, seconds: number, gif: boolean, told: (done: number) => void, stopped: () => boolean): Promise<Film | null> {
  await document.fonts.ready;
  const c = document.createElement('canvas');
  if (!gif && 'VideoEncoder' in window) {
    try {
      const m = await import('./mp4');
      if (await m.canEncodeVideo('avc', { width: FRAME.w, height: FRAME.h, bitrate: 4e6 })) {
        const target = new m.BufferTarget(), out = new m.Output({ format: new m.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
        c.width = FRAME.w; c.height = FRAME.h;
        const source = new m.CanvasSource(c, { codec: 'avc', bitrate: 4e6, keyFrameInterval: 1 });
        out.addVideoTrack(source, { frameRate: RATE });
        await out.start();
        let n = 0;
        for (const [i, f] of frames.entries()) {
          if (stopped()) { await out.cancel(); return null; }
          await paintFrame(c, f, look);
          // The last date stays longer, before it starts again.
          for (let k = Math.max(1, Math.round(seconds * RATE)) * (i === frames.length - 1 ? 2 : 1); k > 0; k--) await source.add(n++ / RATE, 1 / RATE);
          told(i + 1);
        }
        await out.finalize();
        return { blob: new Blob([target.buffer!], { type: 'video/mp4' }), ending: 'mp4' };
      }
    } catch (e) { console.warn('No MP4 in this browser, so a GIF is made.', e); }
  }
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc'), gifs = GIFEncoder(), s = document.createElement('canvas'), k = 0.6;
  s.width = Math.round(FRAME.w * k); s.height = Math.round(FRAME.h * k);
  const x = s.getContext('2d', { willReadFrequently: true })!;
  for (const [i, f] of frames.entries()) {
    if (stopped()) return null;
    await paintFrame(c, f, look);
    x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, s.width, s.height);
    const { data } = x.getImageData(0, 0, s.width, s.height), colours = quantize(data, 256);
    gifs.writeFrame(applyPalette(data, colours), s.width, s.height, { palette: colours, delay: seconds * 1000 * (i === frames.length - 1 ? 2 : 1) });
    told(i + 1);
    await new Promise((r) => setTimeout(r));
  }
  gifs.finish();
  return { blob: new Blob([gifs.bytes() as Uint8Array<ArrayBuffer>], { type: 'image/gif' }), ending: 'gif' };
}
