// Voice notes in the chat: hold the microphone button to record, let go to send. The recording is written by the
// local speech to text of this computer (whisper, /api/voice/stt) and the chat answers it like a typed message.
// A short click keeps the old dictation (the words go into the box to edit first).
import { createMic } from '../js/voice/mic.js';
import { encodeWav, STT_RATE } from '../js/voice/audio.js';
import * as net from '../js/net.js';

/** Holding longer than this is a voice note; a shorter press is a click (dictation). */
export const HOLD_MS = 350;
const MAX_MS = 120_000;

/** Starts recording. Returns { stop(): Promise<Blob|null> (a 16 kHz WAV, null when too short), cancel(), level(): number }. */
export function recordVoiceNote() {
  const chunks = [];
  let level = 0;
  let total = 0;
  const mic = createMic({
    onFrame: (s16) => {
      if (total > STT_RATE * (MAX_MS / 1000)) return;
      chunks.push(s16);
      total += s16.length;
      let s = 0;
      for (let i = 0; i < s16.length; i++) s += s16[i] * s16[i];
      level = Math.sqrt(s / Math.max(1, s16.length));
    }
  });
  const started = mic.start();
  return {
    started,
    level: () => level,
    async stop() {
      await started.catch(() => {});
      mic.stop();
      if (total < STT_RATE * 0.4) return null;
      const all = new Float32Array(total);
      let o = 0;
      for (const c of chunks) { all.set(c, o); o += c.length; }
      return new Blob([encodeWav(all)], { type: 'audio/wav' });
    },
    cancel() { started.then(() => mic.stop(), () => {}); }
  };
}

/** The words of a recording (a WAV blob) by the local speech to text. */
export async function transcribeWav(wav, lang) {
  const headers = { 'content-type': 'audio/wav', ...(net.token ? { authorization: `Bearer ${net.token}` } : {}) };
  const r = await fetch(`/api/voice/stt?lang=${encodeURIComponent(lang || 'en')}`, { method: 'POST', headers, body: wav });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error?.message || `stt ${r.status}`), { code: body.error?.code || (r.status === 409 ? 'needs_download' : 'stt_failed') });
  return String(body.text || '').trim();
}
