// The judgement parts of the UI quality stages (test/smoke/stages/stream.mjs, lib/ui.mjs, i18nall.mjs) that run
// without a browser: the cutting of the streamed text, what the chat renderer makes of it, and the page script.
import { describe, it, expect } from 'vitest';
import { TEXT, badChunks } from './stages/stream.mjs';
import { MEASURE } from './lib/ui.mjs';
import { renderMarkdown } from '../../ui/chat/markdown.js';

describe('streamed text pieces', () => {
  const chunks = badChunks(TEXT);
  it('join back to the exact text', () => {
    expect(chunks.join('')).toBe(TEXT);
    expect(chunks.length).toBeGreaterThan(40);
  });
  it('cut inside surrogate pairs, before joiners and combining accents, and inside $$', () => {
    const ends = chunks.slice(0, -1).map((c) => c.charCodeAt(c.length - 1));
    expect(ends.some((c) => c >= 0xd800 && c <= 0xdbff)).toBe(true);
    expect(chunks.some((c) => c.startsWith('\u200D'))).toBe(true);
    expect(chunks.some((c) => c.startsWith('\u0301'))).toBe(true);
    expect(chunks.some((c, i) => c.endsWith('$') && chunks[i + 1]?.startsWith('$'))).toBe(true);
  });
  it('render to what the stage expects in the final DOM', () => {
    const html = renderMarkdown(TEXT, {});
    expect(html).toContain('<div class="cx-math"><math');
    expect(html.replace(/<annotation[\s\S]*?<\/annotation>/g, '')).not.toMatch(/\$\$|\\int/);
    expect((html.match(/<th>/g) || []).length).toBe(12);
    expect(html).toMatch(/<ul><li>item um<ul><li>subitem a/);
    expect(html).toMatch(/<ol><li>passo um<ol><li>detalhe um/);
    expect(html).toContain('Primeira linha<br>segunda linha');
    expect(html).toContain('\u{1F469}\u200D\u{1F4BB}');
  });
});

describe('the page measure script', () => {
  it('is one valid script', () => {
    expect(() => new Function(MEASURE)).not.toThrow();
  });
});

describe('plural expectations of the i18nall stage', () => {
  it('match the app formatter for every count message in every language', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const I = await import('../../i18n/index.js');
    const { onlyCount, expectPlural } = await import('./stages/i18nall.mjs');
    const dir = path.join(import.meta.dirname, '..', '..', 'i18n');
    const en = JSON.parse(fs.readFileSync(path.join(dir, 'en.json'), 'utf8'));
    const keys = Object.keys(en).filter((k) => onlyCount(en[k]));
    expect(keys.length).toBeGreaterThan(20);
    let checked = 0;
    for (const { code } of I.LOCALES) {
      const loc = JSON.parse(fs.readFileSync(path.join(dir, `${code}.json`), 'utf8'));
      for (const k of keys) {
        if (expectPlural(loc[k] || '', code, 1) === null) continue;
        for (const n of [0, 1, 2, 5, 21, 1000]) { checked++; expect(I.format(code, loc[k], { count: n }), `${code} ${k} ${n}`).toBe(expectPlural(loc[k], code, n)); }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
