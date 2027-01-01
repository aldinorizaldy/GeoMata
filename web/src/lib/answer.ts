/** One plain sentence about a plot, made by fixed rules from the results. It never says whether a rule or law was kept. No I/O. */
import { hectares, longDate, percent } from '../format';
import { farFromCutOff, daysFromCutOff, CUT_OFF } from './cutoff';
import { differentSeasons } from './change';
import { classOf } from './landcover';
import { ENOUGH_SEEN, LOOK_HECTARES, LOOK_SHARE, SMALL_PLOT, verdictOf, type Result } from './plots';
import { listed, tx } from './text';
import { recentLoss } from './treeloss';

/** Two dates: was land cleared in between? */
export function answerOf(r: Result, size: number): string {
  const { kind, why } = verdictOf(r, size), from = longDate(r.before.date), to = longDate(r.now.date), lost = r.loss ? recentLoss(r.loss) : 0, much = lost >= LOOK_HECTARES && lost / size >= LOOK_SHARE;
  if (why === 'wPixels') return tx.aTiny;
  if (kind === 'unclear') return much ? tx.aUnclearLoss(from, to, hectares(lost)) : tx.aUnclear(from, to);
  if (why === 'wBoth') return tx.aBoth(from, to, hectares(r.less.ha), percent(r.less.share));
  if (why === 'wGreen') return tx.aGreen(from, to, hectares(r.less.ha), percent(r.less.share));
  if (why === 'wTrees') return tx.aTrees(from, to, hectares(lost));
  // A loss that is large for the plot, but too few pixels to be sure of. It is not the same as no sign at all.
  if (r.less.share >= LOOK_SHARE) return tx.aLittle(from, to, hectares(r.less.ha), percent(r.less.share));
  if (lost / size >= LOOK_SHARE) return tx.aLittleLoss(from, to, hectares(lost));
  return r.loss ? tx.aSame(from, to) : tx.aSameNoLoss(from, to);
}

/** One date. Shares are of the land in sight, from 0 to 1. */
export interface Single { date: string; seen: number; hazy: boolean; sure: boolean; pixels: number; green: number; cover: { id: number; year: number } | null }
export function answerNow(s: Single): string {
  const day = longDate(s.date);
  if (!s.pixels) return tx.aTiny;
  if (s.seen < ENOUGH_SEEN || s.hazy || !s.sure) return tx.aNowUnclear(day);
  const c = s.cover && classOf(s.cover.id)?.name.toLowerCase();
  return c ? tx.aNowCover(day, percent(s.green), c, s.cover!.year) : tx.aNow(day, percent(s.green));
}

/** What to be careful about with a result of two dates. */
export const cautionsOf = (r: Result, size: number, approximate: boolean): string[] => [
  approximate && tx.approximate,
  size < SMALL_PLOT && tx.smallPlot,
  (r.now.hazy || r.before.hazy) && tx.isHazy(listed([r.before, r.now].filter((s) => s.hazy).map((s) => longDate(s.date)))),
  cutOffWarning(r.before.date),
  differentSeasons(r.before.date, r.now.date) && tx.seasonsPlots,
].filter((t): t is string => !!t);

export const cutOffWarning = (date: string) => farFromCutOff(date) && tx.farCutOff(longDate(date), daysFromCutOff(date), longDate(CUT_OFF));
