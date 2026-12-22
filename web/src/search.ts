/** Place search. One Nominatim request per submit and no autocomplete, as its usage policy asks. */
import { $, el, note } from './dom';
import { parseLatLon } from './lib/grid';

interface Hit { display_name: string; lat: string; lon: string }

export function bindSearch(go: (lat: number, lon: number, name?: string) => void) {
  const form = $<HTMLFormElement>('search'), input = $<HTMLInputElement>('q'), box = $('results');
  const button = form.querySelector('button')!;
  const choose = (lat: number, lon: number, name?: string) => { box.replaceChildren(); input.blur(); go(lat, lon, name); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || button.disabled) return;
    const at = parseLatLon(text);
    if (at) { choose(at.lat, at.lon); return; }
    button.disabled = true;
    box.replaceChildren(note('Searching…'));
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(text)}`);
      if (!r.ok) throw new Error(String(r.status));
      const hits = (await r.json()) as Hit[];
      box.replaceChildren(hits.length
        ? el('ul', { className: 'list' }, ...hits.map((h) => {
          const [name, ...rest] = h.display_name.split(', ');
          return el('li', {}, el('button', { type: 'button', onclick: () => choose(Number(h.lat), Number(h.lon), name) },
            el('b', { textContent: name }), el('span', { textContent: rest.join(', ') })));
        }))
        : note('No place found. Try a simpler name, or paste coordinates.'));
    } catch {
      box.replaceChildren(note('Place search is not answering. Try again in a moment, paste coordinates, or tap the map.'));
    } finally { button.disabled = false; }
  };
}
