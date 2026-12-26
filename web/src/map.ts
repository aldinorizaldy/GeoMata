/** The street map under the photos. */
import { type Map as GlMap, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

setWorkerUrl(workerUrl);

/** Shown at once. The pale streets slot in under `streets` when they arrive, and the coloured map under `anchor`. */
export const BLANK: StyleSpecification = {
  version: 8, sources: {},
  layers: [
    { id: 'blank', type: 'background', paint: { 'background-color': '#fbfcfd' } },
    { id: 'streets', type: 'background', layout: { visibility: 'none' } },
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

/** Adds the layers of a style that shares its data, letters and icons with the other one. */
function addStyle(map: GlMap, style: StyleSpecification, before: string) {
  if (!map.getSource('openmaptiles')) {
    if (style.glyphs) map.setGlyphs(style.glyphs);
    if (typeof style.sprite === 'string') map.setSprite(style.sprite);
  }
  for (const [id, source] of Object.entries(style.sources)) if (!map.getSource(id)) map.addSource(id, source);
  for (const layer of style.layers) map.addLayer(layer, before);
}

async function styleOf(name: string): Promise<StyleSpecification> {
  const r = await fetch(`https://tiles.openfreemap.org/styles/${name}`);
  if (!r.ok) throw new Error(`The street map answered with error ${r.status}.`);
  return r.json();
}

/** Adds the street map. The site works without it, so a slow or missing one is no error. */
export async function addStreets(map: GlMap) {
  try { addStyle(map, brighten(await styleOf('positron')), 'streets'); } catch (e) { console.warn('The street map did not load.', e); }
}

let coloured: Promise<StyleSpecification> | undefined, wanted = false;
/** Gets the description of the coloured map, a small file, so that it is there when the map is chosen. */
export function readyMap(): Promise<StyleSpecification> {
  coloured ??= styleOf('liberty').then((s) => ({ ...s, layers: s.layers.filter((l) => l.type !== 'fill-extrusion').map((l) => ({ ...l, id: `map-${l.id}` })) }));
  coloured.catch(() => { coloured = undefined; });
  return coloured;
}
/** Shows or hides the coloured street map. The pale one stays under it until it is there. */
export async function streetMap(map: GlMap, on: boolean) {
  wanted = on;
  if (!on && !map.getLayer('map-background')) return;
  const style = await readyMap();
  if (wanted !== on) return;
  if (!map.getLayer('map-background')) { addStyle(map, style, 'anchor'); return; }
  for (const { id } of style.layers) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
}

export interface Picture { w: number; h: number; px: Uint8ClampedArray; /** Blend pixels when zoomed in. Off for classes. */ smooth: boolean }

export const toCanvas = (p: Picture) => {
  const c = document.createElement('canvas');
  c.width = p.w; c.height = p.h;
  c.getContext('2d')!.putImageData(new ImageData(p.px as Uint8ClampedArray<ArrayBuffer>, p.w, p.h), 0, 0);
  return c;
};
