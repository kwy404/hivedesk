// Song analysis on synthetic signals of known content: the tempo of click tracks, the key and chords of known
// progressions, a known melody transcribed to MIDI notes, the bass line, drum hits, sections of a composed piece,
// and the beat grid the video editor uses.
import { describe, it, expect } from 'vitest';
import * as A from '../../src/music/analyze.js';
import { makeMusic } from '../../src/music/compose.js';
import { clickTrack, chordTrack, melodyTrack, ODE, RATE } from './signals.js';

describe('tempo and beats', () => {
  for (const bpm of [128, 92, 174]) {
    it(`finds ${bpm} BPM in a click track and a beat on every click`, () => {
      const r = A.analyzeAudio([clickTrack(bpm, 16)], RATE, { parts: [] });
      expect(Math.abs(r.bpm - bpm)).toBeLessThan(1);
      const gaps = r.beats.slice(1).map((b, i) => b - r.beats[i]);
      const typical = gaps.sort((a, b) => a - b)[gaps.length >> 1];
      expect(Math.abs(typical - 60 / bpm)).toBeLessThan(0.03);
    });
  }
  it('beatsOf gives times on the clicks (for cuts on the beat)', () => {
    const r = A.beatsOf(A.prepare([clickTrack(120, 10)], RATE), A.RATE);
    expect(Math.abs(r.bpm - 120)).toBeLessThan(1);
    const off = r.beats.map((b) => Math.abs(((b - 0.1) % 0.5 + 0.5) % 0.5)).map((d) => Math.min(d, 0.5 - d));
    expect(Math.max(...off.slice(1, -1))).toBeLessThan(0.05);
  });
});

describe('key and chords', () => {
  it('D major from D G A D', () => {
    const r = A.analyzeAudio([chordTrack([[2, 'maj'], [7, 'maj'], [9, 'maj'], [2, 'maj']], 0.5)], RATE, { parts: ['chords'] });
    expect(r.key.name).toBe('D');
    const names = r.chords.map((c) => c.name);
    expect(names.slice(0, 4)).toEqual(['D', 'G', 'A', 'D']);
  });
  it('A minor from Am Dm E Am', () => {
    const r = A.analyzeAudio([chordTrack([[9, 'min'], [2, 'min'], [4, 'maj'], [9, 'min']], 0.5)], RATE, { parts: ['chords'] });
    expect(r.key.name).toBe('Am');
    expect(r.chords.map((c) => c.name).slice(0, 4)).toEqual(['Am', 'Dm', 'E', 'Am']);
  });
});

describe('notes', () => {
  it('transcribes a known melody to the same MIDI notes and onsets', () => {
    const got = A.transcribeMelody(A.prepare([melodyTrack(ODE)], RATE));
    const acc = A.noteAccuracy(ODE, got);
    expect(acc.f).toBeGreaterThanOrEqual(0.9);
  });
  it('transcribes a bass line', () => {
    const line = [40, 43, 45, 38].map((m, i) => ({ t: 0.2 + i * 0.6, dur: 0.55, midi: m }));
    const got = A.transcribeBass(A.prepare([melodyTrack(line, { inst: 'bass' })], RATE));
    expect(A.noteAccuracy(line, got, { tol: 0.08 }).f).toBeGreaterThanOrEqual(0.75);
  });
  it('finds kick and snare hits', () => {
    const x = clickTrack(120, 6);
    const hits = A.transcribeDrums(A.prepare([x], RATE));
    const kicks = hits.filter((h) => h.kind === 'kick');
    expect(kicks.length).toBeGreaterThanOrEqual(10);
    expect(kicks.length).toBeLessThanOrEqual(13);
  });
});

describe('a composed piece', () => {
  it('tempo, key and a section change near the real one', () => {
    const m = makeMusic('rock song 120 bpm in E minor 40 seconds', { seed: 1 });
    const r = A.analyzeAudio(m.mix, 44100, { parts: ['sections'] });
    expect(Math.abs(r.bpm - 120)).toBeLessThan(1.5);
    expect(r.key.name).toBe('Em');
    const bar = 2;
    const truth = m.piece.sections.slice(1).map((s) => s.bar * bar);
    const found = r.sections.slice(1).map((s) => s.s);
    expect(found.length).toBeGreaterThan(0);
    expect(truth.some((t) => found.some((f) => Math.abs(f - t) < 2.1))).toBe(true);
  });
});
