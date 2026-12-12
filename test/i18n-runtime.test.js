// @vitest-environment happy-dom
// The language the app picks at run time and where it reads the strings from, with the real modules:
//   ui/js/i18n.js as the Android app carries it (android/www assembled from the repository, files served
//   from that folder like the WebView serves the APK): pt-BR -> pt-BR, pt and pt-PT -> pt-BR, an unknown
//   language -> English, a saved choice wins, and a switch rewrites the page without a reload.
//   The assembled www has every locale with every key at the path i18n.js asks for.
//   The phone page reads its own tables with a relative URL, so it works from any folder.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { assemble } from '../android/scripts/assemble.mjs';
import { CODES } from '../i18n/index.js';
import { loadTables } from '../scripts/check-i18n.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let www;
let i18n;
const asked = [];

function setLanguages(list) {
  Object.defineProperty(navigator, 'languages', { value: list, configurable: true });
  Object.defineProperty(navigator, 'language', { value: list[0] || '', configurable: true });
}

beforeAll(async () => {
  const cache = path.join(ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  www = fs.mkdtempSync(path.join(cache, 'hd-i18n-'));
  assemble({ www, vendor: false, log: () => {} });
  // The WebView serves www at the site root ('/i18n/index.js'); from disk the root import becomes relative.
  const mod = path.join(www, 'js', 'i18n.js');
  fs.writeFileSync(mod, fs.readFileSync(mod, 'utf8').replace("from '/i18n/index.js'", "from '../i18n/index.js'"));
  globalThis.fetch = async (url) => {
    const p = decodeURIComponent(new URL(String(url), 'https://localhost/').pathname);
    asked.push(p);
    const file = path.join(www, p);
    if (!file.startsWith(www) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
    return new Response(fs.readFileSync(file), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  setLanguages(['pt-BR', 'en-US']);
  localStorage.clear();
  i18n = await import(pathToFileURL(mod).href);
  await i18n.init();
});

afterAll(() => { if (www) fs.rmSync(www, { recursive: true, force: true }); });

describe('the language at run time', () => {
  it('a phone in pt-BR opens in pt-BR, reading /i18n/<code>.json from the app folder', () => {
    expect(i18n.locale()).toBe('pt-BR');
    expect(document.documentElement.lang).toBe('pt-BR');
    expect(asked).toEqual(expect.arrayContaining(['/i18n/en.json', '/i18n/pt-BR.json']));
    const pt = JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'pt-BR.json'), 'utf8'));
    expect(i18n.t('cx.new')).toBe(pt['cx.new']);
    expect(i18n.t('cx.new')).not.toBe('cx.new');
  });

  it('pt and pt-PT fall back to pt-BR, zh-TW to zh-CN, an unknown language to English', () => {
    for (const [langs, want] of [[['pt'], 'pt-BR'], [['pt-PT'], 'pt-BR'], [['zh-TW'], 'zh-CN'], [['de-AT', 'en'], 'de'], [['xx-YY'], 'en'], [['nl-NL', 'ru-RU'], 'ru']]) {
      setLanguages(langs);
      expect(i18n.detect(), langs.join(',')).toBe(want);
    }
    setLanguages(['xx-YY']);
    expect(i18n.detect('fr_FR.UTF-8')).toBe('fr'); // the OS locale the engine reports comes next
    setLanguages(['pt-BR']);
  });

  it('a saved choice wins over the phone language', () => {
    localStorage.setItem('hivedesk.lang', 'ja');
    expect(i18n.detect()).toBe('ja');
    localStorage.clear();
  });

  it('switching the language rewrites the page without a reload and tells the listeners', async () => {
    const el = document.createElement('button');
    el.dataset.tx = 'cx.new';
    const input = document.createElement('input');
    input.dataset.tp = 'cx.side.search';
    document.body.append(el, input);
    const heard = [];
    const off = i18n.onLocale((c) => heard.push(c));
    const de = JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'de.json'), 'utf8'));
    await i18n.setLocale('de');
    expect(el.textContent).toBe(de['cx.new']);
    expect(input.getAttribute('placeholder')).toBe(de['cx.side.search']);
    expect(document.documentElement.lang).toBe('de');
    expect(heard).toEqual(['de']);
    expect(localStorage.getItem('hivedesk.lang')).toBe('de');
    await i18n.setLocale('xx');
    expect(i18n.locale()).toBe('en');
    off();
    localStorage.clear();
  });

  it('the Android app carries every locale with every key (android and image studio strings included)', () => {
    const { tables } = loadTables(ROOT);
    const want = Object.keys(tables.en);
    for (const c of CODES) {
      const file = path.join(www, 'i18n', `${c}.json`);
      expect(fs.existsSync(file), c).toBe(true);
      const m = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(want.filter((k) => !(k in m)), `${c} misses`).toEqual([]);
    }
    // Capacitor serves webDir at the origin root: '/i18n/..' is inside the app, not a remote server.
    const cap = JSON.parse(fs.readFileSync(path.join(ROOT, 'android', 'capacitor.config.json'), 'utf8'));
    expect(cap.webDir).toBe('www');
    expect(cap.server?.url).toBeUndefined();
  });

  it('the phone page loads its strings with a relative URL and has all 10 languages', () => {
    const src = fs.readFileSync(path.join(ROOT, 'docs', 'remote', 'js', 'i18n.js'), 'utf8');
    expect(src).toMatch(/fetch\(`i18n\/\$\{c\}\.json`/);
    for (const c of CODES) expect(fs.existsSync(path.join(ROOT, 'docs', 'remote', 'i18n', `${c}.json`)), c).toBe(true);
  });
});
