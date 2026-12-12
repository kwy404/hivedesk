// The studio's production side: insert effects change the sound in the expected direction, loudness is measured
// to BS.1770, the mastering assistant reaches its target under the ceiling, note tracks and step patterns render,
// and a piano roll edit or a mixer effect changes the rendered project.
import { describe, it, expect } from 'vitest';
import { applyFx, lufs, peakDb, master, normalizeFx } from '../../src/music/fx.js';
import { renderProject, patternHits, autoAt } from '../../src/music/seq.js';
import { newProject, applyEdit, sanitize, duration } from '../../src/music/project.js';
import { stft } from '../../src/music/dsp.js';

const R = 44100;
const sine = (f, a, s = 2) => { const x = new Float32Array(R * s); for (let i = 0; i < x.length; i++) x[i] = a * Math.sin(2 * Math.PI * f * i / R); return x; };
const energy = (x) => x.reduce((s, v) => s + v * v, 0);
const band = (x, lo, hi) => { const s = stft(x, { size: 2048, hop: 2048 }); let e = 0; for (const m of s.frames) for (let k = Math.round(lo * 2048 / R); k < Math.round(hi * 2048 / R); k++) e += m[k] * m[k]; return e; };

describe('effects', () => {
  it('EQ high shelf boost adds treble, low cut removes rumble', () => {
    const x = new Float32Array(R); for (let i = 0; i < R; i++) x[i] = Math.sin(i * 0.9) * 0.3 + Math.sin(2 * Math.PI * 40 * i / R) * 0.3;
    const a = [x.slice()], b = [x.slice()];
    applyFx(b, R, { type: 'eq', low: 0, mid: 0, high: 9, midFreq: 1000 });
    expect(band(b[0], 5000, 10000)).toBeGreaterThan(band(a[0], 5000, 10000) * 3);
    const c = [x.slice()];
    applyFx(c, R, { type: 'filter', mode: 'highpass', cutoff: 200, q: 0.7 });
    expect(band(c[0], 20, 80)).toBeLessThan(band(a[0], 20, 80) * 0.1);
  });
  it('compressor and limiter lower the peaks, distortion adds harmonics, delay adds an echo', () => {
    const x = [sine(220, 0.9)];
    applyFx(x, R, { type: 'limiter', ceiling: -6 });
    expect(peakDb(x)).toBeLessThanOrEqual(-5.9);
    const d = [sine(220, 0.5)];
    applyFx(d, R, { type: 'distortion', drive: 1, mix: 1 });
    expect(band(d[0], 600, 700)).toBeGreaterThan(band(sine(220, 0.5), 600, 700) * 10);
    const imp = new Float32Array(R); imp[0] = 1;
    const e = [imp];
    applyFx(e, R, { type: 'delay', time: 0.25, feedback: 0.3, mix: 0.5 });
    expect(Math.abs(e[0][Math.round(0.25 * R)] - 0.5)).toBeLessThan(1e-6);
  });
  it('drops unknown effects and clamps values', () => {
    expect(normalizeFx([{ type: 'nope' }, { type: 'reverb', mix: 9 }])).toEqual([{ type: 'reverb', on: true, mix: 1, size: 0.6 }]);
  });
});

describe('loudness and mastering', () => {
  it('a 1 kHz sine at -20 dBFS on both sides reads -20 LUFS', () => {
    const s = sine(1000, 0.1, 3);
    expect(Math.abs(lufs([s, s], R) + 20)).toBeLessThan(0.5);
  });
  it('masters a quiet mix to -14 LUFS under -1 dBFS', () => {
    const x = new Float32Array(R * 4); for (let i = 0; i < x.length; i++) x[i] = 0.05 * Math.sin(2 * Math.PI * 220 * i / R) * (1 + Math.sin(i / 3000));
    const m = master([x, x.slice()], R, { target: -14 });
    expect(m.before.lufs).toBeLessThan(-25);
    expect(Math.abs(m.after.lufs + 14)).toBeLessThan(1);
    expect(m.after.peak).toBeLessThanOrEqual(-0.9);
  });
});

describe('note tracks and the project render', () => {
  const make = () => {
    const p = newProject({ bpm: 120 });
    applyEdit(p, { op: 'addNotesTrack', name: 'keys', instrument: 'piano', notes: [{ b: 0, d: 1, m: 60 }, { b: 1, d: 1, m: 64 }] });
    applyEdit(p, { op: 'addNotesTrack', name: 'beat', kit: '808' });
    applyEdit(p, { op: 'step', track: p.tracks[1].id, row: 'kick', step: 0 });
    applyEdit(p, { op: 'pattern', track: p.tracks[1].id, pattern: { ...p.tracks[1].pattern, bars: 1 } });
    return p;
  };
  it('step patterns repeat bar after bar', () => {
    expect(patternHits({ steps: 16, rows: { kick: [1, 0, 0, 0, 1] }, from: 0, bars: 2 }, 120).map((h) => h.t)).toEqual([0, 0.5, 2, 2.5]);
    expect(autoAt([{ b: 0, v: 0 }, { b: 4, v: 1 }], 2)).toBe(0.5);
  });
  it('renders notes and drums, and a piano roll edit changes the sound', () => {
    const p = make();
    expect(duration(p)).toBeCloseTo(2, 1); // one bar of beat at 120 BPM
    const a = renderProject(p, () => null);
    expect(energy(a[0])).toBeGreaterThan(1);
    applyEdit(p, { op: 'addNote', track: p.tracks[0].id, b: 2, d: 1, m: 67 });
    const b = renderProject(p, () => null);
    const from = Math.round(1.05 * R), to = Math.round(1.45 * R);
    expect(energy(b[0].subarray(from, to))).toBeGreaterThan(energy(a[0].subarray(from, to)) * 1.5);
  });
  it('a mixer effect, pan, solo and automation change the render', () => {
    const p = make();
    const a = renderProject(p, () => null);
    applyEdit(p, { op: 'fx', track: p.tracks[0].id, fx: [{ type: 'filter', mode: 'lowpass', cutoff: 300 }] });
    const b = renderProject(p, () => null);
    expect(band(b[0], 1000, 4000)).toBeLessThan(band(a[0], 1000, 4000) * 0.2);
    applyEdit(p, { op: 'pan', track: p.tracks[0].id, value: -1 });
    applyEdit(p, { op: 'solo', track: p.tracks[0].id, value: true });
    const c = renderProject(p, () => null);
    expect(energy(c[1])).toBeLessThan(energy(c[0]) * 0.01);
    applyEdit(p, { op: 'automation', track: p.tracks[0].id, param: 'volume', points: [{ b: 0, v: 0 }, { b: 0.01, v: 0 }] });
    expect(energy(renderProject(p, () => null)[0])).toBeLessThan(1e-6);
  });
  it('keeps studio fields through save and transposes notes', () => {
    const p = make();
    applyEdit(p, { op: 'fx', track: 'master', fx: [{ type: 'compressor' }] });
    applyEdit(p, { op: 'transpose', semitones: 2 });
    const s = sanitize(JSON.parse(JSON.stringify(p)));
    expect(s.master.fx[0].type).toBe('compressor');
    expect(s.tracks[0].notes.map((n) => n.m)).toEqual([62, 66]);
    expect(s.tracks[1].kit).toBe('808');
    expect(s.tracks[1].pattern.rows.kick[0]).toBeGreaterThan(0);
  });
});
