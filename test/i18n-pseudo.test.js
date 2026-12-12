// The test only pseudo-locale (scripts/pseudo-i18n.mjs) used by the smoke stage "pseudo": every message keeps its
// placeholders and still formats, nothing is left in plain English, and texts are longer.
import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { pseudo, pseudoTable, looksPseudo, englishVocabulary, OPEN, CLOSE } from '../scripts/pseudo-i18n.mjs';
import { format, placeholders } from '../i18n/index.js';

const en = JSON.parse(fs.readFileSync(new URL('../i18n/en.json', import.meta.url), 'utf8'));
const pt = JSON.parse(fs.readFileSync(new URL('../i18n/pt-BR.json', import.meta.url), 'utf8'));

describe('pseudo-locale', () => {
  it('accents and lengthens words between markers, keeping parameters and plural syntax', () => {
    const s = pseudo('Save');
    expect(s.startsWith(OPEN) && s.endsWith(CLOSE)).toBe(true);
    expect(s).not.toMatch(/[A-Za-z]/);
    expect(s.length).toBeGreaterThan('Save'.length + 2);
    const p = pseudo('{n, plural, one {# file} other {# files}} in {folder}');
    expect(p).toMatch(/^⟦\{n, plural, one \{# [^a-z{}]+\} other \{# [^a-z{}]+\}\} [^a-z{}]+ \{folder\}⟧$/);
    expect(format('pt-BR', p, { n: 2, folder: 'docs' })).toContain('docs');
    expect(pseudo('see https://hivedesk.app/docs now')).toContain('https://hivedesk.app/docs');
    expect(pseudo('')).toBe('');
  });

  it('turns every English message into one that has the same placeholders and formats', () => {
    const table = pseudoTable(en);
    expect(Object.keys(table)).toEqual(Object.keys(en));
    const bad = [];
    for (const [k, v] of Object.entries(en)) {
      const want = [...placeholders(v)].sort().join();
      if ([...placeholders(table[k])].sort().join() !== want) bad.push(`${k}: placeholders`);
      try { format('pt-BR', table[k], Object.fromEntries([...placeholders(v)].map((x) => [x, 1]))); } catch (err) { bad.push(`${k}: ${err.message}`); }
      if (v.trim() && !looksPseudo(table[k])) bad.push(`${k}: not pseudo`);
    }
    expect(bad).toEqual([]);
  });

  it('knows the English words of the app, less the ones a locale keeps on purpose', () => {
    const vocab = englishVocabulary({ a: 'Open the files', b: 'Hugging Face', c: 'Send {name}' }, { b: 'Hugging Face' }, ['English']);
    expect([...vocab].sort()).toEqual(['files', 'open', 'send']);
    const real = englishVocabulary(en, pt, ['HiveDesk']);
    expect(real.has('settings') || real.has('files')).toBe(true);
    expect(real.has('hivedesk')).toBe(false);
  });
});
