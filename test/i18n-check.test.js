// scripts/check-i18n.mjs: the repository passes it, and on a small made up project it finds each kind
// of problem it promises to find (a key the code uses that no table has, English left in a locale,
// different placeholders, an empty value, a part without its translations, text set straight in code).
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { CODES } from '../i18n/index.js';
import { checkI18n, untranslated, usedKeys, hardcoded } from '../scripts/check-i18n.mjs';
import { tmpDir } from './helpers.js';

function project(files) {
  const root = tmpDir();
  for (const [rel, body] of Object.entries(files)) {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body));
  }
  return root;
}

const EN = { 'chat.send': 'Send', 'chat.hello': 'Hello {name}, how are you today?', 'chat.count': '{n, plural, one {# file} other {# files}}' };
const translated = (code) => ({ 'chat.send': `Send ${code}`, 'chat.hello': `Hi {name} ${code} today ok`, 'chat.count': `{n, plural, one {# f ${code}} other {# fs ${code}}}` });
const tables = (over = {}) => Object.fromEntries(CODES.map((c) => [`i18n/${c}.json`, c === 'en' ? EN : { ...translated(c), ...(over[c] || {}) }]));

describe('check-i18n on the repository', () => {
  it('finds nothing: every key the code uses exists, every locale is complete and translated', () => {
    const { problems } = checkI18n();
    expect(problems.map((p) => `${p.at}: [${p.kind}] ${p.msg}`)).toEqual([]);
  }, 60000);
});

describe('check-i18n finds each problem', () => {
  it('a clean project passes', () => {
    const root = project({ ...tables(), 'ui/a.js': "h('b', { tx: 'chat.send' }); t('chat.hello', { name: 'x' });" });
    expect(checkI18n(root).problems).toEqual([]);
  });

  it('a key the code uses that English does not have (the raw key would show)', () => {
    const root = project({ ...tables(), 'ui/a.js': "h('b', { tx: ok ? 'chat.send' : 'chat.missing' });\nconst x = t('chat.gone');\nh('i', { ta: `chat.tab.${k}` });" });
    const raw = checkI18n(root).problems.filter((p) => p.kind === 'raw key').map((p) => p.msg.split(':')[0]);
    expect(raw).toEqual(['chat.missing', 'chat.gone', 'chat.tab.*']);
  });

  it('English left in a locale, a changed placeholder, an empty value and a missing key', () => {
    const root = project({ ...tables({ de: { 'chat.hello': EN['chat.hello'] }, fr: { 'chat.hello': 'Salut {nom}, comment vas-tu ?' }, ja: { 'chat.send': ' ' }, ko: { 'chat.count': undefined } }), 'ui/a.js': '' });
    const got = checkI18n(root).problems.map((p) => `${p.at} ${p.kind} ${p.msg.split(':')[0]}`);
    expect(got).toContain('i18n/de.json english chat.hello');
    expect(got).toContain('i18n/fr.json placeholders chat.hello');
    expect(got).toContain('i18n/ja.json empty chat.send');
    expect(got).toContain('i18n/ko.json missing chat.count');
  });

  it('a part without all its translation files, and a part not merged yet', () => {
    const parts = { 'i18n/parts/new.en.json': { 'chat.new': 'Brand new words here' }, 'i18n/parts/new.pt-BR.json': { 'chat.new': 'Palavras novas aqui' } };
    let p = checkI18n(project({ ...tables(), ...parts, 'ui/a.js': "t('chat.new')" })).problems;
    expect(p.find((x) => x.kind === 'parts').msg).toMatch(/no translation file for es, fr/);
    expect(p.some((x) => x.kind === 'raw key')).toBe(true);
    const all = Object.fromEntries(CODES.map((c) => [`i18n/parts/new.${c}.json`, { 'chat.new': c === 'en' ? 'Brand new words here' : `Neu ${c} words` }]));
    p = checkI18n(project({ ...tables(), ...all, 'ui/a.js': "t('chat.new')" })).problems;
    expect(p.filter((x) => x.kind === 'stale')).toHaveLength(10);
    expect(p.some((x) => x.kind === 'raw key')).toBe(false);
  });

  it('text set straight in UI code, unless the line says i18n-ok', () => {
    const root = project({ ...tables(), 'ui/a.js': [
      "h('p', { text: 'Nothing remembered yet' });",
      "input.placeholder = 'Type your message';",
      "register('x', { title: 'Memory' });",
      "btn('Save', save);",
      "h('p', { text: t('chat.send') });",
      "h('p', { class: 'a b', text: name });",
      "doc.title = 'hivedesk mini'; // i18n-ok"
    ].join('\n') });
    const hc = checkI18n(root).problems.filter((p) => p.kind === 'hardcoded').map((p) => p.at);
    expect(hc).toEqual(['ui/a.js:1', 'ui/a.js:2', 'ui/a.js:3', 'ui/a.js:4']);
  });

  it('the phone page tables and the keys its code uses', () => {
    const remote = Object.fromEntries(CODES.map((c) => [`docs/remote/i18n/${c}.json`, c === 'en' ? { 'pair.go': 'Pair this phone now' } : { 'pair.go': c === 'it' ? 'Pair this phone now' : `Go ${c} now ok` }]));
    const root = project({ ...tables(), ...remote, 'ui/a.js': '', 'docs/remote/js/app.js': "t('pair.go'); t('pair.lost');" });
    const got = checkI18n(root).problems.map((p) => `${p.at} ${p.kind} ${p.msg.split(':')[0]}`);
    expect(got).toEqual(['docs/remote/i18n/it.json english pair.go', 'docs/remote/js/app.js:1 raw key pair.lost']);
  });

  it('names, URLs and key names may stay the same as English', () => {
    expect(untranslated('a', 'https://example.com/a b c', 'https://example.com/a b c')).toBe(false);
    expect(untranslated('a', 'Ctrl+Alt+Del', 'Ctrl+Alt+Del')).toBe(false);
    expect(untranslated('a', '{count, plural, one {# token} other {# tokens}}', '{count, plural, one {# token} other {# tokens}}')).toBe(false);
    expect(untranslated('a', 'Open the settings now', 'Open the settings now')).toBe(true);
  });

  it('reads keys from every call shape the UI uses', () => {
    const root = project({ 'ui/a.js': "tr('a.b'); tw('a.c'); vt('a.d', {}); T('a.e'); tx(el, 'a.f'); h('x', { tp: 'a.g', tip: 'a.h' });\nconst q = '<b data-tx=\"a.i\">';" });
    expect(usedKeys([path.join(root, 'ui/a.js')], root).map((u) => u.key)).toEqual(['a.b', 'a.c', 'a.d', 'a.e', 'a.f', 'a.g', 'a.h', 'a.i']);
    expect(hardcoded([path.join(root, 'ui/a.js')], root)).toEqual([]);
  });
});
