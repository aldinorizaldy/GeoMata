/**
 * Reads and works out a map formula such as "(B08 - B04) / (B08 + B04)". A formula can arrive in a shared
 * link, so it is never run as code: it is taken apart into the few steps allowed here. No I/O.
 */

/** Bands a formula can use, with a plain name and the size of a pixel in metres. */
export const FORMULA_BANDS = {
  B01: ['coastal blue', 60], B02: ['blue', 10], B03: ['green', 10], B04: ['red', 10],
  B05: ['red edge 1', 20], B06: ['red edge 2', 20], B07: ['red edge 3', 20], B08: ['near-infrared', 10],
  B8A: ['narrow near-infrared', 20], B09: ['water vapour', 60], B11: ['shortwave infrared 1', 20], B12: ['shortwave infrared 2', 20],
} as const satisfies Record<string, readonly [string, number]>;
export type FormulaBand = keyof typeof FORMULA_BANDS;

type Step = number | { band: number } | '+' | '-' | '*' | '/' | 'neg' | 'min' | 'max' | 'abs' | 'sqrt';
export interface Formula { text: string; /** Only these need loading. */ bands: FormulaBand[]; /** Values first, then what to do with them. */ steps: Step[] }

export const LONGEST = 300;
const DEEPEST = 40;

class Wrong extends Error {}
const wrong = (text: string): never => { throw new Wrong(text); };

/** "b8" and "B8" mean B08. */
function bandNamed(word: string): FormulaBand | null {
  const m = /^B0*(\d{1,2}A?)$/i.exec(word);
  if (!m) return null;
  const name = `B${m[1].toUpperCase().padStart(2, '0')}`;
  return name in FORMULA_BANDS ? (name as FormulaBand) : wrong(`${name} is not available. Pick one of the bands below.`);
}

/** The formula, or one plain sentence on what is wrong with it. */
export function readFormula(input: string): Formula | string {
  try { return parse(input); } catch (e) { if (e instanceof Wrong) return e.message; throw e; }
}

function parse(input: string): Formula {
  // Phones and documents like to swap in their own signs.
  const text = input.replace(/[×∙·]/g, '*').replace(/÷/g, '/').replace(/[−–—]/g, '-').replace(/\s+/g, ' ').trim();
  if (!text) wrong('Type a formula, or start with a band.');
  if (text.length > LONGEST) wrong(`This formula is too long. The limit is ${LONGEST} characters.`);
  const words = text.match(/\d+\.?\d*|\.\d+|[a-z_]\w*|\S/gi)!;
  let i = 0, depth = 0;
  const bands: FormulaBand[] = [], steps: Step[] = [];
  const take = (w: string) => words[i] === w && !!++i;
  const close = () => { if (!take(')')) wrong(i < words.length ? `Something is wrong before "${words[i]}". Is a sign or a ")" missing?` : 'A closing ")" is missing.'); };

  const sum = () => {
    if (++depth > DEEPEST) wrong('This formula has too many brackets inside each other.');
    product();
    for (let s = words[i]; s === '+' || s === '-'; s = words[i]) { i++; product(); steps.push(s); }
    depth--;
  };
  const product = () => {
    signed();
    for (let s = words[i]; s === '*' || s === '/'; s = words[i]) { i++; signed(); steps.push(s); }
  };
  const signed = () => {
    let minus = false;
    for (; words[i] === '-' || words[i] === '+'; i++) if (words[i] === '-') minus = !minus;
    value();
    if (minus) steps.push('neg');
  };
  const value = () => {
    const w = words[i++];
    if (w === undefined) return wrong(`Something is missing after "${words[words.length - 1]}".`);
    if (w === '(') { sum(); return close(); }
    if (/^[\d.]/.test(w) && w !== '.') return void steps.push(Number(w));
    const name = w.toLowerCase();
    if (name === 'min' || name === 'max' || name === 'abs' || name === 'sqrt') {
      if (!take('(')) wrong(`Write ${name} with brackets, such as ${name}(${name === 'min' || name === 'max' ? 'B08, B04' : 'B08'}).`);
      sum();
      if (name === 'min' || name === 'max') {
        if (words[i] !== ',') wrong(`${name} needs two values with a comma, such as ${name}(B08, B04).`);
        while (take(',')) { sum(); steps.push(name); }
      } else steps.push(name);
      return close();
    }
    const band = bandNamed(w);
    if (band) { if (!bands.includes(band)) bands.push(band); return void steps.push({ band: bands.indexOf(band) }); }
    if (/^[a-z_]/i.test(w)) wrong(`"${w}" is not known. Use band names such as B08, numbers, and min, max, abs or sqrt.`);
    if ('+-*/),'.includes(w)) wrong(`Something is missing before "${w}".`);
    wrong(`"${w}" cannot be used. Use + - * / and brackets.`);
  };

  sum();
  if (i < words.length) {
    const w = words[i], last = words[i - 1];
    if (w === ')') wrong('There is one ")" too many.');
    if (w === ',') wrong('Write decimals with a point, such as 0.5. Commas are only for min and max.');
    if (/^[\w.(]/.test(w)) wrong(`A sign is missing between "${last}" and "${w}", such as * or +.`);
    wrong(`"${w}" cannot be used. Use + - * / and brackets.`);
  }
  if (!bands.length) wrong('Use at least one band, such as B08.');
  return { text, bands, steps };
}

/** The formula for every pixel. `values` holds the reflectance, 0 to 1, of each of its bands. NaN is no data, also after dividing by zero. */
export function runFormula({ steps }: Formula, values: ArrayLike<number>[]): Float32Array {
  const out = new Float32Array(values[0].length), stack = new Float64Array(steps.length);
  for (let p = 0; p < out.length; p++) {
    let top = -1;
    for (const s of steps) {
      if (typeof s === 'number') stack[++top] = s;
      else if (typeof s === 'object') stack[++top] = values[s.band][p];
      else if (s === 'neg') stack[top] = -stack[top];
      else if (s === 'abs') stack[top] = Math.abs(stack[top]);
      else if (s === 'sqrt') stack[top] = Math.sqrt(stack[top]);
      else {
        const b = stack[top--], a = stack[top];
        stack[top] = s === '+' ? a + b : s === '-' ? a - b : s === '*' ? a * b : s === '/' ? (b === 0 ? NaN : a / b) : s === 'min' ? Math.min(a, b) : Math.max(a, b);
      }
    }
    out[p] = Number.isFinite(stack[0]) ? stack[0] : NaN;
  }
  return out;
}

/** Lowest and highest value for the colours: nearly all pixels fit, and the ends are round numbers. Null without any value. */
export function rangeOf(values: ArrayLike<number>): [number, number] | null {
  const v = Float32Array.from(values).filter(Number.isFinite).sort();
  if (!v.length) return null;
  const lo = v[Math.floor(v.length * 0.02)], hi = v[Math.min(v.length - 1, Math.floor(v.length * 0.98))];
  // A flat map still needs two ends.
  const wide = Math.max(hi - lo, Math.abs(hi) * 1e-3, 1e-6), step = 10 ** (Math.floor(Math.log10(wide)) - 1);
  const tidy = (n: number) => Number((n * step).toPrecision(6));
  const low = tidy(Math.floor(lo / step + 1e-6)), high = tidy(Math.ceil(hi / step - 1e-6));
  return high > low ? [low, high] : [low, tidy(Math.ceil(hi / step) + 1)];
}

/** Pixel sizes behind a formula, coarser than the photo's 10 m, in words. */
export function detailOf(bands: FormulaBand[]): string {
  const of = (m: number) => bands.filter((b) => FORMULA_BANDS[b][1] === m);
  return [20, 60].filter((m) => of(m).length).map((m) => `${of(m).join(', ')}: ${m} m detail.`).join(' ');
}

/** What a map of a formula is called, also in short for file names. */
export function titleOf(f: Formula): { name: string; short: string; what: string; plants: boolean } {
  const bare = (t: string) => t.replace(/\s/g, '').toUpperCase(), r = READY.find((x) => bare(x.formula) === bare(f.text));
  return r ? { name: r.name, short: /\((\w+)\)/.exec(r.name)![1], what: r.what, plants: !!r.plants } : { name: 'Your formula', short: 'Custom', what: '', plants: false };
}

/** Formulas that are ready to use. */
export const READY: { name: string; what: string; formula: string; /** About plants, so water is left out when the colours are fitted. */ plants?: true }[] = [
  { name: 'Oil palm and crop chlorophyll (NDRE)', what: 'Higher means greener, better-fed leaves, also in dense palm where NDVI stops rising.', formula: '(B8A - B05) / (B8A + B05)', plants: true },
  { name: 'Plant moisture (NDMI)', what: 'Higher means more water in the leaves. Low can mean dry plants or bare soil. Ignore water and snow.', formula: '(B8A - B11) / (B8A + B11)', plants: true },
  { name: 'Burned land (NBR)', what: 'Low values can be burned land, but also bare soil. Ignore water and snow.', formula: '(B8A - B12) / (B8A + B12)' },
  { name: 'Dense vegetation (EVI)', what: 'Shows differences in thick forest and mature crops, where NDVI looks the same.', formula: '2.5 * (B08 - B04) / (B08 + 6 * B04 - 7.5 * B02 + 1)', plants: true },
  { name: 'Sparse vegetation (SAVI)', what: 'For young or thin plants, with less influence of the soil between them.', formula: '1.5 * (B08 - B04) / (B08 + B04 + 0.5)', plants: true },
];
