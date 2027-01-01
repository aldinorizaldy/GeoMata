/** The controls for one date: clearest or exact, the day, the cloud limit and the calendar. The date box has two of these. */
import { el } from './dom';
import { percent } from './format';
import { FIRST_DAY, today } from './link';
import { tx } from './lib/text';

export interface DateView { mode: 'clearest' | 'exact'; asked: string; info: string; most: number; radar: boolean; busy: boolean }
export interface DateActs { mode(to: DateView['mode']): void; date(day: string): void; most(share: number): void; month(step: number): void }

export function dateForm(name: string, acts: DateActs) {
  const button = (textContent: string, onclick: () => void, label = '') => { const b = el('button', { type: 'button', textContent, onclick }); if (label) b.ariaLabel = label; return b; };
  const group = (className: string, label: string, ...kids: Node[]) => { const g = el('div', { className }, ...kids); g.setAttribute('role', 'group'); g.setAttribute('aria-label', `${label}, ${name}`); return g; };
  const near = button(tx.clearest, () => acts.mode('clearest')), exact = button(tx.exactDate, () => acts.mode('exact'));
  const label = el('span'), input = el('input', { type: 'date', min: FIRST_DAY, max: today() });
  input.onchange = () => acts.date(input.value);
  const shares = [0, 0.1, 0.2, 0.4], limits = shares.map((v) => button(v ? percent(v) : tx.auto, () => acts.most(v)));
  const limit = el('div', {}, el('h3', { textContent: tx.mostCloud }), group('three limits', tx.mostCloud, ...limits));
  const title = el('b'), earlier = button('‹', () => acts.month(-1), tx.monthBefore), later = button('›', () => acts.month(1), tx.monthAfter);
  const days = el('div', { className: 'days' }), month = el('div', { className: 'month' }, el('div', { className: 'month-bar' }, earlier, title, later), days);
  days.setAttribute('aria-live', 'polite');
  const info = el('p', { className: 'note date-info' });
  const root = el('fieldset', { className: 'date-form' }, group('modes', tx.howChoose, near, exact), el('label', { className: 'field' }, label, input), limit, month, info);
  root.setAttribute('aria-label', name);
  const press = (b: HTMLElement, on: boolean) => b.setAttribute('aria-pressed', String(on));
  return {
    root, title, earlier, later, days, info,
    draw(v: DateView) {
      const own = v.mode === 'exact';
      root.disabled = v.busy;
      near.textContent = v.radar ? tx.nearest : tx.clearest;
      press(near, !own); press(exact, own);
      label.textContent = own ? tx.day : tx.closestTo;
      input.value = v.asked;
      limit.hidden = own || v.radar; month.hidden = !own;
      limits.forEach((b, i) => press(b, shares[i] === v.most));
      info.textContent = v.info;
    },
  };
}
