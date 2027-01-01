import { locale, num, tx } from './lib/text';

const day = (d: string, month: 'long' | 'short') => new Date(d).toLocaleDateString(locale, { day: 'numeric', month, year: 'numeric', timeZone: 'UTC' });
export const longDate = (d: string) => day(d, 'long');
export const shortDate = (d: string) => day(d, 'short');
/** "August 2026", from "2026-08". */
export const monthName = (m: string) => new Date(`${m}-01`).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Never rounds a part up to all, or something down to nothing. */
export const percent = (v: number) =>
  !Number.isFinite(v) ? tx.noData : v > 0 && v < 0.01 ? tx.underOne : `${v > 0.99 && v < 1 ? 99 : Math.round(v * 100)}%`;

/** Two decimals under 1 ha, where one pixel of 0.01 ha counts. */
export const hectares = (v: number) => `${v > 0 && v < 0.995 ? num(Math.max(0.01, v), 2, 2) : v > 0 && v < 10 ? num(v, 1, 1) : num(v, 0, 0)} ha`;
/** An index such as NDVI. Zero never gets a minus. */
export const index = (v: number) => num(Math.round(v * 100) / 100 + 0, 2, 2);
/** Three digits that count, as in 0.125 or 1,250. */
export const three = (v: number) => num(Math.abs(v) >= 1000 ? Math.round(v) : +v.toPrecision(3), 0, 12);
