import { expect, it } from 'vitest';
import { save, saved, saveUpTo, tooMany } from '../src/lib/saved';

const i = (key: string, size: number, used: number) => ({ key, size, used });
it('removes the longest unused pieces first', () => expect(tooMany([i('old', 5, 1), i('new', 5, 9), i('mid', 5, 5)], 10)).toEqual(['old']));
it('removes nothing while there is room', () => expect(tooMany([i('a', 5, 1), i('b', 5, 2)], 10)).toEqual([]));
it('works without storage in the browser', async () => {
  saveUpTo(1e6);
  await save('a', new ArrayBuffer(4));
  expect(await saved('a', 4)).toBeUndefined();
});
