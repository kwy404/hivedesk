import { describe, it, expect } from 'vitest';
import { capFrames, createSampler, frameDiff, selectFrames, toGray } from '../../ui/screen/sampler.js';

const N = 64 * 36;
/** A flat gray frame, with a little noise so equal scenes are not byte equal. */
function flat(v, seed = 1) {
  const g = new Uint8Array(N);
  let s = seed;
  for (let i = 0; i < N; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; g[i] = Math.max(0, Math.min(255, v + (s % 3) - 1)); }
  return g;
}
/** A frame with a block of another shade over part of the screen (a dialog opening). */
function withBlock(v, block, part) {
  const g = flat(v);
  for (let i = 0; i < Math.floor(N * part); i++) g[i] = block;
  return g;
}
const seq = (grays, stepMs = 500) => grays.map((gray, i) => ({ t: i * stepMs, gray }));

describe('frame diff and grayscale', () => {
  it('is 0 for equal frames and 1 for opposite ones', () => {
    expect(frameDiff(flat(100), flat(100))).toBeLessThan(0.01);
    expect(frameDiff(new Uint8Array(10), new Uint8Array(10).fill(255))).toBe(1);
  });

  it('downscales RGBA into a small grayscale grid by box average', () => {
    const w = 4;
    const h = 2;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { const v = i % w < 2 ? 0 : 255; rgba.set([v, v, v, 255], i * 4); }
    expect([...toGray(rgba, w, h, 2, 1)]).toEqual([0, 255]);
  });
});

describe('key frame sampler', () => {
  it('finds scene changes and keeps the settled frame', () => {
    // 6 frames of scene A, a 2 frame transition, 6 frames of scene B
    const grays = [...Array(6).fill(0).map(() => flat(40)), withBlock(40, 200, 0.3), withBlock(40, 200, 0.7), ...Array(6).fill(0).map(() => withBlock(40, 200, 0.9))];
    const sel = selectFrames(seq(grays), { steadyMs: 60_000 });
    expect(sel.map((s) => s.reason)).toEqual(['first', 'scene']);
    // the transition frames are skipped, the frame where scene B is seen stable is kept
    expect(sel[1].index).toBe(9);
  });

  it('keeps frames at a steady rate when the screen changes slowly', () => {
    // a slow fade: every frame differs a bit from the one before, never a scene change
    const grays = Array.from({ length: 41 }, (_, i) => flat(40 + i));
    const sel = selectFrames(seq(grays, 1000), { steadyMs: 10_000, max: 24 });
    const steady = sel.filter((s) => s.reason === 'steady');
    expect(steady.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < sel.length; i++) expect(sel[i].t - sel[i - 1].t).toBeGreaterThanOrEqual(1000);
    expect(sel[0].reason).toBe('first');
  });

  it('drops duplicates: a still screen gives one frame', () => {
    const grays = Array.from({ length: 200 }, (_, i) => flat(90, i + 1));
    const sel = selectFrames(seq(grays, 1000), { steadyMs: 5000 });
    expect(sel).toHaveLength(1);
    expect(sel[0].reason).toBe('first');
  });

  it('caps the total, scene changes first, then steady frames spread evenly', () => {
    const grays = [];
    // 30 distinct scenes of 4 frames each with slow drift inside
    for (let s = 0; s < 30; s++) for (let k = 0; k < 4; k++) grays.push(withBlock(20 + (s % 2) * 200, (s * 37) % 256, 0.5 + k * 0.001));
    const sel = selectFrames(seq(grays, 1000), { max: 12, steadyMs: 2000 });
    expect(sel).toHaveLength(12);
    expect(sel[0].reason).toBe('first');
    expect(sel.filter((s) => s.reason === 'steady')).toHaveLength(0);
    for (let i = 1; i < sel.length; i++) expect(sel[i].t).toBeGreaterThan(sel[i - 1].t);
  });

  it('never goes over 24 frames and keeps memory bounded on long recordings', () => {
    const s = createSampler({ max: 99, steadyMs: 1000 });
    // a new scene every two frames
    for (let i = 0; i < 2000; i++) s.push({ t: i * 1000, gray: flat((i >> 1) % 2 ? 30 : 220, i) });
    const r = s.result();
    expect(r.length).toBe(24);
    expect(s.count).toBe(2000);
  });

  it('a screen that never settles (a video playing) still gives frames', () => {
    const grays = Array.from({ length: 60 }, (_, i) => flat(i % 2 ? 20 : 230, i));
    const sel = selectFrames(seq(grays, 500), { settleMs: 2000, steadyMs: 60_000 });
    expect(sel.length).toBeGreaterThanOrEqual(6);
  });

  it('keeps the last frame when it differs from the last kept one', () => {
    const grays = [flat(40), flat(40), flat(40), flat(48)];
    const sel = selectFrames(seq(grays), { steadyMs: 60_000 });
    expect(sel.map((s) => s.reason)).toEqual(['first', 'last']);
  });

  it('tells the recorder to attach a picture for kept and pending frames', () => {
    const s = createSampler({ steadyMs: 60_000 });
    expect(s.push({ t: 0, gray: flat(10) })).toMatchObject({ keep: true });
    expect(s.push({ t: 1, gray: flat(10) })).toMatchObject({ keep: false, pending: false });
    expect(s.push({ t: 2, gray: flat(200) })).toMatchObject({ keep: false, pending: true });
    expect(s.push({ t: 3, gray: flat(200) })).toMatchObject({ keep: true, reason: 'scene' });
  });

  it('capFrames keeps the first and the strongest changes', () => {
    const k = [{ t: 0, reason: 'first', score: 3 }, { t: 1, reason: 'steady', score: 0.5 }, { t: 2, reason: 'scene', score: 1.9 }, { t: 3, reason: 'scene', score: 1.2 }, { t: 4, reason: 'steady', score: 0.5 }];
    expect(capFrames(k, 3).map((x) => x.t)).toEqual([0, 2, 3]);
    expect(capFrames(k, 4).map((x) => x.t)).toEqual([0, 2, 3, 4]);
  });
});
