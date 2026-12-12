// The music maker: requests read in several languages, the written piece follows the key and the sections, and the
// rendered audio is real sound of the asked length (not silence, not clipped).
import { describe, it, expect } from 'vitest';
import { readPrompt, compose, render, makeMusic, rng } from '../../src/music/compose.js';
import { encodeWav, decodeWav, audioStats } from '../../src/music/wav.js';

const pc = (m, root) => ((m - root) % 12 + 12) % 12;

describe('reading the request', () => {
  it('finds mood, style, tempo, length and key in plain words', () => {
    const a = readPrompt('faça uma música calma de 20 segundos');
    expect(a).toMatchObject({ mood: 'calm', seconds: 20, minor: false });
    expect(a.bpm).toBeLessThan(90);
    const b = readPrompt('epic trailer music 120 bpm, 1 minute, in D minor');
    expect(b).toMatchObject({ mood: 'epic', bpm: 120, seconds: 60, root: 2, minor: true });
    expect(readPrompt('musica triste em la menor').root).toBe(9);
    expect(readPrompt('lofi para estudar').style).toBe('lofi');
    expect(readPrompt('ein trauriges Lied').mood).toBe('sad');
    expect(readPrompt('грустная музыка').mood).toBe('sad');
    expect(readPrompt('穏やかな音楽').mood).toBe('calm');
    expect(readPrompt('rock rapido').bpm).toBeGreaterThan(130);
  });
  it('keeps numbers in range and honors explicit choices', () => {
    expect(readPrompt('x', { seconds: 9999 }).seconds).toBe(300);
    expect(readPrompt('x', { bpm: 10 }).bpm).toBe(50);
    expect(readPrompt('happy', { mood: 'dark', style: 'ambient' })).toMatchObject({ mood: 'dark', style: 'ambient', drums: false });
    expect(readPrompt('same words').seed).toBe(readPrompt('same words').seed);
  });
});

describe('the written piece', () => {
  it('has sections, chords, a melody in the key and drums where the style has them', () => {
    const spec = readPrompt('happy acoustic song 40 seconds', { seed: 7 });
    const p = compose(spec);
    expect(p.sections.map((s) => s.name)).toEqual(expect.arrayContaining(['intro', 'a', 'b']));
    expect(p.parts.chords.length).toBeGreaterThan(20);
    expect(p.parts.melody.length).toBeGreaterThan(10);
    expect(p.parts.drums.length).toBeGreaterThan(20);
    const scale = spec.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
    const inKey = p.parts.melody.filter((n) => scale.includes(pc(n.midi, spec.root))).length;
    expect(inKey / p.parts.melody.length).toBeGreaterThan(0.95);
    // the melody waits for the intro
    expect(Math.min(...p.parts.melody.map((n) => n.t))).toBeGreaterThanOrEqual(p.sections[1].bar * p.beat * 4 - 1e-6);
  });
  it('the same seed writes the same piece, another seed another one', () => {
    const s = readPrompt('calm', { seed: 1 });
    expect(compose(s)).toEqual(compose(s));
    expect(compose({ ...s, seed: 2 }).parts.melody).not.toEqual(compose(s).parts.melody);
    const r = rng(5);
    expect(r()).toBeGreaterThanOrEqual(0);
  });
});

describe('the sound', () => {
  it('renders the exact length, not silent, under full scale, for every style', () => {
    for (const style of ['piano', 'lofi', 'acoustic', 'ambient', 'electronic', 'rock', 'orchestral']) {
      const m = makeMusic('test', { seconds: 6, style, seed: 3, rate: 22050 });
      expect(m.mix[0].length).toBe(6 * 22050);
      const st = audioStats(m.mix, m.rate);
      expect(st.peak).toBeLessThanOrEqual(1);
      expect(st.peak).toBeGreaterThan(0.3);
      expect(st.rmsDb).toBeGreaterThan(-35);
      expect(st.silentShare).toBeLessThan(0.2);
    }
  });
  it('each part is its own stereo stem and the WAV round trips', () => {
    const spec = readPrompt('lofi', { seconds: 5, seed: 9 });
    const out = render(compose(spec), { rate: 16000 });
    expect(Object.keys(out.stems).sort()).toEqual(['bass', 'chords', 'drums', 'melody']);
    const wav = encodeWav(out.mix, 16000);
    const back = decodeWav(wav);
    expect(back.rate).toBe(16000);
    expect(back.channels).toHaveLength(2);
    expect(back.channels[0].length).toBe(5 * 16000);
    expect(Math.abs(back.channels[0][4000] - out.mix[0][4000])).toBeLessThan(1e-3);
  });
});
