// Classes and meetings to notes ("Aulas e reuniões"): record the microphone (and the computer's sound where the
// system allows it) or import an audio or video file, transcribe it on this computer with simple speaker turns
// (pauses, loudness and pitch, ui/listen/chunker.js), then write the summary, decisions, tasks, key terms and
// flashcards with the local chat model (src/notes/llm.js; by rules when no model is ready). The flashcards go to
// the study deck through study.cards.add (the page calls it); DOCX and PDF come from files.make (src/files).
//
// Each note lives in <home>/notes/<id>/: note.json, audio.pcm (16 kHz mono s16le) and the imported file.
// Commands (local user only):
//   notes.status  {}                                   -> { stt: { ready, model }, ffmpeg: { installed, available }, model }
//   notes.create  { title?, kind?: class|meeting, lang? } -> { id }
//   notes.append  { id, base64 }                        raw 16 kHz s16le PCM of a recording, in order -> { seconds }
//   notes.import  { id, name, base64 }                  a whole file (small ones; big files use the upload route)
//   notes.process { id, lang? }                         -> { started } | { needsInstall: 'ffmpeg' | 'stt' }   (live notes.progress, notes.done, notes.error)
//   notes.cancel  { id }   notes.get { id, format?: json|md|txt|srt, labels? }   notes.list {}   notes.rename { id, title }   notes.remove { id }
//   notes.cards   { id }                               -> { subject, cards: [{ front, back }] } for study.cards.add
// Route: POST /api/notes/upload?id=<id>&mode=append|file&name=<file name>   body: raw bytes (streamed to disk)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { checkContent, refusalKey } from '../policy/content.js';
import { segmentRecording, speakerTurns } from '../../ui/listen/chunker.js';
import { formatTranscript, LANG_CODES } from '../../ui/listen/text.js';
import { RATE, wavInfo, wavTo16k, ffmpegToPcm, readPcm, int16ToWav } from './audio.js';
import { makeNotes, notesMarkdown } from './llm.js';
import { ffmpegInstalled, ffmpegKey } from '../video/ffmpeg.js';

export class NotesError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const ID = /^nt_[a-z0-9]{6,32}$/;
const MAX_UPLOAD = 4 * 1024 ** 3;
const WINDOW = RATE * 300; // the recording is read 5 minutes at a time
const str = (v, max) => String(v ?? '').slice(0, max);
const safeName = (n) => (str(n, 120).normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^\.+/, '') || 'file');

export function createNotesStore(home) {
  const dir = path.join(home, 'notes');
  const folder = (id) => path.join(dir, id);
  const write = (n) => {
    fs.mkdirSync(folder(n.id), { recursive: true });
    const f = path.join(folder(n.id), 'note.json');
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(n));
    fs.renameSync(`${f}.tmp`, f);
  };
  return {
    dir, folder,
    create(o) {
      const id = `nt_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
      const n = { id, title: o.title || '', kind: o.kind === 'meeting' ? 'meeting' : 'class', lang: LANG_CODES.includes(o.lang) ? o.lang : 'en', created: Date.now(), state: 'new', source: null, duration: 0, transcript: [], notes: null, progress: null };
      write(n);
      return n;
    },
    get(id) {
      if (!ID.test(String(id || ''))) return null;
      try { return JSON.parse(fs.readFileSync(path.join(folder(id), 'note.json'), 'utf8')); } catch { return null; }
    },
    save: write,
    list() {
      let names = [];
      try { names = fs.readdirSync(dir); } catch { return []; }
      return names.map((x) => this.get(x)).filter(Boolean).sort((a, b) => b.created - a.created);
    },
    remove(id) {
      if (!ID.test(String(id || ''))) return false;
      fs.rmSync(folder(id), { recursive: true, force: true });
      return true;
    },
    pcm: (id) => path.join(folder(id), 'audio.pcm')
  };
}

/**
 * @param {{ server: { command: Function, route?: Function }, store: ReturnType<typeof createNotesStore>, voice?: any, ask?: Function|null,
 *   live?: (type: string, data: object) => void, home?: string, ffmpeg?: () => string|null, convert?: typeof ffmpegToPcm }} o
 */
export function registerNotes({ server, store, voice = null, ask = null, live = () => {}, home = '', ffmpeg = () => (home ? ffmpegInstalled(home) : null), convert = ffmpegToPcm }) {
  const jobs = new Map(); // id -> AbortController
  let queue = Promise.resolve();
  const cmd = (name, fn) => server.command(name, async (d) => {
    if (d && typeof d === 'object' && d.as) throw new NotesError('forbidden', 'notes belong to the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      if (err instanceof NotesError) throw err;
      throw new NotesError(['bad_request', 'not_found', 'conflict', 'unavailable'].includes(err.code) ? err.code : 'internal', String(err.message || err));
    }
  });
  const note = (id) => {
    const n = store.get(id);
    if (!n) throw new NotesError('not_found', 'no such note');
    return n;
  };
  const summary = (n) => ({ id: n.id, title: n.title, kind: n.kind, lang: n.lang, created: n.created, state: n.state, duration: n.duration, source: n.source, progress: n.progress, error: n.error || null, lines: n.transcript.length, by: n.notes?.by || null, cards: n.notes?.flashcards?.length || 0 });
  const progress = (n, phase, done = 0, total = 0) => { n.state = phase; n.progress = { phase, done, total }; store.save(n); live('notes.progress', { id: n.id, phase, done, total }); };
  const sttReady = async () => { try { const st = await voice?.status?.(); return !!st?.stt?.ready; } catch { return false; } };

  cmd('notes.status', async () => {
    let stt = { ready: false, model: null };
    try { const st = await voice?.status?.(); if (st?.stt) stt = { ready: !!st.stt.ready, model: st.stt.model || null }; } catch { /* no voice */ }
    return { stt, ffmpeg: { installed: !!ffmpeg(), available: !!ffmpegKey() }, model: !!ask };
  });

  cmd('notes.create', (d) => ({ id: store.create({ title: str(d.title, 120).trim(), kind: d.kind, lang: d.lang }).id }));

  const appendPcm = (n, buf) => {
    if (buf.length % 2) buf = buf.subarray(0, buf.length - 1);
    fs.mkdirSync(store.folder(n.id), { recursive: true });
    fs.appendFileSync(store.pcm(n.id), buf);
    n.source = { kind: 'record', name: '', bytes: (n.source?.bytes || 0) + buf.length };
    n.duration = n.source.bytes / 2 / RATE;
    if (n.state === 'new') n.state = 'recording';
    store.save(n);
    return { seconds: Math.round(n.duration * 10) / 10 };
  };
  const saveFile = (n, name, buf) => {
    const file = `source_${safeName(name)}`;
    fs.mkdirSync(store.folder(n.id), { recursive: true });
    fs.writeFileSync(path.join(store.folder(n.id), file), buf);
    n.source = { kind: 'file', name: str(name, 200), file, bytes: buf.length };
    if (!n.title) n.title = str(name, 120).replace(/\.[^.]+$/, '');
    store.save(n);
    return { bytes: buf.length };
  };
  const busy = (n) => { if (jobs.has(n.id)) throw new NotesError('conflict', 'this note is being written now'); };

  cmd('notes.append', (d) => { const n = note(d.id); busy(n); return appendPcm(n, Buffer.from(str(d.base64, 64 * 1024 * 1024), 'base64')); });
  cmd('notes.import', (d) => { const n = note(d.id); busy(n); return saveFile(n, d.name || 'audio', Buffer.from(str(d.base64, 200 * 1024 * 1024), 'base64')); });

  /** The recording as audio.pcm: a recording already is; a WAV is converted here; anything else by ffmpeg. */
  async function ensurePcm(n, signal) {
    const pcm = store.pcm(n.id);
    if (n.source?.kind === 'record') return pcm;
    if (!n.source?.file) throw new NotesError('bad_request', 'nothing was recorded or imported yet');
    const src = path.join(store.folder(n.id), n.source.file);
    if (fs.existsSync(pcm) && fs.statSync(pcm).mtimeMs >= fs.statSync(src).mtimeMs) return pcm;
    const head = Buffer.alloc(4096);
    const fd = fs.openSync(src, 'r');
    try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
    const size = fs.statSync(src).size;
    if (head.toString('ascii', 0, 4) === 'RIFF' && size < 300 * 1024 * 1024) {
      const buf = fs.readFileSync(src);
      if (wavInfo(buf)) {
        const s = wavTo16k(buf);
        fs.writeFileSync(pcm, Buffer.from(s.buffer, s.byteOffset, s.byteLength));
        return pcm;
      }
    }
    const bin = ffmpeg();
    if (!bin) throw Object.assign(new NotesError('needs_install', 'converting this file needs ffmpeg'), { what: 'ffmpeg' });
    progress(n, 'converting');
    await convert(bin, src, `${pcm}.tmp`, { signal });
    fs.renameSync(`${pcm}.tmp`, pcm);
    return pcm;
  }

  /** Pieces of speech of the whole recording, 5 minutes at a time, with speaker numbers. */
  function pieces(pcm) {
    const total = Math.floor(fs.statSync(pcm).size / 2);
    const segs = [];
    let pos = 0;
    while (pos < total) {
      const count = Math.min(WINDOW, total - pos);
      const i16 = readPcm(pcm, pos, count);
      const f = new Float32Array(i16.length);
      for (let i = 0; i < i16.length; i++) f[i] = i16[i] / 32768;
      const ss = segmentRecording(f);
      const last = pos + count >= total;
      let keep = last ? ss : ss.filter((s) => s.end < count - RATE * 30);
      if (!last && !keep.length) keep = [];
      for (const s of keep) segs.push({ ...s, start: s.start + pos, end: s.end + pos, t0: (s.start + pos) / RATE, t1: (s.end + pos) / RATE });
      pos = last ? total : pos + (keep.length ? keep[keep.length - 1].end : count - RATE * 30);
    }
    for (let i = 0; i < segs.length; i++) segs[i].gapBefore = i ? Math.max(0, segs[i].t0 - segs[i - 1].t1) : segs[i].t0;
    const spk = speakerTurns(segs);
    return { total, segs: segs.map((s, i) => ({ ...s, spk: spk[i] })) };
  }

  async function run(n, lang, signal) {
    try {
      const pcm = await ensurePcm(n, signal);
      const { total, segs } = pieces(pcm);
      n.duration = total / RATE;
      n.transcript = [];
      progress(n, 'transcribing', 0, segs.length);
      const speakers = new Set(segs.map((s) => s.spk)).size;
      for (let i = 0; i < segs.length; i++) {
        if (signal.aborted) throw new NotesError('cancelled', 'stopped');
        const s = segs[i];
        const wav = int16ToWav(readPcm(pcm, s.start, s.end - s.start));
        const r = await voice.transcribe(wav, lang || n.lang);
        const text = String(r?.text || '').trim();
        if (text) n.transcript.push({ t0: Math.round(s.t0 * 10) / 10, t1: Math.round(s.t1 * 10) / 10, ...(speakers > 1 ? { spk: s.spk } : {}), text });
        progress(n, 'transcribing', i + 1, segs.length);
      }
      if (!n.transcript.length) throw new NotesError('no_speech', 'no speech was found in this recording');
      progress(n, 'writing');
      const lines = n.transcript.map((l) => ({ ...l, speaker: l.spk ? `Speaker ${l.spk}` : '' }));
      const c = checkContent(lines.map((l) => l.text).join(' '), { kind: 'text' });
      if (c.blocked) n.notes = { summary: '', decisions: [], tasks: [], terms: [], flashcards: [], by: 'refused', refused: { rule: c.rule, key: refusalKey(c.rule) } };
      else n.notes = await makeNotes(lines, { ask, kind: n.kind, lang: n.lang, signal, onPart: (i, k) => progress(n, 'writing', i, k) });
      if (!n.title && n.notes.title) n.title = n.notes.title;
      if (!n.title) n.title = n.transcript[0].text.split(/\s+/).slice(0, 8).join(' ');
      n.state = 'done';
      n.progress = null;
      n.error = null;
      store.save(n);
      live('notes.done', { id: n.id, lines: n.transcript.length, by: n.notes.by });
    } catch (err) {
      const code = signal.aborted ? 'cancelled' : err.code || 'failed';
      n.state = 'error';
      n.error = { code, message: String(err.message || err), ...(err.what ? { what: err.what } : {}) };
      n.progress = null;
      store.save(n);
      live('notes.error', { id: n.id, ...n.error });
    } finally {
      jobs.delete(n.id);
    }
  }

  cmd('notes.process', async (d) => {
    const n = note(d.id);
    busy(n);
    if (!n.source) throw new NotesError('bad_request', 'nothing was recorded or imported yet');
    if (!voice?.transcribe || !(await sttReady())) return { needsInstall: 'stt' };
    if (n.source.kind === 'file' && !ffmpeg()) {
      // a WAV is read here; any other file needs ffmpeg (downloaded once after a yes, video.install)
      const fd = fs.openSync(path.join(store.folder(n.id), n.source.file), 'r');
      const head = Buffer.alloc(65536);
      try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
      if (!wavInfo(head)) return { needsInstall: 'ffmpeg', available: !!ffmpegKey() };
    }
    const ctrl = new AbortController();
    jobs.set(n.id, ctrl);
    n.error = null;
    progress(n, 'queued');
    const lang = LANG_CODES.includes(d.lang) ? d.lang : d.lang === 'auto' ? 'auto' : n.lang;
    queue = queue.then(() => run(store.get(n.id) || n, lang, ctrl.signal));
    return { started: true };
  });

  cmd('notes.cancel', (d) => { const c = jobs.get(String(d.id || '')); if (c) c.abort(); return { cancelled: !!c }; });

  cmd('notes.get', (d) => {
    const n = note(d.id);
    const format = String(d.format || 'json');
    const L = d.labels && typeof d.labels === 'object' ? d.labels : {};
    const who = (l) => (l.spk ? `${str(L.speaker, 40) || 'Speaker'} ${l.spk}` : '');
    const lines = n.transcript.map((l) => ({ ...l, speaker: who(l) }));
    if (format === 'json') return { note: { ...n, transcript: lines } };
    const base = (n.title || 'notes').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'notes';
    if (format === 'md') return { name: `${base}.md`, text: notesMarkdown({ ...n, transcript: lines }, L) };
    if (format === 'txt' || format === 'srt') return { name: `${base}.${format}`, text: formatTranscript(lines, format, { title: n.title }) };
    throw new NotesError('bad_request', 'unknown format');
  });

  cmd('notes.list', () => ({ notes: store.list().map(summary) }));
  cmd('notes.rename', (d) => { const n = note(d.id); n.title = str(d.title, 120).trim(); store.save(n); return summary(n); });
  cmd('notes.remove', (d) => { const n = note(d.id); busy(n); return { removed: store.remove(n.id) }; });
  cmd('notes.cards', (d) => {
    const n = note(d.id);
    return { subject: n.title || 'Notes', cards: (n.notes?.flashcards || []).map((c) => ({ front: c.front, back: c.back })) };
  });

  server.route?.('POST', '/api/notes/upload', (req, res, url) => {
    const json = (st, body) => { res.writeHead(st, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(body)); };
    const n = store.get(url.searchParams.get('id'));
    if (!n) { req.resume(); return json(404, { error: { code: 'not_found' } }); }
    if (jobs.has(n.id)) { req.resume(); return json(409, { error: { code: 'conflict' } }); }
    const mode = url.searchParams.get('mode') === 'file' ? 'file' : 'append';
    const name = url.searchParams.get('name') || 'audio';
    fs.mkdirSync(store.folder(n.id), { recursive: true });
    const target = mode === 'append' ? store.pcm(n.id) : path.join(store.folder(n.id), `source_${safeName(name)}`);
    const out = fs.createWriteStream(target, { flags: mode === 'append' ? 'a' : 'w' });
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > MAX_UPLOAD) { over = true; out.destroy(); json(413, { error: { code: 'too_large' } }); return; }
      if (!out.write(c)) { req.pause(); out.once('drain', () => req.resume()); }
    });
    req.on('end', () => {
      if (over) return;
      out.end(() => {
        const cur = store.get(n.id) || n;
        if (mode === 'append') {
          cur.source = { kind: 'record', name: '', bytes: (cur.source?.bytes || 0) + size };
          cur.duration = cur.source.bytes / 2 / RATE;
          if (cur.state === 'new') cur.state = 'recording';
        } else {
          cur.source = { kind: 'file', name: str(name, 200), file: path.basename(target), bytes: size };
          if (!cur.title) cur.title = str(name, 120).replace(/\.[^.]+$/, '');
          try { fs.rmSync(store.pcm(n.id), { force: true }); } catch { /* none */ }
        }
        store.save(cur);
        json(200, { bytes: size, seconds: Math.round((cur.duration || 0) * 10) / 10 });
      });
    });
    req.on('error', () => { out.destroy(); });
  });

  return { store, jobs, idle: () => queue };
}

/** The plug-in entry (src/index.js). `voice` is the voice engine (transcribe, status). */
export default function notesPlugin({ bus, scheduler, server, config = {}, voice = null }) {
  if (!config.home) return null;
  const ask = scheduler && typeof scheduler.turn === 'function'
    ? async ({ messages, schema, maxTokens, temperature, signal }) => {
      if (scheduler.hasBrain === false) throw Object.assign(new Error('no model is ready yet'), { code: 'unavailable' });
      return scheduler.turn({ workerId: 'chat', noRetry: true, messages, signal, options: { maxTokens, temperature, schema } });
    }
    : null;
  return registerNotes({ server, store: createNotesStore(config.home), voice, ask, home: config.home, live: (type, data) => { try { bus?.live(type, data); } catch { /* no viewers */ } } });
}
