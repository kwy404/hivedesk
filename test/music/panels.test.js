// @vitest-environment happy-dom
// The Music studio and 3D models panels opened the way Chat mode opens them, with a stub engine: each builds
// without an error, shows translated text (never a raw key), and the studio shows a project's tracks and clips,
// edits a clip through music.edit and the 3D panel lists models with GLB, OBJ and STL links.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PROJECT = { id: 'mp_abc12345', name: 'Calma', bpm: 80, rate: 44100, loop: { on: false, start: 0, end: 0 }, metronome: false,
  tracks: [{ id: 'tr_1', name: 'melody', volume: 1, mute: false, clips: [{ id: 'cl_1', audio: 'au_abc12345', start: 0, offset: 0, length: 8, fadeIn: 0, fadeOut: 1, gain: 1 }] }] };
const MODEL = { id: 'm3_abc12345', name: 'cadeira', method: 'shape', object: 'chair', matched: true, triangles: 96, vertices: 192, created: 1 };
const DATA = {
  'music.project.list': { projects: [{ id: 'mp_abc12345', name: 'Calma', bpm: 80, tracks: 1, seconds: 8, updated: 1 }] },
  'music.project.get': { project: PROJECT },
  'music.audio': { id: 'au_abc12345', seconds: 8, peaks: Array.from({ length: 400 }, (_, i) => [-Math.abs(Math.sin(i / 9)) * 0.5, Math.abs(Math.sin(i / 9)) * 0.5]) },
  'music.edit': { project: PROJECT, results: [{}] },
  'three.list': { models: [MODEL] },
  'three.status': { objects: ['chair'], picture: { ready: false }, neural: { available: false } },
};
const calls = [];
vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, command: async (type, data) => { calls.push([type, data]); return structuredClone(DATA[type] ?? {}); }, isOpen: () => true, on: () => () => {} };
});
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const RAW = /\b(?:music|three)\.[a-zA-Z]+(?:\.[a-zA-Z0-9]+)*/;
const tick = () => new Promise((r) => setTimeout(r, 0));
function shown() {
  const parts = [document.body.textContent || ''];
  for (const el of document.body.querySelectorAll('*')) for (const a of ['aria-label', 'placeholder', 'title']) if (el.getAttribute(a)) parts.push(el.getAttribute(a));
  return parts.join('\n');
}
const errors = [];
beforeAll(async () => {
  const en = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', 'music.en.json'), 'utf8')) };
  globalThis.fetch = async (url) => (/\/i18n\/en\.json/.test(String(url)) ? new Response(JSON.stringify(en), { status: 200 }) : new Response('{}', { status: 404 }));
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  document.documentElement.dataset.appMode = 'chat';
  window.addEventListener('error', (e) => errors.push(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
});
beforeEach(() => { document.body.replaceChildren(); errors.length = 0; calls.length = 0; });

describe('music studio panel', () => {
  it('opens a project with its tracks, edits a clip, no raw key', async () => {
    const m = await import('../../ui/music/index.js');
    m.install();
    m.open({ projectId: 'mp_abc12345' });
    for (let i = 0; i < 6; i++) await tick();
    expect(document.querySelectorAll('.ms-track')).toHaveLength(1);
    const clip = document.querySelector('.ms-clip');
    expect(clip).toBeTruthy();
    clip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await tick(); await tick();
    expect(calls.find(([t]) => t === 'music.edit')?.[1].ops[0]).toMatchObject({ op: 'move', clip: 'cl_1' });
    expect(document.querySelector('.ms-tools')).toBeTruthy();
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
    expect(typeof globalThis.hivedeskMusic.generate).toBe('function');
  });
});

describe('music studio views', () => {
  it('shows the song analysis, piano roll, beat grid and mixer, edits a step, no raw key', async () => {
    const pro = { ...structuredClone(PROJECT), id: 'mp_pro12345', master: { fx: [{ type: 'limiter', on: true, ceiling: -1 }] },
      analysis: { bpm: 120, tempoConfidence: 0.9, key: { name: 'Em' }, seconds: 8, counts: { melody: 12, bass: 8, drums: 30 }, stemMethod: 'spectral-hpss-center',
        sections: [{ s: 0, e: 4, label: 'intro' }, { s: 4, e: 8, label: 'chorus' }], chords: [{ s: 0, e: 2, name: 'Em' }, { s: 2, e: 4, name: 'C' }] } };
    pro.tracks.push({ id: 'tr_2', name: 'keys', kind: 'notes', instrument: 'piano', volume: 1, pan: 0, mute: false, clips: [], notes: [{ id: 'n1', b: 0, d: 1, m: 64, v: 0.8 }], fx: [{ type: 'reverb', on: true, mix: 0.3, size: 0.6 }], auto: {} },
      { id: 'tr_3', name: 'beat', kind: 'notes', kit: '808', volume: 1, pan: 0, mute: false, clips: [], notes: [], pattern: { steps: 16, rows: { kick: [1] }, from: 0, bars: 4 }, fx: [], auto: {} });
    DATA['music.project.get'] = { project: pro };
    DATA['music.edit'] = { project: pro, results: [{}] };
    const m = await import('../../ui/music/index.js');
    m.install();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); // closes the sheet the first test left open
    m.open({ projectId: 'mp_pro12345' });
    for (let i = 0; i < 6; i++) await tick();
    const tab = (k) => [...document.querySelectorAll('.ms-tabbtn')].find((b) => b.textContent === k);
    expect(document.querySelectorAll('.ms-tabbtn')).toHaveLength(5);
    for (const [name, sel] of [['Song', '.ms-facts'], ['Piano roll', '.ms-roll-cv'], ['Beat maker', '.ms-step'], ['Mixer', '.ms-strip']]) {
      tab(name).click();
      for (let i = 0; i < 3; i++) await tick();
      expect(document.querySelector(sel), name).toBeTruthy();
      expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    }
    expect(document.querySelectorAll('.ms-strip')).toHaveLength(4);
    tab('Beat maker').click();
    for (let i = 0; i < 3; i++) await tick();
    document.querySelectorAll('.ms-step')[1].click();
    await tick(); await tick();
    expect(calls.find(([t]) => t === 'music.edit')?.[1].ops[0]).toMatchObject({ op: 'step', track: 'tr_3', row: 'kick', step: 1 });
    expect(errors).toEqual([]);
    DATA['music.project.get'] = { project: PROJECT };
    DATA['music.edit'] = { project: PROJECT, results: [{}] };
  });
});

describe('3D models panel', () => {
  it('lists models with export links and says when 3D cannot show, no raw key', async () => {
    const m = await import('../../ui/three/index.js');
    m.install();
    m.open();
    for (let i = 0; i < 6; i++) await tick();
    const links = [...document.querySelectorAll('.th-export a')].map((a) => a.getAttribute('href'));
    expect(links).toHaveLength(3);
    expect(links.join(' ')).toMatch(/format=glb.*format=obj.*format=stl/);
    expect(shown()).toContain('cadeira');
    expect(shown().match(RAW)?.[0] ?? null).toBeNull();
    expect(errors).toEqual([]);
  });
});
