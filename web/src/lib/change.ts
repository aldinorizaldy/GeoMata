/** Comparing two dates. No I/O. */
import { isHiddenOrSnow } from './scenes';

/** One date over the site: NDVI, SCL classes, and open water (1 where water). */
export interface Side { ndvi: ArrayLike<number>; classes: ArrayLike<number>; water: ArrayLike<number> }

/** NDVI has to move this much to count as change. Smaller shifts are often light, haze or season. */
export const CLEAR_CHANGE = 0.2;

/**
 * Later NDVI minus earlier NDVI. NaN where either date is hidden or under snow, and where both are
 * open water, since NDVI over water is noise. Land that became water still counts.
 */
export function ndviChange(before: Side, after: Side): Float32Array {
  return Float32Array.from(after.ndvi, (v, i) =>
    isHiddenOrSnow(before.classes[i]) || isHiddenOrSnow(after.classes[i]) || (before.water[i] === 1 && after.water[i] === 1) ? NaN : v - before.ndvi[i]);
}

/** Days between two dates on the calendar, whatever the years: 0 to 183. */
export function seasonGap(a: string, b: string): number {
  const days = (Math.abs(Date.parse(a) - Date.parse(b)) / 864e5) % 365.25;
  return Math.round(Math.min(days, 365.25 - days));
}

export const differentSeasons = (a: string, b: string) => seasonGap(a, b) > 60;

/** The same day some years earlier. */
export function yearsBefore(day: string, years: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y - years, m - 1, d)).toISOString().slice(0, 10);
}
