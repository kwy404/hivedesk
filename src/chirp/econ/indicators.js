// Technical indicators for the Favo brokerage charts (pure functions over a list of closing prices).
// Used when src/markets/indicators.js is not present. Every function returns a list as long as the input,
// with null where there is not enough history yet.

/** Simple moving average. */
export function sma(values, n = 20) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** Exponential moving average (seeded with the SMA of the first n values). */
export function ema(values, n = 20) {
  const out = new Array(values.length).fill(null);
  if (values.length < n) return out;
  const k = 2 / (n + 1);
  let prev = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) { prev = values[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}

/** Relative strength index (Wilder smoothing), 0..100. */
export function rsi(values, n = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= n) return out;
  let gain = 0; let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  gain /= n; loss /= n;
  const val = () => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
  out[n] = val();
  for (let i = n + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (n - 1) + Math.max(0, d)) / n;
    loss = (loss * (n - 1) + Math.max(0, -d)) / n;
    out[i] = val();
  }
  return out;
}

/** MACD: { macd, signal, hist } lists (fast EMA minus slow EMA, its EMA as the signal). */
export function macd(values, fast = 12, slow = 26, signalN = 9) {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = values.map((_, i) => (f[i] == null || s[i] == null ? null : f[i] - s[i]));
  const start = line.findIndex((x) => x != null);
  const signal = new Array(values.length).fill(null);
  if (start >= 0) {
    const sig = ema(line.slice(start), signalN);
    sig.forEach((x, i) => { signal[start + i] = x; });
  }
  const hist = line.map((x, i) => (x == null || signal[i] == null ? null : x - signal[i]));
  return { macd: line, signal, hist };
}

/** Bollinger bands: { mid, upper, lower } (SMA plus and minus k standard deviations). */
export function bollinger(values, n = 20, k = 2) {
  const mid = sma(values, n);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  for (let i = n - 1; i < values.length; i++) {
    const w = values.slice(i - n + 1, i + 1);
    const m = mid[i];
    const sd = Math.sqrt(w.reduce((a, x) => a + (x - m) ** 2, 0) / n);
    upper[i] = m + k * sd; lower[i] = m - k * sd;
  }
  return { mid, upper, lower };
}

/** Support and resistance: the nearest local lows below and highs above the last price. */
export function supportResistance(values, win = 3) {
  if (!values.length) return { support: null, resistance: null };
  const last = values[values.length - 1];
  const lows = []; const highs = [];
  for (let i = win; i < values.length - win; i++) {
    const w = values.slice(i - win, i + win + 1);
    if (values[i] === Math.min(...w)) lows.push(values[i]);
    if (values[i] === Math.max(...w)) highs.push(values[i]);
  }
  const below = lows.filter((x) => x <= last);
  const above = highs.filter((x) => x >= last);
  return {
    support: below.length ? Math.max(...below) : Math.min(...values),
    resistance: above.length ? Math.min(...above) : Math.max(...values)
  };
}

/** Everything the chart draws, plus plain readings the UI turns into sentences. */
export function analyze(values, lib = { sma, ema, rsi, macd, bollinger, supportResistance }) {
  const r = lib.rsi(values, 14);
  const m = lib.macd(values);
  const last = (a) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null; };
  const rsiNow = last(r);
  const hist = m.hist.filter((x) => x != null);
  const cross = hist.length > 1 ? (hist[hist.length - 2] <= 0 && hist[hist.length - 1] > 0 ? 'up' : hist[hist.length - 2] >= 0 && hist[hist.length - 1] < 0 ? 'down' : null) : null;
  const bb = lib.bollinger(values);
  const price = values[values.length - 1];
  const bbPos = last(bb.upper) != null ? (price > last(bb.upper) ? 'above' : price < last(bb.lower) ? 'below' : 'inside') : null;
  return {
    sma20: lib.sma(values, 20), sma50: lib.sma(values, 50), ema20: lib.ema(values, 20), rsi: r, macd: m, bollinger: bb,
    levels: lib.supportResistance(values),
    reading: { rsi: rsiNow, rsiZone: rsiNow == null ? null : rsiNow >= 70 ? 'overbought' : rsiNow <= 30 ? 'oversold' : 'neutral', macdCross: cross, bollinger: bbPos }
  };
}
