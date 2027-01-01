/** The cut-off date of the EU deforestation rule, which "My plots" compares with unless a visitor chooses another date. No I/O. */
import { daysBetween } from './scenes';

export const CUT_OFF = '2020-12-31';
/** Days searched first on both sides of it. An image further away gets a warning. */
export const CUT_OFF_DAYS = 60;
/** The widest search, so the image before is never later than this many days after it. */
const WIDEST = 180;

export const daysFromCutOff = (date: string) => daysBetween(date, CUT_OFF);
/** True for an image that stands for the cut-off date, but was taken long before or after it. Other years were chosen on purpose. */
export const farFromCutOff = (date: string) => { const d = daysFromCutOff(date); return d > CUT_OFF_DAYS && d <= WIDEST; };
/** The first day that is surely later than any image found for the cut-off. */
export const AFTER_CUT_OFF = new Date(Date.parse(CUT_OFF) + (WIDEST + 1) * 864e5).toISOString().slice(0, 10);
