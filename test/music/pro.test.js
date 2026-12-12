// The studio's analysis and remake commands with a stand-in server; the heavy jobs run in process (the same code
// the worker thread runs). A composed piece of known tempo and key is analysed into stems and note tracks, then
// remade by words (slower, another key, trap drums, no voice), songs by name open public domain notes or offer the
// three choices, MIDI goes out and back in, and the export changes with a piano roll edit and a mixer effect.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerMusic, createMusicStore } from '../../src/music/plugin.js';
import { generateWavs, analyzeJob, renderJob, stretchJob } from '../../src/music/worker.js';
import { decodeWav } from '../../src/music/wav.js';

let home, cmds, api;
const server = { command: (n, fn) => { cmds[n] = fn; }, route: () => {} };
const call = (n, d = {}) => cmds[n](d);
const job = (name, data, onProgress) => ({ analyze: analyzeJob, render: renderJob, stretch: stretchJob })[name](data, onProgress);
const generated = [];

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'music-pro-'));
  cmds = {};
  api = registerMusic({ server, store: createMusicStore(home), job, generate: async (t, o) => { generated.push([t, o]); return generateWavs(t, { ...o, rate: 44100 }); },
    fetchImpl: async () => ({ ok: false, status: 503 }) });
});
afterAll(() => { fs.rmSync(home, { recursive: true, force: true }); });

describe('analysis to a project', () => {
  let analysed;
  it('finds the tempo and key of a composed piece and opens stems and notes', async () => {
    const g = await call('music.generate', { prompt: 'rock 120 bpm in E minor', seconds: 12, seed: 3, project: false });
    analysed = await call('music.analyze', { audioId: g.audioId });
    expect(Math.abs(analysed.analysis.bpm - 120)).toBeLessThan(1.5);
    expect(analysed.analysis.key.name).toBe('Em');
    expect(analysed.stems.map((s) => s.part)).toEqual(['vocals', 'drums', 'bass', 'other']);
    const p = (await call('music.project.get', { id: analysed.projectId })).project;
    expect(p.bpm).toBe(120);
    expect(p.tracks.filter((t) => t.kind === 'notes').length).toBeGreaterThanOrEqual(3);
    expect(p.tracks.find((t) => t.role === 'original').mute).toBe(true);
  }, 120000);
  it('slower, another key, trap drums and no voice', async () => {
    let r = await call('music.remake', { id: analysed.projectId, prompt: 'deixa mais lento' });
    expect(r.project.bpm).toBe(102);
    const vocals = r.project.tracks.find((t) => t.role === 'vocals');
    expect(vocals.clips[0].length).toBeGreaterThan(13.5);
    const w = decodeWav(fs.readFileSync(path.join(home, 'music', 'audio', `${vocals.clips[0].audio}.wav`)));
    expect(w.channels[0].length / w.rate).toBeGreaterThan(13.5);
    r = await call('music.remake', { id: analysed.projectId, prompt: 'muda o tom pra Dm' });
    expect(r.changed).toContain('key:Dm');
    r = await call('music.remake', { id: analysed.projectId, prompt: 'troca a bateria por trap e tira a voz' });
    expect(r.project.tracks.find((t) => t.role === 'remake-drums').kit).toBe('808');
    expect(r.project.tracks.find((t) => t.role === 'vocals').mute).toBe(true);
    expect(r.project.tracks.find((t) => t.role === 'drums' && t.kind !== 'notes').mute).toBe(true);
  }, 120000);
  it('an original piece in the mood of the analysed song', async () => {
    const o = await call('music.original', { projectId: analysed.projectId, seconds: 8 });
    expect(o.original).toBe(true);
    expect(o.projectId).toBeTruthy();
    expect(generated.at(-1)[1].bpm).toBe(102);
  }, 60000);
});

describe('songs by name', () => {
  it('a public domain piece opens with its notes and the asked arrangement', async () => {
    const r = await call('music.song', { prompt: 'Fur Elise versao trap' });
    expect(r.kind).toBe('pd');
    expect(r.piece.title).toMatch(/Elise/);
    const p = (await call('music.project.get', { id: r.projectId })).project;
    expect(p.tracks.some((t) => t.kit === '808')).toBe(true);
    expect(p.tracks.filter((t) => t.kind === 'notes' && !t.kit).every((t) => t.instrument === 'bell' || t.instrument === 'pad' || t.instrument === 'subpad')).toBe(true);
  });
  it('a modern song gets the three choices, never its notes', async () => {
    const r = await call('music.song', { prompt: 'Beatles In My Life' });
    expect(r).toMatchObject({ kind: 'named', choices: ['import', 'hum', 'original'] });
    expect(r.projectId).toBeUndefined();
    const o = await call('music.original', { name: 'Beatles In My Life', seconds: 8 });
    expect(o.reference.source).toBe('rules');
    expect(o.audioId).toBeTruthy();
  }, 60000);
  it('arranges a played melody', async () => {
    const r = await call('music.arrange', { notes: [60, 64, 67, 72].map((m, i) => ({ b: i, d: 1, m })), bpm: 100, style: 'lofi' });
    const p = (await call('music.project.get', { id: r.projectId })).project;
    expect(p.tracks.map((t) => t.role)).toEqual(['melody', 'chords', 'bass', 'drums']);
  });
  it('the online sheet music search says when it cannot reach the library', async () => {
    await expect(call('music.pd.search', { q: 'bach' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(call('music.pd.fetch', { url: 'https://example.com/x.mid' })).rejects.toMatchObject({ code: 'bad_request' });
  });
});

describe('MIDI, tabs, mastering and the export', () => {
  let id;
  it('MIDI out and back in', async () => {
    const r = await call('music.song', { prompt: 'Ode to Joy' });
    id = r.projectId;
    const ex = await call('music.midi.export', { id });
    const bytes = fs.readFileSync(path.join(home, 'music', 'exports', `${ex.fileId}.mid`));
    const back = await call('music.midi.import', { name: 'ode.mid', base64: bytes.toString('base64') });
    expect(back.tracks).toBeGreaterThan(0);
    const tab = await call('music.tabs', { id });
    expect(tab.text.split('\n')[0]).toMatch(/^e\|/);
  });
  it('a piano roll edit and a mixer effect change the exported WAV', async () => {
    const p0 = (await call('music.project.new', { name: 'x', bpm: 120 }));
    await call('music.edit', { id: p0.id, ops: [{ op: 'addNotesTrack', name: 'keys', instrument: 'piano', notes: [{ b: 0, d: 2, m: 60 }] }] });
    const read = async () => { const e = await call('music.export', { id: p0.id, format: 'wav' }); return decodeWav(fs.readFileSync(path.join(home, 'music', 'exports', `${e.fileId}.wav`))).channels[0]; };
    const a = await read();
    const p1 = (await call('music.project.get', { id: p0.id })).project;
    await call('music.edit', { id: p0.id, ops: [{ op: 'addNote', track: p1.tracks[0].id, b: 0, d: 2, m: 72 }, { op: 'fx', track: p1.tracks[0].id, fx: [{ type: 'distortion', drive: 1, mix: 1 }] }] });
    const b = await read();
    let diff = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) diff += Math.abs(a[i] - b[i]);
    expect(diff / a.length).toBeGreaterThan(0.01);
    const m = await call('music.master', { id: p0.id, target: -14 });
    expect(m.after.peak).toBeLessThanOrEqual(-0.9);
  }, 60000);
});
