/** Finds the satellite image for a site, shows it, and lists the others near the date. */
import { $, el, note } from './dom';
import { candidateTiles, makeGrid, withRes, type Grid, type MgrsTile } from './lib/grid';
import { longDate, percent } from './format';
import type { Layers } from './layers';
import { bestPerDay, expect, hints, isGood, isoDay, listScenes, lookAt, lookRes, maskFrom, pickFar, pickScene, readBand, rate, readClasses, resolveTile, sceneById, type Look, type Scene } from './lib/scenes';
import { today, type View } from './link';
import type { MapView } from './map';

const NEAR = 45, FAR = 180, SHOWN = 0.5;

export class Images {
  private run = 0;
  private tile?: MgrsTile;
  private grid?: Grid;
  private look?: Look;

  private compareRun = 0;

  constructor(private view: MapView, private layers: Layers, private onImage: (id: string) => void, private onChoose: (id: string) => void, private onCompare: (id?: string) => void) {
    $('others').addEventListener('toggle', () => { if (($('others') as HTMLDetailsElement).open) void this.listOthers(); });
  }

  private date = '';

  async open({ aoi, date, image, compare, compareImage }: View) {
    const me = ++this.run, stale = () => me !== this.run;
    this.date = date;
    this.look = undefined;
    $('image').replaceChildren();
    $('others').hidden = $('compare').hidden = $('trend').hidden = true;
    this.compareRun++;
    if (!compare) this.stopComparing(); else this.layers.comparing = true;
    this.say('Finding a clear image…');
    try {
      // Start on the most likely tile while the archive confirms it.
      void listScenes(candidateTiles(aoi)[0], ...this.span(NEAR)).catch(() => {});
      const tile = await resolveTile(aoi);
      if (stale()) return;
      if (!tile) { this.layers.begin(); return this.fail('No satellite images here. Sentinel-2 covers land and coasts, not open ocean.'); }
      this.tile = tile;
      // Large squares use 20 m pixels: a quarter of the download.
      const grid = this.grid = makeGrid(aoi, tile, aoi.size > 5000 ? 20 : 10);
      this.view.showSquare(grid, false);
      this.layers.begin(grid);
      const asked = image ? sceneById(tile, image) : null;
      if (asked) expect(asked);
      // An image picked by hand opens whatever its cloud: smoke or a storm may be what someone wants to see.
      const picked = asked && await lookAt(asked, grid).catch(() => null);
      const look = picked || await this.search(date, stale);
      if (stale()) return;
      if (!look || (!picked && look.clear < 0.05)) return this.fail(`No clear image within six months of ${longDate(date)}. Try another date.`);
      await this.show(look, stale);
      if (!stale() && compare) await this.compareWith(compare, compareImage);
    } catch (e) {
      if (stale()) return;
      console.error(e);
      this.fail('The satellite archive is not answering. Check your connection and try again.');
    }
  }

  /** Finds the best image near another date and compares it with the one on show. */
  async compareWith(date: string, image?: string) {
    const run = this.run, me = ++this.compareRun, stale = () => run !== this.run || me !== this.compareRun;
    const { tile, grid, look, layers } = this, box = $('compare-info');
    if (!tile || !grid || !look) return;
    const stop = (text: string) => { $('status').hidden = true; layers.setThen(); box.replaceChildren(el('p', { className: 'warn', textContent: text })); };
    layers.comparing = true;
    layers.render();
    $('stop').hidden = false;
    this.say('Finding an image to compare…');
    try {
      const asked = image ? sceneById(tile, image) : null;
      if (asked) expect(asked);
      const picked = asked && await lookAt(asked, grid).catch(() => null);
      const other = picked || await this.search(date, stale);
      if (stale()) return;
      if (!other || (!picked && other.clear < 0.05)) return stop(`No clear image within six months of ${longDate(date)}. Try another date.`);
      if (other.scene.id === look.scene.id) return stop('The clearest image near that date is the one already on show. Pick a date further away.');
      if (layers.then?.photo.scene.id !== other.scene.id) {
        this.say('Loading the image to compare…');
        const photo = await this.read(other, grid);
        if (stale()) return;
        layers.setThen(photo);
      }
      $('status').hidden = true;
      box.replaceChildren(el('p', {}, 'Comparing with ', el('b', { textContent: longDate(other.scene.date) }), `, ${percent(other.clear)} clear. Drag the slider on the map, or open the Change layer.`));
      this.onCompare(other.scene.id);
    } catch (e) {
      if (stale()) return;
      console.error(e);
      stop('The image to compare could not be loaded. Try again.');
    }
  }

  /** Where the site is stored, once known. */
  place() { return this.tile && this.grid ? { tile: this.tile, grid: this.grid } : null; }

  stopComparing() {
    this.compareRun++;
    $('stop').hidden = true;
    $('compare-info').replaceChildren();
    this.layers.setThen();
    this.onCompare();
  }

  private async read({ scene, hazy }: Look, grid: Grid) {
    const [classes, ...rgb] = await Promise.all([readClasses(scene, grid), readBand(scene, 'B04', grid), readBand(scene, 'B03', grid), readBand(scene, 'B02', grid)]);
    return { scene, grid, rgb, classes, mask: maskFrom(classes), hazy, sharp: grid === this.grid };
  }

  private span(days: number, date = this.date): [string, string] {
    const at = Date.parse(date), to = isoDay(at + days * 864e5);
    return [isoDay(at - days * 864e5), to > today() ? today() : to];
  }

  private async search(date: string, stale: () => boolean): Promise<Look | null> {
    const wide = () => listScenes(this.tile!, ...this.span(FAR, date));
    // A first group without a good image often means a wider search, so get that ready.
    const onCloudy = () => { this.say('Cloudy near this date. Looking further…'); void wide().then(hints).catch(() => {}); };
    const near = await pickScene(await listScenes(this.tile!, ...this.span(NEAR, date)), this.grid!, date, stale, onCloudy);
    if (stale() || (near && isGood(near, 0.8))) return near;
    const far = await pickFar(await wide(), this.grid!, date, stale);
    return far && near && rate(near, date) > rate(far, date) ? near : far ?? near;
  }

  private async show(look: Look, stale: () => boolean) {
    const { scene } = look, grid = this.grid!;
    this.look = look;
    this.onImage(scene.id);
    this.describe(look);
    $('others').hidden = $('compare').hidden = $('trend').hidden = false;
    if (($('others') as HTMLDetailsElement).open) void this.listOthers();
    this.say('Loading the image…');
    let sharp = false;
    const draw = async (g: Grid) => {
      const photo = await this.read(look, g);
      if (stale() || sharp) return;
      sharp = photo.sharp;
      this.layers.setPhoto(photo);
    };
    // A coarse picture first: most of it is already here from judging the clouds.
    void draw(withRes(grid, lookRes(grid))).then(() => { if (!stale() && !sharp) this.say('Sharpening…'); }).catch(() => {});
    await draw(grid);
    if (!stale()) $('status').hidden = true;
  }

  private describe(l: Look) {
    const warnings = [
      l.hazy && 'This image is hazy. Haze makes plants look less green than they are, so choose another date to judge vegetation.',
      l.clear < 0.8 && `Cloud, smoke, shadow or missing data hides ${percent(1 - l.clear)} of the site.`,
      !l.sure && 'The brightness of this image could not be confirmed, so its colours may be off.',
    ].filter((w): w is string => !!w);
    const far = Math.round(Math.abs(Date.parse(l.scene.date) - Date.parse(this.date)) / 864e5);
    $('image').replaceChildren(
      el('h2', { textContent: longDate(l.scene.date) }),
      note([`${percent(l.clear)} of the site is clear`, far > NEAR ? `${far} days from your date` : '', `${this.grid!.res} m per pixel`].filter(Boolean).join(' · ')),
      ...warnings.map((w) => el('p', { className: 'warn', textContent: w })));
  }

  /** Rates every image near the date. Runs only when the list is opened, to save mobile data. */
  private async listOthers() {
    const me = this.run, box = $('other-list'), { tile, grid, look } = this;
    if (!tile || !grid || !look) return;
    box.replaceChildren(note('Checking images over your site…'));
    const looks: Look[] = [look];
    try {
      const queue: Scene[] = (await listScenes(tile, ...this.span(NEAR))).filter((s) => s.id !== look.scene.id).reverse();
      const total = queue.length;
      let done = 0, all = false;
      const render = () => {
        if (me !== this.run || this.look !== look) return;
        const days = bestPerDay(looks, look.scene.id).reverse(), good = days.filter((l) => all || l.clear >= SHOWN || l === look);
        const hidden = days.length - good.length;
        box.replaceChildren(
          el('ul', { className: 'list' }, ...good.map((l) => {
            const b = el('button', { type: 'button', onclick: () => { if (l !== look) this.onChoose(l.scene.id); } },
              el('b', { textContent: longDate(l.scene.date) }), el('span', { textContent: l.hazy ? 'Hazy' : `${percent(l.clear)} clear` }));
            if (l === look) b.setAttribute('aria-current', 'true');
            return el('li', {}, b);
          })),
          // Thick smoke is classed as cloud, so the hidden days can be the ones someone is after.
          done < total ? note(`Checked ${done} of ${total} images…`)
            : hidden ? el('button', { type: 'button', className: 'more', textContent: `Show ${hidden} cloudy or smoky ${hidden === 1 ? 'day' : 'days'}`, onclick: () => { all = true; render(); } })
              : note('All images near this date are listed.'));
      };
      render();
      await Promise.all(Array.from({ length: 5 }, async () => {
        for (let s = queue.shift(); s && me === this.run; s = queue.shift()) {
          const l = await lookAt(s, grid).catch(() => null);
          if (l) looks.push(l);
          done++;
          render();
        }
      }));
    } catch { if (me === this.run) box.replaceChildren(note('The list could not be loaded. Close and open it to try again.')); }
  }

  private say(text: string) {
    const s = $('status');
    s.textContent = text; s.hidden = false; s.classList.add('busy');
  }

  private fail(text: string) {
    $('status').hidden = true;
    $('image').replaceChildren(el('p', { className: 'warn', textContent: text }));
    this.layers.render();
  }
}
