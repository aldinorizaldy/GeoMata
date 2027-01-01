/** Draws a map layer with its dates, scale bar and legend on one canvas, for saving and printing. */
import { longDate } from './format';
import type { SiteData } from './data';
import { barLength, isCoarse, viewOf } from './lib/crop';
import { toUtm, type Grid } from './lib/grid';
import type { Shape } from './lib/shape';
import { toCanvas } from './map';
import type { LayerId } from './link';
import { num, tx } from './lib/text';

const INK = '#10131a', SOFT = '#5b6270', PAPER = '#fff';
export const font = (size: number, weight = 400) => `${weight} ${size}px 'Instrument Sans Variable', system-ui, sans-serif`;

export function wrap(x: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const word of text.split(' ')) {
    const last = out.at(-1);
    if (last !== undefined && x.measureText(`${last} ${word}`).width <= width) out[out.length - 1] = `${last} ${word}`; else out.push(word);
  }
  return out;
}

export function scaleBar(metres: number): [number, string] {
  const len = barLength(metres);
  return [len, len >= 1000 ? `${num(len / 1000)} km` : `${len} m`];
}

/**
 * Draws the land on a square of `S` dots, `left` from the edge. With a boundary the picture is cut to the plot, and shows the
 * land inside it alone, like the numbers. Returns the ground that is in the picture.
 */
export function paintLand(x: CanvasRenderingContext2D, S: number, grid: Grid, shape: Shape | null | undefined, pics: { image: CanvasImageSource & { width: number; height: number }; smooth: boolean }[], left = 0, line = 1): Grid {
  const v = viewOf(grid, shape), few = !!shape && isCoarse(v), k = S / (v.w * v.res);
  x.fillStyle = '#eef0f3'; x.fillRect(left, 0, S, S);
  for (const { image: i, smooth } of pics) {
    const px = i.width / (grid.w * grid.res), py = i.height / (grid.h * grid.res);
    x.imageSmoothingEnabled = smooth && !few; x.imageSmoothingQuality = 'high';
    x.drawImage(i, (v.x0 - grid.x0) * px, (grid.y1 - v.y1) * py, v.w * v.res * px, v.h * v.res * py, left, 0, S, S);
  }
  x.imageSmoothingEnabled = true;
  if (!shape) return v;
  const path = new Path2D(), around = new Path2D();
  for (const ring of shape.flat()) {
    ring.forEach(([lon, lat], i) => { const [X, Y] = toUtm(v.zone, v.south, lon, lat), at = [left + (X - v.x0) * k, (v.y1 - Y) * k] as const; if (i) path.lineTo(...at); else path.moveTo(...at); });
    path.closePath();
  }
  around.rect(left, 0, S, S); around.addPath(path);
  x.fillStyle = '#eef0f3'; x.fill(around, 'evenodd');
  x.lineJoin = 'round';
  for (const [w, color] of [[8, '#fff'], [4, '#1f4bff']] as const) { x.lineWidth = w * line; x.strokeStyle = color; x.stroke(path); }
  return v;
}

/** Null while the layer is still loading. `zoom` enlarges the text, for pictures printed small. */
export function figure(layers: SiteData, id: LayerId, zoom = 1, year?: number): HTMLCanvasElement | null {
  const shown = layers.shown(id, year);
  if (!shown) return null;
  const { pics, dates, grid } = shown, key = layers.key(id, year), z = (v: number) => v * zoom;
  const S = pics.length > 1 ? 800 : 1200, GAP = 16, W = S * pics.length + GAP * (pics.length - 1);
  const c = document.createElement('canvas');
  c.width = W; c.height = S + z(400);
  const x = c.getContext('2d')!;
  x.fillStyle = PAPER; x.fillRect(0, 0, c.width, c.height);
  x.textBaseline = 'middle';
  const box = (left: number, top: number, w: number, h: number, r: number, color: string | CanvasGradient) => { x.fillStyle = color; x.beginPath(); x.roundRect(left, top, w, h, r); x.fill(); };
  pics.forEach((p, i) => {
    const left = i * (S + GAP);
    paintLand(x, S, grid, layers.shape, [{ image: toCanvas(p), smooth: p.smooth }], left);
    if (!dates[i]) return;
    const text = /^\d{4}$/.test(dates[i]) ? dates[i] : ((d) => (d.length > 1 ? tx.toDate(d[0], d[1]) : d[0]))(dates[i].split(' ').map(longDate));
    x.font = font(z(24), 600);
    box(left + 16, 16, x.measureText(text).width + z(28), z(42), 8, PAPER);
    x.fillStyle = INK; x.fillText(text, left + 16 + z(14), 16 + z(22));
  });
  const view = viewOf(grid, layers.shape), metres = view.w * view.res, [len, label] = scaleBar(metres), bar = (len / metres) * S;
  box(16, S - 16 - z(54), bar + 32, z(54), 8, PAPER);
  x.fillStyle = INK; x.font = font(z(20), 600); x.fillText(label, 32, S - 16 - z(34));
  x.fillRect(32, S - 16 - z(18), bar, z(5));

  const start = S + z(24);
  let y = start;
  if (key.classes) {
    let left = 0;
    x.font = font(z(22));
    for (const k of key.classes) {
      const w = x.measureText(k.name).width + z(62);
      if (left + w - z(30) > W) { left = 0; y += z(36); }
      box(left, y + z(4), z(22), z(22), z(5), k.color);
      x.fillStyle = INK; x.fillText(k.name, left + z(32), y + z(16));
      left += w;
    }
    y += z(40);
  } else if (key.ramp) {
    const w = z(400), g = x.createLinearGradient(0, 0, w, 0), n = key.ramp.stops.length - 1;
    key.ramp.stops.forEach((s, i) => g.addColorStop(i / n, `rgb(${s.join(',')})`));
    box(0, y, w, z(18), z(9), g);
    x.fillStyle = INK; x.font = font(z(20));
    key.marks!.forEach((m, i) => { x.textAlign = (['left', 'center', 'right'] as const)[i]; x.fillText(m, (i * w) / 2, y + z(38)); });
    x.textAlign = 'left';
    y += z(60);
  }
  const help = [key.help, layers.shape && isCoarse(view) ? tx.ownPixels : ''].filter(Boolean).join(' ');
  if (help) {
    x.font = font(z(22)); x.fillStyle = SOFT;
    const left = key.ramp ? z(440) : 0;
    let top = key.classes ? y + z(4) : start;
    for (const l of wrap(x, help, W - left)) { x.fillText(l, left, top + z(12)); top += z(30); }
    y = Math.max(y, top);
  }
  return crop(c, Math.ceil(y));
}

export function crop(c: HTMLCanvasElement, h: number): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = c.width; out.height = h;
  out.getContext('2d')!.drawImage(c, 0, 0);
  return out;
}
