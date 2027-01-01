/** Puts the words of the chosen language in a page. Its HTML holds the English ones, so English needs no work. */
import { tx } from './lib/text';

/** Attributes that name a text, and where it goes. */
const PUT: Record<string, (e: HTMLElement, text: string) => void> = {
  'data-t': (e, t) => { e.textContent = t; },
  'data-l': (e, t) => e.setAttribute('aria-label', t),
  'data-ti': (e, t) => { e.title = t; },
  'data-p': (e, t) => { (e as HTMLInputElement).placeholder = t; },
  'data-c': (e, t) => e.setAttribute('content', t),
};

export function fill(lang: string) {
  if (lang !== 'en') for (const [name, put] of Object.entries(PUT)) for (const e of document.querySelectorAll<HTMLElement>(`[${name}]`)) put(e, (tx as unknown as Record<string, string>)[e.getAttribute(name)!]);
  for (const b of document.querySelectorAll<HTMLElement>('#langs button')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  document.documentElement.classList.add('ready');
}
