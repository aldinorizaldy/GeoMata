/** "Find possible fires on this screen": what will be read, then marks on the map and a list. */
import type { Map as GlMap } from 'maplibre-gl';
import { $, el, note } from './dom';
import { hectares, longDate } from './format';
import { fileName } from './lib/csv';
import { FIRE_NOTE, firesCsv, firesGeoJson, MUCH_DATA, type Fire } from './lib/series';
import { extent, type Bounds } from './lib/shape';
import { warn } from './report';
import { keepSheet, roomBeside } from './room';
import type { Task, Told } from './series.worker';

/** Widest screen that is searched at once, in metres. The smaller copies of the images could lose small fires. */
const WIDEST = 60_000;
/** Megabytes for a part of the map, from real searches: three bands of one date, land cover, and small parts of earlier dates. */
export const searchMegabytes = ([w, h]: [number, number]) => 4 + ((w + 10_240) * (h + 10_240)) / 10_240 ** 2 * 1.2;
const MOST = 100;
interface Found { fires: Fire[]; checked: string[]; built: boolean; part: number }
const button = (textContent: string, onclick: () => void, className = '') => el('button', { type: 'button', textContent, onclick, className });

export class Finder {
  private canvas = $('firemarks') as unknown as HTMLCanvasElement;
  private body = $('fires-body');
  private worker: Worker | null = null;
  private day = '';
  private found: Found | null = null;
  /** The fires on show were found beforehand. */
  private ready = false;
  private unsure = false; private chosen: Fire | null = null; private bytes = 0; private problem = '';

  constructor(private map: GlMap) {
    keepSheet($('fires'));
    $('fires-close').onclick = () => this.close();
    map.on('move', () => this.draw());
    map.on('resize', () => this.draw());
    map.on('moveend', () => { if (!$('fires').hidden && !this.worker && !this.found) this.render(); });
  }

  open(day: string, ready: Found | null = null) {
    this.stop();
    this.day = day; this.found = ready; this.ready = !!ready; this.problem = ''; this.unsure = false; this.chosen = null;
    $('fires').hidden = false;
    document.body.classList.add('reporting');
    this.render();
    $('fires-title').focus();
  }

  close() {
    if ($('fires').hidden) return;
    this.stop();
    this.found = null;
    $('fires').hidden = true;
    document.body.classList.remove('reporting');
    this.draw();
  }

  /** Marks of a date that is no longer on show would mislead. */
  sync(days: string[]) { if (!$('fires').hidden && !days.includes(this.day)) this.close(); }

  private stop() { this.worker?.terminate(); this.worker = null; }

  /** The part of the map that is in sight beside the panel. */
  private get bounds(): Bounds {
    const p = innerWidth <= 760 && innerHeight > 480 ? { right: 0, bottom: $('fires').offsetHeight } : { right: $('fires').offsetWidth, bottom: 0 }, { clientWidth: w, clientHeight: h } = this.map.getContainer();
    const a = this.map.unproject([0, 0]), b = this.map.unproject([w - p.right, h - p.bottom]), turn = 360 * Math.round((a.lng + b.lng) / 720);
    return [a.lng - turn, b.lat, b.lng - turn, a.lat];
  }

  private search() {
    const [west, south, east, north] = this.bounds;
    this.problem = ''; this.bytes = 0; this.ready = false;
    const w = this.worker = new Worker(new URL('./series.worker.ts', import.meta.url), { type: 'module' });
    w.onerror = (e) => { console.error(e.message); if (this.worker === w) { this.stop(); this.problem = 'This browser could not search the image.'; this.render(); } };
    w.onmessage = ({ data: m }: MessageEvent<Told>) => {
      if (this.worker !== w) return;
      if (m.type === 'bytes') { this.bytes = m.bytes; const p = this.body.querySelector('.busy'); if (p) p.textContent = `Searching… ${Math.round(m.bytes / 1e6)} MB`; }
      if (m.type === 'fires') this.found = m;
      if (m.type === 'end') { this.stop(); this.problem = m.why ?? ''; this.render(); }
    };
    const task: Task = { type: 'search', west, south, east, north, date: this.day };
    w.postMessage(task);
    this.render();
  }

  private get shown() { return (this.found?.fires ?? []).filter((f) => f.sure || this.unsure); }

  private render() {
    const day = el('p', {}, el('b', { textContent: longDate(this.day) })), again = () => button('Search this screen', () => { this.found = null; this.chosen = null; this.search(); }, 'main');
    if (this.worker) { const p = note('Searching…'); p.classList.add('busy'); p.setAttribute('role', 'status'); this.body.replaceChildren(day, p, button('Stop', () => { this.stop(); this.render(); })); this.draw(); return; }
    if (!this.found) {
      const size = extent(this.bounds), large = Math.max(...size) > WIDEST, v = Math.round(searchMegabytes(size)), go = again();
      go.disabled = large;
      this.body.replaceChildren(day, ...(this.problem ? [warn(this.problem)] : []), large ? warn(`This screen shows ${Math.round(Math.max(...size) / 1000)} km. Zoom in to ${WIDEST / 1000} km or less, so that small fires are not lost.`) : el('p', {}, 'About ', el('b', { textContent: `${v} MB` }), ` for the part of the map in sight, and up to ${3 * v} MB where there are many fires.`), ...(!large && 3 * v > MUCH_DATA ? [warn('That is a lot on a mobile plan. Zoom in for less.')] : []), go, note(FIRE_NOTE));
      this.draw();
      return;
    }
    const { fires, checked, built, part } = this.found, sure = fires.filter((f) => f.sure), rest = fires.length - sure.length, list = this.shown;
    const total = el('p', {}, el('b', { textContent: sure.length ? `${sure.length} place${sure.length === 1 ? '' : 's'} with possible active fire` : 'No possible active fire found' }), sure.length ? `, ${hectares(sure.reduce((s, f) => s + f.hectares, 0))} in total.` : '.');
    total.setAttribute('role', 'status');
    const more = el('input', { type: 'checkbox', checked: this.unsure });
    more.onchange = () => { this.unsure = more.checked; this.render(); };
    const save = (ending: 'csv' | 'geojson') => {
      const text = ending === 'csv' ? firesCsv(list, [FIRE_NOTE]) : firesGeoJson(list, [FIRE_NOTE]), url = URL.createObjectURL(new Blob([text], { type: ending === 'csv' ? 'text/csv;charset=utf-8' : 'application/geo+json' })), a = el('a', { href: url, download: `${fileName('possible-fires', this.day)}.${ending}` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
    const top = $('fires').scrollTop;
    this.body.replaceChildren(day, total, note(this.ready ? 'Example near Palangka Raya, searched beforehand at 20 m detail. To search another place, move the map and press the button.' : `Searched with ${Math.max(1, Math.round(this.bytes / 1e6))} MB, at 20 m detail.`), ...(this.ready ? [button('Search another place', () => { this.found = null; this.chosen = null; this.ready = false; this.render(); }, 'main')] : []),
      ...(part < 0.98 ? [warn(`Only ${Math.round(part * 100)}% of this screen has an image on this date.`)] : []), ...(built ? [] : [warn('The map of buildings did not load, so hot roofs may be in the list.')]),
      ...(rest ? [el('label', { className: 'choice' }, more, el('span', { textContent: `Show uncertain ones (${rest})` }))] : []),
      el('ul', { className: 'firelist' }, ...list.slice(0, MOST).map((f) => { const b = button('', () => this.pick(f)); b.append(el('b', { textContent: `${hectares(f.hectares)}${f.sure ? '' : ', uncertain'}` }), el('span', { textContent: `${f.lat.toFixed(4)}, ${f.lon.toFixed(4)}, ${longDate(f.date)}` }), ...(f.doubt ? [el('span', { textContent: f.doubt })] : [])); b.setAttribute('aria-current', String(f === this.chosen)); return el('li', {}, b); })),
      ...(list.length > MOST ? [note(`And ${list.length - MOST} smaller ones, on the map and in the files.`)] : []),
      ...(list.length ? [el('div', { className: 'buttons' }, button('Table (CSV)', () => save('csv')), button('Map file (GeoJSON)', () => save('geojson')))] : []),
      note(FIRE_NOTE), note(`Uncertain ones lie within 160 m of buildings, or were already hot on an earlier date${checked.length ? ` (looked at ${checked.map(longDate).join(', ')})` : ''}. Some of the others can still be hot roofs, factories, gas flares or burning of field waste.`),
      ...(this.ready ? [] : [again()]));
    $('fires').scrollTop = top;
    this.draw();
  }

  private pick(f: Fire) {
    this.chosen = f;
    this.map.easeTo({ center: [f.lon, f.lat], zoom: Math.max(14, this.map.getZoom()), padding: roomBeside($('fires')) });
    this.render();
  }

  private at(f: Fire) { const c = this.map.getCenter().lng; return this.map.project([f.lon + 360 * Math.round((c - f.lon) / 360), f.lat]); }

  tapped(p: { x: number; y: number }): boolean {
    const hit = this.shown.map((f) => ({ f, d: Math.hypot(this.at(f).x - p.x, this.at(f).y - p.y) })).filter((h) => h.d < 22).sort((a, b) => a.d - b.d)[0];
    if (hit) { this.pick(hit.f); this.body.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' }); }
    return !!hit;
  }

  private draw() {
    const { canvas, map } = this, list = this.shown;
    canvas.hidden = !list.length;
    if (!list.length) return;
    const { clientWidth: W, clientHeight: H } = map.getContainer(), dpr = Math.min(2, devicePixelRatio || 1), x = canvas.getContext('2d')!, metre = (512 * 2 ** map.getZoom()) / 40_075_016;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    for (const f of [...list].reverse()) {
      const p = this.at(f), r = Math.max(8, Math.sqrt((f.hectares * 10_000) / Math.PI) * metre / Math.cos((f.lat * Math.PI) / 180) + 6);
      if (p.x < -r || p.y < -r || p.x > W + r || p.y > H + r) continue;
      x.setLineDash(f.sure ? [] : [4, 4]);
      for (const [w, c] of [[f === this.chosen ? 8 : 5, '#fff'], [f === this.chosen ? 4 : 2.5, f.sure ? '#d4003c' : '#4b5160']] as const) { x.beginPath(); x.arc(p.x, p.y, r, 0, 7); x.lineWidth = w; x.strokeStyle = c; x.stroke(); }
    }
    x.setLineDash([]);
  }
}
