/** The list to tick before a report is made. It starts with the usual parts, and a visitor's own ticks stay until the page is closed. */
import { el, note } from './dom';
import { longDate } from './format';
import { titleOf, type Formula } from './lib/formula';
import { canHave, PARTS, partsOf, USUAL, type Part } from './lib/parts';
import { tx } from './lib/text';

const KEPT = 'geomata-ticks';
const kept = () => { try { return JSON.parse(sessionStorage.getItem(KEPT) ?? 'null') as Part[] | null; } catch { return null; } };
/** Change is ticked too, but only shows with two dates. */
const ticked = new Set<Part>(kept() ?? USUAL);
const keep = () => { try { sessionStorage.setItem(KEPT, JSON.stringify([...ticked])); } catch { /* They still stay until a reload. */ } };
export const chosenParts = (dates: number, own: Formula | null) => partsOf(ticked, dates, !!own);

/** One list on the page. All lists share the same ticks. */
export class Checklist {
  readonly box = el('div', { className: 'parts', role: 'group', ariaLabel: tx.whatInReport });
  private rows = new Map<Part, { row: HTMLElement; input: HTMLInputElement; name: HTMLElement; about: HTMLElement }>();
  private fires = el('div', { className: 'finds' });
  private none = note(tx.tickOne);

  constructor(private around: { dates(): number; own(): Formula | null; changed(): void; /** Dates on the map that can be searched for possible fires. */ fires?: () => { day: string; open(): void }[] }) {
    const all = (on: boolean) => el('button', { type: 'button', textContent: on ? tx.tickAll : tx.tickNone, onclick: () => { for (const p of PARTS) if (on && canHave(p.id, around.dates(), !!around.own())) ticked.add(p.id); else if (!on) ticked.delete(p.id); keep(); around.changed(); this.draw(); } });
    for (const p of PARTS) {
      const input = el('input', { type: 'checkbox', onchange: () => { if (input.checked) ticked.add(p.id); else ticked.delete(p.id); keep(); around.changed(); this.draw(); } }), name = el('b', { textContent: p.name }), about = el('small');
      input.dataset.part = p.id;
      this.rows.set(p.id, { row: el('label', { className: 'choice' }, input, el('span', {}, name, about)), input, name, about });
    }
    this.box.append(el('div', { className: 'head' }, el('b', { textContent: tx.whatInReport }), all(true), all(false)), ...[...this.rows].flatMap(([id, r]) => (id === 'fire' ? [r.row, this.fires] : [r.row])), this.none);
    this.draw();
  }

  get parts() { return chosenParts(this.around.dates(), this.around.own()); }

  draw() {
    const dates = this.around.dates(), own = this.around.own();
    for (const p of PARTS) {
      const { row, input, name, about } = this.rows.get(p.id)!, can = canHave(p.id, dates, !!own);
      row.hidden = p.id === 'custom' && !own;
      if (own && p.id === 'custom') name.textContent = tx.customMapOf(titleOf(own).name);
      input.disabled = !can;
      input.checked = can && ticked.has(p.id);
      about.textContent = can ? p.about : tx.needsTwo;
    }
    const days = ticked.has('fire') ? this.around.fires?.() ?? [] : [];
    this.fires.hidden = !days.length;
    this.fires.replaceChildren(...days.map((d) => el('button', { type: 'button', onclick: d.open }, el('b', { textContent: tx.findFires }), el('small', { textContent: tx.wholeMap(longDate(d.day)) }))));
    this.none.hidden = this.parts.length > 0;
  }
}
