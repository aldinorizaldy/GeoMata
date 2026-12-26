/** Which radar image to show. No I/O. */

/** The path to show on a day: the one asked for, if it flew there, or else always the same one. */
export const trackOf = (passes: { track: number }[], wish = 0): number =>
  passes.some((p) => p.track === wish) ? wish : passes.reduce((n, p) => (n ? Math.min(n, p.track) : p.track), 0);

/** The image nearest to a date. One from the same path as the other date wins, because another side looks different. One that also shows the ground around wins over one that ends here. */
export function nearestPass<T extends { day: string; track: number; wide?: boolean }>(passes: T[], date: string, track = 0, not = ''): T | undefined {
  const all = passes.filter((p) => p.day !== not), same = all.filter((p) => p.track === track), away = (p: T) => Math.abs(Date.parse(p.day) - Date.parse(date));
  return [...(same.length ? same : all)].sort((a, b) => Number(b.wide ?? false) - Number(a.wide ?? false) || away(a) - away(b) || a.track - b.track)[0];
}
