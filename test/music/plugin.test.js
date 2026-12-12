// The music engine commands with a stand-in server and a stand-in ffmpeg: generate opens a project with one track
// per part, import reads WAV and asks for ffmpeg for other files, edits are saved, exports are real WAV (and MP3
// through ffmpeg), the content check runs on the request, and other people on the network are refused.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { registerMusic, createMusicStore } from '../../src/music/plugin.js';
import { generateWavs } from '../../src/music/worker.js';
import { encodeWav, decodeWav, audioStats } from '../../src/music/wav.js';

let home;
let cmds;
let routes;
let ffmpegCalls;
const server = { command: (n, fn) => { cmds[n] = fn; }, route: (m, p, fn) => { routes[`${m} ${p}`] = fn; } };
const call = (n, d = {}) => cmds[n](d);

/** A stand-in ffmpeg: writes a WAV for conversions and an "MP3" (ID3 header) for exports. */
function fakeSpawn(bin, args) {
  ffmpegCalls.push(args);
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  const out = args[args.length - 1];
  setTimeout(() => {
    if (out.endsWith('.mp3')) fs.writeFileSync(out, Buffer.concat([Buffer.from('ID3\x04\x00\x00'), Buffer.alloc(500)]));
    else fs.writeFileSync(out, encodeWav([new Float32Array(8000).fill(0.3)], 8000));
    child.emit('close', 0);
  }, 5);
  return child;
}

function setup({ ffmpeg = null } = {}) {
  cmds = {}; routes = {}; ffmpegCalls = [];
  return registerMusic({ server, store: createMusicStore(home), ffmpeg: () => ffmpeg, spawnImpl: fakeSpawn, generate: async (t, o) => generateWavs(t, { ...o, rate: 22050 }),
    video: { install: async (d) => ({ what: d.what, needsConsent: !d.yes }) } });
}

beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'music-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

describe('music commands', () => {
  it('status says the composer is procedural and why no neural model ships', async () => {
    setup();
    const st = await call('music.status');
    expect(st.composer).toEqual({ kind: 'procedural', ready: true });
    expect(st.neural.available).toBe(false);
    expect(st.neural.checked.length).toBeGreaterThan(0);
    expect(st.moods).toContain('calm');
    expect(await call('music.install', { yes: false })).toMatchObject({ what: 'ffmpeg', needsConsent: true });
  });

  it('generates a piece that opens in the studio as tracks, then cut, fade and export WAV', async () => {
    const m = setup();
    const g = await call('music.generate', { prompt: 'uma musica calma de 8 segundos com bateria', style: 'lofi' });
    expect(g.seconds).toBe(8);
    expect(g.stems.map((s) => s.part).sort()).toEqual(['bass', 'chords', 'drums', 'melody']);
    const wav = decodeWav(fs.readFileSync(m.store.audioPath(g.audioId)));
    expect(wav.channels[0].length / wav.rate).toBeCloseTo(8, 2);
    expect(audioStats(wav.channels, wav.rate).rmsDb).toBeGreaterThan(-35);
    const { project } = await call('music.project.get', { id: g.projectId });
    expect(project.tracks).toHaveLength(4);
    expect(project.bpm).toBe(g.spec.bpm);
    // cut every track at 4 s, remove the right halves, fade out the left halves
    const ops = [];
    for (const t of project.tracks) ops.push({ op: 'cut', clip: t.clips[0].id, at: 4 });
    const cut = await call('music.edit', { id: project.id, ops });
    const edits = [];
    cut.results.forEach((r) => { edits.push({ op: 'removeClip', clip: r.right }, { op: 'fade', clip: r.left, out: 1 }); });
    const done = await call('music.edit', { id: project.id, ops: edits });
    expect(done.project.tracks.every((t) => t.clips.length === 1 && t.clips[0].fadeOut === 1)).toBe(true);
    const ex = await call('music.export', { id: project.id, format: 'wav' });
    expect(ex).toMatchObject({ mime: 'audio/wav', seconds: 4 });
    const out = decodeWav(fs.readFileSync(m.store.exportPath(ex.fileId)));
    expect(out.channels[0].length).toBe(4 * 44100);
    const tail = out.channels.map((c) => c.subarray(c.length - 400));
    expect(audioStats(tail, 44100).peak).toBeLessThan(0.02); // faded out
    expect((await call('music.project.list')).projects[0]).toMatchObject({ id: project.id, tracks: 4, seconds: 4 });
  });

  it('refuses a blocked request without making anything', async () => {
    setup();
    const r = await call('music.generate', { prompt: 'sexual content with a child' });
    expect(r).toMatchObject({ refused: true, rule: 'minors' });
  });

  it('imports a WAV at once and asks for ffmpeg for an MP3 until it is there', async () => {
    setup();
    const b64 = Buffer.from(encodeWav([new Float32Array(16000).fill(0.2)], 16000)).toString('base64');
    const a = await call('music.import', { name: 'voz.wav', base64: b64 });
    expect(a.seconds).toBeCloseTo(1, 2);
    expect(a.peaks.length).toBeGreaterThan(10);
    const mp3 = Buffer.from('ID3 not really an mp3').toString('base64');
    expect(await call('music.import', { name: 'song.mp3', base64: mp3 })).toMatchObject({ needsInstall: true, what: 'ffmpeg' });
    setup({ ffmpeg: '/bin/ffmpeg' });
    const b = await call('music.import', { name: 'song.mp3', base64: mp3 });
    expect(b.seconds).toBeCloseTo(1, 2);
    expect(ffmpegCalls[0]).toEqual(expect.arrayContaining(['-ar', '44100', '-ac', '2']));
  });

  it('exports MP3 through ffmpeg, only the loop when asked', async () => {
    setup({ ffmpeg: '/bin/ffmpeg' });
    const a = await call('music.import', { name: 'a.wav', base64: Buffer.from(encodeWav([new Float32Array(44100 * 3).fill(0.2)], 44100)).toString('base64') });
    const p = await call('music.project.new', { name: 'Minha faixa' });
    await call('music.edit', { id: p.id, ops: [{ op: 'addTrack', audio: a.audioId, length: a.seconds }, { op: 'loop', on: true, start: 1, end: 2 }] });
    const ex = await call('music.export', { id: p.id, format: 'mp3', range: 'loop' });
    expect(ex).toMatchObject({ mime: 'audio/mpeg', name: 'Minha faixa.mp3', seconds: 1 });
    expect(ffmpegCalls.at(-1)).toEqual(expect.arrayContaining(['libmp3lame']));
    const wavEx = await call('music.export', { id: p.id, format: 'wav' });
    expect(wavEx.seconds).toBe(3);
  });

  it('saves a project from the window and rejects unknown audio and people on the network', async () => {
    setup();
    const p = await call('music.project.new', {});
    p.tracks.push({ id: 't1', name: 'x', volume: 1, clips: [{ id: 'c1', audio: 'au_unknown0', start: 0, length: 1 }] });
    const { project } = await call('music.project.save', { project: p });
    expect(project.tracks[0].clips).toHaveLength(0);
    await expect(call('music.edit', { id: p.id, ops: [{ op: 'addTrack', audio: 'au_unknown0', length: 1 }] })).rejects.toMatchObject({ code: 'not_found' });
    await expect(call('music.project.get', { id: 'mp_nothere00' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(call('music.status', { as: 'peer' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(routes['GET /api/music/audio']).toBeTypeOf('function');
  });
});
