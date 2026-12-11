import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { devText } from '../../src/crew/dev/text.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const CODES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const part = (code) => JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', `dev.${code}.json`), 'utf8'));
const holes = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

function usedKeys() {
  const out = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.js')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/'(dev\.say\.\w+)'/g)) out.add(m[1]);
    }
  };
  walk(path.join(ROOT, 'src', 'crew'));
  return [...out];
}

describe('the crew lines of developer mode in 10 languages', () => {
  it('has every key the crew says in every locale, with the same placeholders', () => {
    const keys = usedKeys();
    expect(keys.length).toBeGreaterThan(5);
    const en = part('en');
    for (const code of CODES) {
      const tr = part(code);
      for (const k of keys) {
        expect(tr[k], `${code} ${k}`).toBeTruthy();
        expect(holes(tr[k]), `${code} ${k}`).toEqual(holes(en[k]));
      }
    }
  });

  it('says a failure in the job language', () => {
    expect(devText('pt-BR', 'dev.say.failedNothing', {}, 'x')).toMatch(/^Este trabalho/);
    expect(devText('en', 'dev.say.taskModelFailed', { title: 'Home', reason: 'it timed out' }, 'x')).toBe('I could not finish "Home": the model failed, it timed out. Nothing was made up in its place.');
  });
});
