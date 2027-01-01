import { describe, expect, it } from 'vitest';
import type { Grid } from '../src/lib/grid';
import { inPart } from '../src/lib/scenes';

describe('the part of a square that has to be clear', () => {
  const grid: Grid = { zone: 48, south: false, x0: 1000, y1: 2000, res: 100, w: 10, h: 10 };
  const count = (part?: Grid['part']) => Array.from({ length: 100 }, (_, i) => inPart({ ...grid, part }, i)).filter(Boolean).length;
  it('is everything when no part is named', () => expect(count()).toBe(100));
  it('holds each pixel that the plot touches', () => {
    expect(count([1200, 1700, 1400, 1900])).toBe(4);
    expect(count([1210, 1710, 1390, 1890])).toBe(4);
    // A plot smaller than one pixel still has one.
    expect(count([1210, 1810, 1220, 1820])).toBe(1);
  });
  it('is in the right place, with north at the top', () => {
    const part: Grid['part'] = [1210, 1810, 1220, 1820];
    expect(inPart({ ...grid, part }, 12)).toBe(true);
    expect(inPart({ ...grid, part }, 82)).toBe(false);
  });
});
