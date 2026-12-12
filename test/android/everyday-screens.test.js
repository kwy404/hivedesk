// @vitest-environment happy-dom
// The new screens of the Android app (android/web/everyday.js), rendered by the real app code in the assembled
// APK folder and measured at the phone widths 320, 360, 390, 412 and 480 px, light and dark, like
// test/android/screens.test.js: the hub, light Chirp and a message, the full Chirp, Routines and Markets with
// the values the phone kept while the computer is off, and "look at this screen". No element may be wider than
// the screen and every icon must draw in a readable color (never the SVG default black).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { assemble } from '../../android/scripts/assemble.mjs';
import { overflowing, iconPaints, parseColor } from './layout-model.js';

const WIDTHS = [320, 360, 390, 412, 480];
const PAGE = { dark: parseColor('#0B0C0E'), light: parseColor('#F6F6F7') };
const STYLES = ['android/everyday.css', 'matrix/sheet.css', 'css/panels.css', 'chirp/chirp.css', 'chirp/favo/favo.css', 'routines/routines.css', 'markets/markets.css'];

let www;
const shots = new Map();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await wait(20); }
  throw new Error(`timed out waiting for ${fn}`);
}
function flatCss(file, seen = new Set()) {
  if (seen.has(file) || !fs.existsSync(file)) return '';
  seen.add(file);
  return fs.readFileSync(file, 'utf8').replace(/@import\s+url\(\s*["']([^"']+)["']\s*\)\s*;/g, (_, p) => flatCss(p.startsWith('/') ? path.join(www, p) : path.resolve(path.dirname(file), p), seen));
}
const snap = (name) => shots.set(name, document.documentElement.outerHTML);
const closeAll = async () => {
  for (const b of [...document.querySelectorAll('.ad-sheet-h .cx-ib')].reverse()) b.click();
  for (const b of [...document.querySelectorAll('.mxs-h .ibtn')].reverse()) b.click();
  await wait(300);
};

beforeAll(async () => {
  const cache = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  www = fs.mkdtempSync(path.join(cache, 'hd-ev-screens-'));
  assemble({ www, vendor: false, log: () => {} });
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
  globalThis.fetch = async (url) => {
    const p = decodeURIComponent(new URL(String(url), 'http://localhost/').pathname);
    const file = path.join(www, p);
    if (!file.startsWith(www) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return new Response('not found', { status: 404 });
    return new Response(fs.readFileSync(file), { status: 200, headers: { 'content-type': p.endsWith('.json') ? 'application/json' : 'text/plain' } });
  };
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true });
  document.documentElement.setAttribute('data-theme', 'dark');
  const css = flatCss(path.join(www, 'android', 'app.css')) + STYLES.map((s) => flatCss(path.join(www, s))).join('\n');
  document.head.innerHTML = `<meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style>`;
  document.body.innerHTML = '<div id="app"></div>';

  // What the phone kept from the computer: a Chirp world, routines and a watchlist (the computer is off now).
  const { createCache, cacheKey } = await import(pathToFileURL(path.join(www, 'android', 'phone-net.js')).href);
  const kept = createCache(localStorage);
  const now = Date.now();
  const cast = [{ id: 'ana', name: 'Ana Prado', handle: 'anaprado_with_a_very_long_handle_that_never_ends', bio: 'Designer' }, { id: 'leo', name: 'Leo Tanaka', handle: 'leo' }];
  kept.set(cacheKey('chirp.state', {}), { cast, me: { name: 'Me', handle: 'me' }, presence: { ana: { online: true } }, unread: 2, following: ['ana'], world: 'main', trends: [{ tag: 'segunda', n: 12 }], rooms: [], model: { has: false },
    settings: { running: true, speed: 1, tone: 'normal', lang: 'en', langChosen: true }, clock: { anchorSim: now, anchorReal: now, speed: 1 } });
  kept.set(cacheKey('chirp.feed', { tab: 'feed', mode: 'forYou', limit: 25 }), { items: [
    { id: 'p1', authorId: 'ana', kind: 'text', text: 'Coffee number two and https://example.com/a/very/long/path/without/any/space/that/keeps/going/and/going', at: now - 60000 },
    { id: 'p2', authorId: 'leo', kind: 'text', text: 'Pneumonoultramicroscopicsilicovolcanoconiosis_and_another_very_long_word', at: now - 120000 }], next: null });
  kept.set(cacheKey('routines.list', {}), { settings: { paused: false }, routines: [
    { id: 'r1', name: 'When the phone is charging, tell me the battery level with a long name that wraps', enabled: true, trigger: { type: 'phone', event: 'charging' }, actions: [{ type: 'notify', text: 'Battery {{level}}%' }] },
    { id: 'r2', name: 'PETR4 above 40', enabled: false, trigger: { type: 'price_above', symbol: 'PETR4.SA', value: 40 }, actions: [{ type: 'notify', text: 'PETR4' }] }] });
  kept.set(cacheKey('markets.watch.list', {}), { items: [
    { symbol: 'PETR4.SA', quote: { symbol: 'PETR4.SA', name: 'Petroleo Brasileiro S.A. Petrobras Preferred Shares', price: 38.21, currency: 'BRL', change: 0.4, changePct: 1.06, at: now, source: 'Yahoo', delayMin: 15 } },
    { symbol: 'BTC', quote: { symbol: 'BTC', name: 'Bitcoin', price: 101234.5, currency: 'USD', change: -900, changePct: -0.88, at: now, source: 'CoinGecko' } }] });

  await import(pathToFileURL(path.join(www, 'android', 'app.js')).href);
  await until(() => document.documentElement.classList.contains('ready'));
  await until(() => document.querySelector('.ad-sheet'));
  document.querySelector('.ad-choice')?.click(); // first run: on this phone
  await wait(300);

  // The hub from the chat header
  document.querySelector('.cx-head .ev-btn').click();
  await until(() => document.querySelector('.ev-hub'));
  await wait(50);
  snap('hub');
  // Chirp: the computer is off and the phone kept a world, so the full Chirp opens with those values
  document.querySelector('.ev-hub [data-area=chirp]').click();
  await until(() => document.querySelector('.mxs .chp'));
  await until(() => document.querySelector('.chp-card'), 4000).catch(() => null);
  await wait(200);
  snap('chirp');
  await closeAll();
  // Routines and Markets with the kept values
  document.querySelector('.cx-head .ev-btn').click();
  await until(() => document.querySelector('.ev-hub [data-area=routines]'));
  document.querySelector('.ev-hub [data-area=routines]').click();
  await until(() => document.querySelector('.mxs'));
  await wait(400);
  snap('routines');
  await closeAll();
  document.querySelector('.cx-head .ev-btn').click();
  await until(() => document.querySelector('.ev-hub [data-area=markets]'));
  document.querySelector('.ev-hub [data-area=markets]').click();
  await until(() => document.querySelector('.mxs'));
  const tab = [...document.querySelectorAll('.mxs .wp-tab')].find((b) => /watch/i.test(b.dataset.tab || b.dataset.tx || b.textContent));
  tab?.click();
  await until(() => document.querySelector('.mk-wi'), 3000).catch(() => null);
  await wait(200);
  snap('markets');
  await closeAll();
  // Look at this screen
  document.querySelector('.cx-head .ev-btn').click();
  await until(() => document.querySelector('.ev-hub [data-area=look]'));
  document.querySelector('.ev-hub [data-area=look]').click();
  await until(() => document.querySelector('.ad-sheet [data-tx="android.ev.look.pick"]'));
  await wait(50);
  snap('look');
  await closeAll();
  // Light Chirp: nothing kept, no computer
  const lightOnly = await import(pathToFileURL(path.join(www, 'android', 'phone-net.js')).href);
  lightOnly.createCache(localStorage).clear();
  document.querySelector('.cx-head .ev-btn').click();
  await until(() => document.querySelector('.ev-hub [data-area=chirp]'));
  document.querySelector('.ev-hub [data-area=chirp]').click();
  await until(() => document.querySelector('.ev-light'));
  const area = document.querySelector('.ev-light textarea');
  area.value = 'A long post with https://example.com/a/very/long/path/without/any/space/at/all/that/goes/on';
  document.querySelector('.ev-light .ev-compose .cx-btn').click();
  await wait(50);
  snap('light chirp');
  document.querySelector('.ev-person').click();
  await until(() => document.querySelector('.ev-dm'));
  await wait(50);
  snap('light message');
}, 90000);

afterAll(() => { if (www) fs.rmSync(www, { recursive: true, force: true }); });

function measure(name, theme, width, height) {
  const win = new Window({ width, height, url: 'http://localhost/', settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  const html = shots.get(name).replace(/<html([^>]*)data-theme="[a-z]+"/, `<html$1data-theme="${theme}"`);
  win.document.write(`<!doctype html>${html}`);
  // Chirp's avatars are artwork: every shape inside carries its own fill (ui/chirp/logo.js hexAvatar), like the
  // orb's gradients that layout-model.js already skips. Icons are the line drawings; those stay checked.
  for (const svg of win.document.querySelectorAll('svg')) {
    const shapes = [...svg.querySelectorAll('path, polygon, circle, rect, ellipse, line, polyline, text')];
    const painted = (x) => (x.getAttribute('fill') || 'none') !== 'none';
    // a shape with a class is painted by the module's stylesheet (the ring of the person's own avatar)
    if (shapes.some(painted) && shapes.every((x) => painted(x) || x.getAttribute('class'))) svg.setAttribute('hidden', '');
  }
  const result = { over: overflowing(win.document, win, width), icons: iconPaints(win.document, win, PAGE[theme]).filter((i) => i.problem) };
  win.happyDOM.close();
  return result;
}

describe('Android everyday screens', () => {
  it('renders the hub, Chirp, light Chirp, Routines, Markets and look at this screen', () => {
    for (const s of ['hub', 'chirp', 'routines', 'markets', 'look', 'light chirp', 'light message']) expect(shots.has(s), s).toBe(true);
    const hub = shots.get('hub');
    for (const a of ['chirp', 'routines', 'markets', 'look']) expect(hub).toContain(`data-area="${a}"`);
    // the computer is off: the panels say the values are the ones the phone kept
    for (const s of ['chirp', 'routines', 'markets']) expect(shots.get(s), s).toContain('ev-stale');
    expect(shots.get('routines')).toContain('PETR4 above 40');
    expect(shots.get('markets')).toContain('PETR4.SA');
    expect(shots.get('light chirp')).toContain('ev-post');
  });

  for (const theme of ['light', 'dark']) {
    for (const width of WIDTHS) {
      it(`${theme} ${width} px: nothing wider than the screen, icons readable`, () => {
        for (const name of shots.keys()) {
          const r = measure(name, theme, width, 780);
          expect(r.over, `${name}: too wide ${JSON.stringify(r.over).slice(0, 600)}`).toEqual([]);
          expect(r.icons, `${name}: icons ${JSON.stringify(r.icons).slice(0, 600)}`).toEqual([]);
        }
      });
    }
  }
});
