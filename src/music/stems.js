// Splitting a song into parts (stems) on this computer, without a neural model.
//
// What it is, honestly: a spectral split, not a learned separator. Per short time spectrum (2048 samples, hop 512):
//   - harmonic / percussive split by median filtering (steady partials over time vs. broadband clicks over frequency),
//   - the center channel (what is equally loud and in phase in left and right, where most lead vocals sit),
//   - the low band (below about 250 Hz) of the harmonic part as bass.
// The four soft masks always add up to one, so the stems added back give the original mix exactly.
//   vocals = harmonic x center x 150 Hz..8 kHz   (lead voice or any centered lead instrument)
//   drums  = percussive
//   bass   = harmonic x low band
//   other  = the rest (guitars, keys, pads, side panned parts)
// A mono file has everything in the center, so its "vocals" stem holds every centered harmonic part.
// Pure functions, no node: imports.
import { fft } from './dsp.js';

export const STEM_NAMES = ['vocals', 'drums', 'bass', 'other'];
export const METHOD = 'spectral-hpss-center';

function sortSmall(a, n) {
  for (let i = 1; i < n; i++) { const v = a[i]; let j = i - 1; while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j--; } a[j + 1] = v; }
  return a[n >> 1];
}

/**
 * @param {Float32Array[]} channels stereo (a mono input is used for both sides)
 * @param {number} rate
 * @returns {{ stems: Record<string, Float32Array[]>, method: string, ms: number, mono: boolean }}
 */
export function separate(channels, rate, { size = 2048, hop = 512, kt = 13, kf = 13, ktLow = 31, onProgress = () => {} } = {}) {
  const t0 = Date.now();
  const L = channels[0], R = channels[1] || channels[0];
  const len = L.length;
  const mono = !channels[1] || channels[1] === channels[0];
  const N = size, B = N / 2 + 1;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); // sqrt Hann for analysis and synthesis
  const frames = Math.ceil((len + N) / hop);
  const out = Object.fromEntries(STEM_NAMES.map((s) => [s, [new Float32Array(len), new Float32Array(len)]]));
  const norm = new Float32Array(len);
  // below 300 Hz a longer time median: a kick drum rings for a few tenths of a second, a bass note longer
  const half = kt >> 1, fh = kf >> 1, lowHalf = ktLow >> 1;
  const RING = Math.max(kt, ktLow);
  // ring of the last frames: complex L, R spectra and the magnitude used for the masks
  const ring = Array.from({ length: RING }, () => ({ lr: new Float64Array(B), li: new Float64Array(B), rr: new Float64Array(B), ri: new Float64Array(B), m: new Float32Array(B), f: -1 }));
  const zr = new Float64Array(N), zi = new Float64Array(N);
  const tmp = new Float64Array(Math.max(RING, kf));
  const binHz = rate / N;
  const low = new Float32Array(B), band = new Float32Array(B);
  for (let k = 0; k < B; k++) {
    const f = k * binHz;
    low[k] = f < 200 ? 1 : f < 300 ? (300 - f) / 100 : 0;
    band[k] = f < 120 ? 0 : f < 180 ? (f - 120) / 60 : f < 7000 ? 1 : f < 9000 ? (9000 - f) / 2000 : 0;
  }
  const masks = STEM_NAMES.map(() => new Float32Array(B));
  const yr = new Float64Array(N), yi = new Float64Array(N);

  const analyse = (f) => {
    const slot = ring[f % RING];
    slot.f = f;
    const start = f * hop - N;
    for (let i = 0; i < N; i++) { const j = start + i; const w = win[i]; zr[i] = j >= 0 && j < len ? L[j] * w : 0; zi[i] = j >= 0 && j < len ? R[j] * w : 0; }
    fft(zr, zi);
    for (let k = 0; k < B; k++) {
      const nk = (N - k) % N;
      // two real signals from one complex FFT
      const lr = (zr[k] + zr[nk]) / 2, li = (zi[k] - zi[nk]) / 2;
      const rr = (zi[k] + zi[nk]) / 2, ri = -(zr[k] - zr[nk]) / 2;
      slot.lr[k] = lr; slot.li[k] = li; slot.rr[k] = rr; slot.ri[k] = ri;
      slot.m[k] = (Math.hypot(lr, li) + Math.hypot(rr, ri)) / 2;
    }
  };
  const synth = (f) => {
    const c = ring[f % RING];
    if (c.f !== f) return;
    for (let k = 0; k < B; k++) {
      let n = 0;
      const reach = low[k] > 0 ? lowHalf : half;
      for (const s of ring) if (s.f >= 0 && Math.abs(s.f - f) <= reach) tmp[n++] = s.m[k];
      const H = sortSmall(tmp, n);
      n = 0;
      for (let j = Math.max(0, k - fh); j <= Math.min(B - 1, k + fh); j++) tmp[n++] = c.m[j];
      const P = sortSmall(tmp, n);
      const h2 = H * H, p2 = P * P;
      const mh = h2 + p2 > 0 ? h2 / (h2 + p2) : 0.5;
      const el = c.lr[k] * c.lr[k] + c.li[k] * c.li[k], er = c.rr[k] * c.rr[k] + c.ri[k] * c.ri[k];
      const sim = el + er > 0 ? Math.max(0, Math.min(1, 2 * (c.lr[k] * c.rr[k] + c.li[k] * c.ri[k]) / (el + er))) : 0;
      const center = sim ** 6;
      const vocals = mh * center * band[k] * (1 - low[k]);
      const bass = mh * low[k];
      const drums = 1 - mh;
      masks[0][k] = vocals; masks[1][k] = drums; masks[2][k] = bass; masks[3][k] = Math.max(0, 1 - vocals - drums - bass);
    }
    const start = f * hop - N;
    for (let s = 0; s < STEM_NAMES.length; s++) {
      const m = masks[s];
      for (let k = 0; k < B; k++) {
        const g = m[k];
        // Y = L + jR at bin k; the mirrored bin carries conj(L) + j conj(R)
        yr[k] = g * (c.lr[k] - c.ri[k]); yi[k] = g * (c.li[k] + c.rr[k]);
        if (k > 0 && k < N / 2) { yr[N - k] = g * (c.lr[k] + c.ri[k]); yi[N - k] = g * (-c.li[k] + c.rr[k]); }
      }
      // inverse by conjugation
      for (let i = 0; i < N; i++) yi[i] = -yi[i];
      fft(yr, yi);
      const oL = out[STEM_NAMES[s]][0], oR = out[STEM_NAMES[s]][1];
      for (let i = 0; i < N; i++) {
        const j = start + i;
        if (j < 0 || j >= len) continue;
        oL[j] += yr[i] / N * win[i];
        oR[j] += -yi[i] / N * win[i];
      }
    }
    for (let i = 0; i < N; i++) { const j = start + i; if (j >= 0 && j < len) norm[j] += win[i] * win[i]; }
  };
  for (let f = 0; f < frames + lowHalf; f++) {
    if (f < frames) analyse(f);
    if (f - lowHalf >= 0) synth(f - lowHalf);
    if (f % 400 === 0) onProgress({ phase: 'stems', fraction: Math.min(1, f / (frames + lowHalf)) });
  }
  for (const s of STEM_NAMES) for (const ch of out[s]) for (let i = 0; i < len; i++) ch[i] = norm[i] > 1e-6 ? ch[i] / norm[i] : 0;
  if (mono) for (const s of STEM_NAMES) out[s][1] = out[s][0];
  return { stems: out, method: METHOD, ms: Date.now() - t0, mono };
}
