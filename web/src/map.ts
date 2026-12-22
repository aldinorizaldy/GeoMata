/** The map: base map, survey square, analysis overlay and the before/after divider. */
import { Map as GlMap, NavigationControl, ScaleControl, AttributionControl, setWorkerUrl, type CanvasSource, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { corners, type Grid } from './lib/grid';

setWorkerUrl(workerUrl);

const STREETS = 'https://tiles.openfreemap.org/styles/positron';
/** Optional. A free ArcGIS Location Platform key turns on the sharp satellite base map. */
const ARCGIS_KEY = import.meta.env.VITE_ARCGIS_KEY as string | undefined;

export interface Picture { w: number; h: number; px: Uint8ClampedArray; smooth: boolean }

const EMPTY: StyleSpecification = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#dfe5df' } }] };

async function baseStyle(): Promise<StyleSpecification> {
  try {
    const r = await fetch(STREETS);
    if (r.ok) return await r.json();
  } catch { /* The tool still works on a blank background. */ }
  return EMPTY;
}

const toCanvas = (p: Picture) => {
  const c = document.createElement('canvas');
  c.width = p.w; c.height = p.h;
  c.getContext('2d')!.putImageData(new ImageData(p.px as Uint8ClampedArray<ArrayBuffer>, p.w, p.h), 0, 0);
  return c;
};

export class MapView {
  map!: GlMap;
  private canvas = document.createElement('canvas');
  private grid: Grid | null = null;
  private left: HTMLCanvasElement | null = null;
  private right: HTMLCanvasElement | null = null;
  private split = 0.5;
  private swipe = document.getElementById('swipe')!;
  private satellite = false;

  async init(center: [number, number], zoom: number, onClick: (lon: number, lat: number) => void) {
    this.map = new GlMap({
      container: 'map', style: await baseStyle(), center, zoom, maxZoom: 18,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation();
    this.map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    this.map.addControl(new ScaleControl({}), 'bottom-right');
    this.map.addControl(new AttributionControl({ compact: true, customAttribution: 'Contains modified Copernicus Sentinel data' }), 'bottom-right');
    this.map.on('click', (e) => { const p = e.lngLat.wrap(); onClick(p.lng, p.lat); });
    this.map.on('move', () => this.placeSwipe());
    this.map.getCanvas().style.cursor = 'crosshair';
    this.bindSwipe();
    // Start with the credits folded on small screens; the (i) button opens them.
    if (window.innerWidth <= 760) this.map.once('load', () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
    await new Promise<void>((ok) => (this.map.isStyleLoaded() ? ok() : this.map.once('load', () => ok())));
    if (ARCGIS_KEY) {
      const first = this.map.getStyle().layers.find((l) => l.type !== 'background')?.id;
      this.map.addSource('sat', {
        type: 'raster', tileSize: 256, maxzoom: 19,
        tiles: [`https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${ARCGIS_KEY}`],
        attribution: 'Powered by <a href="https://www.esri.com">Esri</a> | Esri, Vantor, Earthstar Geographics, and the GIS User Community',
      });
      this.map.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } }, first);
      const b = document.getElementById('basemap') as HTMLButtonElement;
      b.hidden = false;
      b.onclick = () => {
        this.satellite = !this.satellite;
        b.textContent = this.satellite ? 'Street base map' : 'Satellite base map';
        for (const l of this.map.getStyle().layers) {
          if (l.id === 'sat') this.map.setLayoutProperty('sat', 'visibility', this.satellite ? 'visible' : 'none');
          else if (['fill', 'line', 'fill-extrusion'].includes(l.type) && !l.id.startsWith('aoi')) {
            this.map.setLayoutProperty(l.id, 'visibility', this.satellite ? 'none' : 'visible');
          }
        }
      };
    }
  }

  /** Draws the survey square and moves there. */
  setGrid(g: Grid, fly: boolean) {
    this.grid = g;
    this.left = this.right = null;
    const c = corners(g);
    const data = { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [[...c, c[0]]] } };
    const src = this.map.getSource('aoi') as GeoJSONSource | undefined;
    if (src) src.setData(data);
    else {
      this.map.addSource('aoi', { type: 'geojson', data });
      this.map.addLayer({ id: 'aoi-case', type: 'line', source: 'aoi', paint: { 'line-color': '#17332d', 'line-width': 5 } });
      this.map.addLayer({ id: 'aoi-line', type: 'line', source: 'aoi', paint: { 'line-color': '#ffb545', 'line-width': 2.5 } });
    }
    if (this.map.getLayer('overlay')) this.map.setLayoutProperty('overlay', 'visibility', 'none');
    this.placeSwipe();
    const lons = c.map((p) => p[0]), lats = c.map((p) => p[1]);
    if (fly) {
      this.map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
        { padding: this.map.getContainer().clientWidth > 760
          ? { top: 70, bottom: 40, left: 256, right: 40 } : { top: 60, bottom: 20, left: 12, right: 12 }, duration: 900 });
    }
  }

  /** Shows one picture, or two with a divider between them. */
  show(right: Picture, left?: Picture) {
    this.right = toCanvas(right);
    this.left = left ? toCanvas(left) : null;
    this.canvas.width = right.w; this.canvas.height = right.h;
    if (!this.map.getSource('overlay')) {
      this.map.addSource('overlay', { type: 'canvas', canvas: this.canvas, coordinates: corners(this.grid!), animate: false });
      this.map.addLayer({ id: 'overlay', type: 'raster', source: 'overlay', paint: { 'raster-fade-duration': 0 } }, 'aoi-case');
    }
    (this.map.getSource('overlay') as CanvasSource).setCoordinates(corners(this.grid!));
    this.map.setPaintProperty('overlay', 'raster-resampling', right.smooth ? 'linear' : 'nearest');
    this.map.setLayoutProperty('overlay', 'visibility', 'visible');
    this.draw();
    this.placeSwipe();
  }

  private draw() {
    if (!this.right) return;
    const { width: w, height: h } = this.canvas, ctx = this.canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.right, 0, 0);
    const cut = Math.round(this.split * w);
    if (this.left && cut > 0) {
      ctx.clearRect(0, 0, cut, h);
      ctx.drawImage(this.left, 0, 0, cut, h, 0, 0, cut, h);
    }
    const s = this.map.getSource('overlay') as CanvasSource | undefined;
    // One play/pause cycle uploads the canvas once instead of on every frame.
    if (s) { s.play(); this.map.once('render', () => s.pause()); }
  }

  private edge() {
    const c = corners(this.grid!), f = this.split;
    const mid = (a: [number, number], b: [number, number]) => this.map.project([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    return { top: mid(c[0], c[1]), bottom: mid(c[3], c[2]), x0: this.map.project(c[0]).x, x1: this.map.project(c[1]).x };
  }

  private placeSwipe() {
    this.swipe.hidden = !this.left;
    if (!this.left) return;
    const { top, bottom } = this.edge();
    Object.assign(this.swipe.style, { left: `${(top.x + bottom.x) / 2}px`, top: `${top.y}px`, height: `${bottom.y - top.y}px` });
    this.swipe.setAttribute('aria-valuenow', String(Math.round(this.split * 100)));
  }

  private setSplit(v: number) {
    this.split = Math.min(1, Math.max(0, v));
    this.draw();
    this.placeSwipe();
  }

  private bindSwipe() {
    this.swipe.onpointerdown = (e) => { this.swipe.setPointerCapture(e.pointerId); e.preventDefault(); this.swipe.focus(); };
    this.swipe.onpointermove = (e) => {
      if (!this.swipe.hasPointerCapture(e.pointerId)) return;
      const { x0, x1 } = this.edge();
      this.setSplit((e.clientX - this.map.getContainer().getBoundingClientRect().left - x0) / (x1 - x0));
    };
    this.swipe.onkeydown = (e) => {
      const d = { ArrowLeft: -0.05, ArrowRight: 0.05 }[e.key];
      if (d) { this.setSplit(this.split + d); e.preventDefault(); }
    };
  }

  /** What is on the square now, for export. */
  snapshot(): { left: HTMLCanvasElement | null; right: HTMLCanvasElement } | null {
    return this.right && { left: this.left, right: this.right };
  }

  get splitAt() { return this.left ? this.split : 0; }
}
