/** Asks before a map that needs a photo changes the date. */
import { el } from './dom';
import { longDate } from './format';

export type DateChoice = 'find' | 'keep' | 'own' | '';
export interface DateQuestion {
  /** The days on show, or the day to look near when the map on show has none. */
  days: string[];
  /** Whether the map on show has dates that could be kept. */
  dated: boolean;
  /** Name of the map on show, and of the one its dates belong to. */
  from: string; of: string;
  /** Which of the days have a photo here. */
  taken: () => Promise<string[]>;
}
export function askDate({ days, dated, from, of, taken }: DateQuestion): Promise<DateChoice> {
  const many = days.length > 1, list = days.map(longDate).join(' and '), s = many ? 's' : '';
  return new Promise((done) => {
    const box = el('dialog', { id: 'ask-date' }), end = (c: DateChoice) => { box.close(); box.remove(); done(c); };
    const pick = (c: DateChoice, name: string, about: string) => { const more = el('span', { textContent: about }), b = el('button', { type: 'button', onclick: () => end(c) }, el('b', { textContent: name }), more); return { b, more }; };
    const find = pick('find', `Find the clearest photo${s}`, `Near ${list}. The date${s} can change.`);
    const keep = pick('keep', `Keep the same date${s}`, 'Checking for photos…');
    const own = pick('own', `Choose the date${s} myself`, 'Shows the days that have a photo here.');
    find.b.classList.add('main');
    keep.b.disabled = true;
    const title = el('h2', { id: 'ask-date-title', textContent: dated ? 'Change the date?' : 'Which date?' });
    box.setAttribute('aria-labelledby', title.id);
    box.append(title, el('p', { textContent: dated ? `Your date${s} on ${of}: ${list}. Photos are usually taken on other days than radar, and cloud can hide the ground.` : `${from === 'Map' ? 'The street map' : `The ${from} map`} has no exact date. The map you chose is made from a photo, so it needs one.` }),
      el('div', { className: 'choices' }, find.b, ...(dated ? [keep.b] : []), own.b), el('button', { type: 'button', textContent: `Stay on ${from}`, onclick: () => end('') }));
    box.oncancel = (e) => { e.preventDefault(); end(''); };
    // A press outside the box is on the dialog itself.
    box.onclick = (e) => { if (e.target === box) { const r = box.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) end(''); } };
    document.body.append(box);
    box.showModal();
    if (dated) void taken().then((have) => {
      const none = days.filter((d) => !have.includes(d));
      keep.b.disabled = none.length > 0;
      keep.more.textContent = none.length ? `Not possible: no photo here on ${none.map(longDate).join(' or ')}.` : `There ${many ? 'are photos' : 'is a photo'}, but cloud may hide the ground.`;
    }, () => { keep.more.textContent = 'Could not check for photos.'; });
  });
}
