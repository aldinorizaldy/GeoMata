import { describe, expect, it } from 'vitest';
import { mapsOf, namesOf, PARTS, partsOf, type Part } from '../src/lib/parts';

describe('what goes into a report', () => {
  const all = new Set(PARTS.map((p) => p.id));
  it('holds only what was ticked, in the order of the report', () => {
    expect(partsOf(new Set<Part>(['loss', 'photo']), 1, false)).toEqual(['photo', 'loss']);
    expect(partsOf(new Set(), 2, true)).toEqual([]);
  });
  it('leaves out what is not possible', () => {
    expect(partsOf(all, 1, false)).not.toContain('change');
    expect(partsOf(all, 1, false)).not.toContain('custom');
    expect(partsOf(all, 2, true)).toHaveLength(PARTS.length);
  });
  it('knows the maps, and never adds a fire view by itself', () => {
    expect(mapsOf(['photo', 'ground'])).toEqual(['photo', 'elevation', 'slope']);
    expect(mapsOf([...all])).not.toContain('fire');
    expect(namesOf(['loss', 'photo'])).toBe('Photo, Tree loss');
  });
});
