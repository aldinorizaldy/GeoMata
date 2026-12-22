/** The street map and the site square. */
import { AttributionControl, Map as GlMap, NavigationControl, ScaleControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { corners, type Grid } from './lib/grid';

setWorkerUrl(workerUrl);

const STREETS = 'https://tiles.openfreemap.org/styles/positron';
const BLANK: StyleSpecification = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef0f3' } }] };

/** The free style is grey. White land and light blue water suit the bright look. */
function brighten(style: StyleSpecification): StyleSpecification {
  for (const l of style.layers) {
    if (l.type === 'background') l.paint = { ...l.paint, 'background-color': '#fbfcfd' };
    if (l.type === 'fill' && l.id === 'water') l.paint = { ...l.paint, 'fill-color': '#cbe5fa' };
  }
  return style;
}

async function streets(): Promise<StyleSpecification> {
  try {
    const r = await fetch(STREETS);
    if (r.ok) return brighten(await r.json());
  } catch { /* The site still works on a blank background. */ }
  return BLANK;
}

export class MapView {
  private map!: GlMap;

  async init(center: [number, number], zoom: number, onPick: (lat: number, lon: number) => void) {
    const map = this.map = new GlMap({
      container: 'map', style: await streets(), center, zoom, maxZoom: 18,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: false,
    });
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new ScaleControl({}), 'bottom-left');
    map.addControl(new AttributionControl({ compact: true }), 'bottom-right');
    map.getCanvas().style.cursor = 'crosshair';
    map.on('click', (e) => { const p = e.lngLat.wrap(); onPick(p.lat, p.lng); });
    await new Promise<void>((ok) => { map.once('style.load', () => ok()); if (map.isStyleLoaded()) ok(); });
    // Fold the credits on phones. The (i) button opens them, and the page footer repeats them.
    if (innerWidth <= 760) map.once('idle', () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
  }

  showSquare(g: Grid) {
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
    const x = c.map((p) => p[0]), y = c.map((p) => p[1]);
    // Glide only between nearby views. A long flight downloads map tiles nobody sees.
    const near = this.map.getZoom() > 8 && this.map.getBounds().contains([(x[0] + x[2]) / 2, (y[0] + y[2]) / 2]);
    this.map.fitBounds([[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]], {
      padding: Math.min(64, this.map.getContainer().clientHeight / 8), duration: near && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 700 : 0,
    });
  }
}
