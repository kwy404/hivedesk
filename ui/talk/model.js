// Pure helpers of the talk view (unit tested without a browser): which voices the picker offers for a language,
// which voice engine speaks, how loud the orb looks from the audio, and how long the first word took.

export const STYLE_IDS = Object.freeze(['amigavel', 'engracado', 'serio', 'motivador']);
export const styleId = (s) => (STYLE_IDS.includes(s) ? s : 'amigavel');

/**
 * The natural voices of a language from voice.status, the selected one first, with license and accent.
 * @param {any} status  the result of voice.status
 * @param {string} lang
 */
export function voiceOptions(status, lang) {
  const all = (status?.tts?.voices || []).filter((v) => v.locale === lang);
  return all.map((v) => ({
    id: v.id,
    label: v.label || v.name || v.id,
    accent: v.accent || lang,
    license: v.license || '',
    quality: v.quality || 'medium',
    size: v.size || '',
    bytes: v.bytes || 0,
    installed: !!v.installed,
    selected: !!v.selected,
    recommended: !!v.recommended,
    bundlable: !!v.redistribute,
  })).sort((a, b) => Number(b.selected) - Number(a.selected) || Number(b.recommended) - Number(a.recommended));
}

/**
 * Which engine speaks: the local natural voice (Piper) when its build and the selected voice of the language
 * are installed, the voices of the system otherwise, or text only.
 * @returns {'piper' | 'system' | 'none'}
 */
export function speechEngine(status, lang, { systemAvailable = false, muted = false } = {}) {
  if (muted) return 'none';
  if ((status?.tts?.ready || []).includes(lang)) return 'piper';
  return systemAvailable ? 'system' : 'none';
}

/** What is missing for a hands free talk: 'stt' (the local speech model), 'voice' (a natural voice), or nothing. */
export function missing(status, lang, { browserStt = false } = {}) {
  const out = [];
  if (!status?.stt?.ready && !browserStt) out.push('stt');
  if (!(status?.tts?.ready || []).includes(lang)) out.push('voice');
  return out;
}

/** Loudness 0..1 of the voice band from analyser frequency bytes (getByteFrequencyData). */
export function levelOf(freq, from = 2, to = 60) {
  if (!freq || !freq.length) return 0;
  const end = Math.min(to, freq.length);
  let sum = 0;
  for (let i = from; i < end; i++) sum += freq[i];
  const n = Math.max(1, end - from);
  return Math.min(1, (sum / (n * 255)) * 1.6);
}

/** Smooths a level: rises fast (a syllable), falls slowly, so the orb breathes with the voice instead of flickering. */
export function createSmoother({ attack = 0.55, release = 0.12 } = {}) {
  let v = 0;
  return {
    next(x) {
      const t = Math.max(0, Math.min(1, Number(x) || 0));
      v += (t - v) * (t > v ? attack : release);
      if (v < 0.001) v = 0;
      return v;
    },
    get value() { return v; },
    reset() { v = 0; },
  };
}

/**
 * A speech-like envelope for voices the page cannot measure (the system voices do not pass through Web Audio):
 * syllables of about 180 ms with small pauses, deterministic for a time in ms.
 */
export function syntheticLevel(ms) {
  const t = ms / 1000;
  const syl = Math.abs(Math.sin(t * Math.PI * 5.5));
  const phrase = 0.55 + 0.45 * Math.abs(Math.sin(t * 1.3));
  return Math.min(1, syl * phrase * 0.8);
}

/**
 * Time from the end of what the user said to the first sound of the answer, per turn. The median of the
 * recent turns is what the view shows and what notes-voice.md reports.
 */
export function createLatency({ keep = 20, now = () => Date.now() } = {}) {
  const runs = [];
  let heardAt = null;
  return {
    /** The user's turn is complete (speech to text returned, or a typed line was sent). */
    heard() { heardAt = now(); },
    /** The first audio of the answer started. Returns the ms of this turn, or null. */
    spoke() {
      if (heardAt == null) return null;
      const ms = Math.max(0, now() - heardAt);
      heardAt = null;
      runs.push(ms);
      if (runs.length > keep) runs.shift();
      return ms;
    },
    cancel() { heardAt = null; },
    get last() { return runs.length ? runs[runs.length - 1] : null; },
    get median() {
      if (!runs.length) return null;
      const s = runs.slice().sort((a, b) => a - b);
      const m = s.length >> 1;
      return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
    },
    get count() { return runs.length; },
  };
}

/** "0.8 s" or "1.2 s" for the latency line, in the user's locale. */
export function secondsText(ms, lang = 'en') {
  if (ms == null) return '';
  const s = ms / 1000;
  try { return `${new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(s)} s`; } catch { return `${s.toFixed(1)} s`; }
}
