// Local speech for the smoke stages that hear and speak (captions, talk), the same way the "notes" stage does it:
// after the same yes the app asks for, the engine downloads the speech to text (whisper.cpp CPU build and the
// base model) and the Portuguese Piper voice. Skipped only where there is no build for the system (macOS has no
// whisper.cpp download; a system whisper-server counts).
//   ensureSpeech(ctx)            -> { voiceId, stt } or { skip: reason }
//   speak(ctx, text, voiceId)    -> WAV bytes from POST /api/voice/tts
//   transcribe(ctx, wav, lang)   -> { text, ... } from POST /api/voice/stt (raw WAV body, the engine token)
//   readWav, resample, encodeWav, rms, fold: small audio and text helpers
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { openPage } from './stage.mjs';

export const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export async function ensureSpeech(ctx, { lang = 'pt-BR' } = {}) {
  const { client, log } = ctx;
  const cmd = (type, data, ms = 120000) => client.command(type, data, { timeoutMs: ms });
  let st = await cmd('voice.status', {});
  const runtimes = st.stt?.runtimes || [];
  if (!st.stt?.ready && !runtimes.length && !st.stt?.system) return { skip: `no speech to text build for ${process.platform}-${process.arch}` };
  if (!st.tts?.runtime) return { skip: `no Piper voice build for ${process.platform}-${process.arch}` };
  await client.connect();
  const want = [];
  if (!st.stt.ready) {
    if (!st.stt.runtime && !st.stt.system) {
      const rt = runtimes.find((r) => !r.gpu && r.installed) || runtimes.find((r) => !r.gpu) || runtimes[0];
      if (!rt.installed) want.push(rt.id);
    }
    const model = (st.stt.models || []).find((m) => m.installed) || (st.stt.models || []).find((m) => m.id === 'base');
    if (model && !model.installed) want.push(model.id);
  }
  if (!st.tts.runtime.installed) want.push(st.tts.runtime.id);
  const voiceId = st.tts.recommended?.[lang]?.voice || (st.tts.voices || []).find((v) => v.locale === lang)?.id;
  if (!voiceId) return { skip: `no ${lang} voice in the catalog` };
  if (!(st.tts.voices || []).find((v) => v.id === voiceId)?.installed) want.push(voiceId);
  for (const id of want) {
    const t0 = Date.now();
    const r = await cmd('voice.consent', { id, yes: true });
    if (!r.installed) {
      await client.waitFor({
        label: `download ${id}`, ms: 20 * 60 * 1000, pollMs: 5000,
        test: (type, d) => {
          if (type !== 'voice.download' || d.id !== id) return null;
          if (d.error) throw Object.assign(new Error(`download ${id} failed: ${d.error}${d.hint ? ` (${d.hint})` : ''}`), { code: d.code });
          return d.done ? true : null;
        },
        poll: async () => {
          const s = await cmd('voice.status', {});
          const all = [...(s.stt?.runtimes || []), ...(s.stt?.models || []), ...(s.tts?.runtime ? [s.tts.runtime] : []), ...(s.tts?.voices || [])];
          return all.find((p) => p.id === id)?.installed || null;
        }
      });
    }
    log(`${id} ready in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  st = await cmd('voice.status', {});
  if (!st.stt?.ready) throw Object.assign(new Error('speech to text is not ready after the downloads'), { detail: { stt: st.stt } });
  return { voiceId, stt: { runtime: st.stt.runtime?.id || 'system', model: st.stt.model }, downloads: want };
}

/** The engine's access token: <home>/token when the driver gave --home, else the page's. */
let tokenCache = null;
export async function engineToken(ctx) {
  if (tokenCache !== null) return tokenCache;
  if (ctx.home) {
    try { const t = fs.readFileSync(path.join(ctx.home, 'token'), 'utf8').trim(); if (/^[0-9a-f]{32}$/.test(t)) return (tokenCache = t); } catch { /* not there */ }
  }
  const { page } = await openPage(ctx);
  if (page) {
    try { const t = await page.evaluate(async () => (await import('/js/net.js')).token); if (t) return (tokenCache = t); } catch { /* no page module */ }
  }
  return '';
}

function post(ctx, token, p, body, type, timeoutMs) {
  const base = new URL(ctx.baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: base.hostname, port: base.port, path: p, method: 'POST', headers: { 'content-type': type, 'content-length': body.length, ...(token ? { authorization: `Bearer ${token}` } : {}) } }, (res) => {
      const c = [];
      res.on('data', (d) => c.push(d));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(c) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`POST ${p}: no answer after ${timeoutMs / 1000} s`)));
    req.end(body);
  });
}

export async function speak(ctx, text, voice, lang = 'pt-BR') {
  const r = await ctx.client.request('POST', '/api/voice/tts', { text, lang, voice }, { timeoutMs: 180000 });
  if (r.status !== 200 || r.body.toString('latin1', 0, 4) !== 'RIFF') throw Object.assign(new Error(`the local voice did not speak (HTTP ${r.status})`), { detail: { body: r.body.toString('utf8').slice(0, 300) } });
  return r.body;
}

export async function transcribe(ctx, wav, lang = 'pt-BR') {
  const token = await engineToken(ctx);
  const r = await post(ctx, token, `/api/voice/stt?lang=${encodeURIComponent(lang)}`, Buffer.from(wav), 'audio/wav', 300000);
  let j = null;
  try { j = JSON.parse(r.body.toString('utf8')); } catch { j = null; }
  if (r.status !== 200 || !j) throw Object.assign(new Error(`speech to text failed (HTTP ${r.status}): ${j?.error?.message || r.body.toString('utf8').slice(0, 200)}`), { code: j?.error?.code || 'stt_failed', status: r.status });
  return j;
}

/** A PCM WAV as mono float samples. */
export function readWav(buf) {
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let p = 12;
  let fmt = null;
  let data = null;
  while (p + 8 <= buf.length) {
    const id = buf.toString('latin1', p, p + 4);
    let size = buf.readUInt32LE(p + 4);
    if (id === 'data' && (size === 0 || size === 0xffffffff || p + 8 + size > buf.length)) size = buf.length - p - 8; // streamed WAVs leave the size open
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(p + 8), channels: buf.readUInt16LE(p + 10), rate: buf.readUInt32LE(p + 12), bits: buf.readUInt16LE(p + 22) };
    else if (id === 'data') { data = buf.subarray(p + 8, p + 8 + size); break; }
    p += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('a WAV without fmt or data');
  if (fmt.format !== 1 || fmt.bits !== 16) throw new Error(`a WAV of format ${fmt.format}, ${fmt.bits} bits (16 bit PCM expected)`);
  const frames = Math.floor(data.length / (2 * fmt.channels));
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let s = 0;
    for (let c = 0; c < fmt.channels; c++) s += data.readInt16LE((i * fmt.channels + c) * 2);
    out[i] = s / fmt.channels / 32768;
  }
  return { rate: fmt.rate, channels: fmt.channels, samples: out, seconds: frames / fmt.rate };
}

export function resample(input, from, to = 16000) {
  if (from === to) return Float32Array.from(input);
  const ratio = from / to;
  const n = Math.floor(input.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i * ratio; const j = Math.floor(x); const f = x - j; out[i] = (input[j] ?? 0) + ((input[j + 1] ?? input[j] ?? 0) - (input[j] ?? 0)) * f; }
  return out;
}

export function encodeWav(samples, rate = 16000) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8, 'latin1');
  b.write('fmt ', 12, 'latin1'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1'); b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  return b;
}

export function rms(samples) {
  let s = 0;
  for (const v of samples) s += v * v;
  return Math.sqrt(s / Math.max(1, samples.length));
}

/** How many of the words of `want` (folded, 3+ letters) appear in `got`. */
export function overlap(want, got) {
  const words = [...new Set(fold(want).match(/[a-z0-9]{3,}/g) || [])];
  const have = new Set(fold(got).match(/[a-z0-9]{3,}/g) || []);
  const hit = words.filter((w) => have.has(w));
  return { hit: hit.length, of: words.length, ratio: words.length ? hit.length / words.length : 0 };
}
