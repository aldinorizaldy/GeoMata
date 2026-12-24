import { describe, expect, it } from 'vitest';
import { EXAMPLE_PLOTS } from '../src/exampleplots';
import { cellArea, cellsIn, crossingIn, cutOff, hectaresOf, holds, maskOn, mistakeIn, pick, pointIn, type Pt, type Shape } from '../src/lib/shape';
import { corners, makeGrid, tileAt } from '../src/lib/grid';
import { trendGrid } from '../src/lib/trend';

const box = (x: number, y: number, w: number, h = w): Pt[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
/** Geodesic areas from GDAL (OGR GeodesicArea, WGS 84). */
const GDAL = [188.74368, 244.66001, 260.77334, 128.19867, 120.26271, 5.02164, 252.01111, 192.39932];

describe('plot boundaries', () => {
  it('agree with GDAL on hectares, also with a hole and with two parts', () => {
    EXAMPLE_PLOTS.forEach((p, i) => expect(Math.abs(hectaresOf(p.shape) / GDAL[i] - 1), p.name).toBeLessThan(0.0002));
  });
  it('measure the same whichever way a ring runs', () => expect(hectaresOf([[[...box(102, 1, 0.01)].reverse()]])).toBeCloseTo(hectaresOf([[box(102, 1, 0.01)]]), 8));
  it('give a cell its true size: smaller further north', () => {
    expect(cellArea(0.00025, 0, 0.00025) / 769.3).toBeCloseTo(1, 3);
    expect(cellArea(0.00025, 60, 60.00025) / cellArea(0.00025, 0, 0.00025)).toBeCloseTo(0.505, 2);
  });

  it('find a boundary that crosses itself', () => {
    const [x, y] = crossingIn([[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]])!;
    expect([x, y]).toEqual([0.5, 0.5]);
    // The same figure of eight with a corner exactly at the crossing.
    expect(crossingIn([[[0, 0], [0.5, 0.5], [1, 1], [1, 0], [0.5, 0.5], [0, 1], [0, 0]]])).toEqual([0.5, 0.5]);
    // A hole that sticks out of the plot.
    expect(crossingIn([box(0, 0, 1), box(0.5, 0.5, 1)])).not.toBeNull();
  });
  it('accept edges that only touch, and a hole joined to the edge by a cut', () => {
    expect(crossingIn([box(0, 0, 1), box(1, 0, 1)])).toBeNull();
    expect(crossingIn([[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0], [1, 1], [1, 2], [2, 2], [2, 1], [1, 1], [0, 0]]])).toBeNull();
  });
  it('say what is wrong, and never repair', () => {
    expect(mistakeIn([[box(102, 1, 0.01)]])).toBe('');
    expect(mistakeIn([[[[102, 1], [102.01, 1], [102, 1]]]])).toContain('fewer than three');
    expect(mistakeIn([[[[102, 1], [102.01, 1.01], [102.01, 1], [102, 1.01], [102, 1]]]])).toContain('crosses itself near 1.00500° N, 102.00500° E');
    expect(mistakeIn([[box(102, 1, 0.1, 0.01)]])).toContain('limit is 9 km');
    expect(mistakeIn([[box(102, 1, 0.01)], [box(102.002, 1.002, 0.002)]])).toContain('on top of each other');
    expect(mistakeIn([[box(102, 1, 0.01), box(102.02, 1, 0.002)]])).toContain('hole');
    expect(mistakeIn([[box(20, 85, 0.01)]])).toContain('poles');
  });
  it('find a point inside a ring with a hole in its middle', () => {
    const ring = [box(0, 0, 3), box(1, 1, 1)];
    expect(holds(ring, pointIn(ring))).toBe(true);
    expect(holds(ring, [1.5, 1.5])).toBe(false);
  });
});

describe('pixels of a plot', () => {
  const same = (p: Pt) => p;
  it('count when their centre is inside', () => {
    expect(cellsIn([[box(0.4, 0.4, 2.2)]], same, 5, 5).count).toBe(9);
    expect(cellsIn([[box(0.6, 0.6, 1.8)]], same, 5, 5).count).toBe(1);
  });
  it('are never counted twice by neighbours that share an edge', () => {
    const a: Shape = [[[[0, 0], [7.3, 0], [2.1, 9], [0, 9], [0, 0]]]], b: Shape = [[[[7.3, 0], [10, 0], [10, 9], [2.1, 9], [7.3, 0]]]];
    expect(cellsIn(a, same, 10, 9).count + cellsIn(b, same, 10, 9).count).toBe(90);
  });
  it('leave holes out, and stay inside the grid', () => {
    expect(cellsIn([[box(0, 0, 5), box(1, 1, 2)]], same, 5, 5).count).toBe(21);
    expect(cellsIn([[box(-3, -3, 20)]], same, 5, 5).count).toBe(25);
  });
  it('give the values of the right pixels', () => {
    const values = Array.from({ length: 20 }, (_, i) => i);
    expect([...pick(values, 5, cellsIn([[box(1, 1, 2)]], same, 5, 4))]).toEqual([6, 7, 11, 12]);
  });
});

describe('pixels inside a boundary', () => {
  const g = makeGrid({ lon: 102.05, lat: 0.79, size: 2000 }, tileAt(102.05, 0.79), 10), ring = corners(g), half: Shape = [[[ring[0], [(ring[0][0] + ring[1][0]) / 2, (ring[0][1] + ring[1][1]) / 2], [(ring[2][0] + ring[3][0]) / 2, (ring[2][1] + ring[3][1]) / 2], ring[3], ring[0]]]];
  it('counts them all without a boundary, and half of them in half of the square', () => {
    expect(maskOn(null, g)).toBeNull();
    const on = maskOn(half, g)!;
    expect(on.length).toBe(40_000);
    expect(Math.abs(on.reduce((n, v) => n + v, 0) - 20_000)).toBeLessThan(250);
    expect([on[0], on[199]]).toEqual([1, 0]);
  });
  it('gives the same hectares as the boundary itself', () => expect(Math.abs((maskOn(half, g)!.reduce((n, v) => n + v, 0) * 100) / 10_000 - hectaresOf(half)) / hectaresOf(half)).toBeLessThan(0.02));
  it('empties what lies outside', () => { expect([...cutOff(Float32Array.of(1, 2, 3), Uint8Array.of(0, 1, 0), -9999)]).toEqual([-9999, 2, -9999]); expect([...cutOff([1, 2], null, 0)]).toEqual([1, 2]); });
  it('measures small plots with finer pixels', () => {
    expect(trendGrid(g).grid.res).toBe(80);
    expect(trendGrid(g).on).toBeNull();
    expect(trendGrid(g, half).grid.res).toBe(80);
    expect(trendGrid(g, [[box(102.049, 0.789, 0.001)]]).grid.res).toBe(10);
    expect(trendGrid(g, [[box(102.048, 0.788, 0.004)]]).grid.res).toBe(40);
  });
});
