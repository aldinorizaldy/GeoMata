/** "Map files (GeoTIFF)" in the report: a list to tick, then real values for map software. All made in the browser. */
import { readPhoto, SiteData, type Shot } from './data';
import { $, el, note } from './dom';
import { percent } from './format';
import { fileName } from './lib/csv';
import { detailOf, titleOf } from './lib/formula';
import { asWhole, classNames, epsgOf, NO_DATA, tiffSize, withoutGaps, writeTiff, type Tiff } from './lib/geotiff';
import { withRes } from './lib/grid';
import { CLASSES } from './lib/landcover';
import { TERRAIN_RES } from './lib/terrain';
import { zip, type Packed } from './lib/zip';
import type { LayerId } from './link';

type Kind = 'photo' | 'ndvi' | 'ndwi' | 'ndbi' | 'change' | 'cover' | 'elevation' | 'slope' | 'custom';
const KINDS: { id: Kind; name: string; /** Bytes per pixel. */ bytes: number; /** One file per date. */ dated?: true; about: string }[] = [
  { id: 'photo', name: 'Photo and near-infrared (4 bands)', bytes: 8, dated: true, about: 'Reflectance x 10000, bands B04 red, B03 green, B02 blue, B08 near-infrared. Cloud is not removed. No data is 0.' },
  { id: 'ndvi', name: 'Vegetation (NDVI)', bytes: 4, dated: true, about: 'NDVI, (B08 - B04) / (B08 + B04), from -1 to 1.' },
  { id: 'ndwi', name: 'Water (NDWI)', bytes: 4, dated: true, about: 'NDWI, (B03 - B08) / (B03 + B08), from -1 to 1.' },
  { id: 'ndbi', name: 'Built-up (NDBI)', bytes: 4, dated: true, about: 'NDBI, (B11 - B08) / (B11 + B08), from -1 to 1. B11 has 20 m detail.' },
  { id: 'change', name: 'Change in NDVI', bytes: 4, about: 'NDVI of the later date minus the earlier one. Below -0.2 is less green, above 0.2 is greener.' },
  { id: 'cover', name: 'Land cover', bytes: 1, about: `Class numbers: ${CLASSES.map((c) => `${c.id} ${c.name}`).sort((a, b) => parseInt(a) - parseInt(b)).join(', ')}. No data or cloud is 0.` },
  { id: 'elevation', name: 'Elevation', bytes: 4, about: 'Metres above sea level. Offshore it can hold the depth of the sea floor.' },
  { id: 'slope', name: 'Slope', bytes: 4, about: 'Steepness in degrees, from 30 m elevation data.' },
  { id: 'custom', name: 'Your formula', bytes: 4, dated: true, about: '' },
];
const GAPS = `Cloud, shadow and missing pixels are ${NO_DATA}, no data.`;
const SENTINEL = 'Contains modified Copernicus Sentinel data, processed by ESA, hosted by Element 84 on AWS.';
const COVER = 'Land cover: Impact Observatory, Microsoft and Esri, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/';
const GROUND = 'Elevation: Terrain Tiles on AWS, from SRTM and others, https://github.com/tilezen/joerd/blob/master/docs/attribution.md';
const rightsOf = (id: Kind) => (id === 'cover' ? COVER : id === 'elevation' || id === 'slope' ? GROUND : SENTINEL);
const shareOfGaps = ({ bands: [b], empty }: Pick<Tiff, 'bands' | 'empty'>) => (b as Uint8Array).reduce((n, v) => n + (v === empty ? 1 : 0), 0) / b.length;
const mapOf = (l: LayerId): Kind => (l === 'infrared' ? 'photo' : l);
const megabytes = (b: number) => (b < 1e5 ? 'under 0.1 MB' : `about ${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`);
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** What the page around it knows. */
interface Around { /** False once the report was closed or changed. */ open(): boolean; name(): string; link(): string; download(b: Blob, name: string): void }

class Stopped extends Error {}

export class MapFiles {
  private ticks = new Map<Kind, HTMLInputElement>();
  private rows = new Map<Kind, HTMLElement>();
  private fine = el('input', { type: 'checkbox' });
  private fineRow = el('div', {}, el('label', { className: 'choice' }, this.fine, el('span', { textContent: '10 m, larger download' })), note('The report uses 20 m for boxes over 5 km, so hectares counted from 10 m files can differ a little.'));
  private size = note('');
  private button = el('button', { type: 'button', className: 'main' });
  private busy = false;
  /** Looks again whether something has loaded. */
  private look = () => {};

  constructor(private data: SiteData, private around: Around) {
    for (const k of KINDS) {
      const box = el('input', { type: 'checkbox', onchange: () => this.sum() });
      this.ticks.set(k.id, box);
      this.rows.set(k.id, el('label', { className: 'choice' }, box, el('span', { textContent: k.name })));
    }
    this.fine.onchange = () => this.sum();
    this.button.onclick = () => void this.save();
    this.size.setAttribute('aria-live', 'polite');
    $('mapfiles').append(note('For QGIS, ArcGIS and other map software.'), ...this.rows.values(), this.fineRow, this.size, this.button);
    $('save-tiff').onclick = () => this.toggle(!!$('mapfiles').hidden);
  }

  toggle(open: boolean) {
    $('mapfiles').hidden = !open;
    $('save-tiff').setAttribute('aria-expanded', String(open));
    if (!open) return;
    for (const [id, t] of this.ticks) t.checked = id === mapOf(this.data.id);
    this.update();
  }

  /** The report loaded more, or changed. */
  update() {
    this.look();
    const { data } = this;
    if ($('mapfiles').hidden || !data.grid) return;
    const can = (id: Kind) => (id === 'change' ? !!data.pair() : id === 'cover' ? !data.failed.has('cover') : id === 'elevation' || id === 'slope' ? !data.failed.has('terrain') : id === 'custom' ? !!data.own : true);
    for (const [id, row] of this.rows) { row.hidden = !can(id); if (row.hidden) this.ticks.get(id)!.checked = false; }
    this.rows.get('cover')!.querySelector('span')!.textContent = `Land cover, ${data.shownYear}`;
    if (data.own) this.rows.get('custom')!.querySelector('span')!.textContent = titleOf(data.own.formula).name;
    this.fineRow.hidden = data.grid.res <= 10;
    if (this.fineRow.hidden) this.fine.checked = false;
    this.sum();
  }

  private get dates() { return this.data.pair()?.length ?? 1; }
  private chosen() { return KINDS.filter((k) => this.ticks.get(k.id)!.checked); }

  /** Says how many files, and how large. */
  private sum() {
    const { grid } = this.data, kinds = this.chosen();
    if (!grid || this.busy) return;
    const g = this.fine.checked ? withRes(grid, 10) : grid, ground = withRes(grid, TERRAIN_RES);
    const files = kinds.reduce((n, k) => n + (k.dated ? this.dates : 1), 0);
    const bytes = kinds.reduce((n, k) => n + tiffSize(k.id === 'elevation' || k.id === 'slope' ? ground : g, k.bytes) * (k.dated ? this.dates : 1), 0);
    this.size.textContent = files ? `${files} file${files > 1 ? 's' : ''}, ${megabytes(bytes)}${this.packed(files, kinds) ? ', in one zip' : ''}.` : 'Tick at least one map.';
    this.button.textContent = files > 1 ? 'Save the files' : 'Save the file';
    this.button.disabled = !files;
  }

  /** Phones often block several downloads at once, so more than one file goes into a zip. Land cover brings its class names. */
  private packed(files: number, kinds: { id: Kind }[]) { return files > 1 || kinds.some((k) => k.id === 'cover'); }

  private async save() {
    const kinds = this.chosen();
    if (this.busy || !kinds.length || !this.around.open()) return;
    this.busy = true;
    this.button.disabled = true;
    for (const t of [...this.ticks.values(), this.fine]) t.disabled = true;
    const say = (text: string) => { this.size.textContent = text; };
    // Lets the page draw between two heavy steps.
    const breathe = async () => { await new Promise((r) => setTimeout(r, 20)); if (!this.around.open()) throw new Stopped(); };
    try {
      say('Loading…');
      const data = await this.load(kinds.map((k) => k.id), this.fine.checked, say);
      const files: Packed[] = [], total = kinds.reduce((n, k) => n + (k.dated ? data.pair()?.length ?? 1 : 1), 0);
      const shots: Shot[] = data.pair() ?? [data.now!], days = shots.map((s) => s.photo.scene.date), text = new TextEncoder(), about: string[] = [];
      const add = async (k: (typeof KINDS)[number], when: string, make: () => Omit<Tiff, 'about' | 'rights'>, scene = '') => {
        const title = k.id === 'custom' ? titleOf(data.own!.formula) : { name: k.name, short: k.id, what: '' };
        say(`Making file ${about.length + 1} of ${total}…`);
        await breathe();
        const name = `${fileName(this.around.name(), when, title.short)}.tif`, t = make();
        const words = `${title.name.replace(/ \(4 bands\)/, '')}${when ? `, ${when}` : ''}. ${k.id === 'custom' ? `Formula: ${data.own!.formula.text}, with reflectance from 0 to 1. ${detailOf(data.own!.formula.bands)}`.trim() : k.about}${k.bytes === 4 && k.id !== 'elevation' && k.id !== 'slope' ? ` ${GAPS}` : ''}${k.id === 'change' ? ' So are snow, and water on both dates.' : ''}${scene ? ` Image ${scene}.` : ''}`;
        about.push(`${name}\n  ${words}\n  EPSG:${epsgOf(t.grid)}, ${t.grid.res} m pixels, ${t.grid.w} x ${t.grid.h}, ${percent(shareOfGaps(t))} no data`);
        files.push({ name, data: writeTiff({ ...t, about: words, rights: rightsOf(k.id) }) });
        if (k.id === 'cover') files.push({ name: `${name}.aux.xml`, data: text.encode(classNames(new Map(CLASSES.map((c) => [c.id, c.name])))) });
      };
      for (const k of kinds) {
        const { id } = k;
        if (id === 'photo') for (const s of shots) await add(k, s.photo.scene.date, () => ({ grid: s.photo.grid, bands: [...s.photo.rgb, s.nir!].map(asWhole), empty: 0, bandNames: ['B04 red', 'B03 green', 'B02 blue', 'B08 near-infrared'] }), s.photo.scene.id);
        else if (id === 'ndvi' || id === 'ndwi' || id === 'ndbi') for (const s of shots) await add(k, s.photo.scene.date, () => ({ grid: s.photo.grid, bands: [withoutGaps(data.index(id, s)!)], empty: NO_DATA, bandNames: [id.toUpperCase()] }), s.photo.scene.id);
        else if (id === 'custom') for (const s of shots) await add(k, s.photo.scene.date, () => ({ grid: s.photo.grid, bands: [withoutGaps(data.custom(s)!)], empty: NO_DATA, bandNames: [titleOf(data.own!.formula).short] }), s.photo.scene.id);
        else if (id === 'change') await add(k, days.join(' to '), () => ({ grid: data.grid!, bands: [withoutGaps(data.change()!)], empty: NO_DATA, bandNames: ['NDVI change'] }), shots.map((s) => s.photo.scene.id).join(' and '));
        else if (id === 'cover') await add(k, String(data.shownYear), () => ({ grid: data.grid!, bands: [data.cover.get(data.shownYear)!.map((v) => (KNOWN.has(v) ? v : 0))], empty: 0, bandNames: ['Land cover class'], colours: KNOWN }));
        else await add(k, '', () => ({ grid: data.terrain!.grid, bands: [withoutGaps(data.terrain![id])], empty: NO_DATA, bandNames: [id === 'slope' ? 'Slope, degrees' : 'Elevation, metres'] }));
      }
      await breathe();
      if (!this.packed(total, kinds)) this.around.download(new Blob([files[0].data], { type: 'image/tiff' }), files[0].name);
      else {
        const rights = [...new Set(kinds.map((k) => rightsOf(k.id)))];
        const read = [`Map files from GeoMata${this.around.name() ? ` for ${this.around.name()}` : ''}`, this.around.link(), '', ...about, '', 'Sources and licences', ...rights, '', 'Good for a first look. It does not replace a field survey or a legal boundary check.', ''].join('\r\n');
        files.push({ name: 'about-these-files.txt', data: text.encode(`\ufeff${read}`) });
        this.around.download(new Blob(zip(files), { type: 'application/zip' }), `${fileName(this.around.name(), days.join(' to '), 'maps')}.zip`);
      }
    } catch (e) {
      if (!(e instanceof Stopped)) { console.error(e); this.failed = true; }
    } finally {
      this.busy = false;
      this.look = () => {};
      for (const t of [...this.ticks.values(), this.fine]) t.disabled = false;
      this.sum();
      if (this.failed) { this.failed = false; say('The files could not be made. Check your connection and try again, or tick fewer maps.'); }
    }
  }
  private failed = false;

  /** Everything the chosen maps need: from the report, or once more at 10 m. The rules for cloud, water and snow are the same code. */
  private async load(kinds: Kind[], fine: boolean, say: (text: string) => void): Promise<SiteData> {
    const from = this.data, year = from.shownYear, images = kinds.some((k) => k !== 'cover' && k !== 'elevation' && k !== 'slope');
    let data = from;
    const here = new Promise<void>((ok, no) => {
      this.look = () => {
        if (!this.around.open()) return no(new Stopped());
        const shots = images ? [data.now, ...(from.then ? [data.then] : [])] : [], parts: [done: boolean, failed: boolean][] = shots.flatMap((s): [boolean, boolean][] => [
          [!!s, false], [!!s?.nir, !!s?.failed.has('nir')], ...(kinds.includes('ndbi') ? [[!!s?.swir, !!s?.failed.has('swir')] as [boolean, boolean]] : []),
          ...(kinds.includes('custom') ? [[!!s && !!data.custom(s), !!s && data.ownFailed(s)] as [boolean, boolean]] : []),
        ]);
        if (kinds.includes('cover')) parts.push([data.cover.has(year), data.failed.has('cover')]);
        if (kinds.includes('elevation') || kinds.includes('slope')) parts.push([!!data.terrain, data.failed.has('terrain')]);
        // Water on both dates is left out of the change, and that needs the slope.
        if (kinds.includes('change')) parts.push([!!data.terrain || data.failed.has('terrain'), false]);
        if (parts.some(([, bad]) => bad)) return no(new Error('A part did not load.'));
        const done = parts.filter(([d]) => d).length;
        if (done === parts.length) ok(); else say(`Loading${fine ? ' 10 m data' : ''}, ${done} of ${parts.length} parts…`);
      };
    });
    here.catch(() => {});
    if (fine) {
      const grid = withRes(from.grid!, 10);
      data = new SiteData(() => {
        // The year on show may not be the first or last one, which load by themselves.
        if (kinds.includes('cover') && data.years.length && data.shownYear !== year) data.chooseYear(year);
        this.look();
      });
      data.setOwn(from.own);
      data.begin(grid, { terrain: true, cover: kinds.includes('cover') });
      if (images) {
        data.comparing = !!from.then;
        const [now, then] = await Promise.all([from.now!, ...(from.then ? [from.then] : [])].map((s) => readPhoto(s.photo.scene, s.photo.hazy, grid)));
        data.setPhoto(now);
        if (then) data.setThen(then);
      }
    }
    if (kinds.includes('ndbi')) data.askSwir();
    if (kinds.includes('custom')) data.askOwn();
    this.look();
    await here;
    return data;
  }
}
const KNOWN = new Map(CLASSES.map((c) => [c.id, rgb(c.color)]));
