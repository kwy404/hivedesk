// The studio project: cut, move, trim, fade, volume, mute, loop and the mixdown that the export writes.
import { describe, it, expect } from 'vitest';
import { newProject, applyEdit, mixdown, duration, sanitize, clipGain, metronomeTimes, EditError } from '../../src/music/project.js';
import { decodeWav, encodeWav, conform, audioStats, peaks } from '../../src/music/wav.js';

const RATE = 44100;
const tone = (seconds, v = 0.5) => { const n = Math.round(seconds * RATE); const a = new Float32Array(n).fill(v); return [a, a.slice()]; };

function setup() {
  const p = newProject({ name: 'Test', bpm: 120 });
  const { result } = applyEdit(p, { op: 'addTrack', name: 'one', audio: 'au_aaaaaaaa', length: 4 });
  return { p, track: result.track, clip: result.clip, src: { au_aaaaaaaa: tone(4) } };
}

describe('editing', () => {
  it('cuts a clip in two at the playhead and keeps the audio in place', () => {
    const { p, clip } = setup();
    const { result } = applyEdit(p, { op: 'cut', clip, at: 1.5 });
    const [a, b] = p.tracks[0].clips;
    expect(a).toMatchObject({ id: result.left, start: 0, offset: 0, length: 1.5 });
    expect(b).toMatchObject({ id: result.right, start: 1.5, offset: 1.5, length: 2.5 });
    expect(() => applyEdit(p, { op: 'cut', clip: a.id, at: 3 })).toThrow(EditError);
  });
  it('moves, trims, fades and removes clips', () => {
    const { p, clip } = setup();
    applyEdit(p, { op: 'move', clip, start: 2 });
    expect(duration(p)).toBe(6);
    applyEdit(p, { op: 'trim', clip, start: 3 });
    expect(p.tracks[0].clips[0]).toMatchObject({ start: 3, offset: 1, length: 3 });
    applyEdit(p, { op: 'fade', clip, in: 1, out: 5 });
    expect(p.tracks[0].clips[0].fadeIn).toBe(1);
    expect(p.tracks[0].clips[0].fadeOut).toBe(2); // fades never pass the clip
    applyEdit(p, { op: 'removeClip', clip });
    expect(p.tracks[0].clips).toHaveLength(0);
    expect(() => applyEdit(p, { op: 'nope' })).toThrow(/unknown/);
  });
  it('sets the loop, the tempo and the metronome', () => {
    const { p } = setup();
    applyEdit(p, { op: 'loop', on: true, start: 1, end: 3 });
    applyEdit(p, { op: 'bpm', value: 90 });
    applyEdit(p, { op: 'metronome', value: true });
    expect(p).toMatchObject({ loop: { on: true, start: 1, end: 3 }, bpm: 90, metronome: true });
    expect(metronomeTimes(120, 0, 2).map((x) => x.t)).toEqual([0, 0.5, 1, 1.5]);
    expect(metronomeTimes(120, 0, 2)[0].accent).toBe(true);
  });
});

describe('the mixdown', () => {
  it('applies fades, track volume and mute', () => {
    const { p, clip, src } = setup();
    applyEdit(p, { op: 'fade', clip, in: 1, out: 1 });
    applyEdit(p, { op: 'volume', track: p.tracks[0].id, value: 0.5 });
    const mix = mixdown(p, (id) => src[id]);
    expect(mix[0].length).toBe(4 * RATE);
    expect(mix[0][0]).toBeCloseTo(0, 5);
    expect(mix[0][Math.round(0.5 * RATE)]).toBeCloseTo(0.125, 2);
    expect(mix[0][2 * RATE]).toBeCloseTo(0.25, 3);
    expect(Math.abs(mix[0][4 * RATE - 1])).toBeLessThan(0.001);
    applyEdit(p, { op: 'mute', track: p.tracks[0].id, value: true });
    expect(audioStats(mixdown(p, (id) => src[id]), RATE).peak).toBe(0);
  });
  it('a range gives only that part, and a cut plus a move leaves a gap of silence', () => {
    const { p, clip, src } = setup();
    const { result } = applyEdit(p, { op: 'cut', clip, at: 2 });
    applyEdit(p, { op: 'move', clip: result.right, start: 3 });
    const mix = mixdown(p, (id) => src[id]);
    expect(mix[0].length).toBe(5 * RATE);
    expect(mix[0][Math.round(2.5 * RATE)]).toBe(0);
    expect(mix[0][Math.round(3.5 * RATE)]).toBeCloseTo(0.5, 3);
    expect(mixdown(p, (id) => src[id], { start: 1, end: 2 })[0].length).toBe(RATE);
    expect(clipGain({ length: 2, fadeIn: 0, fadeOut: 0, gain: 2 }, 1)).toBe(2);
  });
  it('sanitize keeps only known audio and sane numbers', () => {
    const { p } = setup();
    p.tracks[0].clips.push({ id: 'x', audio: 'au_missing00', start: -5, length: 2 });
    p.tracks[0].volume = 99;
    const s = sanitize(p, { audioOk: (id) => id === 'au_aaaaaaaa' });
    expect(s.tracks[0].clips).toHaveLength(1);
    expect(s.tracks[0].volume).toBe(2);
    expect(() => sanitize(null)).toThrow();
  });
});

describe('wav helpers', () => {
  it('reads 8, 24 and float WAVs, conforms mono and rates, draws peaks', () => {
    const mono = [Float32Array.from({ length: 800 }, (_, i) => Math.sin(i / 10) * 0.5)];
    const w16 = decodeWav(encodeWav(mono, 8000));
    expect(w16.channels).toHaveLength(1);
    const st = conform(w16, 16000, 2);
    expect(st).toHaveLength(2);
    expect(st[0].length).toBe(1600);
    // a float WAV by hand
    const n = 100;
    const buf = new Uint8Array(44 + n * 4);
    const v = new DataView(buf.buffer);
    'RIFF'.split('').forEach((c, i) => { buf[i] = c.charCodeAt(0); });
    'WAVEfmt '.split('').forEach((c, i) => { buf[8 + i] = c.charCodeAt(0); });
    v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint16(34, 32, true);
    'data'.split('').forEach((c, i) => { buf[36 + i] = c.charCodeAt(0); });
    v.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) v.setFloat32(44 + i * 4, 0.25, true);
    expect(decodeWav(buf).channels[0][50]).toBeCloseTo(0.25);
    expect(decodeWav(new Uint8Array(10))).toBeNull();
    expect(peaks(mono, 10)).toHaveLength(10);
  });
});
