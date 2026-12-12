// Voice in and out of live mode, reusing the voice mode pieces (ui/js/voice/): the speaker (the system
// voices or the local Piper voice, as chosen in the voice settings), the microphone, voice activity
// detection and the hands free turn loop. Speech to text is the local whisper of the engine; nothing
// leaves the computer.
//
// The engine says things with live.say { id, text } frames and waits for live.spoken { id }; while the
// user talks the tutor goes quiet (live.voice { on }), and what was heard goes to live.say as text.
import { createSpeaker } from '../js/voice/speaker.js';
import { createMic } from '../js/voice/mic.js';
import { createConversation } from '../js/voice/conversation.js';
import { encodeWav } from '../js/voice/audio.js';
import { speechLang } from '../js/voice/listener.js';
import { chooseTts } from '../js/voice/engines.js';
import { command, token } from '../js/net.js';
import { locale } from '../js/i18n.js';

const PREFS_KEY = 'hivedesk.voice';
const authHeaders = (extra = {}) => ({ ...extra, ...(token ? { Authorization: `Bearer ${token}` } : {}) });

function voicePrefs() {
  try { return { rate: 1, tts: 'system', voice: '', ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { rate: 1, tts: 'system', voice: '' }; }
}

/** Speech to text of one recorded turn on this computer. */
export async function transcribe(audio, { signal } = {}) {
  const r = await fetch(`/api/voice/stt?lang=${encodeURIComponent(locale())}`, { method: 'POST', headers: authHeaders({ 'content-type': 'audio/wav' }), body: encodeWav(audio), signal });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error?.message || `stt ${r.status}`), { code: body.error?.code || 'stt_failed' });
  return String(body.text || '').trim();
}

/**
 * @param {{ send: (text: string) => Promise<any>, onState?: (s: string) => void, onError?: (err: any) => void,
 *   handsFree?: () => boolean }} o
 *   send: what the user said goes to the engine (live.say).
 */
export function createLiveVoice(o) {
  let piperReady = [];
  command('voice.status', {}, { timeout: 20000 }).then((s) => { piperReady = s?.tts?.ready || []; }).catch(() => {});
  const canSpeak = typeof speechSynthesis !== 'undefined';
  const pickVoice = () => {
    if (!canSpeak) return null;
    const p = voicePrefs();
    const tag = speechLang(locale()).toLowerCase();
    const list = speechSynthesis.getVoices().filter((v) => v.lang && v.lang.toLowerCase().replace('_', '-').split('-')[0] === tag.split('-')[0]);
    return list.find((v) => v.voiceURI === p.voice) || list.find((v) => v.lang.toLowerCase().replace('_', '-') === tag) || list[0] || null;
  };
  let ctx = null;
  const audio = () => {
    if (!ctx) { try { ctx = new AudioContext(); } catch { ctx = null; } }
    if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  };
  let conv = null;
  const speaker = createSpeaker({
    engine: () => chooseTts({ tts: voicePrefs().tts }, { piperReady, lang: locale(), systemAvailable: canSpeak }),
    synth: canSpeak ? speechSynthesis : null,
    Utterance: typeof SpeechSynthesisUtterance !== 'undefined' ? SpeechSynthesisUtterance : null,
    voice: pickVoice,
    lang: () => speechLang(locale()),
    rate: () => voicePrefs().rate || 1,
    audio,
    fetchWav: async (text, signal) => {
      const r = await fetch('/api/voice/tts', { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify({ text, lang: locale(), rate: voicePrefs().rate || 1 }), signal });
      if (!r.ok) throw new Error(`tts ${r.status}`);
      return r.arrayBuffer();
    },
    onStart: () => { o.onState?.('talking'); conv?.speakStart(); },
    onIdle: () => { o.onState?.('idle'); conv?.speakEnd(); },
  });

  /* ---------- out: what the engine says ---------- */
  async function say(id, text) {
    try { await speaker.say(String(text || '')); } catch { /* said or skipped */ }
    command('live.spoken', { id }).catch(() => {});
  }
  function hush() { speaker.stop(); }

  /* ---------- in: push to talk and hands free ---------- */
  const mic = createMic({ onFrame: (s) => conv?.frame(s) });
  conv = createConversation({
    mic,
    stt: (a, opts) => transcribe(a, opts),
    session: { turn: async (text) => { const t = String(text || '').trim(); if (t) await o.send(t); } },
    speaker,
    prefs: () => ({ handsFree: o.handsFree ? o.handsFree() : true, wake: false }),
    onSpeechStart: () => { speaker.stop(); command('live.voice', { on: true }).catch(() => {}); },
    onState: (state) => {
      if (state === 'hearing' || state === 'listening') o.onState?.('listening');
      else if (state === 'transcribing' || state === 'thinking') o.onState?.('thinking');
      else if (state === 'off') { o.onState?.('idle'); command('live.voice', { on: false }).catch(() => {}); }
    },
    onError: (err) => o.onError?.(err),
  });

  return {
    say, hush,
    /** Hands free listening on or off (the conversation loop with voice activity detection). */
    listen(on) { if (on) conv.open(); else conv.close(); },
    get listening() { return conv.state !== 'off' && conv.state !== 'dormant'; },
    /** Push to talk: hold to talk, release to send. */
    pttDown: () => { speaker.stop(); command('live.voice', { on: true }).catch(() => {}); conv.pttDown(); },
    pttUp: () => conv.pttUp(),
    close() { conv.close(); speaker.stop(); mic.stop(); try { ctx?.close(); } catch { /* closed */ } }
  };
}
