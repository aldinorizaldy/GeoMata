/** The data of one square: loads it, and works out every map and number. It draws nothing on the page. */
import { el } from './dom';
import { three } from './format';
import type { Grid } from './lib/grid';
import * as ix from './lib/indices';
import { classShares, CLASSES, landcoverYears, paintClasses, readLandcover, type LcClass } from './lib/landcover';
import { FIRE_LEGEND, FIRE_VIEW, paintFire } from './lib/fire';
import { rangeOf, runFormula, titleOf, type Formula, type FormulaBand } from './lib/formula';
import { ndviChange } from './lib/change';
import { paintEcho } from './lib/echo';
import { NEAR_DAYS, readRadar, type Echo } from './lib/radar';
import { SNOW, WATER, maskFrom, readBand, readClasses, withCloud, withSnow, type SceneMeta } from './lib/scenes';
import { maskOn, type Shape } from './lib/shape';
import { withDoubt } from './lib/doubt';
import { openWater, sampleOn } from './lib/surface';
import { readTerrain, type Terrain } from './lib/terrain';
import { today, type LayerId } from './link';
import type { Picture } from './map';
import { num, tx } from './lib/text';

/** The maps with a button of their own. A custom map gets its name from its formula. */
export const LAYERS: { id: LayerId; name: string; help: string }[] = [
  { id: 'photo', name: tx.photo, help: tx.photoHelp },
  { id: 'map', name: tx.map, help: '' },
  { id: 'radar', name: tx.radar, help: tx.radarHelp },
  { id: 'change', name: tx.change, help: tx.changeHelp },
  { id: 'infrared', name: tx.infrared, help: tx.infraredHelp },
  { id: 'ndvi', name: tx.vegetation, help: tx.ndviHelp },
  { id: 'ndwi', name: tx.water, help: tx.ndwiHelp },
  { id: 'ndbi', name: tx.builtUp, help: tx.ndbiHelp },
  { id: 'fire', name: tx.fireView, help: FIRE_LEGEND },
  { id: 'cover', name: tx.landCover, help: '' },
  { id: 'elevation', name: tx.elevation, help: tx.elevationHelp },
  { id: 'slope', name: tx.slope, help: tx.slopeHelp },
];

/** A custom map: its formula, the two ends of its colours once known, and the value to count hectares above. */
export interface Own { formula: Formula; ends: [number, number] | null; above: number | null }

/** One image over the site, at full detail once `sharp`. */
export interface Photo { scene: SceneMeta; grid: Grid; rgb: Float32Array[]; classes: Uint16Array; /** 1 where the ground is in sight. Numbers and maps use only that. */ mask: Uint8Array; /** The same by ESA's classes alone. It sets the brightness of pictures. */ tone: Uint8Array; hazy: boolean; sharp: boolean }

async function readPhoto(scene: SceneMeta, hazy: boolean, grid: Grid): Promise<Photo> {
  const [classes, ...rgb] = await Promise.all([readClasses(scene, grid), readBand(scene, 'B04', grid), readBand(scene, 'B03', grid), readBand(scene, 'B02', grid)]);
  // Snow is as bright as cloud, so it has to be known first. ESA's own snow shows whether there is any to look for.
  const snowy = classes.some((c) => c === SNOW) ? withSnow(classes, rgb[2], rgb[0], await readBand(scene, 'B08', grid)) : classes;
  const all = await withCloud(scene, grid, snowy, rgb[2], rgb[0]);
  return { scene, grid, rgb, classes: all, mask: maskFrom(all), tone: maskFrom(classes), hazy, sharp: true };
}

/** One image, or two to compare, in the order asked for. Loss of green that only cloud or shadow explains is hidden in the later one. */
export async function readPhotos(looks: { scene: SceneMeta; hazy: boolean }[], grid: Grid): Promise<Photo[]> {
  const all = await Promise.all(looks.map((l) => readPhoto(l.scene, l.hazy, grid)));
  if (all.length < 2) return all;
  const [before, now] = [...all].sort((a, b) => a.scene.date.localeCompare(b.scene.date)), of = (p: Photo) => ({ scene: p.scene, classes: p.classes, blue: p.rgb[2], red: p.rgb[0] });
  now.classes = await withDoubt(of(before), of(now), grid);
  now.mask = maskFrom(now.classes);
  return all;
}

/** A photo with the bands that load after it. */
export interface Shot { photo: Photo; nir?: Float32Array; swir?: Float32Array; swirAsked?: boolean; /** Bands that only a formula needs. Null while on their way. */ more: Map<FormulaBand, Float32Array | null>; failed: Set<'nir' | 'swir' | FormulaBand> }

const same = (a: Grid | undefined, b: Grid) => !!a && a.zone === b.zone && a.x0 === b.x0 && a.y1 === b.y1 && a.w === b.w && a.res === b.res;

export class SiteData {
  id: LayerId = 'photo';
  /** Maps that the report was asked for. It is not ready before they are here or have failed. */
  want: LayerId[] = [];
  /** Radar images near the photos, earlier first. Undefined until all are read. */
  echoes?: Echo[];
  /** The radar images on the map, when the report is made from there. */
  /** Years of the land cover to show, for a report of many dates. Null compares the first and the last. */
  coverSpan: [number, number] | null = null;
  /** The years in the report. */
  coverYears: number[] = [];
  onMap: { day: string; track?: number }[] = [];
  grid?: Grid;
  now?: Shot;
  /** The image to compare with. It can be older or newer than `now`. */
  then?: Shot;
  /** True from the moment a comparison is asked for. */
  comparing = false;
  /** Only what lies inside this boundary counts. Null for the whole square. */
  shape: Shape | null = null;
  terrain?: Terrain;
  years: number[] = [];
  readonly cover = new Map<number, Uint8Array>();
  /** What could not be loaded. */
  own: Own | null = null;
  /** The visitor typed another value to count hectares above. */
  onAbove = (_: number) => {};
  private made?: { key: unknown[]; values: Float32Array }[];
  readonly failed = new Set<'terrain' | 'cover' | 'radar'>();
  private changed?: { key: unknown[]; delta: Float32Array };
  private year = 0;

  constructor(private onData: () => void) {}

  select(id: LayerId) { this.id = id; }
  /** Draws the numbers again for another map. */
  changedMap() { this.onData(); }

  /** Forgets the image, and the ground data too when the site moved. */
  begin(grid?: Grid, load = { terrain: true, cover: true }, shape: Shape | null = null) {
    this.now = undefined;
    this.echoes = undefined; this.failed.delete('radar');
    if (shape !== this.shape) { this.shape = shape; this.masks.clear(); }
    if (!grid || !same(this.grid, grid)) {
      this.masks.clear();
      this.grid = grid;
      this.then = undefined;
      this.terrain = undefined; this.years = []; this.coverYears = []; this.year = 0; this.cover.clear(); this.failed.clear();
      if (grid && load.terrain) void this.loadTerrain(grid);
      if (grid && load.cover) void this.loadCover(grid);
    }
    this.onData();
  }

  private masks = new Map<number, Uint8Array | null>();
  /** 1 inside the boundary, on the grid of the images or of the ground data. */
  inside(g: Grid): Uint8Array | null {
    if (!this.masks.has(g.res)) this.masks.set(g.res, maskOn(this.shape, g));
    return this.masks.get(g.res)!;
  }
  /** The same values, unknown outside the boundary. */
  only(values: ArrayLike<number>, g = this.grid!): ArrayLike<number> {
    const on = this.inside(g);
    return on ? Float32Array.from(values, (v, i) => (on[i] ? v : NaN)) : values;
  }

  setPhoto(photo: Photo) {
    this.now = { photo, more: new Map(), failed: new Set() };
    this.onData();
    if (photo.sharp) void this.loadBand(this.now, 'nir');
  }

  /** Starts, changes or, without a photo, ends the comparison. */
  setThen(photo?: Photo) {
    this.then = photo && { photo, more: new Map(), failed: new Set() };
    this.comparing = !!photo;
    if (this.then) void this.loadBand(this.then, 'nir');
    else if (this.id === 'change') this.select('photo');
    this.onData();
  }

  /** Loads what the wanted maps need besides the bands of every report. Called once all photos are here. */
  askWanted() {
    if (this.want.includes('ndbi')) this.askSwir();
    if (this.want.includes('custom')) this.askOwn();
    if (this.want.includes('radar')) void this.loadRadar();
  }

  private async loadRadar() {
    const { grid, now } = this, days = [this.now, this.then].filter((s) => !!s).map((s) => s.photo.scene.date).sort();
    if (!grid) return;
    try {
      const all = await readRadar(grid, days, today(), this.onMap);
      if (now !== this.now || grid !== this.grid) return;
      this.echoes = all.filter((e) => !!e && e.stored.some((v) => v > 0)).map((e) => e!).sort((a, b) => a.day.localeCompare(b.day));
    } catch (e) {
      if (now !== this.now || grid !== this.grid) return;
      console.warn(e);
      this.failed.add('radar');
    }
    this.onData();
  }

  /** Why a wanted map is not there, in words. Null when it is. */
  missing(id: LayerId): string | null {
    if (id === 'radar' && this.echoes) return !this.echoes.length ? tx.radarNone(NEAR_DAYS) : this.echoes.length < (this.pair()?.length ?? 1) ? tx.radarOne : null;
    return this.shown(id) || (id === 'change' && !this.comparing) || (id === 'custom' && !this.own) ? null : tx.mapFailedFor(this.nameOf(id));
  }

  private async loadBand(shot: Shot, band: 'nir' | 'swir') {
    const { scene, grid } = shot.photo;
    try {
      const v = await readBand(scene, band === 'nir' ? 'B08' : 'B11', grid);
      shot[band] = v;
    } catch { shot.failed.add(band); }
    if (shot === this.now || shot === this.then) { this.onData(); }
  }

  /** Sets the custom map. Its bands load only while it is on show, or when asked for. */
  setOwn(own: Own | null) {
    const a = this.own, b = own;
    if (a?.formula.text === b?.formula.text && a?.above === b?.above && a?.ends?.join() === b?.ends?.join()) return;
    this.own = own;
    this.onData();
  }

  /** Loads what the formula needs and the report does not have yet. */
  askOwn() { if (this.own) this.askBands(this.own.formula.bands); }

  /** Loads the bands that only Fire view needs. */
  askFire() { this.askBands([...FIRE_VIEW.bands]); }

  private askBands(bands: FormulaBand[]) {
    if (bands.includes('B11')) this.askSwir();
    for (const s of [this.now, this.then]) if (s?.photo.sharp) for (const b of bands) {
      if (HAS.has(b) || s.more.has(b)) continue;
      s.more.set(b, null);
      readBand(s.photo.scene, b, s.photo.grid).then((v) => { s.more.set(b, v); }, () => { s.failed.add(b); }).finally(() => { if (s === this.now || s === this.then) this.onData(); });
    }
  }

  private bandOf(s: Shot, b: FormulaBand): Float32Array | null {
    const { rgb } = s.photo;
    return (b === 'B04' ? rgb[0] : b === 'B03' ? rgb[1] : b === 'B02' ? rgb[2] : b === 'B08' ? s.nir : b === 'B11' ? s.swir : s.more.get(b)) ?? null;
  }

  /** True when a band of the formula did not load. */
  ownFailed(s = this.now) { return !!this.own?.formula.bands.some((b) => s?.failed.has(b === 'B08' ? 'nir' : b === 'B11' ? 'swir' : b)); }

  /** Red, green and blue of Fire view on one date. Null until they are here. */
  fire(s = this.now): Float32Array[] | null {
    const all = s?.photo.sharp ? FIRE_VIEW.bands.map((b) => this.bandOf(s, b)) : [];
    return all.length && all.every((b) => !!b) ? all as Float32Array[] : null;
  }
  fireFailed(s = this.now) { return FIRE_VIEW.bands.some((b) => s?.failed.has(b)); }

  /** The formula on one date, without cloud and shadow. Null until its bands are here. */
  custom(s = this.now): Float32Array | null {
    if (!this.own || !s?.photo.sharp) return null;
    const { formula } = this.own, bands = formula.bands.map((b) => this.bandOf(s, b));
    if (!bands.every((b) => !!b)) return null;
    const key = [formula.text, s.photo.mask, ...bands], had = this.made?.find((m) => m.key.length === key.length && m.key.every((k, i) => k === key[i]));
    if (had) return had.values;
    const values = ix.masked(runFormula(formula, bands as Float32Array[]), s.photo.mask);
    this.made = [{ key, values }, ...(this.made ?? []).slice(0, 1)];
    return values;
  }

  /** The two ends of the colours: those of the map, or else fitted to the box. */
  ownEnds(): [number, number] {
    if (this.own?.ends) return this.own.ends;
    const of = (s?: Shot) => { const v = s && this.custom(s); return v ? this.only(v) : []; }, all = [this.now, this.then].flatMap((s) => Array.from(of(s)));
    // As on the map, water does not set the colours of plant maps.
    const land = this.own && titleOf(this.own.formula).plants ? [this.now, this.then].flatMap((s) => Array.from(of(s), (v, i) => (s!.photo.classes[i] === WATER ? NaN : v))) : all;
    return rangeOf(land) ?? rangeOf(all) ?? [0, 1];
  }

  /** Hectares are counted above this value: the middle of the colours, until another is typed. */
  ownAbove() { const [lo, hi] = this.ownEnds(); return this.own?.above ?? Number(((lo + hi) / 2).toPrecision(3)); }

  /** Name of a map, as on its button. */
  nameOf(id: LayerId) { return id === 'custom' && this.own ? titleOf(this.own.formula).name : LAYERS.find((l) => l.id === id)?.name ?? tx.custom; }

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
    this.onData();
  }

  /** The first and last year, which the numbers compare. Others load when chosen. */
  private async loadCover(grid: Grid) {
    try {
      const years = await landcoverYears(grid);
      if (this.grid !== grid) return;
      if (!years.length) throw new Error('No land cover here');
      this.years = years;
      const last = years[years.length - 1], span = this.coverSpan;
      // A period after the newest map gets that map, and one before the oldest gets the oldest.
      this.coverYears = !span ? [...new Set([years[0], last])] : (() => { const some = years.filter((y) => y >= span[0] && y <= span[1]); return some.length ? some : [span[0] > last ? last : years[0]]; })();
      this.year = this.coverYears[this.coverYears.length - 1];
      await Promise.all(this.coverYears.map((y) => this.loadYear(grid, y)));
    } catch (e) {
      if (this.grid !== grid) return;
      console.warn(e);
      this.failed.add('cover');
      this.onData();
    }
  }

  private async loadYear(grid: Grid, year: number) {
    const v = await readLandcover(grid, year);
    if (this.grid !== grid) return;
    this.cover.set(year, v);
    this.onData();
  }

  /** The land cover year on show. */
  get shownYear() { return this.year; }

  /** Loads the band that only the built-up map needs. */
  askSwir() { for (const s of [this.now, this.then]) if (s && !s.swirAsked) { s.swirAsked = true; void this.loadBand(s, 'swir'); } }

  chooseYear(year: number) {
    const { grid } = this;
    this.year = year;
    if (this.cover.has(year) || !grid) return;
    void this.loadYear(grid, year).catch(() => { if (this.grid === grid) { this.failed.add('cover'); this.onData(); } });
  }

  private heights(): ix.Ramp {
    const s = ix.stats(this.only(this.terrain!.elevation, this.terrain!.grid)), lo = s?.min ?? 0;
    return { ...ix.RAMPS.elevation, min: lo, max: Math.max(s?.max ?? 1, lo + 10) };
  }

  /** One layer for one image. Null while its data is not here yet. */
  private picture(shot: Shot, id: LayerId): Picture | null {
    const { photo: p } = shot, size = { w: p.grid.w, h: p.grid.h, smooth: true };
    if (id === 'photo') return { ...size, px: ix.paintRgb(p.rgb, ix.stretchFor(p.rgb, p.tone)) };
    // Plants reflect far more infrared than visible light, so it is toned down to match.
    if (id === 'infrared') return shot.nir ? { ...size, px: ix.paintRgb([shot.nir.map((v) => v * 0.45), p.rgb[0], p.rgb[1]], ix.stretchFor(p.rgb, p.tone)) } : null;
    if (id === 'fire') { this.askFire(); const v = this.fire(shot); return v && { ...size, px: paintFire(v) }; }
    if (id === 'custom') {
      this.askOwn();
      const v = this.custom(shot), [min, max] = this.ownEnds();
      return v && { ...size, px: ix.paintRamp(v, { ...ix.RAMPS.custom, min, max }) };
    }
    if (id !== 'ndvi' && id !== 'ndwi' && id !== 'ndbi') return null;
    if (id === 'ndbi' && p.sharp && !shot.swirAsked) { shot.swirAsked = true; void this.loadBand(shot, 'swir'); }
    const v = this.index(id, shot);
    return v && { ...size, px: ix.paintRamp(v, ix.RAMPS[id]) };
  }

  /** The pictures of a layer: two while comparing, earlier first. Null while the data is not here yet. */
  shown(id = this.id, year = this.year): { pics: Picture[]; dates: string[]; grid: Grid } | null {
    const { terrain: t, grid: g } = this;
    if (!g) return null;
    if (id === 'cover') {
      const v = this.cover.get(year);
      return v ? { pics: [{ w: g.w, h: g.h, px: paintClasses(v), smooth: false }], dates: [String(year)], grid: g } : null;
    }
    if (id === 'elevation' || id === 'slope') {
      if (!t) return null;
      const px = id === 'slope' ? ix.paintRamp(t.slope, ix.RAMPS.slope) : ix.paintRamp(t.elevation, this.heights(), t.shade);
      return { pics: [{ w: t.grid.w, h: t.grid.h, px, smooth: true }], dates: [], grid: t.grid };
    }
    if (id === 'radar') return this.echoes?.length ? { pics: this.echoes.map((e) => ({ w: g.w, h: g.h, px: paintEcho(e.stored), smooth: true })), dates: this.echoes.map((e) => e.day), grid: g } : null;
    const pair = this.pair(), days = pair?.map((s) => s.photo.scene.date);
    if (id === 'change') {
      const v = this.change();
      return v && { pics: [{ w: g.w, h: g.h, px: ix.paintRamp(v, ix.RAMPS.change), smooth: true }], dates: [days!.join(' ')], grid: g };
    }
    if (pair) {
      const [a, b] = pair.map((s) => this.picture(s, id));
      return a && b ? { pics: [a, b], dates: days!, grid: g } : null;
    }
    const one = this.now && this.picture(this.now, id);
    return one ? { pics: [one], dates: [this.now!.photo.scene.date], grid: this.now!.photo.grid } : null;
  }

  /** True once every number is final: all data is here or has failed. */
  ready(): boolean {
    const shots = this.comparing ? [this.now, this.then] : [this.now];
    return shots.every((s) => s?.photo.sharp && (s.nir || s.failed.has('nir')) && ((this.id !== 'custom' && !this.want.includes('custom')) || !this.own || !!this.custom(s) || this.ownFailed(s)) && (this.id !== 'fire' || !!this.fire(s) || this.fireFailed(s))
      && (!this.want.includes('ndbi') || !!s.swir || s.failed.has('swir')))
      && (!this.want.includes('radar') || !!this.echoes || this.failed.has('radar'))
      && (!this.want.includes('cover') || this.failed.has('cover') || this.cover.has(this.year))
      && (!!this.terrain || this.failed.has('terrain'))
      && (this.failed.has('cover') || (this.coverYears.length > 0 && this.coverYears.every((y) => this.cover.has(y))));
  }

  /** What the colours of a loaded layer mean. */
  key(id: LayerId, year = this.year): { classes?: LcClass[]; ramp?: ix.Ramp; marks?: string[]; help: string } {
    if (id === 'cover') { const seen = classShares(this.only(this.cover.get(year)!)); return { classes: CLASSES.filter((c) => seen.has(c.id)), help: '' }; }
    if (id === 'custom') {
      const [min, max] = this.ownEnds(), { formula } = this.own!, t = titleOf(formula);
      return { ramp: { ...ix.RAMPS.custom, min, max }, marks: [min, (min + max) / 2, max].map((v) => three(v)), help: tx.formulaIs(t.what, formula.text) };
    }
    const cloudy = [this.now, this.then].some((x) => x?.photo.mask.includes(0));
    const gaps = id === 'change' ? tx.gapsChange : ['ndvi', 'ndwi', 'ndbi'].includes(id) && cloudy ? tx.gapsCloud : '';
    const help = LAYERS.find((l) => l.id === id)!.help + gaps + (id === 'radar' && new Set(this.echoes?.map((e) => e.track)).size > 1 ? tx.twoSides : '');
    if (id === 'photo' || id === 'infrared' || id === 'fire' || id === 'map') return { help };
    const ramp = id === 'elevation' ? this.heights() : ix.RAMPS[id];
    const mark = (v: number) => (id === 'elevation' ? `${num(v, 0, 0)} m` : id === 'slope' ? (v >= 40 ? '40°+' : `${v}°`)
      : id === 'radar' ? `${v} dB` : id === 'change' ? (v < 0 ? tx.lessGreen : v > 0 ? tx.greener : tx.same) : num(v, 0, 2));
    return { ramp, marks: [ramp.min, (ramp.min + ramp.max) / 2, ramp.max].map(mark), help };
  }
}

/** Bands that every report loads, or that load by themselves. */
const HAS = new Set<FormulaBand>(['B02', 'B03', 'B04', 'B08', 'B11']);

export const swatch = (color: string) => { const i = el('i', { className: 'swatch' }); i.style.background = color; return i; };
