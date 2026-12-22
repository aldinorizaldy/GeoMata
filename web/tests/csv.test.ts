import { describe, expect, it } from 'vitest';
import { fileName, toCsv } from '../src/lib/csv';

describe('csv', () => {
  it('writes numbers in full and shares in percent', () =>
    expect(toCsv([{ section: 'Change', item: 'Less green', date: '2019-02-27 to 2026-04-21', value: 942.36, unit: 'ha', share: 0.38843 }]))
      .toBe('\ufeffsection,item,date,value,unit,percent_of_known_area\r\nChange,Less green,2019-02-27 to 2026-04-21,942.36,ha,38.84\r\n'));
  it('quotes commas and quotes, and leaves unknown numbers empty', () => {
    const [, a, b] = toCsv([{ section: 'Site', item: 'Name', value: 'Blok "A", Siak' }, { section: 'x', item: 'y', value: NaN, share: NaN }]).split('\r\n');
    expect(a).toBe('Site,Name,,"Blok ""A"", Siak",,');
    expect(b).toBe('x,y,,,,');
  });
  it('keeps negative numbers but defuses formulas', () => {
    const [, a, b] = toCsv([{ section: 's', item: 'i', value: -0.982 }, { section: 's', item: 'i', value: '=HYPERLINK("x")' }]).split('\r\n');
    expect(a).toBe('s,i,,-0.982,,');
    expect(b).toBe('s,i,,"\'=HYPERLINK(""x"")",,');
  });
  it('makes safe file names', () => {
    expect(fileName('Siak, Riau', '2026-08-07')).toBe('geomata-siak-riau-2026-08-07');
    expect(fileName('../São Paulo/', '')).toBe('geomata-sao-paulo');
  });
});
