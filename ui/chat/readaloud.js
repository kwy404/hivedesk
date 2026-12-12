// Read aloud any answer with the chosen voice (Settings > Voice: the local natural voice of this computer or a
// system voice) and highlight each word as it is spoken. With a system voice the browser says which word it is
// on (boundary events); with the local voice the words follow the audio's clock, timed by their length and the
// pauses after punctuation. wordSpans and wordTimings are pure (tested in node).
import { speechLang } from '../js/voice/listener.js';
import * as net from '../js/net.js';

const PREFS_KEY = 'hivedesk.voice';
export const voicePrefs = () => { try { return { rate: 1, tts: 'system', voice: '', ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { rate: 1, tts: 'system', voice: '' }; } };

/** The words of a text with their character offsets: [{ w, start, end }]. */
export function wordSpans(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/[^\s]+/g)) out.push({ w: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}

/** When each word starts, as a fraction of the whole audio (longer words and pauses after punctuation take longer). */
export function wordTimings(words) {
  const weight = (w) => Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, '').length) + (/[.!?;:]$/.test(w) ? 5 : /,$/.test(w) ? 2.5 : 1);
  const total = words.reduce((n, x) => n + weight(x.w), 0) || 1;
  let acc = 0;
  return words.map((x) => { const at = acc / total; acc += weight(x.w); return at; });
}

/** The index of the word at a character offset (system voices report characters). */
export function wordAtChar(words, ch) {
  let lo = 0;
  let hi = words.length - 1;
  let best = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (words[mid].start <= ch) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best;
}

/** Wraps every word of the text nodes of an element in a span (once); returns the spans in reading order. */
export function wrapWords(root) {
  const have = root.querySelectorAll('.cx-w');
  if (have.length) return [...have];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('button, .cx-code-h, .katex-mathml, .cx-live, script, style') || !n.nodeValue.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const frag = document.createDocumentFragment();
    for (const part of n.nodeValue.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) frag.append(document.createTextNode(part));
      else { const s = document.createElement('span'); s.className = 'cx-w'; s.textContent = part; frag.append(s); }
    }
    n.replaceWith(frag);
  }
  return [...root.querySelectorAll('.cx-w')];
}

let current = null;

/** Stops what is being read (the button again, a new reading, Esc). */
export function stopReading() {
  const c = current;
  current = null;
  c?.stop();
}

/**
 * Reads an answer aloud and highlights its words in `body`.
 * @param {{ body: HTMLElement, lang: string, onState?: (on: boolean) => void, onError?: (e: Error) => void }} o
 * @returns {Promise<{ engine: 'system'|'local', words: number }>}
 */
export async function readAloud(o) {
  stopReading();
  const spans = wrapWords(o.body);
  const words = spans.map((s) => s.textContent);
  if (!words.length) return { engine: 'none', words: 0 };
  // text built from the spans, so each word's offset is known
  let text = '';
  const starts = [];
  for (const w of words) { starts.push(text.length); text += `${w} `; }
  const prefs = voicePrefs();
  let on = -1;
  const mark = (i) => {
    if (i === on || i < 0 || i >= spans.length) return;
    spans[on]?.classList.remove('on');
    on = i;
    spans[i].classList.add('on');
    if (spans[i].scrollIntoView && o.body.closest('.cx-scroll')) spans[i].scrollIntoView({ block: 'nearest' });
  };
  const clear = () => { spans[on]?.classList.remove('on'); on = -1; o.body.classList.remove('cx-reading'); o.onState?.(false); };
  o.body.classList.add('cx-reading');
  o.onState?.(true);
  const sys = typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
  const sysVoices = sys ? speechSynthesis.getVoices() : [];
  const useLocal = prefs.tts === 'piper' || !sys || !sysVoices.length;
  try {
    if (useLocal) await local();
    else await system();
    return { engine: useLocal ? 'local' : 'system', words: words.length };
  } finally { if (current?.body === o.body) current = null; clear(); }

  function system() {
    return new Promise((resolve, reject) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = speechLang(o.lang);
      u.rate = Number(prefs.rate) || 1;
      const v = sysVoices.find((x) => x.voiceURI === prefs.voice);
      if (v) u.voice = v;
      let gotBoundary = false;
      const timings = wordTimings(words.map((w) => ({ w })));
      const t0 = performance.now();
      const est = Math.max(1500, text.length * 65 / u.rate);
      const tick = setInterval(() => { if (!gotBoundary) mark(Math.max(0, timings.findLastIndex((x) => x <= (performance.now() - t0) / est))); }, 80);
      u.onboundary = (e) => { if (e.name && e.name !== 'word') return; gotBoundary = true; mark(wordAtChar(starts.map((s) => ({ start: s })), e.charIndex)); };
      const end = (err) => { clearInterval(tick); if (err) reject(err); else resolve(); };
      u.onend = () => end();
      u.onerror = (e) => end(e?.error === 'interrupted' || e?.error === 'canceled' ? null : new Error(e?.error || 'speech'));
      current = { body: o.body, stop: () => { speechSynthesis.cancel(); end(); } };
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    });
  }

  async function local() {
    const ctrl = new AbortController();
    current = { body: o.body, stop: () => ctrl.abort() };
    const headers = { 'content-type': 'application/json', ...(net.token ? { authorization: `Bearer ${net.token}` } : {}) };
    const r = await fetch('/api/voice/tts', { method: 'POST', headers, body: JSON.stringify({ text: text.slice(0, 6000), lang: o.lang, rate: Number(prefs.rate) || 1 }), signal: ctrl.signal });
    if (!r.ok) { const b = await r.json().catch(() => ({})); throw Object.assign(new Error(b.error?.message || `tts ${r.status}`), { code: b.error?.code || 'tts_failed' }); }
    const url = URL.createObjectURL(await r.blob());
    const audio = new Audio(url);
    const timings = wordTimings(words.map((w) => ({ w })));
    await new Promise((resolve, reject) => {
      let raf = 0;
      let t0 = 0;
      const dur = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Math.max(1.5, text.length * 0.065));
      // the audio clock when it moves; the wall clock when this browser plays without one (no sound device)
      const now = () => (audio.currentTime > 0 ? audio.currentTime : (performance.now() - t0) / 1000);
      const loop = () => { const f = now() / dur(); mark(Math.max(0, timings.findLastIndex((x) => x <= f))); if (f < 1 && !audio.ended) raf = requestAnimationFrame(loop); else done(); };
      const done = (err) => { cancelAnimationFrame(raf); audio.pause(); URL.revokeObjectURL(url); if (err) reject(err); else resolve(); };
      ctrl.signal.addEventListener('abort', () => done(), { once: true });
      audio.onerror = () => done(new Error('audio'));
      audio.onended = () => done();
      t0 = performance.now();
      audio.play().then(() => { t0 = performance.now(); raf = requestAnimationFrame(loop); }, () => { t0 = performance.now(); raf = requestAnimationFrame(loop); });
    });
  }
}
