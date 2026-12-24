import { expect, it } from 'vitest';
import { promising, type Hint } from '../src/lib/scenes';

const h = (date: string, cloud: number): Hint => ({ scene: { id: date, date, platform: 'S2A', seq: 0, url: '' }, cloud }), days = (l: Hint[]) => l.map((x) => x.scene.date);
it('checks the least cloudy images first', () => expect(days(promising([h('2026-08-01', 80), h('2026-08-06', 5), h('2026-07-25', 30)], '2026-08-01'))).toEqual(['2026-08-06', '2026-07-25', '2026-08-01']));
it('prefers the nearer of two equal images', () => expect(days(promising([h('2026-07-01', 5), h('2026-08-03', 5)], '2026-08-01'))).toEqual(['2026-08-03', '2026-07-01']));
it('leaves out images far from the date', () => expect(promising([h('2026-03-01', 0)], '2026-08-01')).toEqual([]));
