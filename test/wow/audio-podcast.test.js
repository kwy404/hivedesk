import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readWav, writeWav, resample, pitchUp, joinPieces, medianPitch, envelope } from '../../src/wow/audio.js';
import { itemStore, excerpts, ground, overlap } from '../../src/wow/common.js';
import { createPodcasts, parseScript, pickHosts, passWindow, RATE } from '../../src/wow/podcast.js';

const sine = (hz, seconds, rate = 22050, amp = 0.4) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wow-'));

describe('audio helpers', () => {
  it('writes and reads a WAV, resamples and joins with pauses', () => {
    const s = sine(220, 0.5, 16000);
    const w = readWav(writeWav(s, 16000));
    expect(w.rate).toBe(16000);
    expect(w.samples.length).toBe(8000);
    expect(resample(s, 16000, 22050).length).toBe(11025);
    const j = joinPieces([s, s], 16000, 500);
    expect(j.length).toBe(16000 + 8000);
  });
  it('finds the pitch of a voice and raises it', () => {
    expect(Math.abs(medianPitch(sine(150, 1, 16000), 16000) - 150)).toBeLessThan(6);
    const up = pitchUp(sine(150, 1, 16000), 1.2);
    expect(Math.abs(medianPitch(up, 16000) - 180)).toBeLessThan(8);
    expect(Math.abs(envelope(sine(100, 1, 16000), 16000, 30).length - 30)).toBeLessThanOrEqual(1);
  });
});

describe('podcast script', () => {
  it('reads JSON or "Ana: ..." lines and checks citations against the excerpts', () => {
    const list = excerpts([{ name: 'bio.pdf', text: 'Photosynthesis makes glucose from light, water and carbon dioxide in the chloroplasts. The Krebs cycle happens in the mitochondria and releases energy.' }], 90);
    expect(list.length).toBe(2);
    const lines = parseScript('Ana: Photosynthesis makes glucose from light in the chloroplasts [1]\nLeo: And dragons breathe fire on mountains.');
    expect(lines.map((l) => l.host)).toEqual(['A', 'B']);
    const g = ground(lines, list);
    expect(g[0].grounded).toBe(true);
    expect(g[0].cites).toEqual([1]);
    expect(g[1].grounded).toBe(false);
    expect(overlap('mitochondria releases energy', list[1].text)).toBeGreaterThan(0.5);
  });
  it('picks two voices, or one voice and the same voice pitched higher', () => {
    expect(pickHosts([{ id: 'a', locale: 'pt-BR' }, { id: 'b', locale: 'pt-BR' }], 'pt-BR')).toMatchObject({ A: { voice: 'a' }, B: { voice: 'b' } });
    expect(pickHosts([{ id: 'a', locale: 'en' }], 'en').B).toMatchObject({ voice: 'a', pitch: 1.14 });
    expect(pickHosts([], 'en')).toBeNull();
    expect(passWindow([{ n: 1, text: 'x' }, { n: 2, text: 'y' }], 3).length).toBeGreaterThan(0);
  });
});

describe('podcast episode with fakes', () => {
  const material = Array.from({ length: 8 }, (_, i) => `Fact ${i}: the mitochondria number ${i} produces energy for the cell through respiration and oxygen.`).join(' ');
  const fakeAsk = async ({ messages }) => {
    if (/listener stopped/.test(messages[0].content)) return { text: '{"text":"The mitochondria produce energy for the cell.","cites":[1]}' };
    const lines = Array.from({ length: 8 }, (_, i) => ({ host: i % 2 ? 'B' : 'A', text: `Line ${Math.random().toString(36).slice(2, 6)} the mitochondria produces energy for the cell through respiration.`, cites: [1] }));
    return { text: JSON.stringify({ lines }) };
  };
  // each spoken line is 2 s of a tone; the second voice a different tone
  const speak = async (d) => writeWav(sine(d.voice === 'v2' ? 200 : 120, 2, 22050), 22050);

  it('makes about the asked length with two voices, cites, MP3 through ffmpeg, then answers a question', async () => {
    const home = tmp();
    const store = itemStore(home, 'podcasts', 'pc');
    const ff = [];
    const live = [];
    const p = createPodcasts({ store, ask: fakeAsk, speak, voices: async () => [{ id: 'v1', locale: 'en' }, { id: 'v2', locale: 'en' }], ffmpeg: () => '/bin/ffmpeg', runFfmpeg: async (bin, args) => { ff.push(args); fs.writeFileSync(args[args.length - 1], 'ID3'); }, check: () => ({ blocked: false }), live: (t, d) => live.push(t) });
    const { id } = p.make({ sources: [{ name: 'cell.pdf', text: material }], minutes: 0.5, lang: 'en' });
    while (store.get(id).state !== 'done' && store.get(id).state !== 'error') await new Promise((r) => setTimeout(r, 5));
    const item = store.get(id);
    expect(item.error).toBeNull();
    expect(item.seconds).toBeGreaterThan(30 * 0.9);
    expect(item.seconds).toBeLessThan(30 * 1.25);
    expect(item.hostsUsed).toEqual(['A', 'B']);
    expect(item.lines.every((l) => l.grounded)).toBe(true);
    const w = readWav(fs.readFileSync(store.file(id, 'podcast.wav')));
    expect(w.rate).toBe(RATE);
    expect(Math.abs(w.seconds - item.seconds)).toBeLessThan(0.2);
    expect(item.mp3).toBe(true);
    expect(ff[0]).toContain('libmp3lame');
    expect(live).toContain('wow.podcast.done');
    const a = await p.ask({ id, question: 'What do mitochondria do?', at: 5 });
    expect(a.text).toMatch(/energy/);
    expect(a.grounded).toBe(true);
    expect(fs.existsSync(store.file(id, 'answer-1.wav'))).toBe(true);
  });

  it('says what is missing: no voice for the language, no model', async () => {
    const home = tmp();
    const store = itemStore(home, 'podcasts', 'pc');
    const p = createPodcasts({ store, ask: fakeAsk, speak, voices: async () => [], check: () => ({ blocked: false }) });
    const { id } = p.make({ sources: [{ name: 'a', text: material }], minutes: 1, lang: 'fr' });
    while (store.get(id).state !== 'error') await new Promise((r) => setTimeout(r, 5));
    expect(store.get(id).error).toMatchObject({ code: 'needs_install', what: 'voice' });
    expect(() => createPodcasts({ store, ask: null, speak, voices: async () => [] }).make({ sources: [{ name: 'a', text: material }] })).toThrow(/model/);
    expect(createPodcasts({ store, ask: fakeAsk, speak, voices: async () => [], check: () => ({ blocked: true, rule: 'x' }) }).make({ sources: [{ name: 'a', text: material }] })).toEqual({ refused: true, rule: 'x' });
  });
});
