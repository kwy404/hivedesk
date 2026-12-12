// Video lesson to course: a lecture (a video or audio file, a direct link to one, or a class already recorded in
// Classes and meetings) becomes a transcript, then a course: modules with a summary, key points and exercises,
// flashcards and a final quiz. The transcript comes from the notes pipeline (src/notes: ffmpeg for video, whisper
// on this computer); the course is written by the local chat model, one part of the transcript at a time, and
// checked: a module must share words with its part, a quiz question needs options and a valid answer. When the
// model gives nothing usable, the course is built by rules from the transcript sentences (said in the UI as
// "made without the model"), never invented.
import fs from 'node:fs';
import path from 'node:path';
import { LANGS } from '../../ui/listen/text.js';
import { WowError, str, words, overlap, parseJson } from './common.js';

const MODULE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' }, summary: { type: 'string' },
    points: { type: 'array', items: { type: 'string' } },
    exercises: { type: 'array', items: { type: 'object', properties: { question: { type: 'string' }, answer: { type: 'string' } }, required: ['question', 'answer'] } }
  },
  required: ['title', 'summary', 'points', 'exercises']
};
const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    flashcards: { type: 'array', items: { type: 'object', properties: { front: { type: 'string' }, back: { type: 'string' } }, required: ['front', 'back'] } },
    quiz: { type: 'array', items: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, answer: { type: 'integer' }, why: { type: 'string' } }, required: ['question', 'options', 'answer'] } }
  },
  required: ['flashcards', 'quiz']
};

const MEDIA_EXT = /\.(mp4|m4v|mov|mkv|webm|avi|mp3|m4a|wav|ogg|oga|opus|flac|aac)$/i;
const MAX_DOWNLOAD = 2 * 1024 ** 3;

/** Transcript lines cut into parts of about `size` characters. */
export function parts(lines, size = 2400) {
  const out = [];
  let cur = '';
  for (const l of lines) {
    const t = String(l.text || '').trim();
    if (!t) continue;
    if (cur && cur.length + t.length > size) { out.push(cur); cur = ''; }
    cur += (cur ? ' ' : '') + t;
  }
  if (cur) out.push(cur);
  return out;
}

const sentencesOf = (text) => String(text).split(/(?<=[.!?。])\s+/).map((s) => s.trim()).filter((s) => s.length > 20);

/** A module, flashcards and questions by rules (no model): real sentences of the lesson, nothing made up. */
export function rulesModule(text, i) {
  const sens = sentencesOf(text);
  const freq = new Map();
  for (const w of words(text)) freq.set(w, (freq.get(w) || 0) + 1);
  const score = (s) => words(s).reduce((n, w) => n + (freq.get(w) || 0), 0) / Math.sqrt(words(s).length + 1);
  const ranked = sens.map((s, k) => ({ s, k, v: score(s) })).sort((a, b) => b.v - a.v);
  const top = ranked.slice(0, 4).sort((a, b) => a.k - b.k).map((x) => x.s);
  const key = [...freq.entries()].filter(([w]) => w.length > 5).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const host = top.find((s) => words(s).includes(key)) || '';
  const raw = (host.match(/[\p{L}\p{N}]+/gu) || []).find((w) => words(w)[0] === key);
  return {
    title: `${i + 1}. ${(top[0] || text).split(/\s+/).slice(0, 7).join(' ')}`,
    summary: top.slice(0, 2).join(' ') || text.slice(0, 300),
    points: top,
    exercises: raw ? [{ question: host.replace(raw, '_____'), answer: raw }] : [],
    by: 'rules'
  };
}

/** Fill-in-the-blank cards and questions from the lesson's own sentences (the rules fallback of the review). */
export function rulesReview(text) {
  const sens = sentencesOf(text);
  const freq = new Map();
  const forms = new Map();
  for (const t of String(text).match(/[\p{L}\p{N}]+/gu) || []) {
    const w = words(t)[0];
    if (!w || w.length <= 5) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
    if (!forms.has(w)) forms.set(w, t);
  }
  const keys = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([w]) => w).slice(0, 24);
  const flashcards = [];
  const quiz = [];
  for (const k of keys) {
    const s = sens.find((x) => words(x).includes(k) && !flashcards.some((f) => f.source === x));
    if (!s) continue;
    const raw = (s.match(/[\p{L}\p{N}]+/gu) || []).find((w) => words(w)[0] === k);
    if (!raw) continue;
    const blank = s.replace(raw, '_____');
    if (blank === s) continue;
    flashcards.push({ front: blank, back: raw, source: s });
    const others = keys.filter((x) => x !== k).slice(0, 3).map((x) => forms.get(x) || x);
    if (others.length === 3 && quiz.length < 8) {
      const at = quiz.length % 4;
      const options = [...others];
      options.splice(at, 0, raw);
      quiz.push({ question: blank, options, answer: at, why: s });
    }
    if (flashcards.length >= 12) break;
  }
  return { flashcards: flashcards.map(({ front, back }) => ({ front, back })), quiz, by: 'rules' };
}

/** A model module checked against its part of the transcript; null when it is not usable. */
export function cleanModule(raw, part) {
  if (!raw || typeof raw !== 'object') return null;
  const summary = str(raw.summary, 2000).trim();
  if (summary.length < 20 || overlap(summary, part) < 0.15) return null;
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    title: str(raw.title, 140).trim() || summary.split(/\s+/).slice(0, 6).join(' '),
    summary,
    points: list(raw.points).map((p) => str(typeof p === 'string' ? p : p?.text, 400).trim()).filter(Boolean).slice(0, 8),
    exercises: list(raw.exercises).map((x) => ({ question: str(x?.question, 600).trim(), answer: str(x?.answer, 800).trim() })).filter((x) => x.question && x.answer).slice(0, 6),
    by: 'model'
  };
}

export function cleanReview(raw) {
  const list = (v) => (Array.isArray(v) ? v : []);
  const flashcards = list(raw?.flashcards).map((x) => ({ front: str(x?.front, 400).trim(), back: str(x?.back, 600).trim() })).filter((x) => x.front && x.back).slice(0, 40);
  const quiz = list(raw?.quiz).map((x) => {
    const options = list(x?.options).map((o) => str(o, 300).trim()).filter(Boolean).slice(0, 6);
    let answer = Number(x?.answer);
    // some models answer with the option text, or count from 1
    if (!Number.isInteger(answer) && typeof x?.answer === 'string') answer = options.indexOf(x.answer.trim());
    return { question: str(x?.question, 600).trim(), options, answer, why: str(x?.why, 600).trim() };
  }).filter((q) => q.question && q.options.length >= 2 && Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length).slice(0, 20);
  return { flashcards, quiz };
}

export function courseMarkdown(c, L = {}) {
  const out = [`# ${c.title}`, ''];
  for (const m of c.modules || []) {
    out.push(`## ${m.title}`, '', m.summary, '');
    for (const p of m.points) out.push(`- ${p}`);
    if (m.exercises.length) { out.push('', `### ${L.exercises || 'Exercises'}`, ''); m.exercises.forEach((x, i) => out.push(`${i + 1}. ${x.question}`, `   ${L.answer || 'Answer'}: ${x.answer}`)); }
    out.push('');
  }
  if (c.flashcards?.length) { out.push(`## ${L.flashcards || 'Flashcards'}`, ''); for (const f of c.flashcards) out.push(`- **${f.front}**: ${f.back}`); out.push(''); }
  if (c.quiz?.length) {
    out.push(`## ${L.quiz || 'Final quiz'}`, '');
    c.quiz.forEach((q, i) => { out.push(`${i + 1}. ${q.question}`); q.options.forEach((o, k) => out.push(`   ${String.fromCharCode(97 + k)}) ${o}`)); out.push(`   ${L.answer || 'Answer'}: ${String.fromCharCode(97 + q.answer)}`, ''); });
  }
  return out.join('\n');
}

/**
 * @param {{ store: ReturnType<import('./common.js').itemStore>, home: string, run: (type: string, data: object) => Promise<any>,
 *   ask: Function|null, live?: Function, fetchImpl?: typeof fetch, pollMs?: number }} o
 */
export function createCourses(o) {
  const live = o.live || (() => {});
  const jobs = new Map();
  const noteFile = (id) => path.join(o.home, 'notes', id, 'note.json');
  const readNote = (id) => { try { return JSON.parse(fs.readFileSync(noteFile(id), 'utf8')); } catch { return null; } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function download(url, noteId, signal) {
    const r = await (o.fetchImpl || fetch)(url, { signal, redirect: 'follow' });
    if (!r.ok) throw new WowError('bad_request', `the link answered ${r.status}`);
    const type = String(r.headers.get('content-type') || '');
    const name = decodeURIComponent(new URL(r.url || url).pathname.split('/').pop() || 'lesson');
    if (!/^(audio|video)\//.test(type) && !MEDIA_EXT.test(name) && !/octet-stream/.test(type)) throw new WowError('not_media', 'this link is a web page, not a video or audio file');
    const safe = `source_${name.normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 100) || 'lesson'}`;
    const file = path.join(o.home, 'notes', noteId, safe);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const out = fs.createWriteStream(file);
    let size = 0;
    try {
      for await (const chunk of r.body) {
        size += chunk.length;
        if (size > MAX_DOWNLOAD) throw new WowError('too_large', 'the file is larger than 2 GB');
        if (!out.write(chunk)) await new Promise((res) => out.once('drain', res));
      }
    } finally { await new Promise((res) => out.end(res)); }
    const n = readNote(noteId);
    n.source = { kind: 'file', name, file: safe, bytes: size };
    if (!n.title) n.title = name.replace(/\.[^.]+$/, '');
    fs.writeFileSync(noteFile(noteId), JSON.stringify(n));
  }

  async function transcript(item, signal) {
    let n = readNote(item.noteId);
    if (!n) throw new WowError('not_found', 'the lesson recording is gone');
    if (n.state !== 'done' || !n.transcript?.length) {
      const r = await o.run('notes.process', { id: item.noteId, lang: item.lang });
      if (r?.needsInstall) throw new WowError('needs_install', `the lesson needs ${r.needsInstall} first`, { what: r.needsInstall });
      for (;;) {
        if (signal.aborted) { await o.run('notes.cancel', { id: item.noteId }).catch(() => {}); throw new WowError('cancelled', 'stopped'); }
        await sleep(o.pollMs || 1000);
        n = readNote(item.noteId);
        if (n?.progress) live('wow.course.progress', { id: item.id, phase: 'transcribing', done: n.progress.done, total: n.progress.total });
        if (n?.state === 'error') throw new WowError(n.error?.code || 'failed', n.error?.message || 'the lesson could not be transcribed', n.error?.what ? { what: n.error.what } : {});
        if (n?.state === 'done') break;
      }
    }
    return n;
  }

  async function run(item, signal) {
    const save = (patch) => { Object.assign(item, patch); o.store.save(item); };
    const progress = (phase, done = 0, total = 0) => { save({ state: phase, progress: { phase, done, total } }); live('wow.course.progress', { id: item.id, phase, done, total }); };
    try {
      if (item.url) { progress('downloading'); await download(item.url, item.noteId, signal); }
      progress('transcribing');
      const n = await transcript(item, signal);
      const ps = parts(n.transcript);
      if (!ps.length) throw new WowError('no_speech', 'no speech was found in this lesson');
      const language = LANGS[item.lang] || LANGS[n.lang] || 'English';
      const modules = [];
      for (let i = 0; i < ps.length && i < 24; i++) {
        if (signal.aborted) throw new WowError('cancelled', 'stopped');
        progress('writing', i, ps.length + 1);
        let m = null;
        if (o.ask) {
          try {
            const r = await o.ask({
              messages: [
                { role: 'system', content: `You turn part ${i + 1} of a recorded lesson into a course module in ${language}, for a student. Use only what the teacher says in the transcript. Answer with JSON only: {"title":"...","summary":"two to four sentences","points":["key point"],"exercises":[{"question":"...","answer":"..."}]}` },
                { role: 'user', content: `Transcript part ${i + 1} of ${ps.length}:\n${ps[i]}` }
              ],
              schema: MODULE_SCHEMA, maxTokens: 1200, temperature: 0.2, signal
            });
            m = cleanModule(parseJson(r?.text), ps[i]);
          } catch (err) { if (signal.aborted) throw err; }
        }
        modules.push(m || rulesModule(ps[i], i));
      }
      progress('writing', ps.length, ps.length + 1);
      let review = null;
      if (o.ask) {
        try {
          const base = modules.map((m) => `${m.title}: ${m.summary} ${m.points.join(' ')}`).join('\n').slice(0, 6000);
          const r = await o.ask({
            messages: [
              { role: 'system', content: `You write study material in ${language} from a course outline: flashcards (front: a question or term, back: the answer) and a final quiz of multiple choice questions (four options, "answer" is the index of the right option from 0). Use only the outline. Answer with JSON only: {"flashcards":[{"front":"...","back":"..."}],"quiz":[{"question":"...","options":["a","b","c","d"],"answer":0,"why":"..."}]}` },
              { role: 'user', content: base }
            ],
            schema: REVIEW_SCHEMA, maxTokens: 1800, temperature: 0.2, signal
          });
          review = cleanReview(parseJson(r?.text));
          if (!review.flashcards.length && !review.quiz.length) review = null;
          else review.by = 'model';
        } catch (err) { if (signal.aborted) throw err; }
      }
      const rules = rulesReview(ps.join(' '));
      if (!review) review = rules;
      else {
        // a short model review is completed with real sentences of the lesson
        if (review.flashcards.length < 3) review.flashcards.push(...rules.flashcards.slice(0, 6));
        if (review.quiz.length < 3) review.quiz.push(...rules.quiz.slice(0, 5));
      }
      const title = n.title || modules[0]?.title || 'Course';
      save({ state: 'done', progress: null, title, modules, flashcards: review.flashcards, quiz: review.quiz, by: { modules: modules.filter((m) => m.by === 'model').length ? 'model' : 'rules', review: review.by }, duration: n.duration, lines: n.transcript.length, error: null });
      live('wow.course.done', { id: item.id, modules: modules.length, quiz: item.quiz.length, flashcards: item.flashcards.length });
    } catch (err) {
      const code = signal.aborted ? 'cancelled' : err.code || 'failed';
      save({ state: 'error', progress: null, error: { code, message: String(err.message || err), ...(err.what ? { what: err.what } : {}) } });
      live('wow.course.error', { id: item.id, ...item.error });
    } finally {
      jobs.delete(item.id);
    }
  }

  return {
    jobs,
    /** From a note already made (a recording or an uploaded file), or a direct link to a video or audio file. */
    async make({ noteId, url, lang = 'auto' }) {
      let id = noteId;
      let link = null;
      if (url) {
        let u;
        try { u = new URL(String(url)); } catch { throw new WowError('bad_request', 'that is not a link'); }
        if (!/^https?:$/.test(u.protocol)) throw new WowError('bad_request', 'only http and https links');
        link = u.href;
        id = (await o.run('notes.create', { kind: 'class', lang: LANGS[lang] ? lang : '' })).id;
      }
      if (!readNote(id)) throw new WowError('not_found', 'no such recording');
      const item = o.store.create({ kind: 'course', noteId: id, url: link, lang: LANGS[lang] ? lang : 'auto', state: 'queued', title: readNote(id)?.title || '' });
      const ctrl = new AbortController();
      jobs.set(item.id, ctrl);
      run(item, ctrl.signal);
      return { id: item.id, noteId: id };
    },
    cancel(id) { const c = jobs.get(id); if (c) c.abort(); return !!c; }
  };
}
