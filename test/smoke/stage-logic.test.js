// The judgement parts of the newer smoke stages, with fakes: the fair turn check of "chatdev" (it must catch a
// chat that waits while another worker takes the model twice, and accept round robin).
import { describe, it, expect } from 'vitest';
import { fairness } from './stages/chatdev.mjs';

const ev = (at, type, workerId, status) => ({ at, type, d: { workerId, ...(status ? { status } : {}) } });

describe('chatdev fairness', () => {
  it('accepts round robin: each other worker at most once while the chat waits', () => {
    const f = fairness([
      ev(0, 'turn.started', 'dev'),
      ev(10, 'worker.status', 'assistant', 'queued'),
      ev(20, 'turn.started', 'designer'),
      ev(30, 'turn.started', 'assistant'),
      ev(40, 'turn.started', 'dev'),
      ev(50, 'worker.status', 'assistant', 'queued'),
      ev(60, 'turn.started', 'assistant')
    ]);
    expect(f.waits).toEqual([{ ms: 20, others: { designer: 1 } }, { ms: 10, others: {} }]);
    expect(f.starved).toEqual([]);
  });

  it('catches a chat starved by a worker that keeps the model', () => {
    const f = fairness([
      ev(0, 'worker.status', 'assistant', 'queued'),
      ev(5, 'turn.started', 'dev'),
      ev(9, 'turn.started', 'dev'),
      ev(12, 'turn.started', 'assistant')
    ]);
    expect(f.starved).toHaveLength(1);
    expect(f.starved[0].others).toEqual({ dev: 2 });
  });

  it('ignores a queued status that is not the chat and a wait that never ends', () => {
    const f = fairness([ev(0, 'worker.status', 'dev', 'queued'), ev(1, 'worker.status', 'assistant', 'thinking'), ev(2, 'worker.status', 'assistant', 'queued'), ev(3, 'turn.started', 'dev')]);
    expect(f.waits).toEqual([]);
  });
});

// The audio helpers of "captions" and "talk" (test/smoke/lib/speech.mjs).
import { readWav, encodeWav, resample, rms, overlap } from './lib/speech.mjs';

describe('smoke speech helpers', () => {
  it('reads back the WAV it writes, and a streamed WAV with an open data size', () => {
    const tone = Float32Array.from({ length: 1600 }, (_, i) => 0.5 * Math.sin(i / 5));
    const wav = encodeWav(tone, 16000);
    const back = readWav(wav);
    expect(back.rate).toBe(16000);
    expect(back.samples.length).toBe(1600);
    expect(Math.abs(back.samples[10] - tone[10])).toBeLessThan(0.001);
    const open = Buffer.from(wav);
    open.writeUInt32LE(0xffffffff, 40);
    expect(readWav(open).samples.length).toBe(1600);
    expect(() => readWav(Buffer.from('not a wav at all, really'))).toThrow(/not a WAV/);
  });
  it('resamples to 16 kHz and measures loudness', () => {
    const r = resample(new Float32Array(22050).fill(0.25), 22050, 16000);
    expect(r.length).toBe(16000);
    expect(rms(r)).toBeCloseTo(0.25, 3);
    expect(rms(new Float32Array(10))).toBe(0);
  });
  it('counts the words heard, without accents or case', () => {
    expect(overlap('Qual é a cor do céu num dia de sol?', 'qual e a cor do ceu num dia de sol')).toMatchObject({ hit: 6, of: 6, ratio: 1 });
    expect(overlap('the solar system', 'nothing here').hit).toBe(0);
  });
});

// The color finder of "control": the scripted planner sees the button and the box in real screenshots this way.
import { findColor, MAGENTA, GREEN } from './stages/control.mjs';
import { encodePng, decodePng } from '../../src/control/png.js';
import { toNormalized, toPixels } from '../../src/control/coords.js';

describe('control target finder', () => {
  it('finds the button by color and the click maps back to its center', () => {
    const width = 400, height = 300, channels = 4;
    const data = Buffer.alloc(width * height * channels, 255);
    const paint = (x0, y0, w, h, [r, g, b]) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const i = (y * width + x) * channels; data[i] = r; data[i + 1] = g; data[i + 2] = b; } };
    paint(50, 40, 120, 60, [255, 0, 255]);
    paint(60, 200, 200, 8, [0, 255, 0]);
    const img = decodePng(encodePng({ width, height, channels, data }));
    const b = findColor(img, MAGENTA);
    expect(b).toMatchObject({ x: 50, y: 40 });
    expect(Math.abs(b.cx - 109)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.cy - 69)).toBeLessThanOrEqual(1);
    expect(findColor(img, GREEN)).not.toBeNull();
    expect(findColor(decodePng(encodePng({ width, height, channels, data: Buffer.alloc(width * height * channels, 255) })), MAGENTA)).toBeNull();
    const shot = { width, height, display: { x: 1920, y: 0, w: width, h: height } };
    const p = toPixels(toNormalized({ x: 1920 + b.cx, y: b.cy }, shot), shot);
    expect(Math.hypot(p.x - (1920 + b.cx), p.y - b.cy)).toBeLessThanOrEqual(1);
  });
});

// The hand checks of "markets" and "look", and the seeded state of "evolve".
import { wilderRsi } from './stages/markets.mjs';
import { expectedBoxes } from './stages/look.mjs';
import { seedState } from './stages/evolve.mjs';
import { rampCloses, zigzagCloses } from './lib/fakemarket.mjs';

describe('markets, look and evolve stage helpers', () => {
  it('computes Wilder RSI by hand: 100 on a ramp, 2:1 gains give 66.67 on the first window', () => {
    expect(wilderRsi(rampCloses(30))).toBe(100);
    expect(wilderRsi(zigzagCloses(15))).toBeCloseTo(66.6667, 3);
  });
  it('places a point of 0..1000 on the screen from the picture origin and size', () => {
    const [b] = expectedBoxes([{ x: 500, y: 250, w: 100, h: 40 }], { origin: { x: 1920, y: 0 }, width: 2000, height: 1000 });
    expect(b).toMatchObject({ x: 2820, y: 230, w: 200, h: 40, cx: 2920, cy: 250 });
  });
  it('seeds an earlier version whose math instruction carries the marker', () => {
    const s = seedState(1e12);
    expect(s.active).toBe('v1');
    expect(s.versions[1].setup.tasks.math.instruction).toContain('SMOKE-EVOLVE-7');
    expect(s.settings.caps.turnsPerCycle).toBe(18);
  });
});
