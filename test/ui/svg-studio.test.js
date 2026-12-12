// @vitest-environment happy-dom
// The SVG studio window with a stub engine and the real drawing code (src/svg): the start page, a drawing opened in
// the editor, select and move with undo, shapes, the pen, align, boolean operations, exports, drawings from words
// (one and a set), the chat's requests, and the strings in all ten languages.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pathLib from '../../src/svg/path.js';
import * as sanitize from '../../src/svg/sanitize.js';
import * as optimize from '../../src/svg/optimize.js';
import * as trace from '../../src/svg/trace.js';
import * as generate from '../../src/svg/generate.js';
import * as animate from '../../src/svg/animate.js';
import * as exporter from '../../src/svg/export.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PARTS = path.join(ROOT, 'i18n', 'parts');
const CODES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const part = (code) => JSON.parse(fs.readFileSync(path.join(PARTS, `svgstudio.${code}.json`), 'utf8'));
const EN = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')), ...part('en') };

const calls = [];
const listeners = new Set();
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 12h16"/></svg>';
const handlers = {
  'svg.list': () => ({ items: [{ id: 'svg_abc123', name: 'house', url: '/api/svg/file?id=svg_abc123' }] }),
  'svg.save': (d) => ({ id: 'svg_new111', name: d.name, url: '/api/svg/file?id=svg_new111' }),
  'svg.generate': (d) => (d.kind === 'chart' ? { svg: generate.chartSvg({ ...generate.chartFromText(d.prompt), type: 'bar' }) } : { jobId: 'sj_1', pending: true }),
  'svg.job': () => ({ state: 'running' })
};
vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, command: async (type, data) => { calls.push([type, data]); const fn = handlers[type]; return structuredClone(fn ? fn(data) : {}); }, isOpen: () => true, on: (kind, fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
});
const notes = [];
vi.mock('../../ui/js/notify.js', () => ({ notify: (n) => { notes.push(n); return { dismiss: () => {} }; } }));
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const tick = (n = 2) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : setTimeout(f, 0)); setTimeout(f, 0); });
const until = async (fn, ms = 3000) => { const t = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout'); await tick(1); } };
const RAW = /\bsvg\.[a-zA-Z]+(?:\.[a-zA-Z0-9_]+)*/;
function shown() {
  const out = [document.body.textContent || ''];
  for (const el of document.body.querySelectorAll('*')) for (const a of ['aria-label', 'placeholder', 'title']) if (el.getAttribute(a)) out.push(el.getAttribute(a));
  return out.join('\n').replace(/\/api\/svg\/[^\s"]*/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '');
}
const saved = [];
const PE = globalThis.PointerEvent || MouseEvent;
/** Client coordinates of a document point (the canvas is 800 x 600 at 0 0). */
function client(x, y) {
  const [vx, vy, vw, vh] = document.querySelector('.sv-canvas').getAttribute('viewBox').split(' ').map(Number);
  const s = Math.min(800 / vw, 600 / vh);
  return [(800 - vw * s) / 2 + (x - vx) * s, (600 - vh * s) / 2 + (y - vy) * s];
}
function pointer(type, target, x, y, o = {}) {
  const [cx, cy] = client(x, y);
  target.dispatchEvent(new PE(type, { clientX: cx, clientY: cy, bubbles: true, button: 0, ...o }));
}
const key = (k, o = {}) => document.querySelector('.sv').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...o }));
const btn = (sel, text) => [...document.querySelectorAll(sel)].find((b) => b.textContent.trim() === text);

beforeAll(async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (/\/i18n\/en\.json/.test(u)) return new Response(JSON.stringify(EN), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  globalThis.hivedeskSvgLib = { path: pathLib, sanitize, optimize, trace, generate, animate, export: exporter };
  const realRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () { return this.classList?.contains('sv-canvas') ? { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 } : realRect.call(this); };
  globalThis.URL.createObjectURL = (b) => { saved.push(b); return `blob:${saved.length}`; };
  globalThis.URL.revokeObjectURL = () => {};
  if (!globalThis.CSS) globalThis.CSS = {};
  if (!globalThis.CSS.escape) globalThis.CSS.escape = (s) => String(s).replace(/[^\w-]/g, (c) => `\\${c}`);
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  document.documentElement.dataset.appMode = 'chat';
});
beforeEach(() => { document.querySelector('.mxs-h .ibtn')?.click(); document.body.replaceChildren(); calls.length = 0; saved.length = 0; notes.length = 0; });

describe('SVG studio window', () => {
  it('opens on the start page with every source and the saved drawings', async () => {
    const m = await import('../../ui/svg/index.js');
    m.install();
    expect(typeof window.hivedeskSvg.open).toBe('function');
    const pal = globalThis.hivedeskPalette.at(-1)();
    expect(pal.length).toBe(4);
    expect(pal.every((x) => x.chat && x.label && !RAW.test(x.label))).toBe(true);
    m.open();
    await until(() => document.querySelectorAll('.sv-src').length === 10);
    await until(() => document.querySelector('.sv-rec'));
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
  });

  it('edits a drawing: select, move, undo, shapes, pen, align, boolean, export', async () => {
    const m = await import('../../ui/svg/index.js');
    m.open({ svg: '<svg viewBox="0 0 100 100"><script>x()</script><rect id="a" x="10" y="10" width="20" height="20" fill="#336699"/><rect id="b" x="50" y="40" width="20" height="20" fill="#996633"/></svg>', name: 'test' });
    await until(() => document.querySelector('.sv-canvas g.sv-doc rect#a'));
    expect(notes.map((n) => n.title)).toEqual(['Drawing cleaned']);
    const doc = document.querySelector('.sv-doc');
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.querySelectorAll('g[data-layer]').length).toBe(1);
    const a = doc.querySelector('#a');
    // select and move by 10, 5
    pointer('pointerdown', a, 15, 15);
    pointer('pointermove', document.querySelector('.sv-canvas'), 25, 20);
    pointer('pointerup', document.querySelector('.sv-canvas'), 25, 20);
    expect(a.getAttribute('transform')).toMatch(/matrix\(1 0 0 1 10 5\)|translate/);
    expect(document.querySelector('.sv-selb')).toBeTruthy();
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    key('z', { ctrlKey: true });
    expect(document.querySelector('.sv-doc #a').getAttribute('transform')).toBeNull();
    // a rectangle with the rectangle tool
    key('r');
    const canvas = document.querySelector('.sv-canvas');
    pointer('pointerdown', canvas, 60, 70);
    pointer('pointermove', canvas, 90, 90);
    pointer('pointerup', canvas, 90, 90);
    const rects = document.querySelectorAll('.sv-doc g[data-layer] rect');
    expect(rects.length).toBe(3);
    expect(Number(rects[2].getAttribute('width'))).toBeCloseTo(30, 0);
    // the pen: three corners and Enter
    key('p');
    for (const [x, y] of [[5, 90], [20, 70], [35, 90]]) { pointer('pointerdown', canvas, x, y); pointer('pointerup', canvas, x, y); }
    key('Enter');
    const pen = document.querySelector('.sv-doc g[data-layer] path');
    expect(pen.getAttribute('d')).toMatch(/^M5 90L20 70L35 90$/);
    // select a and b, align left
    key('v');
    pointer('pointerdown', document.querySelector('.sv-doc #a'), 15, 15); pointer('pointerup', canvas, 15, 15);
    pointer('pointerdown', document.querySelector('.sv-doc #b'), 55, 45, { shiftKey: true }); pointer('pointerup', canvas, 55, 45);
    btn('.sv-side .btn', 'Left').click();
    const bx = pathLib.pathBBox(pathLib.transformPath(pathLib.parsePath('M50 40H70V60H50Z'), pathLib.parseTransform(document.querySelector('.sv-doc #b').getAttribute('transform') || '')));
    expect(bx.x).toBeCloseTo(10, 3);
    // unite the two squares into one path
    btn('.sv-side .btn', 'Unite').click();
    expect(document.querySelector('.sv-doc #a')).toBeNull();
    expect(document.querySelectorAll('.sv-doc g[data-layer] > path').length).toBe(2);
    // layers tab: add a layer
    btn('.sv-tabs .sv-tab', 'Layers').click();
    btn('.sv-side .btn', 'Add layer').click();
    expect(document.querySelectorAll('.sv-doc g[data-layer]').length).toBe(2);
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    // export SVG and PDF
    btn('.sv-bar .btn', 'Export').click();
    await until(() => document.querySelector('.sv-dlg select'));
    btn('.sv-dlg .btn', 'Download').click();
    await until(() => saved.length === 1);
    const svgText = await saved[0].text();
    expect(svgText).toMatch(/^<svg/);
    expect(svgText).not.toMatch(/data-layer|script/);
    const fmt = document.querySelector('.sv-dlg select');
    fmt.value = 'pdf'; fmt.dispatchEvent(new Event('change'));
    btn('.sv-dlg .btn', 'Download').click();
    await until(() => saved.length === 2);
    expect(new TextDecoder().decode(new Uint8Array(await saved[1].arrayBuffer())).slice(0, 8)).toBe('%PDF-1.4');
    fmt.value = 'lottie'; fmt.dispatchEvent(new Event('change'));
    btn('.sv-dlg .btn', 'Download').click();
    await until(() => saved.length === 3);
    expect(JSON.parse(await saved[2].text()).layers.length).toBe(1);
    // send to the chat saves it in the studio first
    const sent = [];
    window.hivedeskChat = { chat: { addAssistant: (x) => sent.push(x) } };
    document.querySelector('.hd-dlg .hd-dlg-h .ibtn')?.click();
    btn('.sv-bar .btn', 'Export').click();
    await until(() => btn('.sv-dlg .btn', 'Send to chat'));
    btn('.sv-dlg .btn', 'Send to chat').click();
    await until(() => sent.length);
    expect(sent[0].images[0].url).toContain('svg_new111');
    expect(calls.find(([t]) => t === 'svg.save')[1].svg).toMatch(/data-artboards/);
    delete window.hivedeskChat;
  });

  it('makes a chart right away and an icon set from a job', async () => {
    const m = await import('../../ui/svg/index.js');
    m.open({ kind: 'chart', prompt: 'a 1, b 2, c 3', auto: true });
    await until(() => document.querySelector('.sv-doc rect')).catch((e) => { throw new Error(JSON.stringify({ calls, notes: notes.map((n) => n.body || n.title), html: document.body.innerHTML.slice(0, 1500) })); });
    expect(calls.find(([t]) => t === 'svg.generate')[1]).toMatchObject({ kind: 'chart' });
    document.querySelector('.mxs-h .ibtn')?.click();
    document.body.replaceChildren();
    m.open({ kind: 'icons', prompt: 'kitchen', auto: true });
    await until(() => listeners.size);
    for (const f of listeners) f({ type: 'svg.done', data: { jobId: 'sj_1', items: [{ name: 'pan', svg: ICON }, { name: 'cup', svg: ICON }] } });
    await until(() => document.querySelectorAll('.sv-card').length === 2);
    expect(btn('.sv-results .btn', 'Download all (ZIP)')).toBeTruthy();
    btn('.sv-results .btn', 'Download all (ZIP)').click();
    await until(() => saved.length === 1);
    const zip = new Uint8Array(await saved[0].arrayBuffer());
    expect([...zip.slice(0, 4)]).toEqual([0x50, 0x4b, 3, 4]);
    btn('.sv-card .btn', 'Edit').click();
    await until(() => document.querySelector('.sv-doc path'));
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
  });

  it('takes the chat requests', async () => {
    const m = await import('../../ui/svg/index.js');
    const features = {};
    window.hivedeskChat = { addFeatures: (f) => Object.assign(features, f) };
    // install ran in the first test; register again the way the chat would see it
    window.hivedeskChat.addFeatures({ svg: (o) => { m.open({ ...o, auto: true }); return true; } });
    features.svg({ kind: 'icon', prompt: 'a house' });
    await until(() => calls.find(([t]) => t === 'svg.generate'));
    expect(calls.find(([t]) => t === 'svg.generate')[1]).toMatchObject({ kind: 'icon', prompt: 'a house' });
    m.open({ kind: 'trace' });
    await until(() => btn('.sv-dlg .btn', 'Choose a picture'));
    delete window.hivedeskChat;
  });
});

describe('SVG studio strings', () => {
  it('is translated in all ten languages with the same placeholders and no dashes', () => {
    const DASH = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`);
    const en = part('en');
    const ph = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort().join(',');
    for (const code of CODES) {
      const p = part(code);
      expect(Object.keys(p).sort()).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(p)) {
        expect(v.trim().length, `${code} ${k}`).toBeGreaterThan(0);
        expect(DASH.test(v), `${code} ${k}`).toBe(false);
        expect(ph(v), `${code} ${k}`).toBe(ph(en[k]));
      }
    }
  });
});
