// One live captions session without the DOM (unit tested with fakes): 16 kHz samples in, caption lines out.
// Pieces cut at pauses (ui/listen/chunker.js) go to the local speech to text one at a time; a piece that waits
// while another is being read is merged with the next one so the captions never fall far behind. Each line is
// saved (captions.push) and, when a language is chosen, translated by the local chat model (captions.translate),
// also one at a time; when translations fall behind, the oldest waiting ones are skipped and the line stays in
// the spoken language (said honestly with `behind`).
import { createChunker } from '../listen/chunker.js';
import { encodeWav } from '../js/voice/audio.js';
import { dedupeOverlap } from '../listen/text.js';

/**
 * @param {{ command: (type: string, data: object) => Promise<any>, transcribe: (wav: Uint8Array, lang: string) => Promise<{ text: string }>,
 *   lang?: string, to?: string|null, source?: string, onLine?: (line: object) => void, onState?: (s: object) => void,
 *   chunker?: object, maxBacklog?: number }} o
 */
export function createCaptionSession(o) {
  const chunker = o.chunker || createChunker();
  const lines = [];
  let id = null;
  let stopped = false;
  let reading = false;
  let waiting = null; // { samples, t0, t1 } merged pieces waiting for speech to text
  let lastText = '';
  let translating = false;
  const toTranslate = [];
  let behind = 0;
  let errors = 0;
  const state = (extra = {}) => o.onState?.({ id, lines: lines.length, behind, errors, ...extra });

  async function start() {
    const r = await o.command('captions.start', { lang: o.lang || 'auto', to: o.to || null, source: o.source || 'mic' });
    id = r.id;
    state({ running: true });
    return id;
  }

  function merge(a, b) {
    if (!a) return b;
    const s = new Float32Array(a.samples.length + b.samples.length);
    s.set(a.samples);
    s.set(b.samples, a.samples.length);
    return { samples: s, t0: a.t0, t1: b.t1 };
  }

  async function readNext() {
    if (reading || !waiting) return;
    reading = true;
    const piece = waiting;
    waiting = null;
    try {
      const r = await o.transcribe(encodeWav(piece.samples), o.lang || 'auto');
      const text = dedupeOverlap(lastText, String(r?.text || '').trim());
      if (text) {
        lastText = text;
        const line = { t0: Math.round(piece.t0 * 100) / 100, t1: Math.round(piece.t1 * 100) / 100, text };
        lines.push(line);
        o.onLine?.(line);
        if (id) await o.command('captions.push', { id, line }).catch(() => {});
        if (o.to) { toTranslate.push(line); translateNext(); }
      }
      errors = 0;
    } catch (err) {
      errors++;
      state({ error: err?.code || 'stt_failed', message: String(err?.message || err) });
    } finally {
      reading = false;
      state();
      if (waiting) readNext();
    }
  }

  async function translateNext() {
    if (translating) return;
    const max = o.maxBacklog ?? 3;
    if (toTranslate.length > max) { behind += toTranslate.length - max; toTranslate.splice(0, toTranslate.length - max); state(); }
    const line = toTranslate.shift();
    if (!line) return;
    translating = true;
    try {
      const prev = lines[lines.indexOf(line) - 1];
      const r = await o.command('captions.translate', { text: line.text, to: o.to, from: o.lang && o.lang !== 'auto' ? o.lang : undefined, context: prev?.text || '' });
      if (r?.text) {
        line.translation = r.text;
        o.onLine?.(line);
        if (id) await o.command('captions.push', { id, line: { ...line, update: true } }).catch(() => {});
      }
    } catch (err) {
      state({ error: err?.code || 'translate_failed', message: String(err?.message || err) });
    } finally {
      translating = false;
      if (toTranslate.length) translateNext();
    }
  }

  /** 16 kHz samples from the capture. */
  function push(samples) {
    if (stopped) return;
    for (const piece of chunker.push(samples)) { waiting = merge(waiting, piece); }
    readNext();
  }

  async function stop() {
    if (stopped) return { id, lines: lines.length };
    stopped = true;
    for (const piece of chunker.flush()) waiting = merge(waiting, piece);
    await readNext();
    for (let i = 0; i < 200 && (reading || translating || waiting); i++) await new Promise((r) => setTimeout(r, 25));
    const r = id ? await o.command('captions.stop', { id }).catch(() => null) : null;
    state({ running: false });
    return r || { id, lines: lines.length };
  }

  return {
    start, push, stop,
    get id() { return id; },
    get lines() { return lines; },
    level: () => chunker.level?.() || 0,
    get behind() { return behind; }
  };
}
