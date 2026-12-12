// The mixer's insert effects, rendered offline for the export (the studio page plays the same chain with Web Audio
// nodes; the export is the reference). Also loudness (ITU-R BS.1770 integrated LUFS) and the mastering assistant.
// Pure functions, no node: imports.
import { biquad, filter } from './dsp.js';
import { reverb as schroeder } from './compose.js';

export const FX_DEFAULTS = {
  eq: { low: 0, mid: 0, high: 0, midFreq: 1000 },
  compressor: { threshold: -18, ratio: 4, attack: 0.01, release: 0.15, makeup: 0 },
  reverb: { mix: 0.25, size: 0.6 },
  delay: { time: 0.375, feedback: 0.35, mix: 0.25 },
  distortion: { drive: 0.5, mix: 1 },
  filter: { mode: 'lowpass', cutoff: 8000, q: 0.7 },
  limiter: { ceiling: -1 },
};
export const FX_TYPES = Object.keys(FX_DEFAULTS);
const RANGES = {
  low: [-18, 18], mid: [-18, 18], high: [-18, 18], midFreq: [200, 6000], threshold: [-60, 0], ratio: [1, 20], attack: [0.0005, 0.3], release: [0.01, 2],
  makeup: [0, 24], mix: [0, 1], size: [0, 1], time: [0.01, 2], feedback: [0, 0.95], drive: [0, 1], cutoff: [20, 20000], q: [0.1, 18], ceiling: [-12, 0],
};
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/** A clean list of effects: known types, parameters in range, at most 8. */
export function normalizeFx(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 8).filter((f) => f && FX_DEFAULTS[f.type]).map((f) => {
    const d = FX_DEFAULTS[f.type];
    const out = { type: f.type, on: f.on !== false };
    for (const [k, v] of Object.entries(d)) {
      if (typeof v === 'string') out[k] = ['lowpass', 'highpass', 'bandpass'].includes(f[k]) ? f[k] : v;
      else { const n = Number(f[k]); out[k] = Number.isFinite(n) ? clamp(n, ...RANGES[k]) : v; }
    }
    return out;
  });
}

const dbToGain = (db) => 10 ** (db / 20);

/** One effect over stereo channels (changes them in place and returns them). */
export function applyFx(ch, rate, fx) {
  if (!fx || fx.on === false) return ch;
  switch (fx.type) {
    case 'eq': {
      const parts = [];
      if (fx.low) parts.push(biquad('lowshelf', 200, rate, { gainDb: fx.low }));
      if (fx.mid) parts.push(biquad('peaking', fx.midFreq, rate, { gainDb: fx.mid, q: 0.9 }));
      if (fx.high) parts.push(biquad('highshelf', 5000, rate, { gainDb: fx.high }));
      for (const c of ch) for (const p of parts) filter(c, p, { inPlace: true });
      return ch;
    }
    case 'filter': {
      const c = biquad(['lowpass', 'highpass', 'bandpass'].includes(fx.mode) ? fx.mode : 'lowpass', fx.cutoff, rate, { q: fx.q });
      for (const x of ch) filter(x, c, { inPlace: true });
      return ch;
    }
    case 'compressor': return compress(ch, rate, fx);
    case 'limiter': return compress(ch, rate, { threshold: fx.ceiling, ratio: 50, attack: 0.0008, release: 0.08, makeup: 0, hard: dbToGain(fx.ceiling) });
    case 'distortion': {
      const k = 1 + fx.drive * 30;
      const norm = Math.tanh(k);
      for (const x of ch) for (let i = 0; i < x.length; i++) { const d = Math.tanh(x[i] * k) / norm; x[i] = x[i] * (1 - fx.mix) + d * fx.mix * 0.7; }
      return ch;
    }
    case 'delay': {
      const n = Math.max(1, Math.round(fx.time * rate));
      for (const x of ch) {
        const line = new Float32Array(n);
        let idx = 0;
        for (let i = 0; i < x.length; i++) { const y = line[idx]; line[idx] = x[i] + y * fx.feedback; x[i] += y * fx.mix; idx = idx + 1 === n ? 0 : idx + 1; }
      }
      return ch;
    }
    case 'reverb': {
      const len = ch[0].length;
      const mono = new Float32Array(len);
      for (const x of ch) for (let i = 0; i < len; i++) mono[i] += x[i] / ch.length;
      const wet = schroeder(mono, rate, 1, 0.5 + fx.size * 3);
      // schroeder() returns dry*(1-0.4)+wet; keep only the tail part
      for (let c = 0; c < ch.length; c++) { const w = wet[c % 2]; const x = ch[c]; for (let i = 0; i < len; i++) x[i] += (w[i] - mono[i] * 0.6) * fx.mix; }
      return ch;
    }
    default: return ch;
  }
}

/** Feed forward compressor with a peak follower in dB (stereo linked). */
function compress(ch, rate, { threshold, ratio, attack, release, makeup, hard = 0 }) {
  const a = Math.exp(-1 / (attack * rate)), r = Math.exp(-1 / (release * rate));
  const mk = dbToGain(makeup || 0);
  let env = 0;
  const len = ch[0].length;
  for (let i = 0; i < len; i++) {
    let peak = 0;
    for (const x of ch) { const v = Math.abs(x[i]); if (v > peak) peak = v; }
    env = peak > env ? a * env + (1 - a) * peak : r * env + (1 - r) * peak;
    const db = 20 * Math.log10(env + 1e-12);
    const over = db - threshold;
    const g = over > 0 ? dbToGain(-over * (1 - 1 / ratio)) * mk : mk;
    for (const x of ch) { let v = x[i] * g; if (hard && Math.abs(v) > hard) v = Math.sign(v) * hard; x[i] = v; }
  }
  return ch;
}

/** An effect chain (copies nothing: in place). */
export function applyChain(ch, rate, chain) {
  for (const fx of normalizeFx(chain)) applyFx(ch, rate, fx);
  return ch;
}

/** Integrated loudness in LUFS (BS.1770-4: K weighting, 400 ms blocks, absolute and relative gates). */
export function lufs(ch, rate) {
  const pre = biquad('highshelf', 1681, rate, { gainDb: 4, q: 0.7071 });
  const hp = biquad('highpass', 38, rate, { q: 0.5 });
  const k = ch.slice(0, 2).map((x) => filter(filter(x, pre), hp));
  const block = Math.round(0.4 * rate), step = Math.round(0.1 * rate);
  const ms = [];
  for (let s = 0; s + block <= k[0].length; s += step) {
    let z = 0;
    for (const x of k) { let e = 0; for (let i = s; i < s + block; i++) e += x[i] * x[i]; z += e / block; }
    ms.push(z);
  }
  if (!ms.length) return -70;
  const L = (z) => -0.691 + 10 * Math.log10(z + 1e-15);
  const abs = ms.filter((z) => L(z) > -70);
  if (!abs.length) return -70;
  const rel = L(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const gated = abs.filter((z) => L(z) > rel);
  return Math.round(L(gated.reduce((a, b) => a + b, 0) / gated.length) * 10) / 10;
}

export function peakDb(ch) {
  let p = 0;
  for (const x of ch) for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > p) p = v; }
  return Math.round(20 * Math.log10(p + 1e-12) * 10) / 10;
}

/**
 * The mastering assistant: a gentle chain (rumble cut, a little air, glue compression), the gain that reaches the
 * loudness target, then a limiter at the ceiling. Measures before and after.
 * @returns {{ channels, before: { lufs, peak }, after: { lufs, peak }, chain }}
 */
export function master(ch, rate, { target = -14, ceiling = -1, style = 'balanced' } = {}) {
  const before = { lufs: lufs(ch, rate), peak: peakDb(ch) };
  const chain = [
    { type: 'filter', mode: 'highpass', cutoff: 30, q: 0.7 },
    { type: 'eq', low: style === 'warm' ? 1.5 : 0.5, mid: 0, high: style === 'bright' ? 2.5 : 1, midFreq: 1000 },
    { type: 'compressor', threshold: -20, ratio: 2, attack: 0.02, release: 0.25, makeup: 0 },
  ];
  const out = ch.map((x) => x.slice());
  for (const fx of chain) applyFx(out, rate, { ...FX_DEFAULTS[fx.type], ...fx, on: true });
  // reach the target, then limit; a second pass corrects what the limiter took away
  for (let pass = 0; pass < 2; pass++) {
    const now = lufs(out, rate);
    const g = dbToGain(clamp(target - now, -24, 24));
    for (const x of out) for (let i = 0; i < x.length; i++) x[i] *= g;
    applyFx(out, rate, { type: 'limiter', ceiling, on: true });
  }
  chain.push({ type: 'gain', to: target }, { type: 'limiter', ceiling });
  return { channels: out, before, after: { lufs: lufs(out, rate), peak: peakDb(out) }, chain };
}
