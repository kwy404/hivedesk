// @vitest-environment happy-dom
// The one video player (ui/js/widgets/player.js) with a stub engine: the controls and their strings, resume, the
// seek preview from the sprite sheet, 10 s skips from the keys, speed from the menu, the A to B loop, subtitles with
// a style, the transcript (search and jump) and the strings in all ten languages.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sprite from '../../src/player/sprite.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PARTS = path.join(ROOT, 'i18n', 'parts');
const CODES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const part = (code) => JSON.parse(fs.readFileSync(path.join(PARTS, `player.${code}.json`), 'utf8'));
const EN = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')), ...part('en') };

const calls = [];
const PLAN = sprite.spritePlan(120);
const CUES = [{ s: 0, e: 4, text: 'Hello and welcome' }, { s: 5, e: 9, text: 'Today we bake bread' }, { s: 70, e: 75, text: 'The bread is ready' }];
const handlers = {
  'player.info': () => ({ ffmpeg: true, duration: 120, audio: [{ n: 0, lang: 'eng', title: '' }, { n: 1, lang: 'por', title: 'Dublado' }], subs: [{ n: 0, lang: 'eng', title: '', codec: 'subrip' }] }),
  'player.sprite': () => ({ plan: PLAN, url: '/api/player/file?key=aaaaaaaaaaaaaaaaaaaaaaaa.jpg' }),
  'player.chapters': () => ({ chapters: [{ s: 0, e: 60, title: '' }, { s: 60, e: 120, title: '' }] }),
  'player.transcript': () => ({ cues: CUES, text: CUES.map((c) => c.text).join(' ') }),
  'player.summary': () => ({ summary: '- bread\n- welcome' }),
  'player.audio': () => ({ url: '/api/player/file?key=bbbbbbbbbbbbbbbbbbbbbbbb.mp4' }),
  'player.subs': () => ({ cues: [{ s: 0, e: 200, text: 'Embedded line' }] })
};
vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, command: async (type, data) => { calls.push([type, data]); const fn = handlers[type]; return structuredClone(fn ? fn(data) : {}); }, isOpen: () => true, on: () => () => {} };
});

const tick = (n = 2) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : setTimeout(f, 0)); setTimeout(f, 0); });
const until = async (fn, ms = 2000) => { const t = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout'); await tick(1); } };
const RAW = /\bpl\.[a-zA-Z]+(?:\.[a-zA-Z0-9_]+)*/;
function shown(root) {
  const out = [root.textContent || ''];
  for (const el of root.querySelectorAll('*')) for (const a of ['aria-label', 'placeholder', 'title']) if (el.getAttribute(a)) out.push(el.getAttribute(a));
  return out.join('\n');
}
let P;
function fakeMedia(video, duration = 120) {
  let cur = 0;
  Object.defineProperty(video, 'duration', { configurable: true, get: () => duration });
  Object.defineProperty(video, 'currentTime', { configurable: true, get: () => cur, set: (v) => { cur = v; video.dispatchEvent(new Event('seeked')); } });
  let paused = true;
  Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
  video.play = async () => { paused = false; video.dispatchEvent(new Event('play')); };
  video.pause = () => { paused = true; video.dispatchEvent(new Event('pause')); };
  video.dispatchEvent(new Event('loadedmetadata'));
}
const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

beforeAll(async () => {
  globalThis.fetch = async (url) => (/\/i18n\/en\.json/.test(String(url)) ? new Response(JSON.stringify(EN), { status: 200 }) : new Response('{}', { status: 404 }));
  globalThis.hivedeskPlayerLib = sprite;
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  P = await import('../../ui/js/widgets/player.js');
});
beforeEach(() => { document.body.replaceChildren(); calls.length = 0; localStorage.removeItem('hd.player.pos'); });

describe('video player widget', () => {
  it('has pure helpers for addresses, times and cues', () => {
    expect(P.plainSrc('/api/video/file?id=vid_1&t=SECRET&download=1')).toBe('/api/video/file?id=vid_1');
    expect(P.plainSrc('blob:http://x/abc')).toBe('blob:http://x/abc');
    expect(P.clock(65)).toBe('1:05');
    expect(P.clock(3725)).toBe('1:02:05');
    expect(P.cueAt(CUES, 6)).toBe(1);
    expect(P.cueAt(CUES, 4.5)).toBe(-1);
    expect(P.cueAt(CUES, 72)).toBe(2);
    expect(P.isVideoFile({ name: 'clip.MP4' })).toBe(true);
    expect(P.isVideoFile({ name: 'a.pdf', mime: 'application/pdf' })).toBe(false);
    expect(P.isVideoFile({ name: 'x', mime: 'video/webm' })).toBe(true);
  });

  it('builds the controls with translated labels and asks the engine about the file', async () => {
    const p = P.createPlayer({ src: '/api/video/file?id=vid_1', title: 'Bread' });
    document.body.append(p.el);
    fakeMedia(p.video);
    await until(() => calls.some(([t]) => t === 'player.info'));
    expect(calls.find(([t]) => t === 'player.info')[1]).toEqual({ src: '/api/video/file?id=vid_1' });
    expect(p.el.querySelectorAll('.hp-b').length).toBeGreaterThan(10);
    expect(shown(p.el).match(RAW)?.[0] ?? null).toBeNull();
    // long video: chapters from scene changes, drawn on the bar
    await until(() => p.el.querySelectorAll('.hp-mark').length === 1);
    p.destroy();
  });

  it('skips with the keys, loops A to B, changes speed and audio from the menu, resumes', async () => {
    localStorage.setItem('hd.player.pos', JSON.stringify({ '/api/video/file?id=vid_2': { t: 42, d: 120, at: 1 } }));
    const p = P.createPlayer({ src: '/api/video/file?id=vid_2' });
    document.body.append(p.el);
    fakeMedia(p.video);
    await until(() => p.video.currentTime === 42);
    key(p.el, 'ArrowRight');
    expect(p.video.currentTime).toBe(52);
    key(p.el, 'j');
    expect(p.video.currentTime).toBe(42);
    key(p.el, '5');
    expect(p.video.currentTime).toBe(60);
    // A to B
    key(p.el, 'a');
    p.video.currentTime = 64;
    key(p.el, 'a');
    expect(p.el.querySelector('.hp-ab').hidden).toBe(false);
    expect(p.el.querySelector('.hp-loopb').classList.contains('on')).toBe(true);
    // the menu: speed 2x, the second audio track
    await until(() => calls.some(([t]) => t === 'player.info'));
    p.el.querySelector('.hp-ctl .hp-b[aria-label="Speed, subtitles and sound"]').click();
    const chip = (label) => [...p.el.querySelectorAll('.hp-chip')].find((b) => b.textContent === label);
    chip('2x').click();
    expect(p.video.playbackRate).toBe(2);
    expect(chip('2x').classList.contains('on')).toBe(true);
    chip('Dublado').click();
    await until(() => calls.some(([t]) => t === 'player.audio'));
    expect(calls.find(([t]) => t === 'player.audio')[1]).toEqual({ src: '/api/video/file?id=vid_2', track: 1 });
    await until(() => /bbbbbbbb/.test(p.video.src));
    p.destroy();
    expect(JSON.parse(localStorage.getItem('hd.player.pos'))['/api/video/file?id=vid_2']).toBeTruthy();
  });

  it('shows a sprite tile over the seek bar', async () => {
    const p = P.createPlayer({ src: '/api/studio/export?id=exp_1' });
    document.body.append(p.el);
    fakeMedia(p.video);
    const seek = p.el.querySelector('.hp-seek');
    seek.getBoundingClientRect = () => ({ left: 0, width: 600, top: 0, height: 18 });
    Object.defineProperty(seek, 'clientWidth', { get: () => 600 });
    seek.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, bubbles: true }));
    await until(() => calls.some(([t]) => t === 'player.sprite'));
    await tick(3);
    seek.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, bubbles: true }));
    await tick();
    const thumb = p.el.querySelector('.hp-thumb');
    expect(thumb.hidden).toBe(false);
    const tile = sprite.tileAt(PLAN, 60);
    expect(thumb.style.backgroundPosition).toBe(`${-tile.x}px ${-tile.y}px`);
    expect(p.el.querySelector('.hp-tip-t').textContent).toBe('1:00');
    p.destroy();
  });

  it('shows given subtitles with a style and the transcript to search and jump', async () => {
    const p = P.createPlayer({ src: '/api/video/file?id=vid_3', subtitles: [{ label: 'English', cues: [{ s: 1, e: 3, text: 'First line\nSecond line' }] }] });
    document.body.append(p.el);
    fakeMedia(p.video);
    key(p.el, 'c');
    await tick();
    p.video.currentTime = 2;
    const cap = p.el.querySelector('.hp-cap');
    expect([...cap.querySelectorAll('span')].map((s) => s.textContent)).toEqual(['First line', 'Second line']);
    expect(cap.dataset.size).toBe('m');
    p.el.querySelector('.hp-ctl .hp-b[aria-label="Speed, subtitles and sound"]').click();
    [...p.el.querySelectorAll('.hp-chip')].find((b) => b.textContent === 'Very large').click();
    expect(cap.dataset.size).toBe('xl');
    // the transcript
    p.el.querySelector('.hp-trb').click();
    await until(() => p.el.querySelectorAll('.hp-cue').length === 3);
    const search = p.el.querySelector('.hp-search');
    search.value = 'bread';
    search.dispatchEvent(new Event('input'));
    await until(() => p.el.querySelectorAll('.hp-cue').length === 2);
    [...p.el.querySelectorAll('.hp-cue')].find((r) => r.textContent.includes('ready')).click();
    expect(p.video.currentTime).toBe(70);
    p.el.querySelector('.hp-side-f .btn').click();
    await until(() => p.el.querySelectorAll('.hp-sum p').length === 2);
    expect(p.el.querySelector('.hp-sum p').textContent).toBe('bread');
    expect(shown(p.el).match(RAW)?.[0] ?? null).toBeNull();
    p.destroy();
  });

  it('plays a picked file without the engine', async () => {
    const p = P.createPlayer({ src: 'blob:http://localhost/xyz', engine: false });
    document.body.append(p.el);
    fakeMedia(p.video);
    await tick(3);
    expect(calls.length).toBe(0);
    expect(p.el.querySelector('.hp-trb').hidden).toBe(true);
    p.destroy();
  });
});

describe('player strings', () => {
  const en = part('en');
  const src = ['ui/js/widgets/player.js', 'ui/player/index.js'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  it('has every literal key the player uses', () => {
    const used = new Set([...src.matchAll(/'(pl\.[A-Za-z0-9_.]+)'/g)].map((m) => m[1]));
    for (const x of ['s', 'm', 'l', 'xl']) used.add(`pl.size.${x}`);
    for (const x of ['white', 'yellow', 'cyan']) used.add(`pl.color.${x}`);
    for (const x of ['none', 'dim', 'solid']) used.add(`pl.bg.${x}`);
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
