// Thesis defense and job interview simulator: three examiners with different personalities read the person's work
// (PDF, DOCX, slides or text), take turns asking questions out loud (local voices, src/voice), follow up once
// when an answer is weak, then each fills a rubric and the session ends with a grade and the weak points.
// Answers can be typed or spoken (a WAV transcribed by the local speech to text). The same engine runs job
// interviews for a role: then the material is the job description or the person's CV.
// Item: <home>/absurd/exams/<ex_id>/ (item.json, q-<n>.wav for the spoken questions).
import fs from 'node:fs';
import { AbsurdError, str, clamp, langName, langOf, words } from './common.js';

export const PANELS = {
  thesis: [
    { id: 'method', style: 'strict and precise; cares about the method, the data, the sources and whether the conclusions follow from them' },
    { id: 'friendly', style: 'warm and curious; asks for the big picture, why it matters and how it would be used in real life' },
    { id: 'skeptic', style: 'a sharp specialist; challenges the central claim, the limits of the work and what was left out' }
  ],
  interview: [
    { id: 'people', style: 'an HR interviewer; asks about motivation, teamwork, conflicts and why this company' },
    { id: 'lead', style: 'the future team lead; asks deep, practical questions about the skills the role needs' },
    { id: 'manager', style: 'the hiring manager; asks about results, decisions under pressure and concrete examples' }
  ]
};

export const RUBRICS = {
  thesis: ['content', 'method', 'clarity', 'defense'],
  interview: ['knowledge', 'communication', 'examples', 'fit']
};
const RUBRIC_WORDS = {
  content: 'mastery of the content', method: 'method and evidence', clarity: 'clarity of the answers', defense: 'handling of hard questions',
  knowledge: 'knowledge for the role', communication: 'communication', examples: 'concrete examples and results', fit: 'motivation and fit'
};

const DONT_KNOW = /\b(i don'?t know|no idea|not sure|n[aã]o sei|sei l[aá]|no s[eé]|je ne sais pas|wei[sß] nicht|non lo so|не знаю)\b|わかりません|모르겠|不知道/i;

/** True when an answer is too thin to stand: very short, or "I don't know" in any of the app's languages. */
export function thinAnswer(text) {
  const t = String(text || '').trim();
  return words(t).length < 8 || DONT_KNOW.test(t);
}

const EVAL_SCHEMA = { type: 'object', properties: { score: { type: 'number' }, weak: { type: 'boolean' }, note: { type: 'string' } }, required: ['score', 'weak', 'note'] };
const RUBRIC_SCHEMA = (keys) => ({ type: 'object', properties: { scores: { type: 'object', properties: Object.fromEntries(keys.map((k) => [k, { type: 'number' }])), required: keys }, comment: { type: 'string' } }, required: ['scores', 'comment'] });

/** The text of a slide deck or office file through the document importer: every "text" string in the model. */
export function modelText(model) {
  const out = [];
  const walk = (v) => {
    if (typeof v === 'string') return;
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if ((k === 'text' || k === 't') && typeof x === 'string' && x.length > 1) out.push(x); else walk(x); }
  };
  walk(model);
  return out.join('\n');
}

/**
 * @param {{ store: any, ask: Function|null, voice?: any, live?: Function, check?: Function }} o
 */
export function createExams(o) {
  const live = o.live || (() => {});
  const busy = new Set();

  const persona = (ex, i) => PANELS[ex.mode][i % 3];
  const history = (ex) => ex.turns.map((t) => `${t.examiner}: ${t.question}\nCandidate: ${t.answer ?? '(no answer yet)'}`).join('\n\n');

  async function voiceFor(ex, i) {
    if (!o.voice?.status) return null;
    try {
      const st = await o.voice.status();
      const mine = (st?.tts?.voices || []).filter((v) => v.installed && v.locale === ex.lang);
      return mine.length ? mine[i % mine.length].id : null;
    } catch { return null; }
  }

  /** Speaks the question when a voice for the language is installed; the session works in text without one. */
  async function speakTurn(ex, turn) {
    if (!o.voice?.speak) return false;
    try {
      const voice = await voiceFor(ex, turn.examinerIndex);
      const wav = await o.voice.speak({ text: turn.question, lang: ex.lang, ...(voice ? { voice } : {}) });
      fs.writeFileSync(o.store.file(ex.id, `q-${turn.n}.wav`), Buffer.from(wav));
      return true;
    } catch { return false; }
  }

  async function nextQuestion(ex, { followUp = null } = {}) {
    const i = followUp ? followUp.examinerIndex : ex.asked % 3;
    const p = persona(ex, i);
    const lang = langName(ex.lang);
    const what = ex.mode === 'thesis' ? 'the candidate\'s thesis or academic work' : `a job interview for the role "${ex.role || 'the role'}"`;
    const user = followUp
      ? `Material:\n${ex.brief}\n\nThe conversation so far:\n${history(ex)}\n\nThe last answer was weak (${followUp.note || 'too thin'}). Ask ONE short follow up question that gives the candidate a fair second chance to show they understand.`
      : `Material:\n${ex.brief}\n\nThe conversation so far:\n${history(ex) || '(none yet)'}\n\nAsk ONE new question you have not asked yet, about a different point.`;
    const r = await o.ask({ system: `You are an examiner in ${what}. Your personality: ${p.style}. Write only the question, in ${lang}, at most 40 words, speaking to the candidate.`, user, maxTokens: 160, temperature: 0.7 });
    const question = str(r.text, 600).replace(/^["'\s]+|["'\s]+$/g, '') || '...';
    const turn = { n: ex.turns.length + 1, examiner: p.id, examinerIndex: i, question, followUp: !!followUp, answer: null, score: null, weak: null, note: '' };
    ex.turns.push(turn);
    if (!followUp) ex.asked++;
    turn.audio = await speakTurn(ex, turn);
    return turn;
  }

  async function start({ text, name, mode, role, lang, questions } = {}) {
    if (!o.ask) throw new AbsurdError('needs_install', 'no model is ready yet', { what: 'model' });
    const material = str(text, 400000).trim();
    if (material.length < 40) throw new AbsurdError('bad_request', 'add your work (or the job description) first');
    const c = o.check?.(material.slice(0, 20000));
    if (c?.blocked) return { refused: true, rule: c.rule, key: c.key };
    const m = mode === 'interview' ? 'interview' : 'thesis';
    const ex = o.store.create({ name: str(name, 200) || (m === 'thesis' ? 'Thesis' : 'Interview'), mode: m, role: str(role, 120), lang: langOf(lang), total: clamp(questions, 3, 12, 6), asked: 0, turns: [], state: 'reading', brief: '', grade: null });
    busy.add(ex.id);
    try {
      // The key points of the work, short enough for a small model's context; the start of the text keeps the facts.
      const r = await o.ask({
        system: `Read this ${m === 'thesis' ? 'academic work' : 'job material'} and list its key points, claims, methods and numbers in at most 150 words, in ${langName(ex.lang)}. Plain list.`,
        user: material.slice(0, 6000), maxTokens: 320, temperature: 0.2
      });
      ex.brief = `${str(r.text, 1500)}\n\nStart of the text:\n${material.slice(0, 1500)}`;
      ex.state = 'asking';
      const turn = await nextQuestion(ex);
      o.store.save(ex);
      live('exam.turn', { id: ex.id, turn });
      return { id: ex.id, exam: ex, turn };
    } catch (err) {
      ex.state = 'failed'; ex.error = String(err.message || err).slice(0, 300); o.store.save(ex);
      throw err;
    } finally { busy.delete(ex.id); }
  }

  async function answer({ id, text, wav } = {}) {
    const ex = o.store.must(id, 'session');
    if (ex.state !== 'asking') throw new AbsurdError('conflict', 'this session is over');
    if (busy.has(id)) throw new AbsurdError('busy', 'still thinking');
    busy.add(id);
    try {
      let said = str(text, 6000).trim();
      if (!said && wav) {
        if (!o.voice?.transcribe) throw new AbsurdError('needs_install', 'speech to text is not installed', { what: 'stt' });
        const r = await o.voice.transcribe(Buffer.from(wav, 'base64'), ex.lang);
        said = str(r?.text, 6000).trim();
      }
      const turn = ex.turns[ex.turns.length - 1];
      turn.answer = said || '';
      // The judgment of the answer: the model's score, and a weak answer is always weak however kind the model is.
      let ev = null;
      if (said) {
        try {
          const r = await o.ask({
            system: `You are ${persona(ex, turn.examinerIndex).style}. Judge the candidate's answer to your question: score 0 (nothing) to 5 (excellent), weak true when it does not really answer, and a short note in ${langName(ex.lang)} on what was missing. Answer only JSON: {"score":n,"weak":bool,"note":"..."}`,
            user: `Material:\n${ex.brief.slice(0, 1200)}\n\nQuestion: ${turn.question}\nAnswer: ${said}`, schema: EVAL_SCHEMA, maxTokens: 160, temperature: 0.2
          });
          ev = r.json;
        } catch { ev = null; }
      }
      const thin = thinAnswer(said);
      turn.score = clamp(ev?.score, 0, 5, thin ? 1 : 3);
      if (thin) turn.score = Math.min(turn.score, 1);
      turn.weak = thin || ev?.weak === true || turn.score <= 1;
      turn.note = str(ev?.note, 400).trim() || (thin ? 'The answer was too short or did not answer the question.' : '');
      o.store.save(ex);
      live('exam.judged', { id, n: turn.n, score: turn.score, weak: turn.weak });
      // Follow up once on a weak answer; otherwise the next examiner, until the questions are done.
      let next = null;
      if (turn.weak && !turn.followUp) next = await nextQuestion(ex, { followUp: turn });
      else if (ex.asked < ex.total) next = await nextQuestion(ex);
      else { ex.state = 'grading'; o.store.save(ex); }
      o.store.save(ex);
      if (next) live('exam.turn', { id, turn: next });
      return { id, judged: { n: turn.n, score: turn.score, weak: turn.weak, note: turn.note, heard: said }, turn: next, done: !next };
    } finally { busy.delete(id); }
  }

  /** Each examiner fills the rubric; the grade is 0 to 10; weak points are the weak answers plus the comments. */
  async function finish({ id } = {}) {
    const ex = o.store.must(id, 'session');
    if (ex.grade) return { id, grade: ex.grade };
    const answered = ex.turns.filter((t) => t.answer !== null);
    if (!answered.length) throw new AbsurdError('bad_request', 'answer at least one question first');
    busy.add(id);
    try {
      const keys = RUBRICS[ex.mode];
      const avg = answered.reduce((s, t) => s + (t.score ?? 0), 0) / answered.length; // 0..5
      const examiners = [];
      for (let i = 0; i < 3; i++) {
        const p = persona(ex, i);
        const mine = answered.filter((t) => t.examinerIndex === i);
        const base = mine.length ? mine.reduce((s, t) => s + (t.score ?? 0), 0) / mine.length : avg;
        let scores = null, comment = '';
        try {
          const r = await o.ask({
            system: `You are ${p.style}. Grade the candidate from 0 to 10 on each of: ${keys.map((k) => `${k} (${RUBRIC_WORDS[k]})`).join(', ')}, and write one honest comment in ${langName(ex.lang)}. Answer only JSON: {"scores":{${keys.map((k) => `"${k}":n`).join(',')}},"comment":"..."}`,
            user: history(ex), schema: RUBRIC_SCHEMA(keys), maxTokens: 260, temperature: 0.2
          });
          scores = r.json?.scores; comment = str(r.json?.comment, 600).trim();
        } catch { scores = null; }
        // The model's rubric is kept near what the answers earned (it cannot pass a session of empty answers).
        const earned = base * 2;
        const rubric = Object.fromEntries(keys.map((k) => {
          const v = Number(scores?.[k]);
          const s = Number.isFinite(v) ? Math.min(10, Math.max(0, v)) : earned;
          return [k, Math.round(Math.min(s, earned + 2) * 10) / 10];
        }));
        examiners.push({ id: p.id, rubric, comment, total: Math.round((keys.reduce((s, k) => s + rubric[k], 0) / keys.length) * 10) / 10 });
      }
      const overall = Math.round((examiners.reduce((s, e) => s + e.total, 0) / examiners.length) * 10) / 10;
      const weakPoints = ex.turns.filter((t) => t.weak).map((t) => ({ n: t.n, examiner: t.examiner, question: t.question, note: t.note || '' }));
      ex.grade = { overall, examiners, rubric: keys, weakPoints, answered: answered.length };
      ex.state = 'done';
      ex.ended = Date.now();
      o.store.save(ex);
      live('exam.done', { id, grade: ex.grade });
      return { id, grade: ex.grade };
    } finally { busy.delete(id); }
  }

  return { start, answer, finish, busy: (id) => busy.has(id) };
}
