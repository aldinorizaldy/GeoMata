/** The map layers: loads what each needs, paints it over the site and explains it in the legend. */
import { $, el } from './dom';
import type { Grid } from './lib/grid';
import * as ix from './lib/indices';
import { classShares, CLASSES, landcoverYears, paintClasses, readLandcover } from './lib/landcover';
import { ndviChange } from './lib/change';
import { shortDate } from './format';
import { readBand, withSnow, type SceneMeta } from './lib/scenes';
import { openWater, sampleOn } from './lib/surface';
import { readTerrain, type Terrain } from './lib/terrain';
import type { LayerId } from './link';
import type { MapView, Picture } from './map';

export const LAYERS: { id: LayerId; name: string; help: string }[] = [
  { id: 'photo', name: 'Photo', help: 'Natural colour, as the eye would see it.' },
  { id: 'change', name: 'Change', help: 'Change in NDVI from the earlier to the later date.' },
  { id: 'infrared', name: 'Infrared', help: 'Healthy plants glow red. Water is dark. Bare soil and buildings are blue-green to white.' },
  { id: 'ndvi', name: 'Vegetation', help: 'NDVI. Darker green means denser, healthier plants.' },
  { id: 'ndwi', name: 'Water', help: 'NDWI. Above 0 is usually open water.' },
  { id: 'ndbi', name: 'Built-up', help: 'NDBI. High over buildings, but also over dry bare soil.' },
  { id: 'cover', name: 'Land cover', help: '' },
  { id: 'elevation', name: 'Elevation', help: 'Height above sea level.' },
  { id: 'slope', name: 'Slope', help: 'Steepness of the ground, from 30 m data.' },
];

/** One image over the site, at full detail once `sharp`. */
export interface Photo { scene: SceneMeta; grid: Grid; rgb: Float32Array[]; classes: Uint16Array; mask: Uint8Array; hazy: boolean; sharp: boolean }

/** A photo with the bands that load after it. */
export interface Shot { photo: Photo; nir?: Float32Array; swir?: Float32Array; swirAsked?: boolean; failed: Set<'nir' | 'swir'> }

const same = (a: Grid | undefined, b: Grid) => !!a && a.zone === b.zone && a.x0 === b.x0 && a.y1 === b.y1 && a.w === b.w && a.res === b.res;

export class Layers {
  id: LayerId = 'photo';
  grid?: Grid;
  now?: Shot;
  /** The image to compare with. It can be older or newer than `now`. */
  then?: Shot;
  /** True from the moment a comparison is asked for. */
  comparing = false;
  terrain?: Terrain;
  years: number[] = [];
  readonly cover = new Map<number, Uint8Array>();
  /** What could not be loaded. */
  readonly failed = new Set<'terrain' | 'cover'>();
  private changed?: { key: unknown[]; delta: Float32Array };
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
    this.now = undefined;
    if (!grid || !same(this.grid, grid)) {
      this.grid = grid;
      this.then = undefined;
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

  setPhoto(photo: Photo) {
    this.now = { photo, failed: new Set() };
    this.render(); this.onData();
    if (photo.sharp) void this.loadBand(this.now, 'nir');
  }

  /** Starts, changes or, without a photo, ends the comparison. */
  setThen(photo?: Photo) {
    this.then = photo && { photo, failed: new Set() };
    this.comparing = !!photo;
    if (this.then) void this.loadBand(this.then, 'nir');
    else if (this.id === 'change') this.select('photo');
    this.render(); this.onData();
  }

  private async loadBand(shot: Shot, band: 'nir' | 'swir') {
    const { scene, grid } = shot.photo;
    try {
      const v = await readBand(scene, band === 'nir' ? 'B08' : 'B11', grid);
      if (band === 'nir') shot.photo = { ...shot.photo, classes: withSnow(shot.photo.classes, shot.photo.rgb[2], shot.photo.rgb[0], v) };
      shot[band] = v;
    } catch { shot.failed.add(band); }
    if (shot === this.now || shot === this.then) { this.render(); this.onData(); }
  }

  /** Both images, earlier first, once both are at full detail. */
  pair(): [Shot, Shot] | null {
    const { now, then } = this;
    if (!now?.photo.sharp || !then) return null;
    return then.photo.scene.date <= now.photo.scene.date ? [then, now] : [now, then];
  }

  index(id: 'ndvi' | 'ndwi' | 'ndbi', shot = this.now): Float32Array | null {
    if (!shot?.photo.sharp || !shot.nir) return null;
    const { photo: p, nir } = shot;
    if (id === 'ndbi') return shot.swir ? ix.masked(ix.normDiff(shot.swir, nir), p.mask) : null;
    return ix.masked(id === 'ndvi' ? ix.normDiff(nir, p.rgb[0]) : ix.normDiff(p.rgb[1], nir), p.mask);
  }

  /** Open water on one date. Null until the image and the slope are here. */
  water(shot = this.now): Float32Array | null {
    const ndwi = this.index('ndwi', shot), t = this.terrain;
    if (!ndwi || !shot || (!t && !this.failed.has('terrain'))) return null;
    return openWater(ndwi, shot.photo.classes, t ? sampleOn(shot.photo.grid, t.grid, t.slope) : new Float32Array(ndwi.length));
  }

  /** NDVI change between the two dates. */
  change(): Float32Array | null {
    const pair = this.pair();
    if (!pair) return null;
    const key = [pair[0].nir, pair[1].nir, this.terrain];
    if (this.changed && key.every((k, i) => k === this.changed!.key[i])) return this.changed.delta;
    const [a, b] = pair.map((s) => ({ ndvi: this.index('ndvi', s), classes: s.photo.classes, water: this.water(s) }));
    if (!a.ndvi || !b.ndvi || !a.water || !b.water) return null;
    const delta = ndviChange(a as Parameters<typeof ndviChange>[0], b as Parameters<typeof ndviChange>[0]);
    this.changed = { key, delta };
    return delta;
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

  private heights(): ix.Ramp {
    const s = ix.stats(this.terrain!.elevation), lo = s?.min ?? 0;
    return { ...ix.RAMPS.elevation, min: lo, max: Math.max(s?.max ?? 1, lo + 10) };
  }

  /** The current layer for one image. Null while its data is not here yet. */
  private picture(shot: Shot): Picture | null {
    const { photo: p } = shot, { id } = this, size = { w: p.grid.w, h: p.grid.h, smooth: true };
    if (id === 'photo') return { ...size, px: ix.paintRgb(p.rgb, ix.stretchFor(p.rgb, p.mask)) };
    // Plants reflect far more infrared than visible light, so it is toned down to match.
    if (id === 'infrared') return shot.nir ? { ...size, px: ix.paintRgb([shot.nir.map((v) => v * 0.45), p.rgb[0], p.rgb[1]], ix.stretchFor(p.rgb, p.mask)) } : null;
    if (id !== 'ndvi' && id !== 'ndwi' && id !== 'ndbi') return null;
    if (id === 'ndbi' && p.sharp && !shot.swirAsked) { shot.swirAsked = true; void this.loadBand(shot, 'swir'); }
    const v = this.index(id, shot);
    return v && { ...size, px: ix.paintRamp(v, ix.RAMPS[id]) };
  }

  /** Paints the current layer. False while its data is not here yet. */
  private paint(): boolean {
    const { terrain: t, grid: g } = this;
    if (!g) return false;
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
    if (this.id === 'change') {
      const v = this.change();
      if (v) this.view.showPicture({ w: g.w, h: g.h, px: ix.paintRamp(v, ix.RAMPS.change), smooth: true }, g);
      return !!v;
    }
    const pair = this.pair();
    if (pair) {
      const [a, b] = pair.map((s) => this.picture(s));
      if (!a || !b) return false;
      $('tag-a').textContent = shortDate(pair[0].photo.scene.date);
      $('tag-b').textContent = shortDate(pair[1].photo.scene.date);
      this.view.showPicture(b, g, a);
      return true;
    }
    const one = this.now && this.picture(this.now);
    if (one) this.view.showPicture(one, this.now!.photo.grid);
    return !!one;
  }

  render() {
    $('layers').hidden = $('legend').hidden = !this.grid;
    $('layers').querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.id === this.id));
      if (b.dataset.id === 'change') b.hidden = !this.comparing;
    });
    if (!this.grid) return;
    const ready = this.paint();
    if (!ready) this.view.hidePicture();
    this.legend(ready);
  }

  private legend(ready: boolean) {
    const { id } = this, info = LAYERS.find((l) => l.id === id)!, box = $('legend');
    const ground = id === 'cover' || id === 'elevation' || id === 'slope';
    if (!ready) {
      const broken = ground ? this.failed.has(id === 'cover' ? 'cover' : 'terrain') : [this.now, this.then].some((x) => x?.failed.has('nir') || (id === 'ndbi' && x?.failed.has('swir')));
      const noPhoto = !this.now && $('status').hidden && !ground;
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
    else if (id === 'change') bar(ix.RAMPS.change, (v) => (v < 0 ? 'Less green' : v > 0 ? 'Greener' : 'Same'));
    else if (id !== 'photo' && id !== 'infrared') bar(ix.RAMPS[id], (v) => String(+v.toFixed(2)));
    const cloudy = [this.now, this.then].some((x) => x?.photo.mask.includes(0));
    const gaps = id === 'change' ? ' Gaps: water, cloud, snow.' : ['ndvi', 'ndwi', 'ndbi'].includes(id) && cloudy ? ' Gaps are cloud or shadow.' : '';
    box.replaceChildren(...kids, el('p', { textContent: info.help + gaps }));
  }
}

export const swatch = (color: string) => { const i = el('i', { className: 'swatch' }); i.style.background = color; return i; };
