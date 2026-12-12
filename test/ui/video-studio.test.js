// @vitest-environment happy-dom
// The video editor window with a stub engine and the real project model (src/video/studio): the start page,
// a new vertical project, media added to the timeline, split with S, undo with Ctrl+Z, ripple delete,
// keyframes from the inspector, the export dialog with every network and its warnings, the tools menu, the
// strings (every key in all ten languages, placeholders kept, no raw key on screen).
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as model from '../../src/video/studio/model.js';
import * as presets from '../../src/video/studio/presets.js';
import * as render from '../../src/video/studio/render.js';
import * as captions from '../../src/video/studio/captions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PARTS = path.join(ROOT, 'i18n', 'parts');
const CODES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const part = (code) => JSON.parse(fs.readFileSync(path.join(PARTS, `videostudio.${code}.json`), 'utf8'));
const EN = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')), ...part('en') };

const calls = [];
const saved = new Map();
const MEDIA = { id: 'med_abc123', kind: 'video', name: 'praia.mp4', duration: 6, width: 1920, height: 1080, hasAudio: true, ready: true, url: '/api/studio/media?id=med_abc123', proxyUrl: '/api/studio/media?id=med_abc123&v=proxy', thumbUrl: null, peaks: [0.1, 0.5, 0.9, 0.3], createdAt: '2026-12-01T00:00:00Z' };
const handlers = {
  'studio.status': () => ({ ffmpeg: { installed: true, available: true }, formats: ['mp4', 'webm', 'mov'], presets: presets.PRESETS.map(presets.describePreset), tools: {} }),
  'studio.project.list': () => ({ projects: [...saved.values()].map((p) => ({ id: p.id, name: p.name, clips: p.clips.length, seconds: 1, updatedAt: p.updatedAt })) }),
  'studio.project.new': (d) => { const pr = presets.presetById(d.preset); return { project: model.createProject({ width: pr.width, height: pr.height, fps: pr.fps, preset: pr.id }) }; },
  'studio.project.save': (d) => { saved.set(d.project.id, d.project); return { id: d.project.id }; },
  'studio.project.open': (d) => ({ project: saved.get(d.id) }),
  'studio.media.list': () => ({ items: [MEDIA] }),
  'studio.social': () => ({ posts: { instagram: { title: '', caption: 'Praia linda', hashtags: ['#praia'] } }, source: 'model' })
};

vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    command: async (type, data) => { calls.push([type, data]); const fn = handlers[type]; return structuredClone(fn ? fn(data) : {}); },
    isOpen: () => true,
    on: () => () => {}
  };
});
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const RAW = /\bvs\.[a-zA-Z]+(?:\.[a-zA-Z0-9_]+)*/;
const tick = (n = 2) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : setTimeout(f, 0)); setTimeout(f, 0); });
const until = async (fn, ms = 2000) => { const t = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout'); await tick(1); } };
function shown() {
  const out = [document.body.textContent || ''];
  for (const el of document.body.querySelectorAll('*')) for (const a of ['aria-label', 'placeholder', 'title']) if (el.getAttribute(a)) out.push(el.getAttribute(a));
  return out.join('\n');
}
const key = (k, extra = {}) => document.querySelector('.vs').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));
const errors = [];

beforeAll(async () => {
  globalThis.fetch = async (url) => {
    if (/\/i18n\/en\.json/.test(String(url))) return new Response(JSON.stringify(EN), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  globalThis.hivedeskStudioLib = { model, presets, render, captions };
  // happy-dom has no 2D canvas: a recording stand-in
  HTMLCanvasElement.prototype.getContext = function () {
    const noop = () => {};
    return new Proxy({ measureText: (s) => ({ width: String(s).length * 8 }) }, { get: (o, k) => (k in o ? o[k] : noop), set: () => true });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  document.documentElement.dataset.appMode = 'chat';
  window.addEventListener('error', (e) => errors.push(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
});
beforeEach(() => { document.querySelector('.mxs-h .ibtn')?.click(); document.body.replaceChildren(); errors.length = 0; calls.length = 0; });

describe('video editor window', () => {
  it('opens on the start page, makes a vertical project and edits it', async () => {
    const m = await import('../../ui/video-studio/index.js');
    m.install();
    expect(typeof window.hivedeskVideoStudio.open).toBe('function');
    const pal = globalThis.hivedeskPalette.at(-1)();
    expect(pal.every((x) => x.chat && x.label && !RAW.test(x.label))).toBe(true);
    m.open();
    await until(() => document.querySelector('.vs-new'));
    expect(document.querySelectorAll('.vs-new').length).toBe(6);
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    // a new Reels project
    [...document.querySelectorAll('.vs-new')].find((b) => b.textContent.includes('Instagram Reels')).click();
    await until(() => document.querySelector('.vs-ed'));
    expect(document.querySelectorAll('.vs-row').length).toBe(3);
    expect(document.querySelector('.vs-media-n').textContent).toBe('praia.mp4');
    // the bin item goes on the timeline
    document.querySelector('.vs-media .ibtn').click();
    await tick();
    expect(document.querySelectorAll('.vs-clip').length).toBe(1);
    expect(document.querySelector('.vs-wave')).not.toBeNull();
    // select it, split it at 2 s with S, undo with Ctrl+Z
    document.querySelector('.vs-clip').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await tick();
    expect(document.querySelector('.vs-clip.sel')).not.toBeNull();
    expect(document.querySelector('.vs-insp').textContent).toContain(EN['vs.is.transform']);
    // move the playhead to 2 s through the ruler keyboard path (arrow with shift = 1 s)
    key('ArrowRight', { shiftKey: true }); key('ArrowRight', { shiftKey: true });
    key('s');
    await tick();
    expect(document.querySelectorAll('.vs-clip').length).toBe(2);
    key('z', { ctrlKey: true });
    await tick();
    expect(document.querySelectorAll('.vs-clip').length).toBe(1);
    key('z', { ctrlKey: true, shiftKey: true });
    await tick();
    expect(document.querySelectorAll('.vs-clip').length).toBe(2);
    // ripple delete the first part: the second moves to 0
    const first = document.querySelector('.vs-clip');
    first.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 1, clientY: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    key('Delete', { shiftKey: true });
    await tick();
    const left = [...document.querySelectorAll('.vs-clip')].map((c) => c.style.left);
    expect(left).toEqual(['0px']);
    // a keyframe from the inspector
    document.querySelector('.vs-clip').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 30, clientY: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await tick();
    document.querySelector('.vs-dia').click();
    await tick();
    expect(document.querySelector('.vs-kf')).not.toBeNull();
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    // saved as you work
    await until(() => calls.some(([t]) => t === 'studio.project.save'), 4000);
    expect(errors).toEqual([]);
  });

  it('shows every network in the export dialog with warnings, and the tools menu', async () => {
    const m = await import('../../ui/video-studio/index.js');
    m.open({ preset: 'youtube' });
    await until(() => document.querySelector('.vs-ed'));
    document.querySelector('.vs-media .ibtn').click();
    await tick();
    [...document.querySelectorAll('.vs-bar .btn-primary')].pop().click();
    await until(() => document.querySelector('.vs-exp-p'));
    const names = [...document.querySelectorAll('.vs-exp-pn')].map((x) => x.textContent);
    for (const n of ['Instagram Reels', 'Instagram Feed 4:5', 'Instagram Feed 1:1', 'Instagram Stories', 'TikTok', 'YouTube', 'YouTube Shorts', 'X', 'LinkedIn', 'Facebook Feed 4:5', 'WhatsApp Status', 'Pinterest', 'Kwai']) expect(names).toContain(n);
    [...document.querySelectorAll('.vs-exp-p')].find((b) => b.textContent.includes('Instagram Reels')).click();
    await tick();
    expect(document.querySelector('.vs-safe-d')).not.toBeNull();
    expect(document.querySelector('.vs-exp-side').textContent).toContain(EN['vs.fitMode.blur']);
    [...document.querySelectorAll('.vs-exp-p')].find((b) => b.textContent.includes('LinkedIn')).click();
    await tick();
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    document.querySelector('.hd-dlg .ibtn')?.click();
    // the tools menu lists every tool with its description
    [...document.querySelectorAll('.vs-bar .btn')].find((b) => b.textContent.includes(EN['vs.tools'])).click();
    await tick();
    expect(document.querySelectorAll('.vs-menu-i').length).toBe(7);
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });
});

describe('video editor strings', () => {
  const en = part('en');
  const src = fs.readdirSync(path.join(ROOT, 'ui', 'video-studio')).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(ROOT, 'ui', 'video-studio', f), 'utf8')).join('\n');
  it('has every literal key the window uses, and the families built at run time', () => {
    const used = new Set([...src.matchAll(/'(vs\.[A-Za-z0-9_.]+)'/g)].map((m) => m[1]));
    const fam = {
      'vs.kind': ['video', 'image', 'audio', 'text', 'color', 'tone', 'lut'], 'vs.track': ['video', 'image', 'audio', 'text'], 'vs.tr': ['none', ...model.TRANSITIONS],
      'vs.anim': model.TEXT_ANIMS, 'vs.cap': model.CAPTION_STYLES, 'vs.fitMode': ['blur', 'crop', 'fit'], 'vs.warn': ['too_long', 'long_for_network', 'too_short', 'too_big', 'empty'],
      'vs.net': [...new Set(presets.PRESETS.map((p) => p.network))], 'vs.needs': ['ffmpeg', 'voice', 'image']
    };
    for (const [k, list] of Object.entries(fam)) for (const x of list) used.add(`${k}.${x}`);
    for (const id of ['captions', 'silences', 'transcript', 'reframe', 'voiceover', 'image', 'posts', 'gallery']) { used.add(`vs.tool.${id}`); used.add(`vs.tool.${id}.d`); }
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
        expect(String(p[k]).trim().length, `${code} ${k}`).toBeGreaterThan(0);
      }
    }
  });
});
