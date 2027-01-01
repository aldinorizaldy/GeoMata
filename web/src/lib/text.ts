/** The texts of the chosen language. It is filled once, before the page starts, and no language is loaded that is not used. */
import type en from '../lang/en';

export type Text = typeof en;
/** Texts without blanks to fill in. Workers send these names, as they hold no language themselves. */
export type Key = { [K in keyof Text]: Text[K] extends string ? K : never }[keyof Text];
export type Lang = 'en' | 'id';

/** Empty inside workers. */
export const tx = {} as Text;
export let lang: Lang = 'en';
/** For dates and numbers: 1,228.5 or 1.228,5. */
export let locale = 'en-GB';

export function speak(text: Text, l: Lang) {
  Object.assign(tx, text);
  lang = l; locale = l === 'id' ? 'id-ID' : 'en-GB';
}

/** A number with the signs of the language, rounded to at most `most` decimals. */
export const num = (v: number, least = 0, most = Math.max(least, 3)) => (v + 0).toLocaleString(locale, { minimumFractionDigits: least, maximumFractionDigits: most });
/** "a and b" */
export const listed = (a: string[]) => a.join(tx.and);
/** A place in degrees. The point stays in every language, so that it can be pasted in the search. */
export const coords = (lat: number, lon: number, digits = 5) => `${Math.abs(lat).toFixed(digits)}° ${lat < 0 ? tx.south : tx.north}, ${Math.abs(lon).toFixed(digits)}° ${lon < 0 ? tx.west : tx.east}`;
