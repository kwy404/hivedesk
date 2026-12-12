// @vitest-environment happy-dom
// The GIF studio window with a stub engine and the real frame code (src/gif): the start page, a GIF opened frame by
// frame, frame edits with undo, the export to a size target and to the chat, the chat's "faz um gif disso", and
// the strings in all ten languages.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as codec from '../../src/gif/codec.js';
import * as frames from '../../src/gif/frames.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PARTS = path.join(ROOT, 'i18n', 'parts');
const CODES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const part = (code) => JSON.parse(fs.readFileSync(path.join(PARTS, `gifstudio.${code}.json`), 'utf8'));
const EN = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(PARTS, 'player.en.json'), 'utf8')), ...part('en') };

const calls = [];
const uploads = [];
const GIF = codec.encodeGif({ width: 8, height: 6, frames: [0, 1, 2, 3].map((k) => ({ rgba: new Uint8ClampedArray(8 * 6 * 4).fill(k * 60), delay: 100 })) });
const FILE = { id: 'gif_abc123', format: 'gif', name: 'animation', bytes: 2048, width: 8, height: 6, url: '/api/gif/file?id=gif_abc123', downloadUrl: '/api/gif/file?id=gif_abc123&download=1' };
const handlers = {
  'gif.list': () => ({ items: [FILE] }),
  'gif.convert': (d) => ({ file: { ...FILE, id: 'gif_def456', format: d.format, url: '/api/gif/file?id=gif_def456' } }),
  'studio.media.list': () => ({ items: [] }),
  'video.list': () => ({ items: [] })
};
vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, command: async (type, data) => { calls.push([type, data]); const fn = handlers[type]; return structuredClone(fn ? fn(data) : {}); }, isOpen: () => true, on: () => () => {} };
});
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const tick = (n = 2) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : setTimeout(f, 0)); setTimeout(f, 0); });
const until = async (fn, ms = 3000) => { const t = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout'); await tick(1); } };
const RAW = /\bgif\.[a-zA-Z]+(?:\.[a-zA-Z0-9_]+)*/;
function shown() {
  const out = [document.body.textContent || ''];
  for (const el of document.body.querySelectorAll('*')) for (const a of ['aria-label', 'placeholder', 'title']) if (el.getAttribute(a)) out.push(el.getAttribute(a));
  return out.join('\n').replace(/\/api\/gif\/[^\s"]*/g, '');
}

beforeAll(async () => {
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (/\/i18n\/en\.json/.test(u)) return new Response(JSON.stringify(EN), { status: 200 });
    if (/\/api\/gif\/upload/.test(u)) { uploads.push(init.body); return new Response(JSON.stringify({ ok: true, file: { ...FILE, bytes: init.body.length } }), { status: 200 }); }
    if (/\/api\/gif\/file/.test(u)) return new Response(GIF, { status: 200 });
    return new Response('{}', { status: 404 });
  };
  globalThis.hivedeskGifLib = { codec, frames };
  if (typeof globalThis.ImageData === 'undefined') globalThis.ImageData = class { constructor(data, w, h) { this.data = data; this.width = w; this.height = h; } };
  globalThis.Path2D = class {};
  // happy-dom has no 2D canvas: a stand-in that returns pixels of the right size
  HTMLCanvasElement.prototype.getContext = function () {
    const c = this;
    const noop = () => {};
    return new Proxy({ measureText: (s) => ({ width: String(s).length * 8 }), getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128), width: w, height: h }) }, { get: (o, k) => (k in o ? o[k] : k === 'canvas' ? c : noop), set: () => true });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  document.documentElement.dataset.appMode = 'chat';
});
beforeEach(() => { document.querySelector('.mxs-h .ibtn')?.click(); document.body.replaceChildren(); calls.length = 0; uploads.length = 0; });

describe('GIF studio window', () => {
  it('opens on the start page with every source and the recent GIFs', async () => {
    const m = await import('../../ui/gif/index.js');
    m.install();
    expect(typeof window.hivedeskGif.open).toBe('function');
    const pal = globalThis.hivedeskPalette.at(-1)();
    expect(pal.every((x) => x.chat && x.label && !RAW.test(x.label))).toBe(true);
    m.open();
    await until(() => document.querySelectorAll('.gs-src').length === 5);
    await until(() => document.querySelector('.gs-rec'));
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
  });

  it('opens a GIF frame by frame, edits frames with undo, and exports for Slack', async () => {
    const m = await import('../../ui/gif/index.js');
    const sent = [];
    m.open({ gifUrl: '/api/gif/file?id=gif_abc123', chat: { addAssistant: async (x) => sent.push(x), toast: () => {} } });
    await until(() => document.querySelectorAll('.gs-fr').length === 4);
    // select frame 2, delete it, undo
    document.querySelectorAll('.gs-fr')[1].click();
    [...document.querySelectorAll('.gs-side .btn')].find((b) => b.textContent === 'Delete').click();
    expect(document.querySelectorAll('.gs-fr').length).toBe(3);
    document.querySelector('.gs').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    expect(document.querySelectorAll('.gs-fr').length).toBe(4);
    // boomerang and a caption
    [...document.querySelectorAll('.gs-side .btn')].find((b) => b.textContent === 'Boomerang').click();
    expect(document.querySelectorAll('.gs-fr').length).toBe(6);
    [...document.querySelectorAll('.gs-side .btn')].find((b) => b.textContent === 'Add a caption').click();
    expect(document.querySelectorAll('.gs-item textarea').length).toBe(1);
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    // export: WebP for Slack
    [...document.querySelectorAll('.gs-bar .btn')].find((b) => b.textContent === 'Export').click();
    await until(() => document.querySelector('.gs-dlg select'));
    const [fmt, target] = document.querySelectorAll('.gs-dlg select');
    fmt.value = 'webp'; target.value = 'slack';
    [...document.querySelectorAll('.gs-dlg .btn')].find((b) => b.textContent === 'Make the file').click();
    await until(() => document.querySelector('.gs-done'));
    expect(uploads.length).toBe(1);
    expect(String.fromCharCode(...uploads[0].subarray(0, 6))).toBe('GIF89a');
    expect(calls.find(([t]) => t === 'gif.convert')[1]).toMatchObject({ id: 'gif_abc123', format: 'webp' });
    [...document.querySelectorAll('.gs-done .btn')].find((b) => b.textContent === 'Send to the chat').click();
    expect(sent[0].images[0].url).toContain('gif_def456');
  });

  it('finds the last video of a chat', async () => {
    const m = await import('../../ui/gif/index.js');
    expect(m.lastVideoOf({ messages: [
      { role: 'assistant', images: [{ kind: 'video', id: 'vid_1' }] },
      { role: 'assistant', files: [{ name: 'clip.mp4', url: '/api/studio/export?id=exp_1', mime: 'video/mp4' }] },
      { role: 'user', content: 'faz um gif disso' }
    ] })).toEqual({ src: '/api/studio/export?id=exp_1', name: 'clip' });
    expect(m.lastVideoOf({ messages: [{ role: 'assistant', images: [{ kind: 'video', id: 'vid_9' }] }] })).toEqual({ src: '/api/video/file?id=vid_9' });
    expect(m.lastVideoOf({ messages: [{ role: 'user', content: 'hi' }] })).toBeNull();
  });
});

describe('GIF studio strings', () => {
  const en = part('en');
  const src = ['ui/gif/app.js', 'ui/gif/index.js'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  const NOT_KEYS = new Set(['gif.list', 'gif.remove', 'gif.convert', 'gif.fromVideo', 'gif.fromPrompt', 'gif.progress', 'gif.done', 'gif.error']);
  it('has every literal key the window uses, and the families built at run time', () => {
    const used = new Set([...src.matchAll(/'(gif\.[A-Za-z0-9_.]+)'/g)].map((m) => m[1]).filter((k) => !NOT_KEYS.has(k) || k === 'gif.remove'));
    for (const x of ['top', 'middle', 'bottom']) used.add(`gif.pos.${x}`);
    for (const x of ['s', 'm', 'l']) used.add(`gif.size.${x}`);
    for (const x of frames.FORMATS) used.add(`gif.fmt.${x}`);
    for (const x of Object.keys(frames.TARGETS)) used.add(`gif.target.${x}`);
    for (const x of Object.keys(frames.STICKERS)) used.add(`gif.sticker.${x}`);
    for (const x of ['video', 'images', 'prompt', 'screen', 'open']) { used.add(`gif.src.${x}`); used.add(`gif.src.${x}.d`); }
    expect([...used].filter((k) => !(k in en))).toEqual([]);
  });
  it('is translated in all ten languages with the same placeholders and no dashes', () => {
    const DASH = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`);
    for (const code of CODES) {
      const p = part(code);
      expect(Object.keys(p).sort(), code).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(en)) {
        const ph = (s) => (String(s).match(/\{[a-z]+\}/g) || []).sort();
        expect(ph(p[k]), `${code} ${k}`).toEqual(ph(v));
        expect(DASH.test(p[k]), `${code} ${k}`).toBe(false);
      }
    }
  });
});
