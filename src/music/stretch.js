// Tempo and pitch changes of recorded audio (stems), on this computer:
//   timeStretch: WSOLA (overlap-add of Hann windowed grains, each grain shifted up to 10 ms to line up with the
//                natural continuation of the one before), so the length changes and the pitch does not.
//   pitchShift:  stretch by 2^(n/12), then resample back to the original length, so the pitch moves n semitones.
// The alignment is searched on a copy at a quarter of the rate, then refined at the full rate. Good for moderate
// changes (about 0.7x to 1.4x, plus or minus 5 semitones); voices get a little phasey beyond that.
import { resample } from './dsp.js';

/**
 * @param {Float32Array[]} channels
 * @param {number} speed > 1 is faster (shorter), < 1 slower (longer)
 * @returns {Float32Array[]}
 */
export function timeStretch(channels, speed, rate = 44100) {
  if (!(speed > 0) || Math.abs(speed - 1) < 1e-4) return channels.map((c) => c.slice());
  const N = Math.round(rate * 0.046 / 2) * 2; // about 46 ms grains
  const Hs = N / 2;
  const Ha = Hs * speed;
  const tol = Math.round(rate * 0.01);
  const len = channels[0].length;
  const outLen = Math.max(1, Math.round(len / speed));
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  // mono guide, and a quarter rate copy for the coarse search
  const mono = new Float32Array(len);
  for (const c of channels) for (let i = 0; i < len; i++) mono[i] += c[i] / channels.length;
  const D = 4;
  const small = new Float32Array(Math.ceil(len / D));
  for (let i = 0; i < small.length; i++) { let s = 0; for (let j = 0; j < D && i * D + j < len; j++) s += mono[i * D + j]; small[i] = s / D; }
  const out = channels.map(() => new Float32Array(outLen + N));
  const wsum = new Float32Array(outLen + N);
  let prevPos = 0; // where the last grain was read
  const L = Math.round(N / 2); // compared overlap length
  for (let k = 0; k * Hs < outLen; k++) {
    const nominal = Math.round(k * Ha);
    let pos = nominal;
    if (k > 0) {
      // the natural continuation of the previous grain starts at prevPos + Hs
      const target = prevPos + Hs;
      const corr = (p, x, step) => { let s = 0; for (let i = 0; i < L; i += step) { const a = p + i, b = target + i; if (a < 0 || b < 0 || a >= len || b >= len) break; s += x[a] * x[b]; } return s; };
      let best = -Infinity, bp = nominal;
      for (let d = -tol; d <= tol; d += D) {
        const p = nominal + d;
        if (p < 0 || p + N >= len) continue;
        let s = 0;
        const p4 = Math.floor(p / D), t4 = Math.floor(target / D);
        for (let i = 0; i < L / D; i++) { const a = p4 + i, b = t4 + i; if (b >= small.length || a >= small.length) break; s += small[a] * small[b]; }
        if (s > best) { best = s; bp = p; }
      }
      best = -Infinity;
      let fine = bp;
      for (let d = -D; d <= D; d++) { const p = bp + d; if (p < 0 || p + N >= len) continue; const s = corr(p, mono, 2); if (s > best) { best = s; fine = p; } }
      pos = fine;
    }
    pos = Math.max(0, Math.min(len - 1, pos));
    const o = k * Hs;
    for (let c = 0; c < channels.length; c++) {
      const src = channels[c], dst = out[c];
      for (let i = 0; i < N; i++) { const j = pos + i; if (j >= len) break; dst[o + i] += src[j] * win[i]; }
    }
    for (let i = 0; i < N; i++) wsum[o + i] += win[i];
    prevPos = pos;
  }
  return out.map((ch) => { const r = new Float32Array(outLen); for (let i = 0; i < outLen; i++) r[i] = wsum[i] > 1e-3 ? ch[i] / wsum[i] : 0; return r; });
}

/** Pitch shift by semitones keeping the length. */
export function pitchShift(channels, semitones, rate = 44100) {
  if (!semitones) return channels.map((c) => c.slice());
  const a = 2 ** (semitones / 12);
  const st = timeStretch(channels, 1 / a, rate);
  const len = channels[0].length;
  return st.map((c) => { const r = resample(c, rate * a, rate); const o = new Float32Array(len); o.set(r.subarray(0, len)); return o; });
}
