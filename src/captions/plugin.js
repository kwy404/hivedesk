// Live captions and translation (ui/captions): the page captures the sound (the microphone, or what plays on the
// computer where the system allows it), cuts it into pieces at pauses (ui/listen/chunker.js) and sends each piece
// to the local speech to text (POST /api/voice/stt, whisper.cpp on this computer). The lines come here to be
// translated by the local chat model, shown in the floating caption bar (live frame captions.line) and saved as a
// transcript under <home>/captions/<id>.json, line by line, so nothing is lost if the app closes.
//
// Commands (local user only):
//   captions.status    {}                                   -> { stt: { ready, model }, translate, languages }
//   captions.start     { lang?, to?, source? }              -> { id }
//   captions.push      { id, line: { t0, t1, text, translation?, update? } } -> { n }  (live captions.line; update: the translation of a line already pushed)
//   captions.translate { text, to, from?, context? }        -> { text } | { refused, rule, message, key }
//   captions.stop      { id }                               -> { id, lines }       (live captions.state)
//   captions.list      {}                                   -> { sessions: [{ id, title, started, ended, lang, to, lines }] }
//   captions.get       { id, format?: json|txt|srt|vtt|md, which?: text|translation|both } -> { session } | { name, mime, text }
//   captions.rename    { id, title }  captions.remove { id }
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { checkContent, refusalKey } from '../policy/content.js';
import { LANGS, LANG_CODES, formatTranscript, translateMessages, cleanTranslation } from '../../ui/listen/text.js';

export class CaptionsError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const ID = /^cap_[a-z0-9]{6,32}$/;
const MIME = { txt: 'text/plain; charset=utf-8', srt: 'application/x-subrip; charset=utf-8', vtt: 'text/vtt; charset=utf-8', md: 'text/markdown; charset=utf-8' };
const str = (v, max) => String(v ?? '').slice(0, max);
const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);

/** The transcripts on disk: one JSON per session, written again after each line (small: a line is a sentence). */
export function createCaptionStore(home) {
  const dir = path.join(home, 'captions');
  const file = (id) => path.join(dir, `${id}.json`);
  const cache = new Map();
  const write = (s) => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file(s.id)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s));
    fs.renameSync(tmp, file(s.id));
  };
  return {
    dir,
    create(o) {
      const id = `cap_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
      const s = { id, title: o.title || '', started: Date.now(), ended: null, lang: o.lang || 'auto', to: o.to || null, source: o.source || 'mic', lines: [] };
      cache.set(id, s);
      write(s);
      return s;
    },
    get(id) {
      if (!ID.test(String(id || ''))) return null;
      if (cache.has(id)) return cache.get(id);
      try { const s = JSON.parse(fs.readFileSync(file(id), 'utf8')); cache.set(id, s); return s; } catch { return null; }
    },
    save(s) { write(s); },
    list() {
      let names = [];
      try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return []; }
      return names.map((n) => this.get(n.slice(0, -5))).filter(Boolean).sort((a, b) => b.started - a.started);
    },
    remove(id) {
      if (!ID.test(String(id || ''))) return false;
      cache.delete(id);
      try { fs.rmSync(file(id)); return true; } catch { return false; }
    }
  };
}

/**
 * @param {{ server: { command: Function }, store: ReturnType<typeof createCaptionStore>, voice?: any, ask?: Function|null, live?: (type: string, data: object) => void }} o
 */
export function registerCaptions({ server, store, voice = null, ask = null, live = () => {} }) {
  const cmd = (name, fn) => server.command(name, async (d) => {
    if (d && typeof d === 'object' && d.as) throw new CaptionsError('forbidden', 'captions are for the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      if (err instanceof CaptionsError) throw err;
      throw new CaptionsError(['bad_request', 'not_found', 'unavailable'].includes(err.code) ? err.code : 'internal', String(err.message || err));
    }
  });
  const session = (id) => {
    const s = store.get(id);
    if (!s) throw new CaptionsError('not_found', 'no such transcript');
    return s;
  };
  const summary = (s) => ({ id: s.id, title: s.title || '', started: s.started, ended: s.ended, lang: s.lang, to: s.to, source: s.source, lines: s.lines.length, preview: s.lines.slice(0, 2).map((l) => l.text).join(' ').slice(0, 140) });

  cmd('captions.status', async () => {
    let stt = { ready: false, model: null };
    try { const st = await voice?.status?.(); if (st?.stt) stt = { ready: !!st.stt.ready, model: st.stt.model || null }; } catch { /* no voice plug-in */ }
    return { stt, translate: !!ask, languages: LANG_CODES };
  });

  cmd('captions.start', (d) => {
    const s = store.create({ lang: LANG_CODES.includes(d.lang) ? d.lang : 'auto', to: LANG_CODES.includes(d.to) ? d.to : null, source: d.source === 'system' ? 'system' : 'mic', title: str(d.title, 120) });
    live('captions.state', { id: s.id, running: true, lang: s.lang, to: s.to });
    return { id: s.id };
  });

  cmd('captions.push', (d) => {
    const s = session(d.id);
    const l = d.line && typeof d.line === 'object' ? d.line : {};
    const text = str(l.text, 2000).trim();
    if (!text) return { n: s.lines.length };
    const line = { t0: num(l.t0), t1: Math.max(num(l.t1), num(l.t0)), text, ...(l.translation ? { translation: str(l.translation, 4000) } : {}) };
    // a translation that arrives after its line: the same line gets it (searched from the end)
    if (l.update) {
      for (let i = s.lines.length - 1; i >= Math.max(0, s.lines.length - 50); i--) {
        if (s.lines[i].t0 === line.t0 && s.lines[i].text === line.text) {
          s.lines[i] = { ...s.lines[i], ...line };
          store.save(s);
          live('captions.line', { id: s.id, n: i + 1, update: true, ...s.lines[i] });
          return { n: s.lines.length };
        }
      }
    }
    s.lines.push(line);
    if (s.lines.length > 20000) s.lines.splice(0, s.lines.length - 20000);
    store.save(s);
    live('captions.line', { id: s.id, n: s.lines.length, ...line });
    return { n: s.lines.length };
  });

  cmd('captions.translate', async (d) => {
    const text = str(d.text, 2000).trim();
    if (!text) return { text: '' };
    if (!LANG_CODES.includes(d.to)) throw new CaptionsError('bad_request', 'unknown language');
    const c = checkContent(text, { kind: 'text' });
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) };
    if (!ask) throw new CaptionsError('unavailable', 'no model is ready yet');
    const r = await ask({ messages: translateMessages(text, d.to, { context: str(d.context, 400), from: d.from }), maxTokens: Math.min(600, 40 + text.length * 2), temperature: 0.1 });
    return { text: cleanTranslation(r?.text) };
  });

  cmd('captions.stop', (d) => {
    const s = session(d.id);
    s.ended = Date.now();
    if (!s.title && s.lines.length) s.title = s.lines[0].text.split(/\s+/).slice(0, 8).join(' ');
    store.save(s);
    live('captions.state', { id: s.id, running: false });
    return { id: s.id, lines: s.lines.length };
  });

  cmd('captions.list', () => ({ sessions: store.list().map(summary) }));

  cmd('captions.get', (d) => {
    const s = session(d.id);
    const format = String(d.format || 'json');
    if (format === 'json') return { session: s };
    if (!MIME[format]) throw new CaptionsError('bad_request', 'unknown format');
    const which = ['text', 'translation', 'both'].includes(d.which) ? d.which : 'both';
    const base = (s.title || 'legendas').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'legendas';
    return { name: `${base}.${format}`, mime: MIME[format], text: formatTranscript(s.lines, format, { which, title: s.title }) };
  });

  cmd('captions.rename', (d) => { const s = session(d.id); s.title = str(d.title, 120).trim(); store.save(s); return summary(s); });
  cmd('captions.remove', (d) => ({ removed: store.remove(d.id) }));
  return { store, languages: LANGS };
}

/** The plug-in entry (src/index.js): `voice` is the voice engine (speech to text status). */
export default function captionsPlugin({ bus, scheduler, server, config = {}, voice = null }) {
  if (!config.home) return null;
  const ask = scheduler && typeof scheduler.turn === 'function'
    ? async ({ messages, maxTokens, temperature, signal }) => {
      if (scheduler.hasBrain === false) throw Object.assign(new Error('no model is ready yet'), { code: 'unavailable' });
      return scheduler.turn({ workerId: 'chat', noRetry: true, messages, signal, options: { maxTokens, temperature } });
    }
    : null;
  return registerCaptions({ server, store: createCaptionStore(config.home), voice, ask, live: (type, data) => { try { bus?.live(type, data); } catch { /* no viewers */ } } });
}
