// Technical indicators for the market charts, the Favo brokerage and routine alerts. Pure functions: each takes
// closing prices (numbers) or candles ({ t, o, h, l, c, v }) and returns arrays aligned with the input, with
// null where there is not enough data yet.
//   sma(values, period)                          simple moving average
//   ema(values, period)                          exponential moving average (seeded with the SMA)
//   rsi(values, period = 14)                     relative strength index, Wilder's smoothing, 0..100
//   macd(values, fast = 12, slow = 26, signal = 9) -> { macd, signal, histogram }
//   bollinger(values, period = 20, mult = 2)    -> { middle, upper, lower } (population standard deviation)
//   supportResistance(candles, opts)            -> { support: number[], resistance: number[] } (nearest first)
//   volume(candles, period = 20)                -> { avg, ratio, spikes }
//   summarize(candles)                          -> the latest readings with plain meanings (codes for i18n, English text for the model)

const closes = (xs) => (xs || []).map((x) => (typeof x === 'number' ? x : Number(x?.c)));
const r = (n, d = 4) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);

export function sma(values, period = 20) {
  const v = closes(values);
  const out = new Array(v.length).fill(null);
  if (period < 1) return out;
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    sum += v[i];
    if (i >= period) sum -= v[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period = 20) {
  const v = closes(values);
  const out = new Array(v.length).fill(null);
  if (v.length < period || period < 1) return out;
  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += v[i];
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < v.length; i++) { prev = v[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}

export function rsi(values, period = 14) {
  const v = closes(values);
  const out = new Array(v.length).fill(null);
  if (v.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) { const d = v[i] - v[i - 1]; if (d > 0) gain += d; else loss -= d; }
  gain /= period; loss /= period;
  const val = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[period] = val();
  for (let i = period + 1; i < v.length; i++) {
    const d = v[i] - v[i - 1];
    gain = (gain * (period - 1) + (d > 0 ? d : 0)) / period;
    loss = (loss * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = val();
  }
  return out;
}

export function macd(values, fast = 12, slow = 26, signal = 9) {
  const v = closes(values);
  const ef = ema(v, fast), es = ema(v, slow);
  const line = v.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
  const startAt = line.findIndex((x) => x != null);
  const sig = new Array(v.length).fill(null);
  if (startAt >= 0) {
    const tail = ema(line.slice(startAt), signal);
    tail.forEach((x, i) => { sig[startAt + i] = x; });
  }
  return { macd: line, signal: sig, histogram: line.map((x, i) => (x != null && sig[i] != null ? x - sig[i] : null)) };
}

export function bollinger(values, period = 20, mult = 2) {
  const v = closes(values);
  const mid = sma(v, period);
  const upper = new Array(v.length).fill(null), lower = new Array(v.length).fill(null);
  for (let i = period - 1; i < v.length; i++) {
    let s = 0;
    for (let k = i - period + 1; k <= i; k++) s += (v[k] - mid[i]) ** 2;
    const sd = Math.sqrt(s / period);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { middle: mid, upper, lower };
}

/**
 * Support and resistance from swing lows and highs: points lower (higher) than `window` candles on each side,
 * grouped when within `tolerance` (fraction) of each other, ranked by how often price turned there.
 * @param {Array<object|number>} candles
 * @param {{ window?: number, tolerance?: number, max?: number }} [o]
 */
export function supportResistance(candles, o = {}) {
  const w = o.window ?? 3, tol = o.tolerance ?? 0.015, max = o.max ?? 3;
  const cs = (candles || []).map((x) => (typeof x === 'number' ? { h: x, l: x, c: x } : { h: Number(x.h ?? x.c), l: Number(x.l ?? x.c), c: Number(x.c) }));
  if (cs.length < w * 2 + 1) return { support: [], resistance: [] };
  const last = cs.at(-1).c;
  const pivots = [];
  for (let i = w; i < cs.length - w; i++) {
    let hi = true, lo = true;
    for (let k = i - w; k <= i + w; k++) {
      if (k === i) continue;
      if (cs[k].h > cs[i].h) hi = false;
      if (cs[k].l < cs[i].l) lo = false;
    }
    if (hi) pivots.push(cs[i].h);
    if (lo) pivots.push(cs[i].l);
  }
  const groups = [];
  for (const p of pivots.sort((a, b) => a - b)) {
    const g = groups.find((x) => Math.abs(p - x.level) / x.level <= tol);
    if (g) { g.sum += p; g.n += 1; g.level = g.sum / g.n; } else groups.push({ level: p, sum: p, n: 1 });
  }
  const support = groups.filter((g) => g.level < last).sort((a, b) => b.n - a.n || b.level - a.level).slice(0, max).map((g) => r(g.level)).sort((a, b) => b - a);
  const resistance = groups.filter((g) => g.level > last).sort((a, b) => b.n - a.n || a.level - b.level).slice(0, max).map((g) => r(g.level)).sort((a, b) => a - b);
  return { support, resistance };
}

/** Volume average, the latest volume against it, and the candles with more than twice the average. */
export function volume(candles, period = 20) {
  const v = (candles || []).map((x) => Number(x?.v) || 0);
  const avg = sma(v, period);
  const lastAvg = avg.at(-1);
  return { avg, ratio: lastAvg ? r(v.at(-1) / lastAvg, 3) : null, spikes: v.map((x, i) => (avg[i] && x > 2 * avg[i] ? i : -1)).filter((i) => i >= 0) };
}

/** The value of an indicator at the last candle, for routine conditions: 'rsi', 'sma20', 'ema50', 'macd', 'macd_signal', 'bb_upper', 'bb_lower', 'volume_ratio'. */
export function latest(name, candles) {
  const n = String(name || '').toLowerCase();
  const m = /^(sma|ema)(\d+)$/.exec(n);
  if (m) return r((m[1] === 'sma' ? sma : ema)(candles, Number(m[2])).at(-1));
  if (n === 'rsi' || /^rsi\d+$/.test(n)) return r(rsi(candles, Number(n.slice(3)) || 14).at(-1), 2);
  if (n === 'macd') return r(macd(candles).macd.at(-1));
  if (n === 'macd_signal') return r(macd(candles).signal.at(-1));
  if (n === 'macd_hist') return r(macd(candles).histogram.at(-1));
  if (n === 'bb_upper') return r(bollinger(candles).upper.at(-1));
  if (n === 'bb_lower') return r(bollinger(candles).lower.at(-1));
  if (n === 'volume_ratio') return volume(candles).ratio;
  return null;
}

/**
 * The latest readings and what they mean in plain words. `notes` are codes the UI translates
 * (markets.ind.note.<code>); `text` is English for the model.
 */
export function summarize(candles) {
  const cs = candles || [];
  const last = cs.at(-1)?.c ?? null;
  const out = {
    last, rsi: r(rsi(cs).at(-1), 2), sma20: r(sma(cs, 20).at(-1)), sma50: r(sma(cs, 50).at(-1)), ema20: r(ema(cs, 20).at(-1)),
    macd: null, bollinger: null, levels: supportResistance(cs), volumeRatio: volume(cs).ratio, notes: []
  };
  const m = macd(cs);
  if (m.macd.at(-1) != null && m.signal.at(-1) != null) out.macd = { macd: r(m.macd.at(-1)), signal: r(m.signal.at(-1)), histogram: r(m.histogram.at(-1)), crossUp: m.histogram.at(-2) != null && m.histogram.at(-2) <= 0 && m.histogram.at(-1) > 0, crossDown: m.histogram.at(-2) != null && m.histogram.at(-2) >= 0 && m.histogram.at(-1) < 0 };
  const b = bollinger(cs);
  if (b.upper.at(-1) != null) out.bollinger = { upper: r(b.upper.at(-1)), middle: r(b.middle.at(-1)), lower: r(b.lower.at(-1)) };
  if (out.rsi != null) out.notes.push(out.rsi >= 70 ? 'rsi_high' : out.rsi <= 30 ? 'rsi_low' : 'rsi_mid');
  if (out.macd) out.notes.push(out.macd.crossUp ? 'macd_cross_up' : out.macd.crossDown ? 'macd_cross_down' : out.macd.histogram > 0 ? 'macd_up' : 'macd_down');
  if (out.sma20 != null && out.sma50 != null) out.notes.push(out.sma20 > out.sma50 ? 'trend_up' : 'trend_down');
  if (out.bollinger && last != null) { if (last > out.bollinger.upper) out.notes.push('bb_above'); else if (last < out.bollinger.lower) out.notes.push('bb_below'); }
  if (out.volumeRatio != null && out.volumeRatio > 2) out.notes.push('volume_spike');
  const WORDS = {
    rsi_high: 'RSI above 70: the price rose fast and is often called overbought; pullbacks are common but not certain.',
    rsi_low: 'RSI below 30: the price fell fast and is often called oversold; rebounds are common but not certain.',
    rsi_mid: 'RSI between 30 and 70: no extreme.',
    macd_cross_up: 'MACD just crossed above its signal line: momentum turned up.',
    macd_cross_down: 'MACD just crossed below its signal line: momentum turned down.',
    macd_up: 'MACD above its signal line: momentum is up.', macd_down: 'MACD below its signal line: momentum is down.',
    trend_up: 'The 20 period average is above the 50 period average: short term trend up.',
    trend_down: 'The 20 period average is below the 50 period average: short term trend down.',
    bb_above: 'The price is above the upper Bollinger band: unusually high for the recent range.',
    bb_below: 'The price is below the lower Bollinger band: unusually low for the recent range.',
    volume_spike: 'Volume is more than twice its average: many trades, the move has attention.'
  };
  const lines = [];
  if (out.rsi != null) lines.push(`RSI(14) ${out.rsi}`);
  if (out.sma20 != null) lines.push(`SMA20 ${out.sma20}${out.sma50 != null ? `, SMA50 ${out.sma50}` : ''}`);
  if (out.macd) lines.push(`MACD ${out.macd.macd} (signal ${out.macd.signal})`);
  if (out.bollinger) lines.push(`Bollinger ${out.bollinger.lower} to ${out.bollinger.upper}`);
  if (out.levels.support.length) lines.push(`support near ${out.levels.support.join(', ')}`);
  if (out.levels.resistance.length) lines.push(`resistance near ${out.levels.resistance.join(', ')}`);
  out.text = [lines.join('; '), ...out.notes.map((n) => WORDS[n])].filter(Boolean).join('\n');
  return out;
}
