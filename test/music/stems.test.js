// The spectral stem split, tempo and pitch changes on synthetic mixes of known parts: the stems add back to the
// mix exactly, a centered lead lands in "vocals", a bass line in "bass", a side panned guitar in "other"; a
// stretched click track has the new tempo and a pitch shifted melody the new notes.
import { describe, it, expect } from 'vitest';
import { separate } from '../../src/music/stems.js';
import { timeStretch, pitchShift } from '../../src/music/stretch.js';
import * as A from '../../src/music/analyze.js';
import { voice, noiseGen } from '../../src/music/compose.js';
import { clickTrack, melodyTrack, ODE, RATE } from './signals.js';

const share = (stem, src) => { let a = 0, b = 0; for (let i = 0; i < src.length; i++) { a += stem[i] * src[i]; b += src[i] * src[i]; } return a / b; };

describe('stems', () => {
  const n = 5 * RATE;
  const lead = new Float32Array(n), bass = new Float32Array(n), side = new Float32Array(n);
  const nz = noiseGen(5);
  for (let i = 0; i < 10; i++) voice(lead, RATE, 'lead', { t: i * 0.5, dur: 0.45, midi: [72, 74, 76, 79][i % 4], vel: 0.5 }, nz);
  for (let i = 0; i < 5; i++) voice(bass, RATE, 'bass', { t: i, dur: 0.9, midi: [40, 43][i % 2], vel: 0.7 }, nz);
  for (let i = 0; i < 20; i++) voice(side, RATE, 'pluck', { t: i * 0.25, dur: 0.2, midi: [64, 67, 71, 67][i % 4], vel: 0.5 }, nz);
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = lead[i] + bass[i] + side[i]; R[i] = lead[i] + bass[i]; }
  const r = separate([L, R], RATE);
  it('adds back to the mix', () => {
    let err = 0, tot = 0;
    for (let i = 0; i < n; i++) { const s = r.stems.vocals[0][i] + r.stems.drums[0][i] + r.stems.bass[0][i] + r.stems.other[0][i]; err += (s - L[i]) ** 2; tot += L[i] ** 2; }
    expect(10 * Math.log10(err / tot)).toBeLessThan(-60);
  });
  it('puts each part where it belongs', () => {
    expect(share(r.stems.vocals[1], lead)).toBeGreaterThan(0.85);
    expect(share(r.stems.bass[1], bass)).toBeGreaterThan(0.85);
    expect(share(r.stems.other[0], side)).toBeGreaterThan(0.5);
    expect(r.method).toBe('spectral-hpss-center');
  });
});

describe('tempo and pitch', () => {
  it('slows a 120 BPM click track to 96 BPM', () => {
    const y = timeStretch([clickTrack(120, 12)], 0.8);
    expect(Math.abs(y[0].length / RATE - 15)).toBeLessThan(0.05);
    expect(Math.abs(A.analyzeAudio(y, RATE, { parts: [] }).bpm - 96)).toBeLessThan(1.5);
  });
  it('moves a melody up three semitones and keeps its length', () => {
    const x = melodyTrack(ODE.slice(0, 6));
    const y = pitchShift([x], 3);
    expect(y[0].length).toBe(x.length);
    const got = A.transcribeMelody(A.prepare(y, RATE));
    expect(A.noteAccuracy(ODE.slice(0, 6).map((n) => ({ ...n, midi: n.midi + 3 })), got, { tol: 0.06 }).f).toBeGreaterThanOrEqual(0.8);
  });
});
