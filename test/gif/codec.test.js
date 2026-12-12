import { describe, it, expect } from 'vitest';
import { quantize, mapPixels, lzwEncode, lzwDecode, encodeGif, decodeGif } from '../../src/gif/codec.js';
import * as F from '../../src/gif/frames.js';

function frame(w, h, fn) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b, a = 255] = fn(x, y); px.set([r, g, b, a], (y * w + x) * 4); }
  return px;
}

describe('gif codec', () => {
  it('round trips LZW, also past the 4096 code table reset', () => {
    const data = new Uint8Array(20000);
    let s = 7;
    for (let i = 0; i < data.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; data[i] = (s >> 16) % 13; }
    const enc = lzwEncode(data, 4);
    expect(Array.from(lzwDecode(enc, 4, data.length))).toEqual(Array.from(data));
    const flat = new Uint8Array(5000).fill(3);
    expect(lzwEncode(flat, 2).length).toBeLessThan(200);
    expect(Array.from(lzwDecode(lzwEncode(flat, 2), 2, 5000))).toEqual(Array.from(flat));
  });

  it('makes a palette that holds the few colors of a picture exactly', () => {
    const px = frame(8, 8, (x) => (x < 3 ? [255, 0, 0] : x < 6 ? [0, 0, 255] : [255, 255, 255]));
    const pal = quantize([px], 16);
    const cols = [];
    for (let i = 0; i < pal.length; i += 3) cols.push([pal[i], pal[i + 1], pal[i + 2]].join(','));
    expect(cols.sort()).toEqual(['0,0,255', '255,0,0', '255,255,255']);
    const idx = mapPixels(px, 8, 8, pal);
    expect(new Set(idx).size).toBe(3);
    const dith = mapPixels(frame(16, 4, (x) => [x * 16, x * 16, x * 16]), 16, 4, new Uint8Array([0, 0, 0, 255, 255, 255]), { dither: 1 });
    expect(new Set(dith).size).toBe(2); // a gray ramp in two colors dithers to both
  });

  it('encodes an animation and decodes the same pictures and delays', () => {
    const w = 24, h = 16;
    const frames = [0, 1, 2].map((k) => ({ rgba: frame(w, h, (x, y) => (x >= k * 6 && x < k * 6 + 6 && y < 8 ? [255, 200, 0] : [20, 40, 80])), delay: 80 + k * 20 }));
    const gif = encodeGif({ width: w, height: h, frames, colors: 16 });
    expect(String.fromCharCode(...gif.subarray(0, 6))).toBe('GIF89a');
    const back = decodeGif(gif);
    expect(back.width).toBe(w);
    expect(back.loop).toBe(0);
    expect(back.frames.map((f) => f.delay)).toEqual([80, 100, 120]);
    for (let k = 0; k < 3; k++) {
      for (const [x, y] of [[k * 6 + 2, 3], [23, 15], [0, 12]]) {
        const o = (y * w + x) * 4;
        const want = frames[k].rgba;
        expect([back.frames[k].rgba[o], back.frames[k].rgba[o + 1], back.frames[k].rgba[o + 2]], `frame ${k} ${x},${y}`).toEqual([want[o], want[o + 1], want[o + 2]]);
      }
    }
    // frame differencing makes the later frames small
    const local = encodeGif({ width: w, height: h, frames, colors: 16, optimize: false });
    expect(gif.length).toBeLessThan(local.length);
  });

  it('keeps transparency and local palettes', () => {
    const w = 10, h = 10;
    const a = { rgba: frame(w, h, (x) => (x < 5 ? [0, 255, 0, 255] : [0, 0, 0, 0])), delay: 50 };
    const b = { rgba: frame(w, h, (x) => (x >= 5 ? [255, 0, 255, 255] : [0, 0, 0, 0])), delay: 50 };
    const back = decodeGif(encodeGif({ width: w, height: h, frames: [a, b], palette: 'local' }));
    expect(back.frames[0].rgba[3]).toBe(255);
    expect(back.frames[0].rgba[(5) * 4 + 3]).toBe(0);
    // disposal to background: the first frame's green is gone in the second
    expect(back.frames[1].rgba[3]).toBe(0);
    expect(Array.from(back.frames[1].rgba.subarray(7 * 4, 7 * 4 + 4))).toEqual([255, 0, 255, 255]);
  });

  it('refuses a file that is not a GIF', () => {
    expect(() => decodeGif(new Uint8Array([1, 2, 3, 4, 5, 6, 7]))).toThrow(/not a GIF/);
  });
});

describe('gif frame edits', () => {
  const fr = (n) => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, delay: 100 }));
  const ids = (a) => a.map((f) => f.id);
  it('moves, removes, duplicates, sets delays', () => {
    expect(ids(F.moveFrame(fr(4), 0, 2))).toEqual(['f1', 'f2', 'f0', 'f3']);
    expect(ids(F.removeFrames(fr(4), [1, 3]))).toEqual(['f0', 'f2']);
    expect(ids(F.removeFrames(fr(2), [0, 1]))).toEqual(['f0']);
    expect(ids(F.duplicateFrames(fr(3), [1]))).toEqual(['f0', 'f1', 'f1', 'f2']);
    expect(F.setDelay(fr(3), [2], 5).map((f) => f.delay)).toEqual([100, 100, F.MIN_DELAY]);
    expect(F.setDelay(fr(2), [], 250).map((f) => f.delay)).toEqual([250, 250]);
  });
  it('reverses, boomerangs, trims and keeps every n-th', () => {
    expect(ids(F.reverseFrames(fr(3)))).toEqual(['f2', 'f1', 'f0']);
    expect(ids(F.boomerang(fr(4)))).toEqual(['f0', 'f1', 'f2', 'f3', 'f2', 'f1']);
    expect(ids(F.trimFrames(fr(5), 1, 3))).toEqual(['f1', 'f2', 'f3']);
    const n = F.everyNth(fr(5), 2);
    expect(ids(n)).toEqual(['f0', 'f2', 'f4']);
    expect(F.totalMs(n)).toBe(500);
  });
  it('speeds up by dropping frames under the shortest delay and keeps the total time', () => {
    const fast = F.speedFrames(fr(10), 4); // 25 ms each: kept
    expect(fast.length).toBe(10);
    const faster = F.speedFrames(fr(10), 8); // 12.5 ms: every other dropped
    expect(faster.length).toBeLessThan(10);
    expect(Math.abs(F.totalMs(faster) - 125)).toBeLessThanOrEqual(15);
    expect(F.totalMs(F.speedFrames(fr(4), 0.5))).toBe(800);
  });
  it('fits targets: first try then smaller steps until it fits', () => {
    const info = { width: 1280, height: 720, frames: Array.from({ length: 60 }, () => ({ delay: 20 })) };
    const t0 = F.firstTry('slack', info);
    expect(Math.round(1280 * t0.scale)).toBe(480);
    expect(t0.nth).toBeGreaterThan(1); // 50 fps down to about 20
    expect(F.nextTry('slack', t0, 1e6, info)).toBeNull();
    const t1 = F.nextTry('slack', t0, 2.4 * 1024 * 1024, info);
    expect(t1.colors).toBe(128);
    const t2 = F.nextTry('slack', t1, 8 * 1024 * 1024, info);
    expect(t2.scale).toBeLessThan(t1.scale);
    let t = t0, guard = 0;
    while (t && guard++ < 40) t = F.nextTry('slackEmoji', t, 50e6, info);
    expect(guard).toBeLessThan(40);
    expect(F.fitSize(1000, 500, 128)).toEqual({ width: 128, height: 64 });
    expect(F.fitSize(100, 50, 128)).toEqual({ width: 100, height: 50 });
  });
  it('lays out captions inside the picture', () => {
    const L = F.captionLayout('a very long caption that will need more than one line to fit', 320, 240, { size: 'l', measure: (s, px) => s.length * px * 0.5 });
    expect(L.lines.length).toBeGreaterThan(1);
    expect(L.lines.every((l) => l.length * L.px * 0.5 <= 320 * 0.9)).toBe(true);
    expect(L.y + L.lines.length * L.lineHeight).toBeLessThanOrEqual(240);
    expect(F.captionLayout('hi', 320, 240, { pos: 'top' }).y).toBe(12);
  });
  it('builds ffmpeg arguments for clips and conversions', () => {
    const a = F.videoToGifArgs({ input: 'in.mp4', output: 'o.gif', start: 2, duration: 3, fps: 12, width: 320, crop: { x: 0.1, y: 0, w: 0.5, h: 1 }, speed: 2, boomerang: true, colors: 64 });
    const g = a[a.indexOf('-filter_complex') + 1];
    expect(a.slice(3, 7)).toEqual(['-ss', '2', '-t', '3']);
    expect(g).toMatch(/^\[0:v\]crop=.*setpts=PTS\/2,fps=12,scale=320:-2/);
    expect(g).toContain('concat=n=2');
    expect(g).toContain('palettegen=max_colors=64');
    expect(F.convertArgs('a.gif', 'b.webp', 'webp')).toContain('libwebp');
    expect(F.convertArgs('a.gif', 'b.png', 'apng')).toContain('apng');
    expect(F.convertArgs('a.gif', 'b.mp4', 'mp4')).toContain('yuv420p');
    expect(() => F.convertArgs('a', 'b', 'bmp')).toThrow();
  });
});
