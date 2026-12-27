/** Save an image, a CSV or a PDF of the site. Everything is made in the browser. */
import { $, el, note } from './dom';
import { crop, figure, font, wrap } from './figure';
import { hectares, longDate } from './format';
import { titleOf } from './lib/formula';
import { fileName, toCsv, type Row } from './lib/csv';
import { CAUTION } from './lib/mapkinds';
import type { SiteData } from './data';
import { MapFiles } from './mapfiles';
import { rows, warn } from './report';
import type { Aoi } from './lib/grid';
import { mapsOf, type Part } from './lib/parts';
import { today, type LayerId } from './link';
import type { Land } from './full';
import type { SeriesPanel } from './series';
import type { TrendPanel } from './trend-panel';

const CREDITS = 'Contains modified Copernicus Sentinel data, processed by ESA, hosted by Element 84 on AWS. Land cover: Impact Observatory, Microsoft and Esri, CC BY 4.0. Elevation: Terrain Tiles on AWS, from SRTM and others. Tree loss: Hansen Global Forest Change 2000-2025 v1.13, University of Maryland, CC BY 4.0.';

const coords = (v: Aoi) => `${Math.abs(v.lat).toFixed(5)}° ${v.lat < 0 ? 'S' : 'N'}, ${Math.abs(v.lon).toFixed(5)}° ${v.lon < 0 ? 'W' : 'E'}`;
const sizeOf = ({ aoi: v, shape, hectares: ha }: Land) => (shape ? hectares(ha) : `${v.size / 1000} × ${v.size / 1000} km, ${ha.toLocaleString('en')} ha`);

const RADAR = 'Radar: Copernicus Sentinel-1 RTC from Microsoft Planetary Computer, CC BY 4.0.';

/** What the page around it knows. */
interface Around { /** The land the files describe. Null while there is no report. */ land(): Land | null; /** Brings the numbers in line with the map now on show. */ fresh(): void; name(): string; link(): string; /** True once every number is final. */ ready(): boolean; series(): SeriesPanel; /** What was ticked. */ parts(): Part[]; /** Those that are not in the rows of many dates. */ still(): Part[] }

export class Save {
  private get credits() { return this.around.parts().includes('radar') ? `${CREDITS} ${RADAR}` : CREDITS; }
  private built = false;
  private files: MapFiles;

  constructor(private layers: SiteData, private trend: TrendPanel, private around: Around) {
    $('save-image').onclick = () => void this.run(() => this.image());
    $('save-csv').onclick = () => void this.run(() => this.csv());
    $('save-pdf').onclick = () => void this.run(() => this.pdf());
    this.files = new MapFiles(layers, { open: () => !!around.land(), name: () => this.name, link: around.link, download: (b, n) => this.download(b, n) });
    // The browser's own print command gives the same report.
    addEventListener('beforeprint', () => { if (!this.built && !$('print').dataset.for) { this.around.fresh(); this.build(); } });
    addEventListener('afterprint', () => { this.built = false; document.title = this.title; });
  }

  private title = document.title;

  private get name() { return this.around.name(); }
  private get day() { return this.layers.now?.photo.scene.date ?? ''; }

  /** The buttons wait until every number on the page is final. */
  update() {
    const ready = this.around.ready(), { extras } = this.around.series();
    if (extras.parentElement !== $('save-more')) $('save-more').replaceChildren(extras);
    for (const id of ['save-image', 'save-pdf', 'save-csv', 'save-tiff']) $<HTMLButtonElement>(id).disabled = !ready;
    $('save-note').textContent = ready ? '' : 'Ready to save once the image and numbers have loaded.';
    if (!ready) this.files.toggle(false);
    this.files.update();
  }

  private async run(job: () => Promise<void> | void) {
    this.around.fresh();
    if (!this.around.land() || !this.around.ready()) return this.update();
    $('save-note').textContent = '';
    try { await job(); } catch (e) { console.error(e); $('save-note').textContent = 'That did not work in this browser. Try again, or open the site in Chrome or Safari.'; }
  }

  private download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob), a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    $('save-note').textContent = `Saved ${name} to your downloads.${this.around.land()?.shape ? ' It shows your land, so share it with care.' : ''}`;
  }

  private async image() {
    const land = this.around.land()!, v = land.aoi, id = this.layers.id, map = figure(this.layers, id);
    if (!map) { $('save-note').textContent = 'This layer is still loading. Try again in a moment.'; return; }
    await document.fonts.ready;
    const P = 48, c = document.createElement('canvas');
    c.width = map.width + 2 * P; c.height = map.height + 600;
    const x = c.getContext('2d')!;
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.textBaseline = 'top';
    let y = P;
    const write = (text: string, size: number, weight: number, color: string, line: number) => {
      x.font = font(size, weight); x.fillStyle = color;
      for (const l of wrap(x, text, map.width)) { x.fillText(l, P, y); y += line; }
    };
    write(this.name || coords(v), 42, 650, '#10131a', 52);
    write([this.layers.nameOf(id), this.name && coords(v), sizeOf(land)].filter(Boolean).join(' · '), 24, 400, '#5b6270', 34);
    y += 16;
    x.drawImage(map, P, y); y += map.height + 20;
    write(`GeoMata · ${CREDITS} North is up.`, 18, 400, '#5b6270', 26);
    const blob = await new Promise<Blob | null>((ok) => crop(c, y + P - 8).toBlob(ok, 'image/png'));
    if (!blob) throw new Error('No image');
    this.download(blob, `${fileName(this.name, this.day, id === 'custom' && this.layers.own ? titleOf(this.layers.own.formula).short : id)}.png`);
  }

  private csv() {
    const land = this.around.land()!, v = land.aoi, many = this.around.series().several, { now, then } = many ? { now: undefined, then: undefined } : this.layers;
    const about: Row[] = [
      ...(this.name ? [{ section: 'Site', item: 'Name', value: this.name }] : []),
      { section: 'Site', item: 'Centre latitude', value: v.lat, unit: 'degrees' },
      { section: 'Site', item: 'Centre longitude', value: v.lon, unit: 'degrees' },
      { section: 'Site', item: 'Area', value: land.hectares, unit: 'ha' },
      ...[now, then].filter((s) => !!s).map((s): Row => ({ section: 'Site', item: 'Satellite image', date: s.photo.scene.date, value: s.photo.scene.id })),
      ...(!many && this.around.parts().includes('radar') ? this.layers.echoes ?? [] : []).map((e): Row => ({ section: 'Site', item: 'Radar image', date: e.day, value: `Sentinel-1, path ${e.track}` })),
      ...[now, then].filter((s) => s?.photo.hazy).map((s): Row => ({ section: 'Site', item: 'Warning', date: s!.photo.scene.date, value: 'Hazy image, vegetation numbers are not reliable' })),
    ];
    const over = (this.around.parts().includes('trend') ? this.trend.points : []).flatMap((p): Row[] => [
      { section: 'Vegetation over time', item: 'Average NDVI on land', date: p.date, value: p.mean },
      { section: 'Vegetation over time', item: 'NDVI, 10th percentile', date: p.date, value: p.p10 },
      { section: 'Vegetation over time', item: 'NDVI, 90th percentile', date: p.date, value: p.p90 },
    ]);
    const end: Row[] = [{ section: 'About', item: 'Link', value: this.around.link() }, { section: 'About', item: 'Sources', value: this.credits }, { section: 'About', item: 'Note', value: CAUTION }];
    this.download(new Blob([toCsv([...about, ...rows, ...this.around.series().rows(), ...over, ...end])], { type: 'text/csv;charset=utf-8' }), `${fileName(this.name, this.day)}.csv`);
  }

  private async pdf() {
    await document.fonts.ready;
    $('save-note').textContent = 'Making the report…';
    const images = this.build(await this.around.series().pictures());
    await Promise.all(images.map((i) => i.decode()));
    this.built = true;
    $('save-note').textContent = '';
    print();
  }

  /** Fills the page that only shows on paper. */
  private build(more: HTMLElement[] = []): HTMLImageElement[] {
    const land = this.around.land(), box = $('print'), images: HTMLImageElement[] = [];
    box.replaceChildren();
    delete box.dataset.for;
    if (!land || !this.around.ready()) return images;
    const v = land.aoi, series = this.around.series(), paper = series.paper(), days = [this.layers.now, this.layers.then].filter((s) => !!s).map((s) => s.photo.scene.date).sort();
    for (const m of more) images.push(...m.querySelectorAll('img'));
    const parts = this.around.still(), missing: string[] = [];
    const section = (p: Part) => { const n = $('report').querySelector(`section[data-part="${p}"]`)?.cloneNode(true) as HTMLElement | undefined; return n ? [n] : []; };
    const picture = (k: LayerId, _i = 0, _a: unknown = null, year?: number) => {
      const wide = (this.layers.shown(k)?.pics.length ?? 1) > 1, c = figure(this.layers, k, wide ? 1 : 1.6, year), why = this.layers.missing(k);
      if (why) missing.push(why);
      if (!c) return [];
      const img = el('img', { src: c.toDataURL('image/jpeg', 0.92), alt: '' });
      images.push(img);
      return [el<'figure'>('figure', { className: wide ? 'wide' : '' }, el('figcaption', { textContent: this.layers.nameOf(k) }), img)];
    };
    // These have one map each, and their numbers go next to it.
    const beside = (['change', 'custom', 'cover'] as Part[]).filter((p) => parts.includes(p) && !(p === 'custom' && this.layers.comparing));
    const pictures = mapsOf(parts.filter((p) => !beside.includes(p))).flatMap(picture);
    const duos = beside.map((p) => el('div', { className: 'figures duo' }, ...(p === 'cover' && series.several ? this.layers.coverYears.flatMap((y) => picture('cover', 0, null, y)) : mapsOf([p]).flatMap(picture)), ...section(p)));
    const sections = parts.filter((p) => !beside.includes(p)).flatMap(section);
    sections.push(...paper.numbers);
    if (parts.includes('trend')) {
      const chart = $('trend-chart').cloneNode(true) as HTMLElement;
      chart.removeAttribute('id');
      chart.querySelectorAll('.tip, .cross, .dot:not(.small), details').forEach((n) => n.remove());
      sections.push(el('section', {}, el('h2', { textContent: 'Vegetation over time' }), chart));
    }
    const warnings = [...[...$('image').querySelectorAll('.warn')].map((n) => n.cloneNode(true)), ...[...missing, ...paper.warnings].map(warn)];
    box.append(
      el('header', {}, el('h1', { textContent: this.name || 'Site report' }), el('p', { textContent: `${coords(v)} · ${sizeOf(land)} · ${series.several ? series.period : `${days.length > 1 ? 'Images' : 'Image'} of ${days.map(longDate).join(' and ')}`}` })),
      ...warnings,
      // The pictures of every date come first.
      ...(series.several ? more : []),
      ...(pictures.length ? [el('div', { className: 'figures' }, ...pictures)] : []), ...duos,
      el('div', { className: 'numbers' }, ...sections), ...(series.several ? [] : more), ...paper.tables,
      el('div', { className: 'credits' }, note(CAUTION), note(this.credits), el('p', { className: 'note' }, `Made with GeoMata on ${longDate(today())}. `, el('a', { href: this.around.link(), textContent: land.shape ? 'Open this place' : 'Open this site' }))));
    // Browsers name the PDF after the page.
    document.title = fileName(this.name, this.day);
    return images;
  }
}
