/** Save an image, a CSV or a PDF of the site. Everything is made in the browser. */
import { $, el, note } from './dom';
import { crop, figure, font, wrap } from './figure';
import { hectares, longDate } from './format';
import { titleOf } from './lib/formula';
import { fileName, toCsv, type Row } from './lib/csv';
import { CAUTION } from './lib/mapkinds';
import type { SiteData } from './data';
import { MapFiles } from './mapfiles';
import { maker, rows, warn } from './report';
import { mapsOf, type Part } from './lib/parts';
import { today, type LayerId } from './link';
import type { Land } from './full';
import type { SeriesPanel } from './series';
import type { TrendPanel } from './trend-panel';
import { coords, listed, num, tx } from './lib/text';

const CREDITS = tx.credits;

const sizeOf = ({ aoi: v, shape, hectares: ha }: Land) => (shape ? hectares(ha) : `${num(v.size / 1000)} × ${num(v.size / 1000)} km, ${num(ha)} ha`);

const RADAR = tx.creditsRadar;

/** What the page around it knows. */
interface Around { /** The land the files describe. Null while there is no report. */ land(): Land | null; /** Brings the numbers in line with the map now on show. */ fresh(): void; name(): string; link(): string; /** True once every number is final. */ ready(): boolean; /** The plain sentence of a plot, or nothing. */ answer(): string; series(): SeriesPanel; /** What was ticked. */ parts(): Part[]; /** Those that are not in the rows of many dates. */ still(): Part[] }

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
    $('save-note').textContent = ready ? '' : tx.readySoon;
    if (!ready) this.files.toggle(false);
    this.files.update();
  }

  private async run(job: () => Promise<void> | void) {
    this.around.fresh();
    if (!this.around.land() || !this.around.ready()) return this.update();
    $('save-note').textContent = '';
    try { await job(); } catch (e) { console.error(e); $('save-note').textContent = tx.notInBrowser; }
  }

  private download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob), a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    $('save-note').textContent = tx.savedLand(name, !!this.around.land()?.shape);
  }

  private async image() {
    const land = this.around.land()!, v = land.aoi, id = this.layers.id, map = figure(this.layers, id);
    if (!map) { $('save-note').textContent = tx.stillLoading; return; }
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
    write(this.name || coords(v.lat, v.lon), 42, 650, '#10131a', 52);
    write([this.layers.nameOf(id), this.name && coords(v.lat, v.lon), sizeOf(land)].filter(Boolean).join(' · '), 24, 400, '#5b6270', 34);
    if (land.approximate) write(tx.approximate, 24, 400, '#5b6270', 34);
    y += 16;
    x.drawImage(map, P, y); y += map.height + 20;
    write(tx.imageFoot(tx.credits), 18, 400, '#5b6270', 26);
    const blob = await new Promise<Blob | null>((ok) => crop(c, y + P - 8).toBlob(ok, 'image/png'));
    if (!blob) throw new Error('No image');
    this.download(blob, `${fileName(this.name, this.day, id === 'custom' && this.layers.own ? titleOf(this.layers.own.formula).short : id)}.png`);
  }

  private csv() {
    const land = this.around.land()!, v = land.aoi, many = this.around.series().several, { now, then } = many ? { now: undefined, then: undefined } : this.layers;
    const about: Row[] = [
      ...(this.name ? [{ section: tx.site, item: tx.name, value: this.name }] : []),
      { section: tx.site, item: tx.centreLat, value: v.lat, unit: tx.degrees },
      { section: tx.site, item: tx.centreLon, value: v.lon, unit: tx.degrees },
      { section: tx.site, item: tx.area, value: land.hectares, unit: 'ha' },
      ...(land.approximate ? [{ section: tx.site, item: tx.noteWord, value: tx.approximate }] : []),
      ...(this.around.answer() ? [{ section: tx.site, item: tx.answerWord, value: this.around.answer() }] : []),
      ...[now, then].filter((s) => !!s).map((s): Row => ({ section: tx.site, item: tx.satelliteImage, date: s.photo.scene.date, value: s.photo.scene.id })),
      ...(!many && this.around.parts().includes('radar') ? this.layers.echoes ?? [] : []).map((e): Row => ({ section: tx.site, item: tx.radarImage, date: e.day, value: tx.radarPath(e.track) })),
      ...[now, then].filter((s) => s?.photo.hazy).map((s): Row => ({ section: tx.site, item: tx.warning, date: s!.photo.scene.date, value: tx.hazyUnreliable })),
    ];
    const over = (this.around.parts().includes('trend') ? this.trend.points : []).flatMap((p): Row[] => [
      { section: tx.vegTime, item: tx.ndviLand, date: p.date, value: p.mean },
      { section: tx.vegTime, item: tx.ndvi10, date: p.date, value: p.p10 },
      { section: tx.vegTime, item: tx.ndvi90, date: p.date, value: p.p90 },
    ]);
    const end: Row[] = [{ section: tx.aboutWord, item: tx.link, value: this.around.link() }, { section: tx.aboutWord, item: tx.sourcesWord, value: this.credits }, { section: tx.aboutWord, item: tx.noteWord, value: CAUTION }];
    this.download(new Blob([toCsv([...about, ...rows, ...this.around.series().rows(), ...over, ...end])], { type: 'text/csv;charset=utf-8' }), `${fileName(this.name, this.day)}.csv`);
  }

  private async pdf() {
    await document.fonts.ready;
    $('save-note').textContent = tx.makingReport;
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
      sections.push(el('section', {}, el('h2', { textContent: tx.vegTime }), chart));
    }
    const warnings = [...[...$('image').querySelectorAll('.warn')].map((n) => n.cloneNode(true)), ...[...missing, ...paper.warnings].map(warn)];
    const brand = maker();
    images.push(brand.querySelector('img')!);
    box.append(
      el('header', {}, brand, el('h1', { textContent: this.name || tx.siteReport }), el('p', { textContent: `${coords(v.lat, v.lon)} · ${sizeOf(land)} · ${series.several ? series.period : tx.imagesOf(days.length, listed(days.map(longDate)))}` })),
      ...(this.around.answer() ? [el('p', { className: 'answer', textContent: this.around.answer() })] : []),
      ...warnings,
      // The pictures of every date come first.
      ...(series.several ? more : []),
      ...(pictures.length ? [el('div', { className: 'figures' }, ...pictures)] : []), ...duos,
      el('div', { className: 'numbers' }, ...sections), ...(series.several ? [] : more), ...paper.tables,
      el('div', { className: 'credits' }, note(CAUTION), note(this.credits), el('p', { className: 'note' }, tx.madeWith(longDate(today())), el('a', { href: this.around.link(), textContent: land.shape ? tx.openPlace : tx.openSite }))));
    // Browsers name the PDF after the page.
    document.title = fileName(this.name, this.day);
    return images;
  }
}
