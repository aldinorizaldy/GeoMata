import { describe, expect, it } from 'vitest';
import { affordable } from '../src/lib/blocks';
import { spread } from '../src/lib/raster';

describe('loading ahead', () => {
  const b = (id: string, size: number, away: number) => ({ id, size, away }), ids = (l: { id: string }[]) => l.map((s) => s.id).join('');
  it('takes the nearest blocks first', () => expect(ids(affordable([b('c', 1, 30), b('a', 1, 0), b('b', 1, 10)], 10))).toBe('abc'));
  it('stops at the limit of bytes', () => expect(ids(affordable([b('a', 4, 0), b('b', 4, 10), b('c', 4, 20)], 9))).toBe('ab'));
  it('never takes one band of a place without the others', () => expect(ids(affordable([b('a', 3, 0), b('b', 3, 0), b('c', 3, 9), b('d', 3, 9)], 10))).toBe('ab'));
  it('stops at the limit of blocks', () => expect(affordable(Array.from({ length: 40 }, (_, i) => b('x', 1, i)), 1e9)).toHaveLength(12));
  it('takes nothing without room', () => expect(affordable([b('a', 5, 0)], 4)).toEqual([]));
});

describe('the two addresses of the archive', () => {
  const url = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/a/TCI.tif', other = 'https://s3.us-west-2.amazonaws.com/sentinel-cogs/a/TCI.tif';
  it('shares neighbouring pieces of one file', () => expect(new Set([spread(url, 0), spread(url, 1)])).toEqual(new Set([url, other])));
  it('keeps the same address for the same piece', () => { expect(spread(url, 3)).toBe(spread(url, 3)); expect(spread(url, 2)).toBe(spread(url)); });
  it('leaves other sites alone', () => expect(spread('https://example.org/b.tif', 1)).toBe('https://example.org/b.tif'));
});
