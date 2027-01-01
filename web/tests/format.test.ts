import { afterAll, expect, it } from 'vitest';
import { hectares, index, longDate, percent, shortDate, three } from '../src/format';
import en from '../src/lang/en';
import id from '../src/lang/id';
import { coords, speak } from '../src/lib/text';
import { parseLatLon } from '../src/lib/grid';

afterAll(() => speak(en, 'en'));
it('writes numbers and dates as the language does', () => {
  expect([hectares(1228.5), hectares(1.96), hectares(0.02), index(0.5), index(-0.001), three(1250), longDate('2026-08-07'), percent(0.005)]).toEqual(['1,229 ha', '2.0 ha', '0.02 ha', '0.50', '0.00', '1,250', '7 August 2026', 'under 1%']);
  speak(id, 'id');
  expect([hectares(1228.5), hectares(1.96), index(0.5), three(1250), longDate('2026-08-07'), shortDate('2026-10-01'), percent(0.005)]).toEqual(['1.229 ha', '2,0 ha', '0,50', '1.250', '7 Agustus 2026', '1 Okt 2026', 'di bawah 1%']);
});
it('writes places that can be searched again, in both languages', () => {
  for (const [t, l] of [[en, 'en'], [id, 'id']] as const) for (const [lat, lon] of [[-2.28, 114.02], [0.7604, 102.0408], [10.5, -60.25]]) { speak(t as typeof en, l); expect(parseLatLon(coords(lat, lon)), coords(lat, lon)).toMatchObject({ lat, lon }); }
});
