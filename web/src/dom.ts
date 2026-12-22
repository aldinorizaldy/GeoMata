export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]
) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

export const note = (text: string) => el('p', { className: 'note', textContent: text });
