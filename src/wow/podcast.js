// Podcast from your files: two local voices talk about the person's PDFs, documents and class notes. The local
// chat model writes the conversation from numbered excerpts of the material and cites them; every line is checked
// against the excerpts (src/wow/common.js ground) and a line that matches none is marked, never hidden. Piper reads
// the lines with two voices (two installed voices of the language, or one voice and the same voice pitched higher
// when the language has only one), the pieces are joined into one WAV of about the asked length, and the video
// maker's ffmpeg makes the MP3. The listener can stop the episode and ask: the answer comes from the same excerpts,
// read by the first host. Everything runs on this computer.
import fs from 'node:fs';
import { LANGS } from '../../ui/listen/text.js';
import { WowError, str, excerpts, ground, related, parseJson } from './common.js';
import { readWav, writeWav, resample, pitchUp, joinPieces } from './audio.js';

export const RATE = 22050;
export const HOSTS = { A: 'Ana', B: 'Leo' };
export const WORDS_PER_MINUTE = 150;
const PITCH = 1.14;
const MAX_PASSES = 10;

export const SCRIPT_SCHEMA = {
  type: 'object',
  properties: { lines: { type: 'array', minItems: 2, items: { type: 'object', properties: { host: { type: 'string', enum: ['A', 'B'] }, text: { type: 'string', minLength: 3 }, cites: { type: 'array', items: { type: 'integer' } } }, required: ['host', 'text', 'cites'] } } },
  required: ['lines']
};
const ANSWER_SCHEMA = { type: 'object', properties: { text: { type: 'string' }, cites: { type: 'array', items: { type: 'integer' } } }, required: ['text', 'cites'] };

/** The excerpts one pass of the script reads: a window that moves through the material. */
export function passWindow(list, pass, maxChars = 3200) {
  if (!list.length) return [];
  const per = Math.max(2, Math.min(8, Math.ceil(list.length / 3)));
  const start = (pass * per) % list.length;
  const out = [];
  let chars = 0;
  for (let i = 0; i < list.length && out.length < per; i++) {
    const e = list[(start + i) % list.length];
    if (out.length && chars + e.text.length > maxChars) break;
    out.push(e);
    chars += e.text.length;
  }
  return out.sort((a, b) => a.n - b.n);
}

export function scriptMessages({ lang = 'en', window, previous = [], lines = 8, first = false, last = false }) {
  const language = LANGS[lang] || 'English';
  const system = `You write a podcast episode in ${language}: a natural, friendly conversation between two hosts, ${HOSTS.A} (host "A") and ${HOSTS.B} (host "B"), about the listener's own study material. Use only facts from the numbered excerpts; never invent facts, names or numbers. Each line is one or two short spoken sentences, plain words, no lists, no markdown. After each line give in "cites" the numbers of the excerpts it uses. Answer with JSON only: {"lines":[{"host":"A","text":"...","cites":[1]}]}`;
  const ex = window.map((e) => `[${e.n}] (${e.source}) ${e.text}`).join('\n\n');
  const before = previous.slice(-4).map((l) => `${HOSTS[l.host]}: ${l.text}`).join('\n');
  const task = first
    ? `Start the episode: ${HOSTS.A} welcomes the listener and says what the material is about, then the hosts explain it to each other.`
    : `Continue the same conversation with new points from these excerpts (no greeting again). The last lines were:\n${before}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: `Excerpts:\n${ex}\n\n${task} Write about ${lines} lines, the hosts taking turns.${last ? ` End with a short goodbye from ${HOSTS.A}.` : ''}` }
  ];
}

/** Lines of a model answer: the JSON asked for, or "Ana: ..." lines when a small model wrote plain text. */
export function parseScript(text) {
  const j = parseJson(text);
  let raw = Array.isArray(j?.lines) ? j.lines : Array.isArray(j) ? j : null;
  if (!raw) {
    raw = [];
    for (const line of String(text || '').split('\n')) {
      const m = line.match(/^\s*(?:\*\*)?(A|B|Ana|Leo|Host A|Host B)(?:\*\*)?\s*[:\-]\s*(.+)$/i);
      if (m) raw.push({ host: m[1], text: m[2], cites: (m[2].match(/\[(\d+)\]/g) || []).map((x) => Number(x.slice(1, -1))) });
    }
  }
  const out = [];
  for (const l of raw) {
    const text = str(typeof l === 'string' ? l : l?.text, 500).replace(/\[(\d+)\]/g, '').replace(/\s+/g, ' ').trim();
    if (text.length < 3) continue;
    const h = String(l?.host || '').toLowerCase();
    const host = h === 'a' || h === 'ana' || h === 'host a' ? 'A' : h === 'b' || h === 'leo' || h === 'host b' ? 'B' : (out.length % 2 ? 'B' : 'A');
    out.push({ host, text, cites: Array.isArray(l?.cites) ? l.cites.map(Number).filter(Number.isFinite) : [] });
  }
  return out;
}

/**
 * The two hosts' voices from the voices installed for the language.
 * @param {Array<{ id: string, locale: string }>} installed
 */
export function pickHosts(installed, lang) {
  const list = installed.filter((v) => v.locale === lang);
  if (!list.length) return null;
  if (list.length >= 2) return { A: { name: HOSTS.A, voice: list[0].id }, B: { name: HOSTS.B, voice: list[1].id } };
  return { A: { name: HOSTS.A, voice: list[0].id }, B: { name: HOSTS.B, voice: list[0].id, pitch: PITCH } };
}

/**
 * @param {{ store: ReturnType<import('./common.js').itemStore>, ask: Function|null, speak: (d: object) => Promise<Uint8Array>,
 *   voices: () => Promise<Array<{ id: string, locale: string }>>, ffmpeg?: () => string|null, runFfmpeg?: Function,
 *   check?: (text: string) => { blocked: boolean, rule?: string }, live?: Function }} o
 */
export function createPodcasts(o) {
  const live = o.live || (() => {});
  const jobs = new Map();

  async function synth(host, text, lang) {
    const wav = await o.speak({ text, lang, voice: host.voice, prosody: host.pitch ? { lengthScale: host.pitch } : undefined });
    const w = readWav(wav);
    const s = resample(w.samples, w.rate, RATE);
    return host.pitch ? pitchUp(s, host.pitch) : s;
  }

  async function run(item, sources, signal) {
    const save = (patch) => { Object.assign(item, patch); o.store.save(item); };
    const progress = (phase, done = 0, total = 0) => { save({ state: phase, progress: { phase, done, total } }); live('wow.podcast.progress', { id: item.id, phase, done, total }); };
    try {
      const list = excerpts(sources);
      if (!list.length) throw new WowError('bad_request', 'the files have no text to talk about');
      const hosts = pickHosts(await o.voices(), item.lang);
      if (!hosts) throw new WowError('needs_install', 'no local voice is installed for this language', { what: 'voice' });
      save({ hosts, excerpts: list.map((e) => ({ n: e.n, source: e.source, text: e.text.slice(0, 1200) })) });
      const target = item.minutes * 60;
      const pieces = [];
      const lines = [];
      let seconds = 0;
      const gap = 0.35;
      for (let pass = 0; pass < MAX_PASSES && seconds < target * 0.92; pass++) {
        if (signal.aborted) throw new WowError('cancelled', 'stopped');
        progress('writing', Math.round(Math.min(1, seconds / target) * 100), 100);
        const left = target - seconds;
        const want = Math.max(4, Math.min(12, Math.round((left * WORDS_PER_MINUTE) / 60 / 18)));
        const window = passWindow(list, pass);
        const r = await o.ask({ messages: scriptMessages({ lang: item.lang, window, previous: lines, lines: want, first: pass === 0, last: left < 60 }), schema: SCRIPT_SCHEMA, maxTokens: 1400, temperature: 0.6, signal });
        const fresh = ground(parseScript(r?.text), list).filter((l) => !lines.some((x) => x.text === l.text));
        if (!fresh.length) continue;
        // a small model sometimes gives every line to one host: the hosts take turns, as the prompt asked
        if (fresh.length > 1 && fresh.every((l) => l.host === fresh[0].host)) fresh.forEach((l, i) => { l.host = (lines.length + i) % 2 ? 'B' : 'A'; });
        progress('speaking', Math.round(Math.min(1, seconds / target) * 100), 100);
        for (const l of fresh) {
          if (signal.aborted) throw new WowError('cancelled', 'stopped');
          const s = await synth(hosts[l.host], l.text, item.lang);
          const t0 = seconds;
          seconds += s.length / RATE + gap;
          pieces.push(s);
          lines.push({ ...l, t0: Math.round(t0 * 100) / 100, t1: Math.round((seconds - gap) * 100) / 100 });
          if (seconds >= target * 1.1) break;
        }
      }
      if (lines.length < 2) throw new WowError('model_unusable', 'the local model did not write a conversation from these files');
      // the asked length: lines past the target are left out (the episode ends on a whole line)
      while (lines.length > 2 && lines[lines.length - 1].t0 > target * 1.05) { lines.pop(); pieces.pop(); }
      const audio = joinPieces(pieces, RATE, gap * 1000);
      fs.writeFileSync(o.store.file(item.id, 'podcast.wav'), writeWav(audio, RATE));
      let mp3 = false;
      const bin = o.ffmpeg?.();
      if (bin && o.runFfmpeg) {
        progress('mp3');
        try { await o.runFfmpeg(bin, ['-y', '-i', o.store.file(item.id, 'podcast.wav'), '-codec:a', 'libmp3lame', '-b:a', '128k', o.store.file(item.id, 'podcast.mp3')]); mp3 = true; } catch { mp3 = false; }
      }
      const used = ['A', 'B'].filter((h) => lines.some((l) => l.host === h));
      save({ state: 'done', progress: null, lines, seconds: Math.round((audio.length / RATE) * 10) / 10, mp3, hostsUsed: used, grounded: lines.filter((l) => l.grounded).length, error: null });
      live('wow.podcast.done', { id: item.id, seconds: item.seconds, lines: lines.length, mp3 });
    } catch (err) {
      const code = signal.aborted ? 'cancelled' : err.code || 'failed';
      save({ state: 'error', progress: null, error: { code, message: String(err.message || err), ...(err.what ? { what: err.what } : {}) } });
      live('wow.podcast.error', { id: item.id, ...item.error });
    } finally {
      jobs.delete(item.id);
    }
  }

  return {
    jobs,
    /** Starts an episode. sources: [{ name, text }] already read. */
    make({ sources, minutes = 3, lang = 'en', title = '' }) {
      if (!o.ask) throw new WowError('needs_install', 'the chat model is not ready', { what: 'model' });
      const all = sources.map((s) => s.text).join('\n');
      const c = o.check?.(all.slice(0, 20000));
      if (c?.blocked) return { refused: true, rule: c.rule };
      const mins = Math.max(0.5, Math.min(30, Number(minutes) || 3));
      const item = o.store.create({ kind: 'podcast', title: str(title, 120) || str(sources[0]?.name, 120).replace(/\.[^.]+$/, '') || 'Podcast', lang: LANGS[lang] ? lang : 'en', minutes: mins, sources: sources.map((s) => s.name), state: 'queued', lines: [] });
      const ctrl = new AbortController();
      jobs.set(item.id, ctrl);
      run(item, sources, ctrl.signal);
      return { id: item.id };
    },
    cancel(id) { const c = jobs.get(id); if (c) c.abort(); return !!c; },
    /** A question while listening: answered from the same excerpts, read by the first host. */
    async ask({ id, question, at = 0 }) {
      const item = o.store.get(id);
      if (!item || item.state !== 'done') throw new WowError('not_found', 'no finished podcast with that id');
      const q = str(question, 1000).trim();
      if (!q) throw new WowError('bad_request', 'ask something');
      const c = o.check?.(q);
      if (c?.blocked) return { refused: true, rule: c.rule };
      const near = item.lines.filter((l) => l.t0 <= at).slice(-2).map((l) => l.text).join(' ');
      const pick = related(`${q} ${near}`, item.excerpts, 4);
      const language = LANGS[item.lang] || 'English';
      const r = await o.ask({
        messages: [
          { role: 'system', content: `You are ${HOSTS.A}, a podcast host. The listener stopped the episode to ask a question. Answer in ${language} in two to four short spoken sentences, only from the numbered excerpts; if they do not answer it, say so plainly. Answer with JSON only: {"text":"...","cites":[1]}` },
          { role: 'user', content: `Excerpts:\n${pick.map((e) => `[${e.n}] ${e.text}`).join('\n\n')}\n\nWhat the hosts were saying: ${near || '(the start)'}\n\nQuestion: ${q}` }
        ],
        schema: ANSWER_SCHEMA, maxTokens: 500, temperature: 0.3
      });
      const j = parseJson(r?.text);
      const text = str(j?.text || r?.text, 1200).replace(/\[(\d+)\]/g, '').trim();
      if (!text) throw new WowError('model_unusable', 'no answer came');
      const [line] = ground([{ text, cites: j?.cites || [] }], item.excerpts);
      const s = await synth(item.hosts.A, text, item.lang);
      const n = (item.answers || 0) + 1;
      fs.writeFileSync(o.store.file(item.id, `answer-${n}.wav`), writeWav(s, RATE));
      item.answers = n;
      o.store.save(item);
      return { text, cites: line.cites, grounded: line.grounded, answer: n, seconds: Math.round((s.length / RATE) * 10) / 10 };
    }
  };
}
