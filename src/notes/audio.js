// The sound of a class or a meeting as 16 kHz mono 16 bit PCM (audio.pcm in the note folder): a WAV of any
// rate and channels is converted here; any other audio or video file (MP3, M4A, OGG, OPUS, WEBM, MP4, MKV...)
// goes through the small ffmpeg the video maker downloads on demand (src/video/ffmpeg.js).
import fs from 'node:fs';
import { spawn } from 'node:child_process';

export const RATE = 16000;

/** The format of a WAV buffer, or null when it is not a WAV this code reads (then ffmpeg converts it). */
export function wavInfo(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let off = 12;
  let fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ' && body + 16 <= buf.length) {
      let format = buf.readUInt16LE(body);
      if (format === 0xfffe && size >= 26) format = buf.readUInt16LE(body + 24); // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    } else if (id === 'data' && fmt) {
      const ok = (fmt.format === 1 && [8, 16, 24, 32].includes(fmt.bits)) || (fmt.format === 3 && fmt.bits === 32);
      if (!ok || !fmt.channels || !fmt.rate) return null;
      return { ...fmt, dataOffset: body, dataBytes: Math.min(size, buf.length - body) };
    }
    off = body + size + (size % 2);
  }
  return null;
}

/** A WAV buffer as 16 kHz mono Int16 samples (channels averaged, linear resampling). */
export function wavTo16k(buf) {
  const w = wavInfo(buf);
  if (!w) throw Object.assign(new Error('not a WAV this app reads'), { code: 'bad_request' });
  const bps = w.bits / 8;
  const frames = Math.floor(w.dataBytes / (bps * w.channels));
  const sample = (i, c) => {
    const o = w.dataOffset + (i * w.channels + c) * bps;
    if (w.format === 3) return buf.readFloatLE(o);
    if (w.bits === 16) return buf.readInt16LE(o) / 32768;
    if (w.bits === 8) return (buf[o] - 128) / 128;
    if (w.bits === 24) return buf.readIntLE(o, 3) / 8388608;
    return buf.readInt32LE(o) / 2147483648;
  };
  const mono = (i) => { let s = 0; for (let c = 0; c < w.channels; c++) s += sample(i, c); return s / w.channels; };
  const ratio = w.rate / RATE;
  const n = Math.floor(frames / ratio);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const x = i * ratio;
    const j = Math.floor(x);
    const f = x - j;
    const a = mono(j);
    const b = j + 1 < frames ? mono(j + 1) : a;
    const v = Math.max(-1, Math.min(1, a + (b - a) * f));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
}

/** Converts any audio or video file to 16 kHz mono s16le with ffmpeg. */
export function ffmpegToPcm(bin, input, output, { spawnImpl = spawn, timeoutMs = 30 * 60000, signal } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', output];
    const child = spawnImpl(bin, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr?.on('data', (d) => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, timeoutMs);
    const onAbort = () => { try { child.kill(); } catch { /* gone */ } };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => { clearTimeout(timer); reject(Object.assign(new Error(`ffmpeg could not start: ${e.message}`), { code: 'convert_failed' })); });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (code === 0 && fs.existsSync(output)) resolve(output);
      else reject(Object.assign(new Error(`this file could not be read as audio${err ? `: ${err.split('\n').filter(Boolean).pop()}` : ''}`), { code: signal?.aborted ? 'cancelled' : 'convert_failed' }));
    });
  });
}

/** Reads part of a PCM file (16 bit) as Int16 samples. */
export function readPcm(file, startSample, count) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(count * 2);
    const n = fs.readSync(fd, buf, 0, buf.length, startSample * 2);
    return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(n / 2));
  } finally { fs.closeSync(fd); }
}

/** 16 bit mono PCM samples as a 16 kHz WAV buffer (what the speech to text takes). */
export function int16ToWav(samples, rate = RATE) {
  const pcm = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii'); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii'); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
