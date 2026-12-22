/** The old view's layer buttons, picture and legend. The data and numbers come from `SiteData`. */
import { LAYERS, SiteData, swatch } from './data';
import { $, el } from './dom';
import { shortDate } from './format';
import type { Grid } from './lib/grid';
import * as ix from './lib/indices';
import type { LayerId } from './link';
import type { MapView } from './map';

export class Layers extends SiteData {
  constructor(private view: MapView, private onSelect: (id: LayerId) => void, onData: () => void) {
    super(onData);
    $('layers').append(...LAYERS.map((l) => {
      const b = el('button', { type: 'button', textContent: l.name, onclick: () => this.select(l.id) });
      b.dataset.id = l.id;
      return b;
    }));
  }

  override select(id: LayerId) {
    this.id = id;
    this.onSelect(id);
    this.render();
    this.centreButton();
  }

  override begin(grid?: Grid) {
    super.begin(grid);
    if (!grid) $('legend').hidden = true;
    this.centreButton();
  }

  /** Phones show only some of the buttons, so bring the chosen one into view. */
  private centreButton() {
    const bar = $('layers'), b = bar.querySelector<HTMLElement>('[aria-pressed=true]');
    if (b) bar.scrollTo({ left: b.offsetLeft - (bar.clientWidth - b.clientWidth) / 2 });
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

  override render() {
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
