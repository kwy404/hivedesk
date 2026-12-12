// @vitest-environment happy-dom
// The whole desktop booted by its real code (ui/js/main.js and every module it loads) against a real engine
// started in this process (startHive in a demo folder, the scripted demo job run to the end), over the real
// WebSocket and HTTP routes. Then, in Chat mode and in Dev mode:
//   - nothing logs console.error and nothing throws while the shell, the chat and each window mount,
//   - every window registered through wm.register() opens, and at 1920x1080, 1366x768, 1280x720 and 1280x720
//     at 125 % and 150 % display scaling (1024x576 and 853x480 CSS px), a tablet upright (768x1024) and a
//     phone (320x640) no element is wider than its window,
//   - the shell (top bar, dock, chat) is never wider than the screen, text is never cut without an ellipsis,
//   - dialogs, sheets and menus (the first run choice, Ctrl K, About, shortcuts, a dialog with a long text,
//     the models consent, a toast, a context menu) fit the screen or scroll inside.
// Layout is estimated by test/android/layout-model.js (happy-dom resolves the cascade, it does not lay out).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { ROOT, UI, DESK_SIZES, copyUi, wider, clipped, dialogs, gridWraps, layoutWindow } from './desk-harness.js';
import { overflowing } from '../android/layout-model.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Gives the test runner's own messages a turn between long synchronous layouts (a worker that never yields
// trips the runner's progress timeout on slow CI machines).
const tick = () => new Promise((r) => setImmediate(r));

async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await wait(25); }
  throw new Error(`timed out waiting for ${fn}`);
}

const LONG_WORD = `Pneumoultramicroscopicossilicovulcanoconiotico_${'semEspacos'.repeat(12)}`;
const LONG_URL = `https://example.com/${'um/caminho/muito/longo/'.repeat(10)}index.html`;

let www = '';
let engine = null;
let tmp = '';
const errors = []; // { phase, text }
let phase = 'boot';
const shots = new Map(); // name -> { html, mode }
const winShots = new Map(); // type -> { html, size: [w, h] }
let wm;

afterAll(async () => {
  // the engine closes its plug-ins (the agent browser among them) when stdin ends: give it time before the kill
  if (engine) { engine.stdin.end(); await new Promise((r) => { engine.on('exit', r); setTimeout(r, 10000); }); engine.kill(); }
  // Windows keeps a file locked for a moment after the browser that held it exits
  const rm = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (err) { console.warn(`[desktop-views] could not remove ${dir}: ${err.code}`); } };
  if (www) rm(www);
  if (tmp) rm(tmp);
}, 40000);

/** The page as it is now, without the icon sprite (symbols only, never laid out) to keep the copies small. */
const page = () => {
  const html = document.documentElement.outerHTML.replace(/<svg[^>]*>\s*<symbol[\s\S]*?<\/svg>/, '');
  if (process.env.LAYOUT_DEBUG) console.log('SNAP', phase, Math.round(html.length / 1024), 'KB heap', Math.round(process.memoryUsage().heapUsed / 1e6), 'MB');
  return html;
};
const snap = (name) => shots.set(name, page());

// What happy-dom cannot do (it lays nothing out, loads no CSS files or frames and has no Path2D): not an app error.
const ENVIRONMENT = /CSS file loading is disabled|Iframe page loading is disabled|JavaScript file loading is disabled|Path2D is not defined|getContext is not a function|HTMLCanvasElement\.prototype\.getContext|\.animate is not a function/;

/** The width wm.js gives a new window of this type on a desk this wide (defaultGeom, then the rectOf clamp). */
function winWidth(def, deskW) {
  const [w] = def.size || [520, 420];
  const [mw] = def.min || [280, 180];
  return Math.max(Math.min(mw, deskW - 8), Math.min(w, deskW - 20));
}

// Windows that need an argument: the developer of the demo crew, a file the demo wrote.
const ARGS = { worker: 'dev', editor: 'index.html' };

// LAYOUT_SHOTS=<file>: reuse the pages saved by an earlier run (no engine, no boot), to iterate on CSS fixes fast.
const SAVED = process.env.LAYOUT_SHOTS;

beforeAll(async () => {
  if (SAVED && fs.existsSync(SAVED)) {
    const j = JSON.parse(fs.readFileSync(SAVED, 'utf8'));
    for (const [k, v] of j.shots) shots.set(k, v);
    for (const [k, v] of j.winShots) winShots.set(k, v);
    errors.push(...j.errors);
    return;
  }
  www = copyUi();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-views-'));
  engine = spawn(process.execPath, [path.join(ROOT, 'test', 'ui', 'demo-engine.mjs'), tmp], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=256' } });
  const lines = [];
  let buf = '';
  engine.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const { url } = await until(() => lines.find((l) => l.url), 30000);
  // The page is served by the engine: same origin for fetch and the WebSocket, the token in the address. Loading
  // the page first gives the session cookie, like a browser opening the address.
  window.happyDOM.setURL(`${url}${url.includes('?') ? '&' : '?'}view=desktop&notour`);
  await fetch(location.href);

  console.error = (...a) => { const text = a.map((x) => (x && x.stack) || String(x)).join(' ').slice(0, 700); if (!ENVIRONMENT.test(text)) errors.push({ phase, text }); };
  const reason = (r) => String(r?.stack || r);
  window.addEventListener('error', (e) => { const text = `uncaught: ${e.error?.stack || e.message}`; if (!ENVIRONMENT.test(text)) errors.push({ phase, text }); });
  window.addEventListener('unhandledrejection', (e) => { const text = `unhandled rejection: ${reason(e.reason)}`; if (!ENVIRONMENT.test(text)) errors.push({ phase, text }); });
  process.on('unhandledRejection', (r) => { const text = `unhandled rejection: ${reason(r)}`; if (!ENVIRONMENT.test(text)) errors.push({ phase, text }); });

  // happy-dom draws nothing: a 2D context that accepts every call (the Office and City scenes paint on canvas).
  const noop = new Proxy(function stub() {}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 0 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : noop), apply: () => noop, set: () => true });
  HTMLCanvasElement.prototype.getContext = function getContext() { return noop; };
  globalThis.Path2D = globalThis.Path2D || class Path2D { constructor() { return noop; } };

  localStorage.setItem('hivedesk.profile', 'all');
  localStorage.setItem('hivedesk.mode', 'chat');
  new Function(fs.readFileSync(path.join(UI, 'vendor', 'voodoo-1.1.1.full.min.js'), 'utf8')).call(window);
  const index = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  document.head.innerHTML = /<head>([\s\S]*)<\/head>/.exec(index)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(index)[1].replace(/<noscript[\s\S]*?<\/noscript>/g, '');

  const load = (rel) => import(pathToFileURL(path.join(www, rel)).href);
  await load('js/main.js');
  wm = await load('js/wm.js');
  const store = await load('js/store.js');
  const { h } = await load('js/dom.js');
  await until(() => store.ui.hello, 15000);
  // The scripted demo job: a crew, tasks, files, chat, a QA report and a brief, as a real run leaves them.
  await until(() => lines.find((l) => l.done), 110000);
  await wait(400);

  phase = 'chat mode';
  snap('chat');
  phase = 'dev mode';
  window.hivedeskChat.setMode('dev');
  await wait(300);
  snap('dev');

  // Every registered window, one at a time on the desk.
  for (const w of wm.list()) wm.close(w.id);
  await wait(100);
  const themes = await load('themes/index.js');
  // The theme editor opens on a draft made by the Themes window.
  const OPEN = { 'theme-editor': () => themes.openEditor({ ...(themes.themes()[0] || {}), id: 'my-theme', name: `Meu tema ${LONG_WORD}`, source: 'draft' }) };
  for (const type of wm.__types()) {
    // "code" is a redirect: it closes itself and opens the file in the editor window, measured as "editor".
    if (type === 'code') continue;
    phase = `window ${type}`;
    let w = null;
    try { w = OPEN[type] ? OPEN[type]() : wm.open(type, ARGS[type]); } catch (err) { errors.push({ phase, text: `open threw: ${err.stack}` }); continue; }
    await wait(250);
    if (!w) { errors.push({ phase, text: 'wm.open returned nothing' }); continue; }
    winShots.set(type, { html: page(), def: wm.typeDef(type), id: w.id });
    try { wm.close(w.id); } catch (err) { errors.push({ phase, text: `close threw: ${err.stack}` }); }
    await wait(50);
  }

  // Overlays, opened by their real code.
  const overlay = async (name, open, close) => {
    phase = `overlay ${name}`;
    try { await open(); } catch (err) { errors.push({ phase, text: `open threw: ${err.stack}` }); return; }
    await wait(250);
    snap(`overlay ${name}`);
    try { await close?.(); } catch (err) { errors.push({ phase, text: `close threw: ${err.stack}` }); }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.activeElement?.dispatchEvent?.(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(300);
  };
  const palette = await load('js/palette.js');
  const about = await load('js/about.js');
  const help = await load('js/help.js');
  const dialog = await load('js/dialog.js');
  const notifyMod = await load('js/notify.js');
  const menu = await load('js/menu.js');
  const longText = `${LONG_WORD} ${LONG_URL} ${'Uma frase comum que se repete para encher a caixa. '.repeat(80)}`;
  await overlay('palette', () => palette.openPalette(), () => palette.closePalette());
  await overlay('about', () => about.openAbout());
  await overlay('shortcuts', () => help.openShortcuts());
  let dlg;
  await overlay('dialog', () => { dlg = dialog.openDialog({ title: `Um titulo ${LONG_WORD}`, body: h('div', {}, h('p', { text: longText }), h('pre', { text: `${'x'.repeat(400)}\n`.repeat(3) })) }); }, () => dlg?.close());
  await overlay('toast', () => notifyMod.notify({ title: `Aviso ${LONG_WORD}`, body: longText.slice(0, 600), tone: 'info', sticky: true, key: 'layout-test' }), () => notifyMod.dismissKey('layout-test'));
  await overlay('menu', () => menu.openAt(document.querySelector('.topbar button') || document.body, [
    { label: `Uma entrada de menu muito longa ${LONG_WORD}`, action: () => {} },
    ...Array.from({ length: 30 }, (_, i) => ({ label: `Entrada ${i}`, action: () => {} })),
  ]), () => menu.closeAll(false));
  // The top bar popovers, opened by a click like a person does (placed by position.js).
  const closeTopPop = () => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await overlay('model popover', () => document.querySelector('.topbar .pill.model').click(), closeTopPop);
  await overlay('notifications popover', () => document.querySelector('.topbar [data-ta="top.notifications"]').click(), closeTopPop);
  await overlay('first run choice', () => { window.hivedeskChat.chooseProfile(); }, () => document.querySelector('.ob-scrim')?.remove());
  await overlay('models first launch', async () => { if (window.hivedeskModels?.openFirstLaunch) await window.hivedeskModels.openFirstLaunch(); else { const m = await load('models/index.js'); await m.openFirstLaunch(); } });
  // The features that plug into the chat and the desk: live mode's panel, the picture editor and gallery.
  await overlay('live panel', () => window.hivedeskLive.open());
  await overlay('picture editor', () => window.hivedeskImagine.openEditor());
  await overlay('picture gallery', () => window.hivedeskImagine.openGallery());
  // The full screen views next to the desk: Office, the City and its first run card ("Create your City").
  const office = await load('office/office.js');
  await overlay('office view', () => office.setMode('office'));
  await overlay('city view', () => office.setMode('city'));
  await overlay('city first run card', () => window.hivedeskCity.onboard());
  office.setMode('desktop');
  await wait(200);
  phase = 'done';
  if (SAVED) fs.writeFileSync(SAVED, JSON.stringify({ shots: [...shots], winShots: [...winShots], errors }));
}, 400000);

/** The page at a size, with the shell's clipping boxes let through so a too wide child is caught. */
const UNCLIP = 'html, body, .app, .desk, .chat-layer, .cx, .cx-main, .cx-scroll, .cx-thread, .cx-foot { overflow: visible !important; }';

describe('desktop views mount with no error', () => {
  it('the shell booted against the engine and every window type opened', () => {
    expect(shots.get('chat')).toContain('chat-layer');
    expect(shots.get('dev')).toContain('data-mode="dev"');
    expect(winShots.size).toBeGreaterThan(15);
  });
  it('nothing logged console.error or threw (Chat mode, Dev mode, each window, each overlay)', () => {
    expect(errors.map((e) => `${e.phase}: ${e.text}`).join('\n\n')).toBe('');
  });
});

describe('desktop shell fits the screen', () => {
  for (const mode of ['chat', 'dev']) {
    for (const size of DESK_SIZES) {
      it(`${mode} mode ${size.name}: nothing wider than the screen, no text cut`, async () => {
        await tick();
      const win = layoutWindow(shots.get(mode), size, UNCLIP);
        if (process.env.LAYOUT_DEBUG) console.log('MEASURE', mode, win.document.querySelectorAll('*').length, 'elements', Math.round(win.document.querySelector('style:last-of-type').textContent.length / 1024), 'KB css', [...shots.get(mode).matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map((m) => /href="([^"]+)"/.exec(m[0])?.[1]).join(' '), 'heap', Math.round(process.memoryUsage().heapUsed / 1e6));
        const over = overflowing(win.document, win, size.width);
        const cut = clipped(win.document, win);
        const grids = gridWraps(win.document, win);
        await win.happyDOM.close();
        expect(over.map((o) => `${o.path} needs ${o.width}px`).join('\n'), 'too wide').toBe('');
        expect(cut.map((c) => `${c.path} "${c.text}" needs ${c.need}px in ${c.box}px`).join('\n'), 'text cut').toBe('');
        expect(grids.map((g) => `${g.path}: ${g.problem}`).join('\n'), 'grid').toBe('');
      });
    }
  }
});

describe('every window fits its own width', () => {
  it('has windows to check', () => expect([...winShots.keys()].length).toBeGreaterThan(15));
  for (const size of DESK_SIZES) {
    it(`${size.name}: no element wider than its window, no text cut`, async () => {
      const bad = [];
      for (const [type, shot] of winShots) {
        const W = winWidth(shot.def || {}, size.width);
        await tick();
      const win = layoutWindow(shot.html, size, `${UNCLIP} .win, .win-body { overflow: visible !important; }`);
        const el = [...win.document.querySelectorAll('.win')].find((e) => e.dataset.id === shot.id);
        if (!el) { bad.push(`${type}: not on the desk`); await win.happyDOM.close(); continue; }
        el.style.width = `${W}px`;
        const body = el.querySelector('.win-body');
        for (const o of wider(body, win, W - 2)) bad.push(`${type} (${W}px): ${o.path} needs ${o.width}px`);
        for (const c of clipped(win.document, win, el)) bad.push(`${type}: text cut ${c.path} "${c.text}"`);
        for (const g of gridWraps(win.document, win, el)) bad.push(`${type}: ${g.path} ${g.problem}`);
        await win.happyDOM.close();
      }
      expect(bad.join('\n')).toBe('');
    });
  }
});

describe('every window fits at its smallest size', () => {
  it('1366x768, each window resized to its minimum width: no element wider than the window, no text cut', async () => {
    const bad = [];
    for (const [type, shot] of winShots) {
      const W = (shot.def?.min || [280, 180])[0];
      await tick();
      const win = layoutWindow(shot.html, DESK_SIZES[1], `${UNCLIP} .win, .win-body { overflow: visible !important; }`);
      const el = [...win.document.querySelectorAll('.win')].find((e) => e.dataset.id === shot.id);
      if (el) {
        el.style.width = `${W}px`;
        for (const o of wider(el.querySelector('.win-body'), win, W - 2)) bad.push(`${type} (${W}px): ${o.path} needs ${o.width}px`);
        for (const c of clipped(win.document, win, el)) bad.push(`${type}: text cut ${c.path} "${c.text}"`);
      }
      await win.happyDOM.close();
    }
    expect(bad.join('\n')).toBe('');
  });
});

describe('overlays fit the screen', () => {
  const names = () => [...shots.keys()].filter((k) => k.startsWith('overlay '));
  it('every overlay opened', () => {
    expect(names()).toEqual(['overlay palette', 'overlay about', 'overlay shortcuts', 'overlay dialog', 'overlay toast', 'overlay menu', 'overlay model popover', 'overlay notifications popover', 'overlay first run choice',
      'overlay models first launch', 'overlay live panel', 'overlay picture editor', 'overlay picture gallery', 'overlay office view', 'overlay city view', 'overlay city first run card']);
  });
  it('the top bar popovers were placed by the shared placement (position: fixed, a side, a max width)', () => {
    for (const name of ['overlay model popover', 'overlay notifications popover']) {
      const m = /<div class="pop"[^>]*>/.exec(shots.get(name))?.[0] || '';
      expect(m, name).toMatch(/data-side="(bottom|top)"/);
      expect(m, name).toMatch(/position: fixed/);
      expect(m, name).toMatch(/max-width: \d+px/);
    }
  });
  for (const size of DESK_SIZES) {
    it(`${size.name}: dialogs, menus and toasts fit or scroll inside`, async () => {
      const bad = [];
      for (const name of names()) {
        await tick();
      const win = layoutWindow(shots.get(name), size, UNCLIP);
        for (const o of overflowing(win.document, win, size.width)) bad.push(`${name}: ${o.path} needs ${o.width}px`);
        for (const d of dialogs(win.document, win, size.width, size.height)) bad.push(`${name}: ${d.path} ${d.problem}`);
        for (const c of clipped(win.document, win)) bad.push(`${name}: text cut ${c.path} "${c.text}"`);
        await win.happyDOM.close();
      }
      expect([...new Set(bad)].join('\n')).toBe('');
    });
  }
});
