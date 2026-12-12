import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { pickKeyFrames, recordScreen, describeScreen, encodeVideo } from '../../src/vision/record.js';
import { encodePng } from '../../src/control/png.js';

const frame = (shade, w = 96, h = 54) => {
  const data = Buffer.alloc(w * h * 3, shade);
  return { png: encodePng({ width: w, height: h, channels: 3, data }), width: w, height: h };
};

describe('key frames of a recording', () => {
  it('keeps the first, every change, a steady one now and then and the last', () => {
    const list = Array.from({ length: 30 }, (_, i) => ({ i, at: i * 500, changed: i === 7 || i === 8 }));
    const k = pickKeyFrames(list, { max: 24, steadyMs: 5000 });
    expect(k.map((f) => `${f.i}:${f.why}`)).toEqual(['0:first', '7:change', '8:change', '18:steady', '28:steady', '29:last']);
  });
  it('caps a long recording, keeping the changes', () => {
    const list = Array.from({ length: 200 }, (_, i) => ({ i, at: i * 500, changed: i % 10 === 0 }));
    const k = pickKeyFrames(list, { max: 8 });
    expect(k.length).toBe(8);
    expect(k[0].i).toBe(0);
    expect(k.at(-1).i).toBe(199);
  });
});

describe('recording the screen', () => {
  it('captures at the frame rate, marks the change and writes numbered frames', async () => {
    let n = 0;
    const r = await recordScreen({ capture: async () => frame(n++ < 2 ? 20 : 230), seconds: 1, fps: 4, max: 10 });
    try {
      expect(r.captured).toBeGreaterThanOrEqual(4);
      expect(r.keys.some((k) => k.why === 'change')).toBe(true);
      expect(fs.existsSync(`${r.dir}/frame_0000.png`)).toBe(true);
      expect(r.width).toBe(96);
    } finally { fs.rmSync(r.dir, { recursive: true, force: true }); }
  });
  it('stops early when asked', async () => {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 300);
    const t0 = Date.now();
    const r = await recordScreen({ capture: async () => frame(50), seconds: 30, fps: 2, signal: ctrl.signal });
    fs.rmSync(r.dir, { recursive: true, force: true });
    expect(Date.now() - t0).toBeLessThan(2000);
  });
  it('builds the ffmpeg command for an MP4', async () => {
    let args = null;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-enc-'));
    fs.writeFileSync(`${dir}/out.mp4`, Buffer.alloc(10));
    const r = await encodeVideo({ bin: 'ffmpeg', dir, fps: 2, out: `${dir}/out.mp4`, execImpl: (bin, a, o, cb) => { args = a; cb(null, '', ''); } });
    fs.rmSync(dir, { recursive: true, force: true });
    expect(r).toMatchObject({ bytes: 10, encoder: 'libx264' });
    expect(args).toContain('yuv420p');
    expect(args.join(' ')).toContain('frame_%04d.png');
  });
});

describe('describing a screen', () => {
  it('says the OCR text and the window when no vision model is installed', async () => {
    const r = await describeScreen({ png: frame(1).png, ocrKind: 'tesseract', ocr: async () => 'HIVEDESK 4821\nSave changes?', window: async () => ({ app: 'Editor', title: 'notes.txt' }), vision: { status: () => ({ ready: false }), ask: async () => { throw new Error('not asked'); } } });
    expect(r).toMatchObject({ text: 'HIVEDESK 4821\nSave changes?', via: 'ocr' });
    expect(r.answer).toContain('Editor: notes.txt');
    expect(r.answer).toContain('HIVEDESK 4821');
  });
  it('asks the vision model with the OCR text as a hint when it is installed', async () => {
    let asked = null;
    const r = await describeScreen({ png: frame(1).png, ocrKind: 'windows', ocr: async () => 'Error 42', vision: { status: () => ({ ready: true }), ask: async (q) => { asked = q; return { text: 'An error dialog.' }; } } });
    expect(r).toMatchObject({ via: 'vision', answer: 'An error dialog.' });
    expect(asked.prompt).toContain('Error 42');
    expect(asked.images[0]).toMatch(/^data:image\/png;base64,/);
  });
});
