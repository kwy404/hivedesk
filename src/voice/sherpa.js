// The natural voices: one sentence through the sherpa-onnx text to speech program (Supertonic 3 or Kokoro), on this
// computer. Like Piper, one short process per sentence; the program writes a WAV file, which comes back with the
// breath after the sentence added as silence.
//
// Paths: the program reads ANSI arguments on Windows, so every model path is relative to the pack folder (the
// working directory) and the output file is written there too; accented user folders stay out of the arguments.
// The text itself is an argument (the program has no other way in): on Windows it is re-encoded so the bytes the
// program receives are UTF-8 (textArg); where that cannot work (a multibyte ANSI code page) the voice is not offered.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { pcmToWav } from './wav.js';

export const MAX_SHERPA_CHARS = 600;

/** The arguments of one sentence for a voice (pure; paths relative to the pack folder). */
export function sherpaArgs(voice, { text, out, threads = 2, lengthScale, steps } = {}) {
  const speed = Number.isFinite(lengthScale) && lengthScale > 0 ? Math.min(2, Math.max(0.5, 1 / lengthScale)) : 1;
  const a = [`--num-threads=${threads}`, `--sid=${voice.sid | 0}`, `--output-filename=${out}`];
  if (voice.family === 'supertonic') {
    a.push(
      '--supertonic-duration-predictor=duration_predictor.int8.onnx', '--supertonic-text-encoder=text_encoder.int8.onnx',
      '--supertonic-vector-estimator=vector_estimator.int8.onnx', '--supertonic-vocoder=vocoder.int8.onnx',
      '--supertonic-tts-json=tts.json', '--supertonic-unicode-indexer=unicode_indexer.bin', '--supertonic-voice-style=voice.bin',
      `--lang=${voice.lang || 'en'}`, `--num-steps=${steps || 8}`, `--speed=${round(speed)}`
    );
  } else {
    a.push(
      '--kokoro-model=model.int8.onnx', '--kokoro-voices=voices.bin', '--kokoro-tokens=tokens.txt', '--kokoro-data-dir=espeak-ng-data',
      // English reads through its lexicon (better stress than espeak), the other languages through espeak-ng
      ...(/^en/.test(voice.lang || '') ? ['--kokoro-lexicon=lexicon-us-en.txt'] : [`--kokoro-lang=${voice.lang}`, '--kokoro-lexicon=lexicon-us-en.txt']),
      `--kokoro-length-scale=${round(1 / speed)}`
    );
  }
  a.push(text);
  return a;
}

const round = (v) => Math.round(v * 100) / 100;

/**
 * The text as an argument the program reads as UTF-8. Elsewhere than Windows, the text itself. On Windows the C
 * runtime turns the command line into the ANSI code page: for UTF-8 (65001) nothing changes; for a single byte
 * code page (1250 to 1258) each UTF-8 byte is sent as the character of that code page with the same byte, so the
 * conversion gives back the UTF-8 bytes. Returns null when the text cannot reach the program intact.
 * @param {string} text
 * @param {{ platform?: string, acp?: number|null }} [o]
 */
export function textArg(text, o = {}) {
  const platform = o.platform || process.platform;
  const s = String(text || '');
  if (platform !== 'win32' || /^[\x20-\x7e]*$/.test(s)) return s;
  const acp = Number(o.acp);
  if (acp === 65001) return s;
  if (acp >= 1250 && acp <= 1258) {
    try {
      const out = new TextDecoder(`windows-${acp}`, { fatal: true }).decode(Buffer.from(s, 'utf8'));
      return out;
    } catch { return null; }
  }
  return null;
}

let acpCache;
/** The ANSI code page of Windows (from the registry), or null elsewhere or when it cannot be read. */
export function windowsAcp(run = execFileSync) {
  if (process.platform !== 'win32') return null;
  if (acpCache !== undefined) return acpCache;
  try {
    const out = String(run('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage', '/v', 'ACP'], { windowsHide: true, timeout: 5000 }));
    acpCache = Number(/ACP\s+REG_SZ\s+(\d+)/.exec(out)?.[1]) || null;
  } catch { acpCache = null; }
  return acpCache;
}

/** True when this computer can pass the language's letters to the program (always outside Windows). */
export function sherpaCanSay(sample, o = {}) {
  return textArg(sample, { ...o, acp: o.acp !== undefined ? o.acp : windowsAcp() }) !== null;
}

/** The environment that lets the program find its libraries (lib/ next to bin/ in the release archives). */
export function sherpaEnv(binary, platform = process.platform, base = process.env) {
  const libDir = path.join(path.dirname(path.dirname(binary)), 'lib');
  const env = { ...base };
  const sep = path.delimiter;
  if (platform === 'linux') env.LD_LIBRARY_PATH = `${libDir}${env.LD_LIBRARY_PATH ? sep + env.LD_LIBRARY_PATH : ''}`;
  else if (platform === 'darwin') env.DYLD_LIBRARY_PATH = `${libDir}${env.DYLD_LIBRARY_PATH ? sep + env.DYLD_LIBRARY_PATH : ''}`;
  else env.PATH = `${path.dirname(binary)}${sep}${libDir}${sep}${env.PATH || env.Path || ''}`;
  return env;
}

/**
 * @param {{ binary: string, dir: string, voice: object, text: string, lengthScale?: number, silenceMs?: number, threads?: number,
 *   spawnImpl?: typeof spawn, timeoutMs?: number, signal?: AbortSignal, acp?: number|null }} o  dir: the unpacked pack folder
 * @returns {Promise<Buffer>} a 16 bit WAV
 */
export function sherpaSpeak(o) {
  const text = String(o.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_SHERPA_CHARS);
  if (!text) return Promise.reject(Object.assign(new Error('nothing to say'), { code: 'bad_request' }));
  const arg = textArg(text, { acp: o.acp !== undefined ? o.acp : windowsAcp() });
  if (arg === null) return Promise.reject(Object.assign(new Error('this voice cannot read these letters on this computer; use the standard voice'), { code: 'tts_unsupported' }));
  const out = `hd-say-${crypto.randomBytes(6).toString('hex')}.wav`;
  const threads = o.threads || Math.max(1, Math.min(4, os.cpus().length));
  const args = sherpaArgs(o.voice, { text: arg.startsWith('-') ? ` ${arg}` : arg, out, threads, lengthScale: o.lengthScale });
  const file = path.join(o.dir, out);
  return new Promise((resolve, reject) => {
    const sp = o.spawnImpl || spawn;
    const child = sp(o.binary, args, { cwd: o.dir, env: sherpaEnv(o.binary), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    const kill = () => { try { child.kill(); } catch { /* gone */ } };
    const timer = setTimeout(kill, o.timeoutMs || 60000);
    o.signal?.addEventListener('abort', kill, { once: true });
    child.stdout?.on('data', () => {});
    child.stderr?.on('data', (c) => { err = (err + c).slice(-1500); });
    const clean = () => { clearTimeout(timer); o.signal?.removeEventListener('abort', kill); };
    child.on('error', (e) => {
      clean();
      reject(Object.assign(new Error(`sherpa-onnx: ${e.code === 'ENOENT' ? 'the voice program is missing' : e.message}`), { code: e.code === 'ENOENT' ? 'tts_missing' : 'tts_failed' }));
    });
    child.on('close', (code) => {
      clean();
      let wav = null;
      try { wav = fs.readFileSync(file); } catch { wav = null; }
      fs.rmSync(file, { force: true });
      if (o.signal?.aborted) return reject(Object.assign(new Error('stopped'), { code: 'aborted' }));
      if (code !== 0 || !wav) {
        const last = err.trim().split(/\r?\n/).filter((l) => !/^(The text is|Elapsed|Real-time|Saved to|Audio duration)/.test(l)).pop();
        return reject(Object.assign(new Error(`sherpa-onnx: ${last || `exit ${code}`}`), { code: 'tts_failed' }));
      }
      try { resolve(withPause(wav, o.silenceMs)); } catch (e) { reject(Object.assign(new Error(`sherpa-onnx: ${e.message}`), { code: 'tts_failed' })); }
    });
  });
}

/** The program's WAV as 16 bit PCM with `ms` of silence after it (the breath before the next sentence). */
export function withPause(wav, ms) {
  const w = pcm16(wav);
  const pad = Math.max(0, Math.min(2000, Number(ms) || 0));
  return pcmToWav(pad ? Buffer.concat([w.pcm, Buffer.alloc(Math.round(w.rate * pad / 1000) * 2)]) : w.pcm, w.rate);
}

/** The samples of a 16 bit PCM mono WAV at any rate: { rate, pcm }. */
export function pcm16(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('the voice did not write a WAV file');
  let off = 12;
  let fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(off + 8), channels: buf.readUInt16LE(off + 10), rate: buf.readUInt32LE(off + 12), bits: buf.readUInt16LE(off + 22) };
    else if (id === 'data') {
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16 || fmt.channels !== 1) throw new Error('the voice wrote an unexpected WAV format');
      const pcm = buf.subarray(off + 8, Math.min(buf.length, off + 8 + size));
      return { rate: fmt.rate, pcm: pcm.length % 2 ? pcm.subarray(0, pcm.length - 1) : pcm };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('the WAV file has no audio data');
}
