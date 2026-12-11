// Dictation for the chat composer: records until the person stops talking (or clicks the mic again), then
// the local speech to text of the engine (whisper on this computer) writes it. The browser's own recognizer
// is the fallback when the local one is not installed. Nothing leaves the computer with the local engine.
import { createMic } from '../js/voice/mic.js';
import { encodeWav, STT_RATE } from '../js/voice/audio.js';
import { recognizerClass, speechLang } from '../js/voice/listener.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';

let active = null;

/** RMS of a block, for a simple end of speech check. */
const rms = (b) => { let s = 0; for (let i = 0; i < b.length; i++) s += b[i] * b[i]; return Math.sqrt(s / Math.max(1, b.length)); };

export function dictate({ lang = 'en', maxMs = 60000 } = {}) {
  if (active) { active.finish(); return Promise.resolve(''); }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let heard = false;
    let quietSince = 0;
    let done = false;
    const started = Date.now();
    const mic = createMic({
      onFrame: (s16) => {
        if (done) return;
        chunks.push(s16);
        const level = rms(s16);
        const now = Date.now();
        if (level > 0.02) { heard = true; quietSince = 0; } else if (heard && !quietSince) quietSince = now;
        if ((heard && quietSince && now - quietSince > 1400) || now - started > maxMs || (!heard && now - started > 8000)) finish();
      },
    });
    async function finish() {
      if (done) return;
      done = true;
      active = null;
      mic.stop();
      const total = chunks.reduce((n, c) => n + c.length, 0);
      if (!heard || total < STT_RATE * 0.3) { resolve(''); return; }
      const all = new Float32Array(total);
      let o = 0;
      for (const c of chunks) { all.set(c, o); o += c.length; }
      try {
        const headers = { 'content-type': 'audio/wav', ...(net.token ? { authorization: `Bearer ${net.token}` } : {}) };
        const r = await fetch(`/api/voice/stt?lang=${encodeURIComponent(lang)}`, { method: 'POST', headers, body: encodeWav(all.subarray(0, Math.min(all.length, STT_RATE * 30))) });
        const body = await r.json().catch(() => ({}));
        if (r.ok) { resolve(String(body.text || '').trim()); return; }
        if (r.status === 409 || body.error?.code === 'conflict' || body.error?.code === 'needs_download') throw Object.assign(new Error('stt not installed'), { code: 'needs_download' });
        throw new Error(body.error?.message || `stt ${r.status}`);
      } catch (err) {
        if (err.code === 'needs_download') { browserFallback(lang).then(resolve, () => reject(new Error(t('cx.micSetup')))); return; }
        reject(err);
      }
    }
    active = { finish };
    mic.start().catch((err) => { done = true; active = null; reject(new Error(err?.name === 'NotAllowedError' ? t('cx.micDenied') : t('cx.micFailed'))); });
  });
}

/** The browser's recognizer (when it has one): one phrase. */
function browserFallback(lang) {
  const R = recognizerClass();
  if (!R) return Promise.reject(new Error('no recognizer'));
  return new Promise((resolve, reject) => {
    const r = new R();
    r.lang = speechLang(lang);
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => resolve(e.results?.[0]?.[0]?.transcript || '');
    r.onerror = (e) => reject(new Error(e.error || 'recognizer'));
    r.onend = () => resolve('');
    r.start();
  });
}
