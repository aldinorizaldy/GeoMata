/** Place search. No autocomplete, and at most one Nominatim request per second, as its usage policy asks. */
import { $, el, note } from './dom';
import { parseLatLon } from './lib/grid';
import { lang, tx } from './lib/text';

interface Hit { display_name: string; lat: string; lon: string }

/** "Desa Tualang, Siak" becomes "Tualang, Siak", as the map mostly leaves out what kind of place it is. */
export const withoutKinds = (text: string) => text.replace(/(^|[\s,])(?:desa|dusun|kelurahan|kel\.|kecamatan|kec\.|kabupaten|kab\.|provinsi|prov\.)(?=\s|,|$)/gi, '$1').replace(/\s+/g, ' ').replace(/\s*,[\s,]*/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '');

const SECOND = 1100;
let next = 0;
async function ask(text: string): Promise<Hit[]> {
  const wait = next - Date.now();
  next = Math.max(Date.now(), next) + SECOND;
  if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=${lang}&q=${encodeURIComponent(text)}`);
  if (!r.ok) throw new Error(String(r.status));
  return await r.json() as Hit[];
}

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
    box.replaceChildren(note(tx.searching));
    try {
      let hits = await ask(text);
      const short = withoutKinds(text);
      if (!hits.length && short && short !== text) hits = await ask(short);
      box.replaceChildren(hits.length
        ? el('ul', { className: 'list' }, ...hits.map((h) => {
          const [name, ...rest] = h.display_name.split(', ');
          return el('li', {}, el('button', { type: 'button', onclick: () => choose(Number(h.lat), Number(h.lon), name) },
            el('b', { textContent: name }), el('span', { textContent: rest.join(', ') })));
        }))
        : note(tx.noPlace));
    } catch {
      box.replaceChildren(note(tx.searchSilent));
    } finally { button.disabled = false; }
  };
}
