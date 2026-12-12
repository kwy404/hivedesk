// The editor's analysis (src/video/studio/analyze.js) and the pure helpers of smart.js: what ffmpeg prints
// (stand-in scdet, select and ebur128 text), shots, fillers, the speaker estimate, best moments, picking the best
// seconds, beats, pacing and color of a reference, plain background color.
import { describe, it, expect } from 'vitest';
import {
  parseSceneCuts, shotsFrom, parseEbur128, findFillers, foldWord, speechFrom, clusterSpeakers, highlights, pickBest, subtract,
  snapToBeats, pacingOf, colorStats, pacedCuts, beatSupport
} from '../../../src/video/studio/analyze.js';
import { pcmToFloat, borderColor, voiceVector } from '../../../src/video/studio/smart.js';

const SCDET = `[scdet @ 0x7d5a31c3cec0] lavfi.scd.score: 37.891, lavfi.scd.time: 3
[Parsed_metadata_3 @ 0x7d5a31c1ef40] frame:75   pts:75      pts_time:3
[Parsed_metadata_3 @ 0x7d5a31c1ef40] lavfi.scd.mafd=37.891
[Parsed_metadata_3 @ 0x7d5a31c1ef40] lavfi.scd.score=37.891
[Parsed_metadata_3 @ 0x7d5a31c1ef40] lavfi.scd.time=3
[scdet @ 0x7d5a31c3cec0] lavfi.scd.score: 28.516, lavfi.scd.time: 6
[Parsed_metadata_3 @ 0x7d5a31c1ef40] lavfi.scd.score=28.516
[Parsed_metadata_3 @ 0x7d5a31c1ef40] lavfi.scd.time=6
`;
const SELECT = `[Parsed_metadata_2 @ 0x1] frame:0    pts:50      pts_time:2.002
[Parsed_metadata_2 @ 0x1] lavfi.scene_score=0.612000
[Parsed_metadata_2 @ 0x1] frame:1    pts:120     pts_time:4.8
[Parsed_metadata_2 @ 0x1] lavfi.scene_score=0.455000
`;
const EBU = `[Parsed_ebur128_0 @ 0x1] t: 0.0999773  TARGET:-23 LUFS    M: -120.7 S:-120.7     I: -70.0 LUFS       LRA:   0.0 LU
[Parsed_ebur128_0 @ 0x1] t: 0.199977   TARGET:-23 LUFS    M: -11.5 S:-120.7     I: -11.5 LUFS       LRA:   0.0 LU
[Parsed_ebur128_0 @ 0x1] t: 0.299977   TARGET:-23 LUFS    M: -inf S:-120.7     I: -11.5 LUFS       LRA:   0.0 LU
[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:         -12.1 LUFS
    Threshold: -22.1 LUFS
`;

describe('what ffmpeg prints', () => {
  it('reads scdet cuts once each, with their scores', () => {
    expect(parseSceneCuts(SCDET)).toEqual([{ t: 3, score: 37.891 }, { t: 6, score: 28.516 }]);
  });
  it('reads the select scene fallback (scores as 0..100)', () => {
    expect(parseSceneCuts(SELECT)).toEqual([{ t: 2.002, score: 61.2 }, { t: 4.8, score: 45.5 }]);
  });
  it('makes shots between cuts and drops cuts too close to each other or the ends', () => {
    expect(shotsFrom([{ t: 3 }, { t: 6 }], 0, 9)).toEqual([{ n: 1, s: 0, e: 3 }, { n: 2, s: 3, e: 6 }, { n: 3, s: 6, e: 9 }]);
    expect(shotsFrom([0.1, 3, 3.2, 8.9], 0, 9)).toEqual([{ n: 1, s: 0, e: 3 }, { n: 2, s: 3, e: 9 }]);
    expect(shotsFrom([], 2, 5)).toEqual([{ n: 1, s: 2, e: 5 }]);
  });
  it('reads momentary loudness and the integrated value of ebur128', () => {
    const r = parseEbur128(EBU);
    expect(r.integrated).toBe(-12.1);
    expect(r.points.map((p) => p.m)).toEqual([-120.7, -11.5, -120]);
    expect(r.points[1].t).toBeCloseTo(0.2, 2);
  });
});

describe('words', () => {
  const at = (list) => { let t = 0; return list.map((w) => { const x = { w, s: t, e: t + 0.3 }; t += 0.5; return x; }); };
  it('finds fillers in several languages, folded', () => {
    expect(foldWord('Então,')).toBe('entao');
    const f = findFillers(at(['Então', 'ehh', 'a', 'gente', 'você', 'sabe']));
    expect(f.map((x) => x.w)).toEqual(['Então', 'ehh']);
    expect(findFillers(at(['I', 'um', 'think', 'you', 'know', 'it'])).map((x) => x.w)).toEqual(['um', 'you know']);
    expect(findFillers(at(['えーと', '今日は'])).map((x) => x.w)).toEqual(['えーと']);
    expect(findFillers(at(['ну', 'вот', 'да'])).map((x) => x.w)).toEqual(['ну', 'вот']);
    expect(findFillers(at(['嗯', '我们'])).map((x) => x.w)).toEqual(['嗯']);
  });
  it('keeps "like" when it is a real word inside a sentence', () => {
    const w = [{ w: 'I', s: 0, e: 0.2 }, { w: 'like', s: 0.25, e: 0.45 }, { w: 'it', s: 0.5, e: 0.6 }];
    expect(findFillers(w)).toEqual([]);
    const w2 = [{ w: 'so,', s: 0, e: 0.2 }, { w: 'like', s: 0.25, e: 0.45 }, { w: 'yes', s: 0.5, e: 0.6 }];
    expect(findFillers(w2).map((x) => x.w)).toEqual(['like']);
  });
});

describe('speech and speakers', () => {
  it('turns silences into speech pieces', () => {
    expect(speechFrom([{ s: 1, e: 2 }, { s: 5, e: 5.1 }], 0, 6)).toEqual([{ s: 0, e: 1 }, { s: 2, e: 5 }, { s: 5.1, e: 6 }]);
  });
  it('says two voices only when the pieces are clearly apart', () => {
    const a = [0, 0, 0, 0, 0, 0], b = [3, 3, 3, -3, -3, -3];
    const jit = (v, k) => v.map((x, i) => x + (((k * 7 + i * 3) % 5) - 2) * 0.05);
    const two = clusterSpeakers([0, 1, 2, 3, 4, 5].map((k) => ({ s: k, e: k + 0.9, v: jit(k % 2 ? b : a, k) })));
    expect(two.voices).toBe(2);
    expect(two.estimated).toBe(true);
    expect(two.pieces.map((p) => p.voice)).toEqual(['A', 'B', 'A', 'B', 'A', 'B']);
    const one = clusterSpeakers([0, 1, 2, 3, 4, 5].map((k) => ({ s: k, e: k + 0.9, v: jit(a, k) })));
    expect(one.voices).toBe(1);
    expect(clusterSpeakers([{ s: 0, e: 1, v: a }]).voices).toBe(1);
    expect(clusterSpeakers([]).voices).toBe(0);
  });
});

describe('best moments', () => {
  const loud = (from, to, m) => { const out = []; for (let t = from; t < to; t += 0.1) out.push({ t, m }); return out; };
  it('scores loud, spoken, eventful windows higher', () => {
    const h = highlights({ from: 0, to: 10, loudness: [...loud(0, 4, -30), ...loud(4, 7, -12), ...loud(7, 10, -30)], silences: [{ s: 0, e: 2 }], cuts: [5] });
    // only the windows above the median count: the loud part (with the cut in it)
    expect(h[0].s).toBe(4);
    expect(h[0].e).toBe(7);
    expect(h.every((m) => m.s >= 2)).toBe(true);
    const quiet = highlights({ from: 0, to: 10, loudness: [...loud(0, 4, -30), ...loud(4, 7, -12), ...loud(7, 10, -30)], silences: [{ s: 0, e: 4 }, { s: 7, e: 10 }] });
    expect(quiet[0]).toMatchObject({ s: 4, e: 7 });
  });
  it('picks the best seconds inside the kept material, snapped to pauses and shots', () => {
    const keep = [{ s: 0, e: 4 }, { s: 5, e: 10 }];
    const r = pickBest(3, { keep, moments: [{ s: 5.2, e: 9, score: 1 }], bounds: [5, 8] });
    expect(r).toEqual([{ s: 5, e: 8 }]);
    const fill = pickBest(6, { keep, moments: [{ s: 6, e: 8, score: 1 }] });
    expect(fill.reduce((n, x) => n + x.e - x.s, 0)).toBeCloseTo(6, 3);
    expect(fill.every((x) => keep.some((k) => x.s >= k.s && x.e <= k.e))).toBe(true);
  });
  it('subtracts ranges and snaps cut ends to beats', () => {
    expect(subtract([{ s: 0, e: 10 }], [{ s: 2, e: 3 }, { s: 9, e: 12 }])).toEqual([{ s: 0, e: 2 }, { s: 3, e: 9 }]);
    expect(snapToBeats([{ s: 0, e: 2.2 }, { s: 3, e: 5 }], [2, 4.9])).toEqual([{ s: 0, e: 2 }, { s: 3, e: 4.9 }]);
    expect(snapToBeats([{ s: 0, e: 2.2 }], [])).toEqual([{ s: 0, e: 2.2 }]);
  });
});

describe('beats are real only when they land on onsets', () => {
  it('rejects a tempo found from a few edges', () => {
    const env = new Float32Array(400).fill(0.01);
    env[50] = 8; env[100] = 7; env[300] = 9;
    const beats = []; for (let t = 0.5; t < 9; t += 0.6) beats.push(t);
    expect(beatSupport(beats, env, 43)).toBeLessThan(0.6);
  });
  it('accepts beats on regular clicks', () => {
    const fps = 43, env = new Float32Array(400).fill(0.01);
    const beats = []; for (let t = 0.5; t < 9; t += 0.5) { beats.push(t); env[Math.round(t * fps)] = 5 + (beats.length % 3); }
    expect(beatSupport(beats, env, fps)).toBe(1);
  });
});

describe('a reference style', () => {
  it('measures pacing and cuts on the beat', () => {
    const p = pacingOf([{ s: 0, e: 2 }, { s: 2, e: 3 }, { s: 3, e: 6 }], [1.98, 2.5, 3.5]);
    expect(p.avgShot).toBe(2);
    expect(p.medianShot).toBe(2);
    expect(p.onBeat).toBe(0.5);
    expect(pacingOf([]).avgShot).toBe(null);
  });
  it('reads color stats of tiny frames', () => {
    const warm = Buffer.alloc(30); for (let i = 0; i < 30; i += 3) { warm[i] = 220; warm[i + 1] = 140; warm[i + 2] = 60; }
    const s = colorStats([warm]);
    expect(s.warmth).toBeGreaterThan(0.5);
    expect(s.color.temperature).toBeGreaterThan(30);
    expect(colorStats([])).toBe(null);
  });
  it('places paced cuts near boundaries', () => {
    expect(pacedCuts(0, 10, 2, [])).toEqual([2, 4, 6, 8]);
    expect(pacedCuts(0, 10, 2, [2.6, 5.9])).toEqual([2.6, 4, 5.9, 8]);
  });
});

describe('smart.js helpers', () => {
  it('reads 16 bit PCM', () => {
    const b = Buffer.alloc(4); b.writeInt16LE(16384, 0); b.writeInt16LE(-32768, 2);
    expect(Array.from(pcmToFloat(b))).toEqual([0.5, -1]);
  });
  it('finds a plain border color and refuses a busy one', () => {
    const w = 8, h = 6, rgb = Buffer.alloc(w * h * 3);
    for (let i = 0; i < w * h; i++) { rgb[i * 3] = 20; rgb[i * 3 + 1] = 200; rgb[i * 3 + 2] = 40; }
    rgb[(2 * w + 3) * 3] = 255;
    expect(borderColor(rgb, w, h)).toBe('#14c828');
    for (let i = 0; i < w * h; i++) rgb[i * 3] = (i * 97) % 256;
    expect(borderColor(rgb, w, h)).toBe(null);
  });
  it('gives a low and a high voice different spectral vectors', () => {
    const rate = 22050, n = rate;
    const tone = (f) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * f * i) / rate) + 0.1 * Math.sin((2 * Math.PI * 2 * f * i) / rate); return x; };
    const lo = voiceVector(tone(120), rate, 0, 1), hi = voiceVector(tone(1500), rate, 0, 1);
    expect(lo).toHaveLength(6);
    const d = Math.sqrt(lo.reduce((s, x, i) => s + (x - hi[i]) ** 2, 0));
    expect(d).toBeGreaterThan(1);
    expect(voiceVector(tone(120), rate, 0, 0.01)).toBe(null);
  });
});
