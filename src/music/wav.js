// WAV in and out for the music studio. Pure functions, no node: imports, so the window (the studio page) and the
// engine share them. Audio inside the studio is always float channels (Float32Array per channel) at one rate.

/**
 * Float channels to a 16 bit PCM WAV file.
 * @param {Float32Array[]} channels one array per channel, same length
 * @param {number} rate samples per second
 * @returns {Uint8Array}
 */
export function encodeWav(channels, rate) {
  const nch = channels.length;
  const n = nch ? channels[0].length : 0;
  const data = n * nch * 2;
  const out = new Uint8Array(44 + data);
  const v = new DataView(out.buffer);
  const tag = (o, s) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + data, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nch, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * nch * 2, true); v.setUint16(32, nch * 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, data, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i] || 0));
      v.setInt16(o, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
      o += 2;
    }
  }
  return out;
}

/**
 * Reads a PCM WAV (8, 16, 24 or 32 bit integer, or 32 bit float). Returns null when it is not one.
 * @param {Uint8Array} bytes
 * @returns {{ rate: number, channels: Float32Array[], bits: number, format: number } | null}
 */
export function decodeWav(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 44) return null;
  const str = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (str(0) !== 'RIFF' || str(8) !== 'WAVE') return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 12;
  let fmt = null;
  while (o + 8 <= b.length) {
    const id = str(o);
    let size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      let format = v.getUint16(body, true);
      if (format === 0xfffe && size >= 26) format = v.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, nch: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data' && fmt) {
      if (size > b.length - body || size === 0xffffffff) size = b.length - body; // streamed files write a wrong size
      return readPcm(v, body, size, fmt);
    }
    o = body + size + (size & 1);
  }
  return null;
}

function readPcm(v, start, size, { format, nch, rate, bits }) {
  if (!nch || !rate || (format !== 1 && format !== 3)) return null;
  const bps = bits / 8;
  if (![1, 2, 3, 4].includes(bps) || (format === 3 && bits !== 32)) return null;
  const n = Math.floor(size / (bps * nch));
  const channels = Array.from({ length: nch }, () => new Float32Array(n));
  let o = start;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      let s;
      if (format === 3) s = v.getFloat32(o, true);
      else if (bps === 1) s = (v.getUint8(o) - 128) / 128;
      else if (bps === 2) s = v.getInt16(o, true) / 0x8000;
      else if (bps === 3) { const x = v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getInt8(o + 2) << 16); s = x / 0x800000; }
      else s = v.getInt32(o, true) / 0x80000000;
      channels[c][i] = s;
      o += bps;
    }
  }
  return { rate, channels, bits, format };
}

/** Linear resampling and channel matching, enough for the studio (sources become `rate`, stereo). */
export function conform({ rate, channels }, toRate, toChannels = 2) {
  let chs = channels.length ? channels : [new Float32Array(0)];
  if (chs.length === 1 && toChannels === 2) chs = [chs[0], chs[0]];
  else if (chs.length > toChannels) {
    if (toChannels === 1) { const m = new Float32Array(chs[0].length); for (const c of chs) for (let i = 0; i < m.length; i++) m[i] += c[i] / chs.length; chs = [m]; }
    else chs = chs.slice(0, toChannels);
  }
  if (rate === toRate) return chs.map((c) => (c instanceof Float32Array ? c : Float32Array.from(c)));
  const ratio = rate / toRate;
  const n = Math.floor(chs[0].length / ratio);
  return chs.map((c) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i * ratio;
      const k = Math.floor(x);
      const f = x - k;
      out[i] = (c[k] || 0) * (1 - f) + (c[k + 1] ?? c[k] ?? 0) * f;
    }
    return out;
  });
}

/**
 * Loudness facts of float channels: peak, RMS (whole file) and the share of 100 ms windows that are silent
 * (RMS under -50 dBFS). Used by tests and the smoke stage to prove a piece is real, not silence.
 */
export function audioStats(channels, rate) {
  const n = channels[0]?.length || 0;
  let peak = 0;
  let sum = 0;
  const win = Math.max(1, Math.round(rate / 10));
  let silent = 0;
  let windows = 0;
  for (let w = 0; w < n; w += win) {
    let ws = 0;
    const end = Math.min(n, w + win);
    for (let i = w; i < end; i++) {
      for (const c of channels) { const s = c[i]; const a = Math.abs(s); if (a > peak) peak = a; ws += s * s; }
    }
    sum += ws;
    const rms = Math.sqrt(ws / ((end - w) * channels.length));
    if (rms < 0.00316) silent++;
    windows++;
  }
  const rms = n ? Math.sqrt(sum / (n * channels.length)) : 0;
  return { seconds: n / rate, peak, rms, rmsDb: rms > 0 ? 20 * Math.log10(rms) : -Infinity, silentShare: windows ? silent / windows : 1 };
}

/** A small peak overview for drawing a waveform: `points` pairs of [min, max] over the mono mix. */
export function peaks(channels, points = 200) {
  const n = channels[0]?.length || 0;
  const out = [];
  const step = Math.max(1, Math.floor(n / points));
  for (let p = 0; p < points && p * step < n; p++) {
    let lo = 0;
    let hi = 0;
    const end = Math.min(n, (p + 1) * step);
    for (let i = p * step; i < end; i += 4) {
      let s = 0;
      for (const c of channels) s += c[i];
      s /= channels.length;
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
    out.push([Math.round(lo * 1000) / 1000, Math.round(hi * 1000) / 1000]);
  }
  return out;
}
