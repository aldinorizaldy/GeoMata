/** The list to tick before a report is made. Nothing is ticked at first, and the ticks stay until the page is closed. */
import { el, note } from './dom';
import { longDate } from './format';
import { titleOf, type Formula } from './lib/formula';
import { canHave, PARTS, partsOf, type Part } from './lib/parts';

const ticked = new Set<Part>();
export const chosenParts = (dates: number, own: Formula | null) => partsOf(ticked, dates, !!own);

/** One list on the page. All lists share the same ticks. */
export class Checklist {
  readonly box = el('div', { className: 'parts', role: 'group', ariaLabel: 'What should be in the report?' });
  private rows = new Map<Part, { row: HTMLElement; input: HTMLInputElement; name: HTMLElement; about: HTMLElement }>();
  private fires = el('div', { className: 'finds' });
  private none = note('Tick at least one to go on.');

  constructor(private around: { dates(): number; own(): Formula | null; changed(): void; /** Dates on the map that can be searched for possible fires. */ fires?: () => { day: string; open(): void }[] }) {
    const all = (on: boolean) => el('button', { type: 'button', textContent: on ? 'Tick all' : 'Tick none', onclick: () => { for (const p of PARTS) if (on && canHave(p.id, around.dates(), !!around.own())) ticked.add(p.id); else if (!on) ticked.delete(p.id); around.changed(); this.draw(); } });
    for (const p of PARTS) {
      const input = el('input', { type: 'checkbox', onchange: () => { if (input.checked) ticked.add(p.id); else ticked.delete(p.id); around.changed(); this.draw(); } }), name = el('b', { textContent: p.name }), about = el('small');
      input.dataset.part = p.id;
      this.rows.set(p.id, { row: el('label', { className: 'choice' }, input, el('span', {}, name, about)), input, name, about });
    }
    this.box.append(el('div', { className: 'head' }, el('b', { textContent: 'What should be in the report?' }), all(true), all(false)), ...[...this.rows].flatMap(([id, r]) => (id === 'fire' ? [r.row, this.fires] : [r.row])), this.none);
    this.draw();
  }

  get parts() { return chosenParts(this.around.dates(), this.around.own()); }

  draw() {
    const dates = this.around.dates(), own = this.around.own();
    for (const p of PARTS) {
      const { row, input, name, about } = this.rows.get(p.id)!, can = canHave(p.id, dates, !!own);
      row.hidden = p.id === 'custom' && !own;
      if (own && p.id === 'custom') name.textContent = `Custom map: ${titleOf(own).name}`;
      input.disabled = !can;
      input.checked = can && ticked.has(p.id);
      about.textContent = can ? p.about : 'Needs two dates';
    }
    const days = ticked.has('fire') ? this.around.fires?.() ?? [] : [];
    this.fires.hidden = !days.length;
    this.fires.replaceChildren(...days.map((d) => el('button', { type: 'button', onclick: d.open }, el('b', { textContent: 'Find possible fires on this screen' }), el('small', { textContent: `The whole map in sight, ${longDate(d.day)}` }))));
    this.none.hidden = this.parts.length > 0;
  }
}
