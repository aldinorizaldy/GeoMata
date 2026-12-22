/** The street map and the site square. */
import { AttributionControl, type CanvasSource, Map as GlMap, NavigationControl, ScaleControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { corners, type Grid } from './lib/grid';

setWorkerUrl(workerUrl);

const STREETS = 'https://tiles.openfreemap.org/styles/positron';
/** Shown at once. The streets slot in under `anchor` when they arrive, and the site square goes above it. */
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

export class MapView {
  private map!: GlMap;
  private canvas = document.createElement('canvas');
  private grid?: Grid;
  private site?: Grid;
  /** Earlier and later picture while comparing. */
  private pair?: [HTMLCanvasElement, HTMLCanvasElement];
  private split = 0.5;
  private swipe = document.getElementById('swipe')!;

  async init(center: [number, number], zoom: number, onPick: (lat: number, lon: number) => void) {
    const map = this.map = new GlMap({
      container: 'map', style: BLANK, center, zoom, maxZoom: 18,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
    });
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new ScaleControl({}), 'bottom-left');
    map.addControl(new AttributionControl({ compact: true, customAttribution: 'Contains modified Copernicus Sentinel data' }), 'bottom-right');
    map.getCanvas().style.cursor = 'crosshair';
    map.on('click', (e) => { const p = e.lngLat.wrap(); onPick(p.lat, p.lng); });
    await new Promise<void>((ok) => { map.once('style.load', () => ok()); if (map.isStyleLoaded()) ok(); });
    map.on('move', () => this.placeSwipe());
    // Turning a phone changes the shape of the map. Wait for the new layout, then centre the site again.
    screen.orientation?.addEventListener('change', () => setTimeout(() => { if (this.site) this.fit(this.site); }, 300));
    this.bindSwipe();
    void addStreets(map);
    // Fold the credits on phones. The (i) button opens them, and the page footer repeats them.
    if (innerWidth <= 760) map.once('idle', () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
  }

  /** Draws the site square and clears the last picture. */
  showSquare(g: Grid, move = true) {
    const c = corners(g);
    const data = { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [[...c, c[0]]] } };
    const source = this.map.getSource('site') as GeoJSONSource | undefined;
    if (source) source.setData(data);
    else {
      this.map.addSource('site', { type: 'geojson', data });
      this.map.addLayer({ id: 'site-fill', type: 'fill', source: 'site', paint: { 'fill-color': '#1f4bff', 'fill-opacity': 0.08 } });
      this.map.addLayer({ id: 'site-edge', type: 'line', source: 'site', paint: { 'line-color': '#fff', 'line-width': 6 } });
      this.map.addLayer({ id: 'site-line', type: 'line', source: 'site', paint: { 'line-color': '#1f4bff', 'line-width': 3 } });
    }
    this.hidePicture();
    if (move) this.fit(g);
  }

  /** Brings a site into view. */
  private fit(g: Grid) {
    this.site = g;
    const c = corners(g), x = c.map((p) => p[0]), y = c.map((p) => p[1]);
    // The legend may have just appeared and made the map shorter.
    this.map.resize();
    // Glide only between nearby views. A long flight downloads map tiles nobody sees.
    const near = this.map.getZoom() > 8 && this.map.getBounds().contains([(x[0] + x[2]) / 2, (y[0] + y[2]) / 2]);
    this.map.fitBounds([[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]], {
      // Room for the layer buttons above.
      padding: { top: 64, bottom: 36, left: 24, right: 24 }, duration: near && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 700 : 0,
    });
  }

  hidePicture() {
    this.pair = undefined;
    this.placeSwipe();
    if (this.map.getLayer('picture')) this.map.setLayoutProperty('picture', 'visibility', 'none');
    if (this.map.getLayer('site-fill')) this.map.setLayoutProperty('site-fill', 'visibility', 'visible');
  }

  /** Lays a picture over the site square, or an earlier and a later one with a slider between them. */
  showPicture(p: Picture, g: Grid, earlier?: Picture) {
    this.grid = g;
    this.canvas.width = p.w; this.canvas.height = p.h;
    this.pair = earlier && [toCanvas(earlier), toCanvas(p)];
    if (!this.pair) this.canvas.getContext('2d')!.drawImage(toCanvas(p), 0, 0);
    if (!this.map.getSource('picture')) {
      this.map.addSource('picture', { type: 'canvas', canvas: this.canvas, coordinates: corners(g), animate: false });
      this.map.addLayer({ id: 'picture', type: 'raster', source: 'picture', paint: { 'raster-fade-duration': 0 } }, 'site-edge');
    }
    const source = this.map.getSource('picture') as CanvasSource;
    source.setCoordinates(corners(g));
    this.map.setPaintProperty('picture', 'raster-resampling', p.smooth ? 'linear' : 'nearest');
    this.map.setLayoutProperty('picture', 'visibility', 'visible');
    this.map.setLayoutProperty('site-fill', 'visibility', 'none');
    if (this.pair) this.drawPair(); else this.upload();
    this.placeSwipe();
  }

  /** One play and pause uploads the canvas once instead of on every frame. */
  private upload() {
    const source = this.map.getSource('picture') as CanvasSource;
    source.play();
    this.map.once('render', () => source.pause());
  }

  private drawPair() {
    const [a, b] = this.pair!, { width: w, height: h } = this.canvas, x = this.canvas.getContext('2d')!, cut = Math.round(this.split * w);
    x.clearRect(0, 0, w, h);
    if (cut > 0) x.drawImage(a, 0, 0, cut, h, 0, 0, cut, h);
    if (cut < w) x.drawImage(b, cut, 0, w - cut, h, cut, 0, w - cut, h);
    this.upload();
  }

  /** The slider's line on screen. The square can be tilted a little, because UTM north is not map north. */
  private placeSwipe() {
    this.swipe.hidden = !this.pair;
    if (!this.pair || !this.grid) return;
    const [tl, tr, br, bl] = corners(this.grid).map((c) => this.map.project(c)), f = this.split;
    const x1 = tl.x + (tr.x - tl.x) * f, y1 = tl.y + (tr.y - tl.y) * f, x2 = bl.x + (br.x - bl.x) * f, y2 = bl.y + (br.y - bl.y) * f;
    Object.assign(this.swipe.style, {
      left: `${(x1 + x2) / 2}px`, top: `${(y1 + y2) / 2}px`, height: `${Math.hypot(x2 - x1, y2 - y1)}px`,
      rotate: `${Math.atan2(x1 - x2, y2 - y1)}rad`,
    });
    this.swipe.setAttribute('aria-valuenow', String(Math.round(f * 100)));
  }

  private bindSwipe() {
    const s = this.swipe;
    const set = (v: number) => { this.split = Math.min(1, Math.max(0, v)); if (this.pair) this.drawPair(); this.placeSwipe(); };
    s.onpointerdown = (e) => { s.setPointerCapture(e.pointerId); e.preventDefault(); };
    s.onpointermove = (e) => {
      if (!s.hasPointerCapture(e.pointerId) || !this.grid) return;
      const [tl, tr, , bl] = corners(this.grid).map((c) => this.map.project(c)), box = this.map.getContainer().getBoundingClientRect();
      const left = (tl.x + bl.x) / 2;
      set((e.clientX - box.left - left) / (tr.x - tl.x));
    };
    s.onkeydown = (e) => {
      const d = { ArrowLeft: -0.05, ArrowRight: 0.05 }[e.key];
      if (d) { set(this.split + d); e.preventDefault(); }
    };
  }
}
