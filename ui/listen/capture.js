// Sound capture for live captions and for class and meeting notes: the microphone, or the sound playing on the
// computer where the system lets a page have it (screen sharing with sound: Windows with the Chromium based
// window runtime or browser, ChromeOS). Elsewhere the page says so plainly and offers the microphone.
// The samples come out at 16 kHz mono; they go only to the engine on 127.0.0.1.
import { resample } from '../js/voice/audio.js';

/**
 * Can this page capture the sound of the whole computer?
 * 'yes' (Windows or ChromeOS with a Chromium engine), 'tab' (a Chromium browser elsewhere: only the sound of a
 * browser tab), 'no' (Safari, Firefox and the macOS and Linux window runtimes).
 */
export function systemAudioSupport(nav = globalThis.navigator) {
  if (!nav?.mediaDevices?.getDisplayMedia) return 'no';
  const ua = String(nav.userAgent || '');
  const chromium = /Chrome\/|Chromium\/|Edg\//.test(ua) && !/OPR\//.test(ua);
  if (!chromium) return 'no';
  if (/Windows NT|CrOS/.test(ua)) return 'yes';
  return 'tab';
}

/**
 * Opens a sound source. kind 'system' asks to share the screen with its sound (the person picks it in the
 * system dialog); a share without sound fails with code 'no_system_audio'.
 * @returns {Promise<{ stream: MediaStream, kind: 'mic'|'system' }>}
 */
export async function openSource(kind, nav = globalThis.navigator) {
  if (kind === 'system') {
    if (!nav?.mediaDevices?.getDisplayMedia) throw Object.assign(new Error('system sound is not available here'), { code: 'no_system_audio' });
    const stream = await nav.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include', windowAudio: 'system', selfBrowserSurface: 'exclude', surfaceSwitching: 'include'
    });
    if (!stream.getAudioTracks().length) {
      stream.getTracks().forEach((tr) => tr.stop());
      throw Object.assign(new Error('the share has no sound'), { code: 'no_system_audio' });
    }
    // the picture is not needed: keep the track (some engines end the sound with it) but do not draw it
    for (const v of stream.getVideoTracks()) v.enabled = false;
    return { stream, kind: 'system' };
  }
  if (!nav?.mediaDevices?.getUserMedia) throw Object.assign(new Error('no microphone access here'), { code: 'no_mic' });
  const stream = await nav.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  return { stream, kind: 'mic' };
}

/**
 * Sends 16 kHz blocks of a stream to onFrame (an AudioWorklet, a ScriptProcessor where worklets are missing).
 * Several streams (the microphone and the computer's sound) are mixed into one.
 * @param {MediaStream[]} streams
 * @param {(samples16k: Float32Array) => void} onFrame
 */
export async function startCapture(streams, onFrame) {
  const ctx = new AudioContext();
  const mix = ctx.createGain();
  const sources = streams.filter((s) => s.getAudioTracks().length).map((s) => { const src = ctx.createMediaStreamSource(s); src.connect(mix); return src; });
  const rate = ctx.sampleRate;
  const deliver = (block) => onFrame(resample(block, rate));
  let node;
  try {
    await ctx.audioWorklet.addModule(new URL('../js/voice/capture-worklet.js', import.meta.url));
    node = new AudioWorkletNode(ctx, 'hd-capture');
    node.port.onmessage = (e) => deliver(e.data);
    mix.connect(node);
  } catch {
    node = ctx.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = (e) => deliver(new Float32Array(e.inputBuffer.getChannelData(0)));
    mix.connect(node);
    node.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  let ended = null;
  for (const s of streams) for (const tr of s.getTracks()) tr.addEventListener('ended', () => ended?.());
  return {
    /** Called once when the person stops the share from the system bar. */
    onEnded(fn) { ended = fn; },
    stop() {
      try { node?.disconnect(); } catch { /* gone */ }
      for (const src of sources) { try { src.disconnect(); } catch { /* gone */ } }
      for (const s of streams) s.getTracks().forEach((tr) => tr.stop());
      ctx.close().catch(() => {});
    }
  };
}

/** Sends a 16 kHz WAV to the local speech to text. */
export async function transcribeWav(wav, lang, { token = '', fetchImpl = globalThis.fetch, signal } = {}) {
  const q = lang && lang !== 'auto' ? `?lang=${encodeURIComponent(lang)}` : '';
  const r = await fetchImpl(`/api/voice/stt${q}`, { method: 'POST', headers: { 'content-type': 'audio/wav', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: wav, signal });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body?.error?.message || `speech to text failed (${r.status})`), { code: body?.error?.code || 'stt_failed', status: r.status });
  return body;
}
