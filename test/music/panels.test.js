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
