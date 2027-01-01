import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../src/lang/en';
import id from '../src/lang/id';

const both = { en, id } as unknown as Record<string, Record<string, unknown>>, keys = Object.keys(en);
const call = (v: unknown, args: unknown[]) => (typeof v === 'function' ? String(v(...args)) : String(v));

describe('the two languages', () => {
  it('have the same keys, of the same kind, and none is empty', () => {
    expect(Object.keys(id).sort()).toEqual([...keys].sort());
    for (const k of keys) { expect(typeof both.id[k], k).toBe(typeof both.en[k]); for (const l of ['en', 'id']) if (typeof both[l][k] === 'string') expect((both[l][k] as string).trim(), k).not.toBe(''); }
  });
  it('have no text that nobody uses', () => {
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? (f.name === 'lang' ? [] : files(`${d}/${f.name}`)) : [`${d}/${f.name}`]));
    const code = [...files('src'), 'index.html', 'about.html'].filter((f) => /\.(ts|html)$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(keys.filter((k) => !new RegExp(`\\b${k}\\b`).test(code))).toEqual([]);
  });
  it('hold no leftover of the other one', () => {
    const same = keys.filter((k) => typeof both.en[k] === 'string' && both.en[k] === both.id[k]);
    for (const k of same) expect(both.en[k], k).not.toMatch(/\b(the|and|of|is|are|with|from|dan|yang|dari|untuk)\b/i);
    for (const k of keys) expect(call(both.id[k], ['1', '2', '3', '4', '5']), k).not.toMatch(/\b(the|and|with|from|not|was|were|this|that)\b(?! Maryland)/);
  });
  it('agree with the English words in the pages', () => {
    for (const page of ['index.html', 'about.html']) {
      const html = readFileSync(page, 'utf8');
      const texts = [...html.matchAll(/data-t="(\w+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]), names = [...html.matchAll(/aria-label="([^"]*)"[^>]*? data-l="(\w+)"/g)].map((m) => [m[2], m[1]]);
      expect(texts.length + names.length).toBeGreaterThan(3);
      for (const [k, t] of [...texts, ...names]) expect(both.en[k], k).toBe(t);
      // Nothing with words is left without a name.
      const bare = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<(title|[a-z0-9]+)([^>]*data-t=[^>]*)>[^<]*/g, '<$1>').replace(/<[^>]*>/g, ' ').replace(/GeoMata|GitHub|\b(ID|EN)\b/g, '');
      expect(bare.match(/[A-Za-z]{3,}/g)).toBeNull();
    }
  });
  it('never judge a plot', () => {
    for (const l of ['en', 'id']) for (const k of keys.filter((x) => /^a[A-Z]/.test(x))) expect(call(both[l][k], ['1', '2', '3', '4'])).not.toMatch(/complian|legal|deforestation-free|\bsafe\b|patuh|bebas deforestasi|\baman\b/i);
  });
});
