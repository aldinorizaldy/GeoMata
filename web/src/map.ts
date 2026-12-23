/** The street map under the photos. */
import { type Map as GlMap, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

setWorkerUrl(workerUrl);

const STREETS = 'https://tiles.openfreemap.org/styles/positron';
/** Shown at once. The streets slot in under `anchor` when they arrive. */
export const BLANK: StyleSpecification = {
  version: 8, sources: {},
  layers: [
    { id: 'blank', type: 'background', paint: { 'background-color': '#fbfcfd' } },
    { id: 'anchor', type: 'background', layout: { visibility: 'none' } },
  ],
};

/** The free style is grey. White land and light blue water suit the bright look. */
function brighten(style: StyleSpecification): StyleSpecification {
  for (const l of style.layers) {
    if (l.type === 'background') l.paint = { ...l.paint, 'background-color': '#fbfcfd' };
    if (l.type === 'fill' && l.id === 'water') l.paint = { ...l.paint, 'fill-color': '#cbe5fa' };
  }
  return style;
}

/** Adds the street map. The site works without it, so a slow or missing one is no error. */
export async function addStreets(map: GlMap) {
  try {
    const r = await fetch(STREETS);
    if (!r.ok) return;
    const style = brighten(await r.json());
    if (style.glyphs) map.setGlyphs(style.glyphs);
    if (typeof style.sprite === 'string') map.setSprite(style.sprite);
    for (const [id, source] of Object.entries(style.sources)) map.addSource(id, source);
    for (const layer of style.layers) map.addLayer(layer, 'anchor');
  } catch (e) { console.warn('The street map did not load.', e); }
}

export interface Picture { w: number; h: number; px: Uint8ClampedArray; /** Blend pixels when zoomed in. Off for classes. */ smooth: boolean }

export const toCanvas = (p: Picture) => {
  const c = document.createElement('canvas');
  c.width = p.w; c.height = p.h;
  c.getContext('2d')!.putImageData(new ImageData(p.px as Uint8ClampedArray<ArrayBuffer>, p.w, p.h), 0, 0);
  return c;
};
