// @vitest-environment happy-dom
// Every screen of the Android app, rendered by the real app code (android/www assembled from the
// repository, the Capacitor bridge replaced by its web fallbacks), then measured at the phone widths
// 320, 360, 390, 412 and 480 px and in landscape, in light and dark:
//   no element may be wider than the screen (test/android/layout-model.js estimates min-content widths),
//   every icon must draw in a readable color (never the SVG default black, contrast at least 3:1),
//   every button a finger uses must be at least 44 px tall.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Window } from 'happy-dom';
import { assemble } from '../../android/scripts/assemble.mjs';
import { overflowing, iconPaints, parseColor } from './layout-model.js';

const WIDTHS = [320, 360, 390, 412, 480];
const LANDSCAPE = { width: 740, height: 360 };
const PAGE = { dark: parseColor('#0B0C0E'), light: parseColor('#F6F6F7') };

let www;
const shots = new Map(); // screen name -> serialized html of the page at that moment
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await wait(20); }
  throw new Error(`timed out waiting for ${fn}`);
}

/** The app stylesheet with its @import chain inlined (the measuring windows load no files). */
function flatCss(file, seen = new Set()) {
  if (seen.has(file)) return '';
  seen.add(file);
  return fs.readFileSync(file, 'utf8').replace(/@import\s+url\(\s*["']([^"']+)["']\s*\)\s*;/g, (_, p) => flatCss(p.startsWith('/') ? path.join(www, p) : path.resolve(path.dirname(file), p), seen));
}

const LONG = [
  'Here is the link: https://example.com/a/very/long/path/that/never/ends/and/keeps/going/without/any/space/at/all/index.html?query=1234567890abcdef',
  '',
  'Pneumonoultramicroscopicsilicovolcanoconiosis_and_another_very_long_identifier_without_spaces',
  '',
  '```js',
  'const result = someFunctionWithAVeryLongName(argumentNumberOne, argumentNumberTwo, argumentNumberThree, argumentNumberFour);',
  '```',
  '',
  '| Column one | Column two | Column three | Column four | Column five | Column six |',
  '| --- | --- | --- | --- | --- | --- |',
  '| a long cell value | another long cell value | third value here | fourth | fifth | sixth |'
].join('\n');

function snap(name) {
  shots.set(name, document.documentElement.outerHTML);
}

beforeAll(async () => {
  // Inside the repository (node_modules/.cache): the test runner only loads modules from under its root.
  const cache = path.resolve(import.meta.dirname || path.dirname(new URL(import.meta.url).pathname), '..', '..', 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  www = fs.mkdtempSync(path.join(cache, 'hd-screens-'));
  assemble({ www, vendor: false, log: () => {} });
  // The WebView serves the folder at the site root, so modules import '/i18n/index.js'; here the files are
  // loaded from disk, so those root imports become relative ones (only in this test copy).
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(www).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(f, 'utf8');
    const out = src.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])\/(?!\/)([^'"]+)\2/g, (_, pre, q, rest) => {
      let rel = path.relative(path.dirname(f), path.join(www, rest)).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}${q}${rel}${q}`;
    });
    if (out !== src) fs.writeFileSync(f, out);
  }
  fs.mkdirSync(path.join(www, 'android', 'vendor'), { recursive: true });
  fs.writeFileSync(path.join(www, 'android', 'vendor', 'capacitor-core.js'),
    "export const Capacitor = { isNativePlatform: () => false, getPlatform: () => 'web' };\n" +
    'export function registerPlugin() { return new Proxy({}, { get: () => async () => { throw new Error(\'web\'); } }); }\n');

  // Files come from the assembled folder, like the WebView serves them from the APK.
  globalThis.fetch = async (url) => {
    const p = decodeURIComponent(new URL(String(url), 'http://localhost/').pathname);
    const file = path.join(www, p);
    if (!file.startsWith(www) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return new Response('not found', { status: 404 });
    return new Response(fs.readFileSync(file), { status: 200, headers: { 'content-type': p.endsWith('.json') ? 'application/json' : 'text/plain' } });
  };
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true });
  document.documentElement.setAttribute('data-theme', 'dark');
  document.head.innerHTML = `<meta name="viewport" content="width=device-width, initial-scale=1"><style>${flatCss(path.join(www, 'android', 'app.css'))}</style>`;
  document.body.innerHTML = '<div id="app"></div><div class="ad-boot" aria-hidden="true"><span class="ad-boot-dot"></span></div>';

  // A saved conversation with content that used to push the page sideways.
  const store = await import(pathToFileURL(path.join(www, 'chat', 'store.js')).href);
  const now = Date.now();
  await store.put({ id: 'c-long', title: 'A conversation with a very long title that should be cut with an ellipsis in the header', titled: true, task: 'chat', created: now, updated: now,
    messages: [
      { id: 'm1', role: 'user', content: 'Show me https://example.com/a/very/long/path/that/never/ends/and/keeps/going/without/any/space/at/all', ts: now },
      { id: 'm2', role: 'assistant', content: LONG, ts: now }
    ] });

  await import(pathToFileURL(path.join(www, 'android', 'app.js')).href);
  await until(() => document.documentElement.classList.contains('ready'));

  // First run: where answers come from (full sheet).
  await until(() => document.querySelector('.ad-sheet'));
  await wait(50);
  snap('first run');
  document.querySelector('.ad-choice')?.click(); // on this phone
  await wait(300);

  snap('empty chat');
  // Settings, then pairing from it.
  document.querySelector('.cx-head .ad-x')?.click();
  await until(() => document.querySelector('.ad-sheet'));
  await wait(50);
  snap('settings');
  [...document.querySelectorAll('.ad-sheet .cx-btn.ad-wide')].find((b) => b.querySelector('svg'))?.click();
  await until(() => document.querySelectorAll('.ad-sheet').length > 1);
  await wait(50);
  snap('pairing');
  for (const b of [...document.querySelectorAll('.ad-sheet-h .cx-ib')].reverse()) b.click();
  await wait(300);

  // Tools menu and the thinking effort menu.
  document.querySelector('.cx-tool-btn')?.click();
  await until(() => document.querySelector('.cx-pop'));
  snap('tools menu');
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelector('.cx-pop')?.remove();
  const eff = document.querySelector('.cx-eff');
  if (eff) { eff.click(); await until(() => document.querySelector('.cx-pop')); snap('effort menu'); document.querySelector('.cx-pop')?.remove(); }

  // The conversation list, then the long conversation.
  document.querySelector('.cx-side-btn')?.click();
  await wait(50);
  snap('conversation list');
  const item = await until(() => [...document.querySelectorAll('.cx-item-b')].find((b) => /long title/.test(b.textContent)));
  item.click();
  await until(() => document.querySelector('.cx-a .cx-body'));
  await wait(50);
  snap('long answer');

  // Hands free voice screen (speech recognition present, as on a phone).
  globalThis.webkitSpeechRecognition = class { start() {} stop() {} abort() {} addEventListener() {} };
  const mic = document.querySelector('.ad-mic');
  mic.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  mic.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  const vm = await until(() => document.querySelector('.vm'), 2000).catch(() => null);
  if (vm) { await wait(30); snap('voice'); vm.querySelector('.vm-end')?.click(); await wait(250); }
}, 60000);

afterAll(() => { if (www) fs.rmSync(www, { recursive: true, force: true }); });

function measure(name, theme, width, height) {
  const win = new Window({ width, height, url: 'http://localhost/', settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  const html = shots.get(name).replace(/<html([^>]*)data-theme="[a-z]+"/, `<html$1data-theme="${theme}"`);
  win.document.write(`<!doctype html>${html}`);
  const result = { over: overflowing(win.document, win, width), icons: iconPaints(win.document, win, PAGE[theme]).filter((i) => i.problem), small: smallTargets(win) };
  win.happyDOM.close();
  return result;
}

/** Buttons under 44 px in both directions that a finger uses (the chat and the sheets). */
function smallTargets(win) {
  const out = [];
  for (const b of win.document.querySelectorAll('.cx-mobile button, .ad-sheet button, .vm button, .ad-scrim button')) {
    if (b.hidden || b.closest('[hidden]') || b.closest('.cx-side') && b.closest('[data-side=closed]')) continue;
    const cs = win.getComputedStyle(b);
    if (cs.display === 'none') continue;
    const h = Math.max(parseFloat(cs.minHeight) || 0, parseFloat(cs.height) || 0);
    if (h && h < 44) out.push(`${b.className || b.tagName} (${h}px)`);
  }
  return [...new Set(out)];
}

describe('Android screens', () => {
  it('renders every screen', () => {
    for (const s of ['first run', 'empty chat', 'settings', 'pairing', 'tools menu', 'conversation list', 'long answer']) expect(shots.has(s), s).toBe(true);
  });

  for (const theme of ['light', 'dark']) {
    for (const width of WIDTHS) {
      it(`${theme} ${width} px: nothing wider than the screen, icons readable`, () => {
        for (const name of shots.keys()) {
          const r = measure(name, theme, width, 780);
          expect(r.over, `${name}: too wide`).toEqual([]);
          expect(r.icons, `${name}: icons`).toEqual([]);
        }
      });
    }
  }

  it('landscape: nothing wider than the screen', () => {
    for (const name of shots.keys()) expect(measure(name, 'dark', LANDSCAPE.width, LANDSCAPE.height).over, name).toEqual([]);
  });

  it('touch targets are at least 44 px', () => {
    for (const name of shots.keys()) expect(measure(name, 'light', 360, 780).small, name).toEqual([]);
  });

  it('icons are lines in the text color, never the default black fill', async () => {
    const { svgIcon, ICON_NAMES } = await import(pathToFileURL(path.join(www, 'android', 'icons.js')).href);
    for (const n of ICON_NAMES) {
      const s = svgIcon(n);
      expect(s.getAttribute('fill')).toBe('none');
      expect(s.getAttribute('stroke')).toBe('currentColor');
      expect(Number(s.getAttribute('width'))).toBeGreaterThan(0);
    }
  });
});
