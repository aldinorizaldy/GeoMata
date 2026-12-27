/** Draws a map layer with its dates, scale bar and legend on one canvas, for saving and printing. */
import { longDate } from './format';
import type { SiteData } from './data';
import { toUtm } from './lib/grid';
import { toCanvas } from './map';
import type { LayerId } from './link';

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

/** A round length for the scale bar, about a quarter of the picture. */
export function scaleBar(metres: number): [number, string] {
  const len = [2000, 1000, 500, 200].find((v) => v <= metres / 4) ?? 100;
  return [len, len >= 1000 ? `${len / 1000} km` : `${len} m`];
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
    x.fillStyle = '#eef0f3'; x.fillRect(left, 0, S, S);
    x.imageSmoothingEnabled = p.smooth; x.imageSmoothingQuality = 'high';
    x.drawImage(toCanvas(p), left, 0, S, S);
    if (layers.shape) {
      const k = S / (grid.w * grid.res), line = () => { for (const ring of layers.shape!.flat()) { ring.forEach(([lon, lat], j) => { const [X, Y] = toUtm(grid.zone, grid.south, lon, lat), at = [left + (X - grid.x0) * k, (grid.y1 - Y) * k] as const; if (j) x.lineTo(...at); else x.moveTo(...at); }); x.closePath(); } };
      // Photos keep a faint view of the surroundings. Maps show the land alone, like the numbers.
      x.beginPath(); x.rect(left, 0, S, S); line();
      x.fillStyle = id === 'photo' || id === 'infrared' || id === 'fire' ? 'rgba(255,255,255,.45)' : '#eef0f3'; x.fill('evenodd');
      x.beginPath(); line(); x.lineJoin = 'round';
      for (const [w, color] of [[8, '#fff'], [4, '#1f4bff']] as const) { x.lineWidth = w; x.strokeStyle = color; x.stroke(); }
    }
    if (!dates[i]) return;
    const text = /^\d{4}$/.test(dates[i]) ? dates[i] : dates[i].split(' to ').map(longDate).join(' to ');
    x.font = font(z(24), 600);
    box(left + 16, 16, x.measureText(text).width + z(28), z(42), 8, PAPER);
    x.fillStyle = INK; x.fillText(text, left + 16 + z(14), 16 + z(22));
  });
  const metres = grid.w * grid.res, [len, label] = scaleBar(metres), bar = (len / metres) * S;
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
  if (key.help) {
    x.font = font(z(22)); x.fillStyle = SOFT;
    const left = key.ramp ? z(440) : 0;
    let top = start;
    for (const l of wrap(x, key.help, W - left)) { x.fillText(l, left, top + z(12)); top += z(30); }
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
