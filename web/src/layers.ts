/** The map layers: loads what each needs, paints it over the site and explains it in the legend. */
import { $, el } from './dom';
import type { Grid } from './lib/grid';
import * as ix from './lib/indices';
import { classShares, CLASSES, landcoverYears, paintClasses, readLandcover } from './lib/landcover';
import { readBand, type SceneMeta } from './lib/scenes';
import { readTerrain, type Terrain } from './lib/terrain';
import type { LayerId } from './link';
import type { MapView } from './map';

export const LAYERS: { id: LayerId; name: string; help: string }[] = [
  { id: 'photo', name: 'Photo', help: 'Natural colour, as the eye would see it.' },
  { id: 'infrared', name: 'Infrared', help: 'Healthy plants glow red. Water is dark. Bare soil and buildings are blue-green to white.' },
  { id: 'ndvi', name: 'Vegetation', help: 'NDVI. Darker green means denser, healthier plants.' },
  { id: 'ndwi', name: 'Water', help: 'NDWI. Above 0 is usually open water.' },
  { id: 'ndbi', name: 'Built-up', help: 'NDBI. High over buildings, but also over dry bare soil.' },
  { id: 'cover', name: 'Land cover', help: '' },
  { id: 'elevation', name: 'Elevation', help: 'Height above sea level.' },
  { id: 'slope', name: 'Slope', help: 'Steepness of the ground, from 30 m data.' },
];

/** One image over the site, at full detail once `sharp`. */
export interface Photo { scene: SceneMeta; grid: Grid; rgb: Float32Array[]; classes: Uint16Array; mask: Uint8Array; sharp: boolean }

const same = (a: Grid | undefined, b: Grid) => !!a && a.zone === b.zone && a.x0 === b.x0 && a.y1 === b.y1 && a.w === b.w && a.res === b.res;

export class Layers {
  id: LayerId = 'photo';
  grid?: Grid;
  photo?: Photo;
  nir?: Float32Array;
  terrain?: Terrain;
  years: number[] = [];
  readonly cover = new Map<number, Uint8Array>();
  /** What could not be loaded. */
  readonly failed = new Set<'nir' | 'swir' | 'terrain' | 'cover'>();
  private swir?: Float32Array;
  private swirAsked = false;
  private year = 0;

  constructor(private view: MapView, private onSelect: (id: LayerId) => void, private onData: () => void) {
    $('layers').append(...LAYERS.map((l) => {
      const b = el('button', { type: 'button', textContent: l.name, onclick: () => this.select(l.id) });
      b.dataset.id = l.id;
      return b;
    }));
  }

  select(id: LayerId) {
    this.id = id;
    this.onSelect(id);
    this.render();
    this.centreButton();
  }

  /** Forgets the image, and the ground data too when the site moved. */
  begin(grid?: Grid) {
    this.photo = this.nir = this.swir = undefined;
    this.swirAsked = false;
    this.failed.delete('nir'); this.failed.delete('swir');
    if (!grid || !same(this.grid, grid)) {
      this.grid = grid;
      this.terrain = undefined; this.years = []; this.year = 0; this.cover.clear(); this.failed.clear();
      if (grid) { void this.loadTerrain(grid); void this.loadCover(grid); }
    }
    this.render();
    this.onData();
    this.centreButton();
  }

  /** Phones show only some of the buttons, so bring the chosen one into view. */
  private centreButton() {
    const bar = $('layers'), b = bar.querySelector<HTMLElement>('[aria-pressed=true]');
    if (b) bar.scrollTo({ left: b.offsetLeft - (bar.clientWidth - b.clientWidth) / 2 });
  }

  setPhoto(p: Photo) {
    this.photo = p;
    this.render(); this.onData();
    if (!p.sharp) return;
    void readBand(p.scene, 'B08', p.grid).then((v) => { if (this.photo === p) this.nir = v; }, () => { if (this.photo === p) this.failed.add('nir'); })
      .then(() => { if (this.photo === p) { this.render(); this.onData(); } });
  }

  index(id: 'ndvi' | 'ndwi' | 'ndbi'): Float32Array | null {
    const { photo: p, nir } = this;
    if (!p?.sharp || !nir) return null;
    if (id === 'ndbi') return this.swir ? ix.masked(ix.normDiff(this.swir, nir), p.mask) : null;
    return ix.masked(id === 'ndvi' ? ix.normDiff(nir, p.rgb[0]) : ix.normDiff(p.rgb[1], nir), p.mask);
  }

  private async loadTerrain(grid: Grid) {
    let t: Terrain | undefined;
    try { t = await readTerrain(grid); } catch (e) { console.warn(e); }
    if (this.grid !== grid) return;
    if (t) this.terrain = t; else this.failed.add('terrain');
    this.render(); this.onData();
  }

  /** The first and last year, which the numbers compare. Others load when chosen. */
  private async loadCover(grid: Grid) {
    try {
      const years = await landcoverYears(grid);
      if (this.grid !== grid) return;
      if (!years.length) throw new Error('No land cover here');
      this.years = years;
      this.year = years[years.length - 1];
      await Promise.all([...new Set([years[0], this.year])].map((y) => this.loadYear(grid, y)));
    } catch (e) {
      if (this.grid !== grid) return;
      console.warn(e);
      this.failed.add('cover');
      this.render(); this.onData();
    }
  }

  private async loadYear(grid: Grid, year: number) {
    const v = await readLandcover(grid, year);
    if (this.grid !== grid) return;
    this.cover.set(year, v);
    this.render(); this.onData();
  }

  private chooseYear(year: number) {
    const { grid } = this;
    this.year = year;
    this.render();
    if (this.cover.has(year) || !grid) return;
    void this.loadYear(grid, year).catch(() => { if (this.grid === grid) { this.failed.add('cover'); this.render(); } });
  }

  private loadSwir() {
    const p = this.photo;
    if (this.swirAsked || !p?.sharp) return;
    this.swirAsked = true;
    void readBand(p.scene, 'B11', p.grid).then((v) => { if (this.photo === p) this.swir = v; }, () => { if (this.photo === p) this.failed.add('swir'); })
      .then(() => { if (this.photo === p) this.render(); });
  }

  private heights(): ix.Ramp {
    const s = ix.stats(this.terrain!.elevation), lo = s?.min ?? 0;
    return { ...ix.RAMPS.elevation, min: lo, max: Math.max(s?.max ?? 1, lo + 10) };
  }

  /** Paints the current layer. False while its data is not here yet. */
  private paint(): boolean {
    const { photo: p, terrain: t, grid: g } = this;
    if (!g) return false;
    if (this.id === 'photo' || this.id === 'infrared') {
      if (!p || (this.id === 'infrared' && !this.nir)) return false;
      const stretch = ix.stretchFor(p.rgb, p.mask);
      // Plants reflect far more infrared than visible light, so it is toned down to match.
      const bands = this.id === 'photo' ? p.rgb : [this.nir!.map((v) => v * 0.45), p.rgb[0], p.rgb[1]];
      this.view.showPicture({ w: p.grid.w, h: p.grid.h, px: ix.paintRgb(bands, stretch), smooth: true }, p.grid);
      return true;
    }
    if (this.id === 'cover') {
      const v = this.cover.get(this.year);
      if (v) this.view.showPicture({ w: g.w, h: g.h, px: paintClasses(v), smooth: false }, g);
      return !!v;
    }
    if (this.id === 'elevation' || this.id === 'slope') {
      if (!t) return false;
      const px = this.id === 'slope' ? ix.paintRamp(t.slope, ix.RAMPS.slope) : ix.paintRamp(t.elevation, this.heights(), t.shade);
      this.view.showPicture({ w: t.grid.w, h: t.grid.h, px, smooth: true }, t.grid);
      return true;
    }
    if (this.id === 'ndbi') this.loadSwir();
    const v = this.index(this.id);
    if (v) this.view.showPicture({ w: g.w, h: g.h, px: ix.paintRamp(v, ix.RAMPS[this.id]), smooth: true }, g);
    return !!v;
  }

  render() {
    $('layers').hidden = $('legend').hidden = !this.grid;
    $('layers').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === this.id)));
    if (!this.grid) return;
    const ready = this.paint();
    if (!ready) this.view.hidePicture();
    this.legend(ready);
  }

  private legend(ready: boolean) {
    const { id } = this, info = LAYERS.find((l) => l.id === id)!, box = $('legend');
    const needs = { photo: [], infrared: ['nir'], ndvi: ['nir'], ndwi: ['nir'], ndbi: ['nir', 'swir'], cover: ['cover'], elevation: ['terrain'], slope: ['terrain'] }[id] as ('nir' | 'swir' | 'terrain' | 'cover')[];
    if (!ready) {
      const broken = needs.some((n) => this.failed.has(n));
      const noPhoto = !this.photo && $('status').hidden && !['cover', 'elevation', 'slope'].includes(id);
      box.replaceChildren(el('p', { textContent: broken ? `${info.name} could not be loaded. Try again later.` : noPhoto ? 'No image to show here.' : `Loading ${info.name.toLowerCase()}…` }));
      return;
    }
    if (id === 'cover') {
      const seen = classShares(this.cover.get(this.year)!);
      const pick = document.createElement('select');
      pick.id = 'year';
      pick.setAttribute('aria-label', 'Land cover year');
      pick.append(...[...this.years].reverse().map((y) => new Option(String(y), String(y), false, y === this.year)));
      pick.onchange = () => this.chooseYear(Number(pick.value));
      box.replaceChildren(pick, el('ul', {}, ...CLASSES.filter((c) => seen.has(c.id)).map((c) => el('li', {}, swatch(c.color), c.name))));
      return;
    }
    const kids: Node[] = [];
    const bar = (r: ix.Ramp, f: (v: number) => string) => {
      const i = el('i', { className: 'ramp' });
      i.style.background = ix.cssRamp(r);
      kids.push(el('div', { className: 'scale' }, i, ...[r.min, (r.min + r.max) / 2, r.max].map((v) => el('span', { textContent: f(v) }))));
    };
    if (id === 'elevation') bar(this.heights(), (v) => `${Math.round(v).toLocaleString('en')} m`);
    else if (id === 'slope') bar(ix.RAMPS.slope, (v) => (v >= 40 ? '40°+' : `${v}°`));
    else if (id !== 'photo' && id !== 'infrared') bar(ix.RAMPS[id], (v) => String(+v.toFixed(2)));
    const gaps = ['ndvi', 'ndwi', 'ndbi'].includes(id) && this.photo!.mask.includes(0) ? ' Gaps are cloud or shadow.' : '';
    box.replaceChildren(...kids, el('p', { textContent: info.help + gaps }));
  }
}

export const swatch = (color: string) => { const i = el('i', { className: 'swatch' }); i.style.background = color; return i; };
