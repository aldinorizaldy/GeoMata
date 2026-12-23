/** Site numbers as rows, for spreadsheets. No I/O. */
export interface Row { section: string; item: string; /** A day, a year, or "from to". */ date?: string; value: string | number; unit?: string; /** 0 to 1. */ share?: number }

const HEAD = ['section', 'item', 'date', 'value', 'unit', 'percent_of_known_area'];

function cell(v: string | number | undefined): string {
  if (v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return '';
  if (typeof v === 'number') return String(+v.toFixed(5));
  // Spreadsheets run text that starts like a formula, and a site name can be any text.
  const s = /^\s*[=+\-@＝＋－＠]|^[\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** Starts with a byte order mark, so Excel reads accents correctly. */
export const csvOf = (lines: (string | number | undefined)[][]) => `\ufeff${lines.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
export const toCsv = (rows: Row[]) =>
  csvOf([HEAD, ...rows.map((r) => [r.section, r.item, r.date, r.value, r.unit, r.share === undefined ? undefined : +(r.share * 100).toFixed(2)])]);

/** A safe file name: "Siak, Riau" becomes "geomata-siak-riau-2026-08-07". */
export const fileName = (...parts: string[]) =>
  ['geomata', ...parts].map((p) => p.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60)).filter(Boolean).join('-');
