// Small audio helpers for the wow features (podcast, your own voice, the talking face): read and write PCM WAV,
// change the sample rate, join pieces with pauses, raise the pitch of a voice without changing its speed, and
// measure loudness and the pitch of a speaker. Pure JavaScript, no node: imports (the page can use it too).

/** A PCM WAV (8, 16, 24 or 32 bit integer, or 32 bit float) as mono float samples. Throws on anything else. */
export function readWav(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
  if (b.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw Object.assign(new Error('not a WAV file'), { code: 'bad_audio' });
  let p = 12;
  let fmt = null;
  while (p + 8 <= b.length) {
    const id = tag(p);
    const size = dv.getUint32(p + 4, true);
    if (id === 'fmt ') fmt = { format: dv.getUint16(p + 8, true), channels: dv.getUint16(p + 10, true), rate: dv.getUint32(p + 12, true), bits: dv.getUint16(p + 22, true) };
    if (id === 'data') {
      if (!fmt) break;
      const bytes = fmt.bits / 8;
      const frame = bytes * fmt.channels;
      const n = Math.floor(Math.min(size, b.length - p - 8) / frame);
      const out = new Float32Array(n);
      const at = p + 8;
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let c = 0; c < fmt.channels; c++) {
          const o = at + i * frame + c * bytes;
          let v;
          if (fmt.format === 3 && fmt.bits === 32) v = dv.getFloat32(o, true);
          else if (fmt.bits === 16) v = dv.getInt16(o, true) / 32768;
          else if (fmt.bits === 8) v = (b[o] - 128) / 128;
          else if (fmt.bits === 24) v = (((b[o + 2] << 24) | (b[o + 1] << 16) | (b[o] << 8)) >> 8) / 8388608;
          else if (fmt.bits === 32) v = dv.getInt32(o, true) / 2147483648;
          else throw Object.assign(new Error(`unsupported WAV (${fmt.bits} bit)`), { code: 'bad_audio' });
          sum += v;
        }
        out[i] = sum / fmt.channels;
      }
      return { rate: fmt.rate, samples: out, seconds: n / fmt.rate };
    }
    p += 8 + size + (size & 1);
  }
  throw Object.assign(new Error('the WAV has no audio data'), { code: 'bad_audio' });
}

/** Mono float samples as a 16 bit PCM WAV. */
export function writeWav(samples, rate) {
  const n = samples.length;
  const out = new Uint8Array(44 + n * 2);
  const dv = new DataView(out.buffer);
  const put = (p, s) => { for (let i = 0; i < 4; i++) out[p + i] = s.charCodeAt(i); };
  put(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); put(8, 'WAVE'); put(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); put(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const v = Math.max(-1, Math.min(1, samples[i])); dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
  return out;
}

/** Linear resampling (good enough for speech). */
export function resample(samples, from, to) {
  if (from === to || !samples.length) return Float32Array.from(samples);
  const n = Math.max(1, Math.round((samples.length * to) / from));
  const out = new Float32Array(n);
  const step = from / to;
  for (let i = 0; i < n; i++) {
    const x = i * step;
    const a = Math.floor(x);
    const f = x - a;
    const s0 = samples[Math.min(a, samples.length - 1)];
    const s1 = samples[Math.min(a + 1, samples.length - 1)];
    out[i] = s0 + (s1 - s0) * f;
  }
  return out;
}

/**
 * Raises the pitch by `factor` (1.12 = 12 % higher). Played faster by resampling, which also shortens it; the
 * caller asks the voice for slower speech first (Piper length scale = factor) so the speed stays the same.
 */
export function pitchUp(samples, factor) {
  if (!(factor > 0) || factor === 1) return Float32Array.from(samples);
  return resample(samples, Math.round(1000 * factor), 1000);
}

/** Pieces of speech of one rate joined in order, with `gapMs` of silence between them. */
export function joinPieces(pieces, rate, gapMs = 350) {
  const gap = Math.round((rate * gapMs) / 1000);
  let n = 0;
  for (const p of pieces) n += p.length;
  n += gap * Math.max(0, pieces.length - 1);
  const out = new Float32Array(n);
  let o = 0;
  pieces.forEach((p, i) => { out.set(p, o); o += p.length + (i < pieces.length - 1 ? gap : 0); });
  return out;
}

/** Root mean square loudness of a range. */
export function rms(samples, from = 0, to = samples.length) {
  let s = 0;
  const a = Math.max(0, from);
  const b = Math.min(samples.length, to);
  for (let i = a; i < b; i++) s += samples[i] * samples[i];
  return b > a ? Math.sqrt(s / (b - a)) : 0;
}

/** Loudness envelope: one RMS value per frame of `fps` frames a second (the mouth of the talking face). */
export function envelope(samples, rate, fps = 30) {
  const win = Math.max(1, Math.round(rate / fps));
  const out = [];
  for (let i = 0; i < samples.length; i += win) out.push(rms(samples, i, i + win));
  return out;
}

/**
 * The median pitch of a voice in Hz (autocorrelation on voiced 40 ms frames, 70 to 400 Hz), or 0 when no frame
 * is voiced. Used to pick the local voice closest to the person's own.
 */
export function medianPitch(samples, rate) {
  const win = Math.round(rate * 0.04);
  const minLag = Math.floor(rate / 400);
  const maxLag = Math.ceil(rate / 70);
  const loud = rms(samples) * 0.6;
  const found = [];
  for (let s = 0; s + win + maxLag < samples.length && found.length < 400; s += win) {
    if (rms(samples, s, s + win) < Math.max(0.01, loud)) continue;
    let best = 0;
    let lag = 0;
    let e0 = 0;
    for (let i = 0; i < win; i++) e0 += samples[s + i] * samples[s + i];
    const rs = [];
    for (let l = minLag; l <= maxLag; l++) {
      let c = 0;
      let e1 = 0;
      for (let i = 0; i < win; i++) { c += samples[s + i] * samples[s + i + l]; e1 += samples[s + i + l] * samples[s + i + l]; }
      const r = c / Math.sqrt(e0 * e1 || 1);
      rs.push(r);
      if (r > best) best = r;
    }
    // the first strong peak is the period (multiples of it correlate as well: an octave too low)
    for (let k = 1; k < rs.length - 1; k++) if (rs[k] >= best * 0.9 && rs[k] >= rs[k - 1] && rs[k] >= rs[k + 1]) { lag = k + minLag; break; }
    if (best > 0.5 && lag) found.push(rate / lag);
  }
  if (!found.length) return 0;
  found.sort((a, b) => a - b);
  return Math.round(found[Math.floor(found.length / 2)]);
}

/** Seconds of a 16 bit mono WAV from its byte length (header of 44 bytes). */
export const wavSeconds = (bytes, rate) => Math.max(0, (bytes - 44) / 2 / rate);
