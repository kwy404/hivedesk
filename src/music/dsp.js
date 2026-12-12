// Signal tools for the song analysis and the mixer: FFT, short time spectra, resampling, biquad filters, medians.
// Pure JavaScript, no node: imports (the worker thread and the tests use the same code).

/** In place radix 2 FFT of re/im (length a power of two). */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Inverse FFT (in place), scaled by 1/n. */
export function ifft(re, im) {
  for (let i = 0; i < im.length; i++) im[i] = -im[i];
  fft(re, im);
  const n = re.length;
  for (let i = 0; i < n; i++) { re[i] /= n; im[i] = -im[i] / n; }
}

const windows = new Map();
/** Periodic Hann window (cached). */
export function hann(n) {
  if (!windows.has(n)) { const w = new Float32Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); windows.set(n, w); }
  return windows.get(n);
}

/**
 * Magnitude spectra of a mono signal: frames of `size` samples every `hop` (centered, zero padded at the ends).
 * @returns {{ frames: Float32Array[], bins: number, hop: number, size: number }}
 */
export function stft(x, { size = 2048, hop = 512 } = {}) {
  const w = hann(size);
  const bins = size / 2 + 1;
  const count = Math.max(1, Math.floor(x.length / hop) + 1);
  const frames = new Array(count);
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let f = 0; f < count; f++) {
    const c = f * hop - size / 2;
    for (let i = 0; i < size; i++) { const j = c + i; re[i] = j >= 0 && j < x.length ? x[j] * w[i] : 0; im[i] = 0; }
    fft(re, im);
    const m = new Float32Array(bins);
    for (let k = 0; k < bins; k++) m[k] = Math.hypot(re[k], im[k]);
    frames[f] = m;
  }
  return { frames, bins, hop, size };
}

/** Channels to one mono signal (the mean). */
export function toMono(channels) {
  if (channels.length === 1) return channels[0];
  const n = channels[0].length;
  const out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i];
  for (let i = 0; i < n; i++) out[i] /= channels.length;
  return out;
}

/**
 * Resampling with a windowed sinc low pass (anti alias when going down), the kernel read from a table. Good
 * enough for analysis and for the pitch shifter; not a mastering grade converter.
 */
export function resample(x, from, to) {
  if (from === to) return x;
  const ratio = to / from;
  const n = Math.max(1, Math.round(x.length * ratio));
  const out = new Float32Array(n);
  const cut = Math.min(1, ratio) * 0.95;
  const width = Math.ceil(8 / cut);
  const PH = 256; // table steps per input sample
  const span = width + 1;
  const table = new Float32Array(span * PH + 1);
  for (let i = 0; i <= span * PH; i++) {
    const d = i / PH;
    const a = d * cut;
    table[i] = (a === 0 ? 1 : Math.sin(Math.PI * a) / (Math.PI * a)) * (0.5 + 0.5 * Math.cos(Math.PI * d / span));
  }
  for (let i = 0; i < n; i++) {
    const pos = i / ratio;
    const c = Math.floor(pos);
    let s = 0, wsum = 0;
    const j0 = Math.max(0, c - width + 1), j1 = Math.min(x.length - 1, c + width);
    for (let j = j0; j <= j1; j++) {
      const k = table[Math.round(Math.abs(pos - j) * PH)];
      s += x[j] * k; wsum += k;
    }
    out[i] = wsum ? s / wsum : 0;
  }
  return out;
}

/** Biquad coefficients (RBJ cookbook). type: lowpass|highpass|bandpass|peaking|lowshelf|highshelf. */
export function biquad(type, f0, rate, { q = 0.7071, gainDb = 0 } = {}) {
  const A = 10 ** (gainDb / 40);
  const w = 2 * Math.PI * Math.min(f0, rate * 0.49) / rate;
  const cw = Math.cos(w), sw = Math.sin(w);
  const alpha = sw / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lowpass': b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'highpass': b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'bandpass': b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'peaking': b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A; break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) - (A - 1) * cw + s); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - s);
      a0 = (A + 1) + (A - 1) * cw + s; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - s; break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) + (A - 1) * cw + s); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - s);
      a0 = (A + 1) - (A - 1) * cw + s; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - s; break;
    }
    default: throw new Error(`unknown filter ${type}`);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Runs a biquad over a signal (a new array unless inPlace). Direct form I. */
export function filter(x, c, { inPlace = false } = {}) {
  const y = inPlace ? x : new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const o = c.b0 * v + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = o;
    y[i] = o;
  }
  return y;
}

/** Median of a small array (copied, sorted). */
export function median(a) {
  if (!a.length) return 0;
  const s = Float64Array.from(a).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Root mean square of a range. */
export function rms(x, from = 0, to = x.length) {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

export const midiToHz = (m) => 440 * 2 ** ((m - 69) / 12);
export const hzToMidi = (f) => 69 + 12 * Math.log2(f / 440);
export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const noteName = (m) => `${NOTE_NAMES[((Math.round(m) % 12) + 12) % 12]}${Math.floor(Math.round(m) / 12) - 1}`;
