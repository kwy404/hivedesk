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
import { planByRules, OPS, LOOKS, MOODS } from '../../src/video/studio/plan.js';
import * as effects from '../../src/video/studio/effects.js';
import * as edits from '../../src/video/studio/edits.js';
import * as scopes from '../../src/video/studio/scopes.js';
import * as shortcuts from '../../src/video/studio/shortcuts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PARTS = path.join(ROOT, 'i18n', 'parts');
const CODES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const part = (code) => ({ ...JSON.parse(fs.readFileSync(path.join(PARTS, `videostudio.${code}.json`), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(PARTS, `studiopro.${code}.json`), 'utf8')) });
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
  'studio.social': () => ({ posts: { instagram: { title: '', caption: 'Praia linda', hashtags: ['#praia'] } }, source: 'model' }),
  'studio.edit.prompt': (d) => ({ project: d.project, plan: { ops: [] }, applied: [{ op: 'removeSilences' }, { op: 'keepBest', seconds: 30 }, { op: 'reframe', preset: 'instagram_reels', follow: 'center', reason: 'no_vision_model' }], skipped: [{ op: 'removeFillers', reason: 'no_speech_model' }], source: 'rules', understood: true, seconds: 4.2 }),
  'studio.analyze': (d) => {
    const p = structuredClone(d.project);
    p.markers = [{ t: 1, label: 'shot 2' }, { t: 2, label: 'best 1' }];
    const c = p.clips.find((x) => x.kind === 'video');
    return { project: p, clipId: c.id, analysis: { integrated: -14, bpm: 120, notes: ['no_vision_model'], faces: null, words: null }, timeline: { shots: [{ n: 1, s: 0, e: 1 }, { n: 2, s: 1, e: 6 }], silences: [{ s: 3, e: 3.5 }], beats: [0.5, 1, 1.5, 2, 2.5, 3], highlights: [{ s: 2, e: 4, score: 0.5 }], fillers: [], speakers: { voices: 1, pieces: [] } } };
  },
  'studio.broll': () => ({ needsInstall: true, what: 'image', message: 'the picture engine is not installed yet' })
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
  globalThis.hivedeskStudioLib = { model, presets, render, captions, effects, edits, scopes, shortcuts };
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

  it('has the pro core: effects in the inspector, tools, markers, groups, scopes, mixer, history and GPU export', async () => {
    handlers['studio.gpu'] = () => ({ listed: ['nvenc'], working: ['nvenc'], encoders: [{ id: 'nvenc', vendor: 'NVIDIA', codec: 'h264_nvenc' }] });
    const m = await import('../../ui/video-studio/index.js');
    m.open({ preset: 'youtube' });
    await until(() => document.querySelector('.vs-ed'));
    document.querySelector('.vs-media .ibtn').click();
    document.querySelector('.vs-media .ibtn').click();
    await tick();
    expect(document.querySelectorAll('.vs-clip').length).toBe(2);
    const sel = (i, extra = {}) => { document.querySelectorAll('.vs-clip')[i].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 30, clientY: 1, ...extra })); window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); };
    sel(0);
    await tick();
    const insp = document.querySelector('.vs-insp').textContent;
    for (const k of ['vs.pro.look', 'vs.pro.grade', 'vs.pro.keymask', 'vs.pro.speed', 'vs.pro.jl', 'vs.pro.clipAudio']) expect(insp).toContain(EN[k]);
    // a blend mode from the inspector lands on the clip
    const blend = [...document.querySelectorAll('.vs-insp select')].find((s) => [...s.options].some((o) => o.value === 'multiply'));
    blend.value = 'screen'; blend.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    // the edit tools
    expect(document.querySelectorAll('.vs-tools [role=radio]').length).toBe(5);
    document.querySelectorAll('.vs-tools [role=radio]')[2].click();
    expect(document.querySelectorAll('.vs-tools [role=radio]')[2].getAttribute('aria-checked')).toBe('true');
    // M adds a marker, Ctrl+G groups both clips
    key('m');
    await tick();
    expect(document.querySelectorAll('.vs-mk').length).toBeGreaterThan(0);
    sel(1, { shiftKey: true });
    await tick();
    key('g', { ctrlKey: true });
    await tick();
    expect(document.querySelectorAll('.vs-clip-g').length).toBe(2);
    // the more menu, with the shortcut presets
    document.querySelector('.vs-bar [data-ta="vs.pro.more"]').click();
    await tick();
    expect(document.querySelector('.vs-menu-keys select').options.length).toBe(5);
    document.querySelector('.vs-menu').remove();
    // side tabs: scopes, mixer, history
    const tab = (id) => [...document.querySelectorAll('.vs-side-tab')].find((b) => b.textContent === EN[`vs.side.${id}`]);
    tab('scopes').click();
    await tick();
    expect(document.querySelectorAll('.vs-scope').length).toBe(3);
    tab('mixer').click();
    await tick();
    expect(document.querySelectorAll('.vs-chan').length).toBeGreaterThan(0);
    tab('history').click();
    await tick();
    expect(document.querySelectorAll('.vs-hist-i').length).toBeGreaterThan(3);
    document.querySelector('.vs-hist-i').click();
    await tick();
    expect(document.querySelectorAll('.vs-clip').length).toBe(0);
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    // export: the encoder choice lists the working GPU, and the export sends it
    key('z', { ctrlKey: true, shiftKey: true }); key('z', { ctrlKey: true, shiftKey: true });
    await tick();
    [...document.querySelectorAll('.vs-bar .btn-primary')].pop().click();
    await until(() => [...document.querySelectorAll('.vs-exp-side option')].some((o) => o.value === 'nvenc'));
    const enc = [...document.querySelectorAll('.vs-exp-side select')].find((s) => [...s.options].some((o) => o.value === 'nvenc'));
    enc.value = 'nvenc'; enc.dispatchEvent(new Event('change', { bubbles: true }));
    [...document.querySelectorAll('.vs-exp-side .btn-primary')].pop().click();
    await until(() => calls.some(([t]) => t === 'studio.export'));
    expect(calls.find(([t]) => t === 'studio.export')[1].encoder).toBe('nvenc');
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    document.querySelector('.hd-dlg .ibtn')?.click();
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
    expect(document.querySelectorAll('.vs-menu-i').length).toBe(10);
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });

  it('edits by prompt, analyses with markers on the ruler, and asks for the picture engine for b-roll', async () => {
    (await import('../../ui/js/notify.js')).init();
    const m = await import('../../ui/video-studio/index.js');
    m.open({ preset: 'youtube' });
    await until(() => document.querySelector('.vs-ed'));
    document.querySelector('.vs-media .ibtn').click();
    await tick();
    const tool = async (id) => {
      const before = new Set(document.querySelectorAll('.vs-tool'));
      [...document.querySelectorAll('.vs-bar .btn')].find((b) => b.textContent.includes(EN['vs.tools'])).click();
      await tick();
      [...document.querySelectorAll('.vs-menu-i')].find((b) => b.textContent.includes(EN[`vs.tool.${id}`])).click();
      return until(() => [...document.querySelectorAll('.vs-tool')].find((x) => !before.has(x)));
    };
    // edit by prompt: example chips fill the box, the result lists what was done and what was skipped with why
    let body = await tool('prompt');
    const chips = body.querySelectorAll('.vs-chip');
    expect(chips.length).toBe(7);
    chips[1].click();
    expect(body.querySelector('textarea').value).toBe(EN['vs.ex.best']);
    body.querySelector('.btn-primary').click();
    await until(() => body.querySelector('.vs-plan-l'));
    const sent = calls.find(([t]) => t === 'studio.edit.prompt')[1];
    expect(sent.prompt).toBe(EN['vs.ex.best']);
    expect(sent.clipId).toMatch(/^clp_/);
    expect(body.querySelectorAll('.vs-plan-i.ok').length).toBe(3);
    expect(body.querySelector('.vs-plan-i.skip').textContent).toContain(EN['vs.why.no_speech_model']);
    expect(body.textContent).toContain(EN['vs.op.keepBest'].replace('{n}', '30'));
    expect(body.textContent).toContain(EN['vs.why.no_vision_model']);
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    document.querySelector('.hd-dlg .ibtn')?.click();
    await tick();
    // analysis: the findings in words, shots, best moments and beats on the ruler
    body = await tool('analyze');
    body.querySelector('.btn-primary').click();
    await until(() => body.querySelector('.vs-plan-l'));
    expect(body.textContent).toContain(EN['vs.an.shots'].replace('{n}', '2'));
    expect(body.textContent).toContain(EN['vs.an.bpm'].replace('{n}', '120'));
    expect(body.textContent).toContain(EN['vs.an.noVision']);
    await until(() => document.querySelector('.vs-ruler .vs-mk-shot'));
    expect(document.querySelector('.vs-ruler .vs-mk-shot').getAttribute('title')).toBe(EN['vs.mk.shot'].replace('{n}', '2'));
    expect(document.querySelector('.vs-ruler .vs-mk-best')).not.toBeNull();
    expect(document.querySelectorAll('.vs-ruler .vs-mk-beat').length).toBe(6);
    expect(document.querySelector('.vs-ruler .vs-mk-hl')).not.toBeNull();
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    document.querySelector('.hd-dlg .ibtn')?.click();
    await tick();
    // b-roll without the picture engine: the window says what to install
    body = await tool('broll');
    body.querySelector('textarea').value = 'a forest';
    body.querySelector('.btn-primary').click();
    await until(() => calls.some(([t]) => t === 'studio.broll'));
    await tick(3);
    expect(document.body.textContent).toContain(EN['vs.needs.image']);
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
    for (const id of ['captions', 'silences', 'transcript', 'reframe', 'voiceover', 'image', 'posts', 'gallery', 'prompt', 'analyze', 'broll']) { used.add(`vs.tool.${id}`); used.add(`vs.tool.${id}.d`); }
    for (const op of [...OPS, 'cut', 'removeFillersN']) used.add(`vs.op.${op}`);
    for (const x of LOOKS) used.add(`vs.look.${x}`);
    for (const x of MOODS) used.add(`vs.mood.${x}`);
    for (const x of ['already', 'no_sound', 'no_transcript', 'no_speech_model', 'no_beat', 'no_plain_background', 'nothing_left', 'no_picture_model', 'needs_install', 'no_prompt', 'refused', 'no_reference', 'no_face_found', 'no_vision_model']) used.add(`vs.why.${x}`);
    for (const x of ['shot', 'best']) used.add(`vs.mk.${x}`);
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
  it('has prompt examples the rules understand in every language', () => {
    const want = { 'vs.ex.silences': 'removeSilences', 'vs.ex.best': 'keepBest', 'vs.ex.captions': 'captions', 'vs.ex.vertical': 'reframe', 'vs.ex.music': 'music', 'vs.ex.look': 'grade', 'vs.ex.beat': 'beatSync' };
    for (const code of CODES) {
      const p = part(code);
      for (const [k, op] of Object.entries(want)) expect(planByRules(p[k]).ops.map((o) => o.op), `${code} ${k}: ${p[k]}`).toEqual([op]);
      expect(planByRules(p['vs.ex.best']).ops[0].seconds, code).toBe(30);
      expect(planByRules(p['vs.ex.captions']).ops[0].style, code).toBe('pop');
      expect(planByRules(p['vs.ex.vertical']).ops[0].follow, code).toBe('face');
    }
  });
});
