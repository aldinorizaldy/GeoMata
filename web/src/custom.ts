/** The "Custom" panel: ready formulas to pick, or one of your own. It loads nothing itself. */
import { $, el, note } from './dom';
import { detailOf, FORMULA_BANDS, LONGEST, readFormula, READY, type FormulaBand } from './lib/formula';
import { tx } from './lib/text';

/** `show` puts a formula on the map. It answers with what is wrong, or with nothing when it works. */
export function bindCustom(show: (formula: string) => string): (formula: string) => void {
  const text = el('textarea', { id: 'formula', rows: 2, maxLength: LONGEST, spellcheck: false, placeholder: '(B08 - B04) / (B08 + B04)' });
  text.setAttribute('autocomplete', 'off');
  text.setAttribute('autocapitalize', 'characters');
  text.setAttribute('aria-describedby', 'formula-says');
  const says = el('p', { id: 'formula-says', className: 'note' });
  says.setAttribute('aria-live', 'polite');
  const speak = (words: string, bad = false) => { says.textContent = words; says.classList.toggle('warn', bad); };
  const check = () => { const f = text.value.trim() ? readFormula(text.value) : ''; if (typeof f === 'string') speak(f, !!f); else speak(detailOf(f.bands) || tx.formulaReady); };
  const go = () => { const bad = show(text.value); if (bad) { speak(bad, true); text.focus(); } };
  text.oninput = check;
  text.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(); } };
  /** Puts something in at the cursor. The keyboard of a phone stays as it is. */
  const put = (part: string) => {
    const { selectionStart: a, selectionEnd: b, value: v } = text, gap = a > 0 && !/[\s(]$/.test(v.slice(0, a)) && part !== ')' && part !== ',' ? ' ' : '';
    if (v.length + part.length + gap.length > LONGEST) return;
    text.setRangeText(gap + part, a, b, 'end');
    check();
  };
  const key = (part: string, ...inside: (Node | string)[]) => {
    const b = el('button', { type: 'button', onclick: () => put(part) }, ...inside);
    // The cursor stays in the text box.
    b.onpointerdown = (e) => { if (document.activeElement === text) e.preventDefault(); };
    return b;
  };
  const signs = el('div', { className: 'signs' }, ...['+', '-', '*', '/', '(', ')'].map((s) => key(s, s)));
  const bands = el('div', { className: 'bands' }, ...(Object.keys(FORMULA_BANDS) as FormulaBand[]).map((b) => key(b, el('b', { textContent: b }), ` ${FORMULA_BANDS[b][0]}`, el('span', { textContent: ` ${FORMULA_BANDS[b][1]} m` }))));
  const own = el('details', {}, el('summary', { textContent: tx.writeFormula }), el('label', { className: 'sr', htmlFor: 'formula', textContent: tx.formula }), text, says,
    el('button', { type: 'button', className: 'main', textContent: tx.showMap, onclick: go }), signs, bands,
    note(tx.formulaHelp));
  // On a phone the list fills the panel, so the text box moves up to be seen.
  own.ontoggle = () => { if (own.open) own.scrollIntoView({ block: 'start' }); };
  $('custom').append(
    el('ul', { className: 'list' }, ...READY.map((r) => el('li', {}, el('button', { type: 'button', onclick: () => { text.value = r.formula; check(); show(r.formula); } }, el('b', { textContent: r.name }), el('span', { textContent: r.what }))))),
    own);
  // For a formula that came with a link and does not work.
  return (formula) => { text.value = formula; check(); own.open = true; };
}
