import { describe, it, expect } from 'vitest';
import { sma, ema, rsi, macd, bollinger, supportResistance, volume, latest, summarize } from '../../src/markets/indicators.js';

// The worked examples of the StockCharts ChartSchool pages (EMA 10 and RSI 14).
const EMA_IN = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36, 24.05, 23.75, 23.83, 23.95, 23.63];
const RSI_IN = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64];
const fixed = (xs, d = 2) => xs.map((x) => (x == null ? null : Number(x.toFixed(d))));

describe('moving averages', () => {
  it('sma is null until the window is full, then the plain average', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(fixed(sma(EMA_IN, 10).slice(9, 12))).toEqual([22.22, 22.21, 22.23]);
  });
  it('ema matches the worked example', () => {
    expect(fixed(ema(EMA_IN, 10).slice(9))).toEqual([22.22, 22.21, 22.24, 22.27, 22.33, 22.52, 22.80, 22.97, 23.13, 23.28, 23.34]);
    expect(ema([1, 2], 5)).toEqual([null, null]);
  });
  it('accepts candles as well as numbers', () => {
    expect(sma(EMA_IN.map((c) => ({ c })), 10)).toEqual(sma(EMA_IN, 10));
  });
});

describe('rsi', () => {
  it('matches the worked example with Wilder smoothing', () => {
    const out = rsi(RSI_IN, 14);
    expect(out.slice(0, 14).every((x) => x === null)).toBe(true);
    expect(fixed(out.slice(14))).toEqual([70.46, 66.25, 66.48, 69.35, 66.29, 57.92]);
  });
  it('is 100 when the price only rose and 50 when flat', () => {
    expect(rsi([1, 2, 3, 4, 5, 6], 3).at(-1)).toBe(100);
    expect(rsi([5, 5, 5, 5, 5], 3).at(-1)).toBe(50);
  });
});

describe('macd and bollinger', () => {
  const up = Array.from({ length: 60 }, (_, i) => 100 + i);
  it('macd is positive in a steady rise and the histogram is the gap to the signal', () => {
    const m = macd(up);
    expect(m.macd[24]).toBeNull();
    expect(m.macd[25]).toBeGreaterThan(0);
    expect(m.signal[33]).not.toBeNull();
    expect(m.histogram.at(-1)).toBeCloseTo(m.macd.at(-1) - m.signal.at(-1), 10);
  });
  it('bollinger bands sit two standard deviations around the average', () => {
    const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
    expect(b.middle.at(-1)).toBe(5);
    expect(b.upper.at(-1)).toBe(9);
    expect(b.lower.at(-1)).toBe(1);
  });
});

describe('support, resistance and volume', () => {
  it('finds the floors and ceilings price turned at', () => {
    const wave = [];
    for (let k = 0; k < 4; k++) for (const c of [10, 11, 12, 13, 14, 15, 14, 13, 12, 11]) wave.push({ h: c + 0.1, l: c - 0.1, c });
    wave.push({ h: 12.6, l: 12.4, c: 12.5 });
    const sr = supportResistance(wave, { window: 3 });
    expect(sr.support[0]).toBeCloseTo(9.9, 1);
    expect(sr.resistance[0]).toBeCloseTo(15.1, 1);
  });
  it('volume ratio and spikes', () => {
    const cs = Array.from({ length: 25 }, (_, i) => ({ c: 1, v: i === 24 ? 500 : 100 }));
    const v = volume(cs, 20);
    expect(v.ratio).toBeGreaterThan(4);
    expect(v.spikes).toEqual([24]);
  });
});

describe('latest and summarize', () => {
  it('reads one indicator by name for routine conditions', () => {
    expect(latest('rsi', RSI_IN)).toBeCloseTo(57.92, 1);
    expect(latest('sma10', EMA_IN)).toBeCloseTo(sma(EMA_IN, 10).at(-1), 4);
    expect(latest('nope', EMA_IN)).toBeNull();
  });
  it('gives plain meanings for a strong rise', () => {
    const up = Array.from({ length: 80 }, (_, i) => ({ c: 100 + i * 2, h: 101 + i * 2, l: 99 + i * 2, v: 1000 }));
    const s = summarize(up);
    expect(s.notes).toContain('rsi_high');
    expect(s.notes).toContain('trend_up');
    expect(s.text).toMatch(/overbought/);
  });
});
