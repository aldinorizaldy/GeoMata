/** The map layers: loads what each needs, paints it over the site and explains it in the legend. */
import { $, el } from './dom';
import type { Grid } from './lib/grid';
import * as ix from './lib/indices';
import { classShares, CLASSES, landcoverYears, paintClasses, readLandcover, type LcClass } from './lib/landcover';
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
      if (grid) { void this.loadTerrain(grid); void this.loadCover(grid); } else $('legend').hidden = true;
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

  /** One layer for one image. Null while its data is not here yet. */
  private picture(shot: Shot, id: LayerId): Picture | null {
    const { photo: p } = shot, size = { w: p.grid.w, h: p.grid.h, smooth: true };
    if (id === 'photo') return { ...size, px: ix.paintRgb(p.rgb, ix.stretchFor(p.rgb, p.mask)) };
    // Plants reflect far more infrared than visible light, so it is toned down to match.
    if (id === 'infrared') return shot.nir ? { ...size, px: ix.paintRgb([shot.nir.map((v) => v * 0.45), p.rgb[0], p.rgb[1]], ix.stretchFor(p.rgb, p.mask)) } : null;
    if (id !== 'ndvi' && id !== 'ndwi' && id !== 'ndbi') return null;
    if (id === 'ndbi' && p.sharp && !shot.swirAsked) { shot.swirAsked = true; void this.loadBand(shot, 'swir'); }
    const v = this.index(id, shot);
    return v && { ...size, px: ix.paintRamp(v, ix.RAMPS[id]) };
  }

  /** The pictures of a layer: two while comparing, earlier first. Null while the data is not here yet. */
  shown(id = this.id): { pics: Picture[]; dates: string[]; grid: Grid } | null {
    const { terrain: t, grid: g } = this;
    if (!g) return null;
    if (id === 'cover') {
      const v = this.cover.get(this.year);
      return v ? { pics: [{ w: g.w, h: g.h, px: paintClasses(v), smooth: false }], dates: [String(this.year)], grid: g } : null;
    }
    if (id === 'elevation' || id === 'slope') {
      if (!t) return null;
      const px = id === 'slope' ? ix.paintRamp(t.slope, ix.RAMPS.slope) : ix.paintRamp(t.elevation, this.heights(), t.shade);
      return { pics: [{ w: t.grid.w, h: t.grid.h, px, smooth: true }], dates: [], grid: t.grid };
    }
    const pair = this.pair(), days = pair?.map((s) => s.photo.scene.date);
    if (id === 'change') {
      const v = this.change();
      return v && { pics: [{ w: g.w, h: g.h, px: ix.paintRamp(v, ix.RAMPS.change), smooth: true }], dates: [days!.join(' to ')], grid: g };
    }
    if (pair) {
      const [a, b] = pair.map((s) => this.picture(s, id));
      return a && b ? { pics: [a, b], dates: days!, grid: g } : null;
    }
    const one = this.now && this.picture(this.now, id);
    return one ? { pics: [one], dates: [this.now!.photo.scene.date], grid: this.now!.photo.grid } : null;
  }

  /** Paints the current layer. False while its data is not here yet. */
  private paint(): boolean {
    const s = this.shown();
    if (!s) return false;
    const [a, b] = s.pics;
    if (b) {
      $('tag-a').textContent = shortDate(s.dates[0]);
      $('tag-b').textContent = shortDate(s.dates[1]);
      this.view.showPicture(b, s.grid, a);
    } else this.view.showPicture(a, s.grid);
    return true;
  }

  /** True once every number is final: all data is here or has failed. */
  ready(): boolean {
    const shots = this.comparing ? [this.now, this.then] : [this.now];
    return shots.every((s) => s?.photo.sharp && (s.nir || s.failed.has('nir')))
      && (!!this.terrain || this.failed.has('terrain'))
      && (this.failed.has('cover') || (this.years.length > 0 && [this.years[0], this.years[this.years.length - 1]].every((y) => this.cover.has(y))));
  }

  /** What the colours of a loaded layer mean. */
  key(id: LayerId): { classes?: LcClass[]; ramp?: ix.Ramp; marks?: string[]; help: string } {
    if (id === 'cover') { const seen = classShares(this.cover.get(this.year)!); return { classes: CLASSES.filter((c) => seen.has(c.id)), help: '' }; }
    const cloudy = [this.now, this.then].some((x) => x?.photo.mask.includes(0));
    const gaps = id === 'change' ? ' Gaps: water, cloud, snow.' : ['ndvi', 'ndwi', 'ndbi'].includes(id) && cloudy ? ' Gaps are cloud or shadow.' : '';
    const help = LAYERS.find((l) => l.id === id)!.help + gaps;
    if (id === 'photo' || id === 'infrared') return { help };
    const ramp = id === 'elevation' ? this.heights() : ix.RAMPS[id];
    const mark = (v: number) => (id === 'elevation' ? `${Math.round(v).toLocaleString('en')} m` : id === 'slope' ? (v >= 40 ? '40°+' : `${v}°`)
      : id === 'change' ? (v < 0 ? 'Less green' : v > 0 ? 'Greener' : 'Same') : String(+v.toFixed(2)));
    return { ramp, marks: [ramp.min, (ramp.min + ramp.max) / 2, ramp.max].map(mark), help };
  }

  render() {
    // The legend stays put while a site loads. Hiding it would resize the map and shift the site.
    $('layers').hidden = !this.grid;
    if (this.grid) $('legend').hidden = false;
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
    const { classes, ramp, marks, help } = this.key(id);
    if (classes) {
      const pick = document.createElement('select');
      pick.id = 'year';
      pick.setAttribute('aria-label', 'Land cover year');
      pick.append(...[...this.years].reverse().map((y) => new Option(String(y), String(y), false, y === this.year)));
      pick.onchange = () => this.chooseYear(Number(pick.value));
      box.replaceChildren(pick, el('ul', {}, ...classes.map((c) => el('li', {}, swatch(c.color), c.name))));
      return;
    }
    const kids: Node[] = [];
    if (ramp) {
      const i = el('i', { className: 'ramp' });
      i.style.background = ix.cssRamp(ramp);
      kids.push(el('div', { className: 'scale' }, i, ...marks!.map((m) => el('span', { textContent: m }))));
    }
    box.replaceChildren(...kids, el('p', { textContent: help }));
  }
}

export const swatch = (color: string) => { const i = el('i', { className: 'swatch' }); i.style.background = color; return i; };
