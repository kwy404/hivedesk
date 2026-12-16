// Quizzes, simulados and exam styles: question generation prompts per banca (ENEM, vestibular, Cebraspe,
// FGV, FCC, Vunesp, Cesgranrio, OAB, generic), validation of what the model returns, grading with each
// banca's rule (Cebraspe: a wrong item cancels a right one; OAB: 40 of 80 to pass) and a TRI style score
// from a three parameter logistic model (3PL) with an EAP ability estimate. The TRI score is an estimate on
// an ENEM like scale (mean 500, sd 100) from difficulties the model assigned, not the official INEP
// calibration. Isomorphic, no node: imports.

export const BANCAS = {
  enem: { options: 5, kind: 'multiple', tri: true, minutesPerQuestion: 3, style: 'ENEM: a contextualized stem with a short base text (excerpt, chart description, situation), then a clear command and 5 alternatives A to E. Interdisciplinary, competencias and habilidades of the INEP matrix, plausible distractors, no "all of the above".' },
  vestibular: { options: 5, kind: 'multiple', tri: false, minutesPerQuestion: 3, style: 'Brazilian vestibular (Fuvest, Unicamp, Unesp style): content heavy stems, 5 alternatives A to E, one correct.' },
  cebraspe: { options: 2, kind: 'judge', tri: false, minutesPerQuestion: 1.5, style: 'Cebraspe (Cespe): a base text followed by items the candidate judges CERTO or ERRADO. Items paraphrase the law or doctrine with subtle changes (one word, an exception, a "sempre" or "nunca") that make them wrong. One wrong judgment cancels one right one.' },
  fgv: { options: 5, kind: 'multiple', tri: false, minutesPerQuestion: 3, style: 'FGV: long case based stems (a hypothetical situation with names), interpretation and jurisprudence, 5 alternatives A to E with close distractors.' },
  fcc: { options: 5, kind: 'multiple', tri: false, minutesPerQuestion: 2, style: 'FCC: direct, literal questions close to the letter of the law (lei seca) and the syllabus, short stems, 5 alternatives A to E.' },
  vunesp: { options: 5, kind: 'multiple', tri: false, minutesPerQuestion: 2.5, style: 'Vunesp: medium length stems, text interpretation and literal law, 5 alternatives A to E.' },
  cesgranrio: { options: 5, kind: 'multiple', tri: false, minutesPerQuestion: 2.5, style: 'Cesgranrio: objective technical questions with practical scenarios, 5 alternatives A to E.' },
  oab: { options: 4, kind: 'multiple', tri: false, minutesPerQuestion: 3.75, passRatio: 0.5, style: 'OAB Exame de Ordem, 1a fase (FGV): a short case with named people, the question asks for the legally correct alternative, 4 alternatives A to D, current legislation and STF/STJ jurisprudence.' },
  generic: { options: 4, kind: 'multiple', tri: false, minutesPerQuestion: 2, style: 'School quiz: clear questions with 4 alternatives A to D, one correct.' }
};
export const BANCA_IDS = Object.keys(BANCAS);

/** ENEM areas and the subjects in them (for simulados by area). */
export const ENEM_AREAS = {
  linguagens: ['Língua Portuguesa', 'Literatura', 'Inglês', 'Espanhol', 'Artes', 'Educação Física', 'Tecnologias da Informação'],
  humanas: ['História', 'Geografia', 'Filosofia', 'Sociologia'],
  natureza: ['Biologia', 'Química', 'Física'],
  matematica: ['Matemática']
};

const LETTERS = 'ABCDEFGH';

/* ---------- generation ---------- */

/** The JSON schema the model answers a quiz request with. */
export function quizSchema(banca = 'generic') {
  const b = BANCAS[banca] || BANCAS.generic;
  const item = {
    type: 'object',
    properties: {
      stem: { type: 'string' },
      ...(b.kind === 'judge' ? {} : { options: { type: 'array', items: { type: 'string' }, minItems: b.options, maxItems: b.options } }),
      answer: { type: 'string' },
      explanation: { type: 'string' },
      subject: { type: 'string' },
      difficulty: { type: 'integer', minimum: 1, maximum: 5 }
    },
    required: ['stem', 'answer', 'explanation', 'difficulty', ...(b.kind === 'judge' ? [] : ['options'])]
  };
  return { type: 'object', properties: { questions: { type: 'array', items: item } }, required: ['questions'] };
}

/**
 * Messages that ask the model for a quiz or a simulado.
 * @param {{ topic?: string, text?: string, n?: number, banca?: string, level?: string, lang?: string, subjects?: string[], mix?: number[] }} o
 *   mix: how many questions of difficulty 1..5 (defaults to a bell shape)
 */
export function quizMessages(o = {}) {
  const banca = BANCAS[o.banca] ? o.banca : 'generic';
  const b = BANCAS[banca];
  const n = Math.min(90, Math.max(1, o.n || 10));
  const mix = o.mix || difficultyMix(n);
  const sys = [
    'You write exam questions for students. Answer ONLY with JSON that matches the schema.',
    `Style: ${b.style}`,
    b.kind === 'judge'
      ? 'Each item is one statement; "answer" is "C" (certo) or "E" (errado). Balance about half certo and half errado.'
      : `Each question has exactly ${b.options} options without letters in front; "answer" is the letter of the correct one (A to ${LETTERS[b.options - 1]}). Spread the correct letter evenly.`,
    'difficulty is 1 (very easy) to 5 (very hard). "explanation" says in one to three sentences why the answer is right and, when useful, why the best distractor is wrong.',
    'Facts must be correct. When a base text is given, every question must be answerable from it.',
    `Write in ${o.lang || 'the language of the topic'}.`
  ].join('\n');
  const user = [
    `Write ${n} ${b.kind === 'judge' ? 'items' : 'questions'}${o.topic ? ` about: ${o.topic}` : ''}.`,
    o.subjects?.length ? `Subjects: ${o.subjects.join(', ')} (set "subject" on each).` : '',
    o.level ? `Level: ${o.level}.` : '',
    `Difficulty counts (1 to 5): ${mix.join(', ')}.`,
    o.text ? `Base text:\n"""\n${String(o.text).slice(0, 12000)}\n"""` : ''
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: sys }, { role: 'user', content: user }];
}

/** A bell shaped split of n questions over difficulties 1..5 (ENEM like: most in the middle). */
export function difficultyMix(n) {
  const w = [0.1, 0.25, 0.3, 0.25, 0.1];
  const out = w.map((x) => Math.floor(x * n));
  let left = n - out.reduce((a, b) => a + b, 0);
  for (const i of [2, 1, 3, 0, 4]) { if (!left) break; out[i]++; left--; }
  return out;
}

let qseq = 0;

/**
 * Normalizes the model's quiz JSON (or a list of questions) into checked questions. Bad items are dropped.
 * @returns {{ questions: object[], dropped: number }}
 */
export function normalizeQuiz(json, o = {}) {
  const banca = BANCAS[o.banca] ? o.banca : 'generic';
  const b = BANCAS[banca];
  const list = quizList(json);
  const questions = [];
  let dropped = 0;
  for (const raw0 of list) {
    const raw = itemOf(raw0);
    const stem = String(raw?.stem ?? '').trim();
    let answer = String(raw?.answer ?? '').trim().toUpperCase();
    if (!stem) { dropped++; continue; }
    const q = { id: raw.id || `q${Date.now().toString(36)}${(qseq++).toString(36)}`, banca, stem, explanation: String(raw.explanation ?? '').trim(), subject: String(raw.subject || o.subject || '').trim(), difficulty: Math.min(5, Math.max(1, Math.round(+raw.difficulty || 3))) };
    if (b.kind === 'judge') {
      answer = /^(C|CERTO|TRUE|V|VERDADEIRO)/.test(answer) ? 'C' : /^(E|ERRADO|FALSE|F|FALSO)/.test(answer) ? 'E' : '';
      if (!answer) { dropped++; continue; }
      q.options = [];
    } else {
      const opts = (Array.isArray(raw.options) ? raw.options : []).map((x) => String(typeof x === 'object' ? x?.text ?? '' : x).replace(/^\s*\(?[A-Ha-h][).:-]\s+/, '').trim());
      if (opts.length < 2 || opts.some((x) => !x) || new Set(opts).size !== opts.length) { dropped++; continue; }
      answer = answer.replace(/^\(?([A-H])\)?.*$/, '$1');
      const idx = LETTERS.indexOf(answer);
      if (idx < 0 || idx >= opts.length) { dropped++; continue; }
      q.options = opts;
    }
    q.answer = answer;
    Object.assign(q, itemParams(q.difficulty, b.kind === 'judge' ? 2 : q.options.length));
    questions.push(q);
  }
  return { questions, dropped };
}

/** The question list in what a model returned: { questions }, a bare list, another list key or one question. */
function quizList(json) {
  if (Array.isArray(json)) return json;
  if (!json || typeof json !== 'object') return [];
  if (Array.isArray(json.questions)) return json.questions;
  const key = Object.keys(json).find((k) => Array.isArray(json[k]) && json[k].some((x) => x && typeof x === 'object'));
  if (key) return json[key];
  return pick(json, STEM_KEYS) != null ? [json] : [];
}

const STEM_KEYS = ['stem', 'question', 'pergunta', 'enunciado', 'statement', 'item', 'text', 'q'];
const OPTION_KEYS = ['options', 'alternatives', 'alternativas', 'choices', 'opcoes', 'answers'];
const ANSWER_KEYS = ['answer', 'correct', 'correct_answer', 'correctAnswer', 'resposta', 'correta', 'gabarito', 'key'];
const pick = (o, keys) => { for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return null; };

/**
 * One model item in the usual shape: other key names (pergunta, alternativas, resposta), options as an
 * object { A: ..., B: ... }, the answer as the option text or as a number.
 */
function itemOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = { ...raw, stem: pick(raw, STEM_KEYS) ?? '' };
  let opts = pick(raw, OPTION_KEYS.filter((k) => k !== 'answers' || Array.isArray(raw.answers) || (raw.answers && typeof raw.answers === 'object')));
  if (opts && !Array.isArray(opts) && typeof opts === 'object') opts = Object.keys(opts).sort().map((k) => opts[k]);
  if (opts != null) out.options = opts;
  let ans = pick(raw, ANSWER_KEYS.filter((k) => !(k === 'answers' && Array.isArray(raw.answers))));
  if (typeof ans === 'object' && ans) ans = ans.letter ?? ans.text ?? '';
  if (Array.isArray(out.options) && ans != null) {
    const a = String(ans).trim();
    const texts = out.options.map((x) => String(typeof x === 'object' ? x?.text ?? '' : x).replace(/^\s*\(?[A-Ha-h][).:-]\s+/, '').trim().toLowerCase());
    const at = texts.indexOf(a.replace(/^\s*\(?[A-Ha-h][).:-]\s+/, '').toLowerCase());
    if (/^\(?[A-Ha-h]\)?$/.test(a)) ans = a;
    else if (at >= 0) ans = LETTERS[at];
    else if (/^\d+$/.test(a) && +a >= 0 && +a <= out.options.length) ans = LETTERS[+a === 0 ? 0 : +a - 1];
    else {
      // an option object marked correct
      const marked = out.options.findIndex((x) => x && typeof x === 'object' && (x.correct === true || x.isCorrect === true));
      if (!a && marked >= 0) ans = LETTERS[marked];
    }
  } else if (Array.isArray(out.options)) {
    const marked = out.options.findIndex((x) => x && typeof x === 'object' && (x.correct === true || x.isCorrect === true));
    if (marked >= 0) ans = LETTERS[marked];
  }
  if (typeof ans === 'boolean') ans = ans ? 'C' : 'E';
  out.answer = ans ?? '';
  out.explanation = raw.explanation ?? raw.explicacao ?? raw.justificativa ?? raw.why ?? '';
  return out;
}

/**
 * Messages for the second try: a plain numbered list, easier for a small model than JSON.
 * @param {{ topic?: string, text?: string, n?: number, banca?: string, lang?: string }} o
 */
export function quizTextMessages(o = {}) {
  const banca = BANCAS[o.banca] ? o.banca : 'generic';
  const b = BANCAS[banca];
  const n = Math.min(90, Math.max(1, o.n || 10));
  const letters = LETTERS.slice(0, b.options).split('');
  const example = b.kind === 'judge'
    ? '1. <statement>\nAnswer: C\nWhy: <one sentence>\n\n2. <statement>\nAnswer: E\nWhy: <one sentence>'
    : `1. <question>\n${letters.map((l) => `${l}) <option>`).join('\n')}\nAnswer: ${letters[1]}\nWhy: <one sentence>`;
  const sys = [
    `You write ${b.kind === 'judge' ? 'true or false statements (C = certo, E = errado)' : `multiple choice questions with ${b.options} options`} for students.`,
    'Use exactly this plain format, no JSON, no other text:',
    example,
    'Facts must be correct.',
    `Write in ${o.lang || 'the language of the topic'}.`
  ].join('\n');
  const user = [
    `Write ${n} ${b.kind === 'judge' ? 'statements' : 'questions'}${o.topic ? ` about: ${o.topic}` : ''}.`,
    o.text ? `Base text:\n${String(o.text).slice(0, 6000)}` : ''
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: sys }, { role: 'user', content: user }];
}

const NUM_LINE = /^\s*(?:[#*_]+\s*)?(?:(?:quest(?:ao|ão|ion)|pergunta|item|q)\s*)?(\d{1,2})\s*[.):\-]\s*(?:[*_]+\s*)?(.*)$/i;
const OPT_LINE = /^\s*(?:[-*•]\s*)?(?:[*_]+)?\(?([A-Ha-h])\s*[).:\-]\s*(?:[*_]+)?\s*(.+?)\s*$/;
const ANS_LINE = /^\s*(?:[-*•]\s*)?(?:[*_]+)?(?:answer|correct answer|resposta(?: correta)?|gabarito|correta|respuesta|r[ée]ponse|antwort|risposta)\b[^:]*:\s*(?:[*_]+)?\s*(.+?)\s*$/i;
const WHY_LINE = /^\s*(?:[-*•]\s*)?(?:[*_]+)?(?:why|explanation|explica[çc][ãa]o|justificativa|porque|por que)\b[^:]*:\s*(?:[*_]+)?\s*(.+?)\s*$/i;

/**
 * Questions from a plain text answer: a numbered list with lettered options and an "Answer: B" line
 * (or the correct option marked with * or "(correct)"). Returns raw items for normalizeQuiz.
 * @returns {object[]}
 */
export function parseQuizText(text, o = {}) {
  const judge = (BANCAS[o.banca] || BANCAS.generic).kind === 'judge';
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const blocks = [];
  let cur = null;
  const start = (stem) => { cur = { stem: [stem], options: [], answer: '', explanation: '', marked: -1 }; blocks.push(cur); };
  for (const line0 of lines) {
    const line = line0.replace(/\*\*/g, '').trimEnd();
    if (!line.trim()) continue;
    const ans = ANS_LINE.exec(line);
    if (ans && cur) { cur.answer = ans[1]; continue; }
    const why = WHY_LINE.exec(line);
    if (why && cur) { cur.explanation = why[1]; continue; }
    const opt = OPT_LINE.exec(line);
    if (opt && cur && !judge) {
      let t = opt[2];
      if (/\(\s*(correct|correta|certa)\s*\)|[✓✔]|\s\*$/i.test(t)) { cur.marked = cur.options.length; t = t.replace(/\(\s*(correct|correta|certa)\s*\)|[✓✔]|\s\*$/gi, '').trim(); }
      cur.options.push(t);
      continue;
    }
    const num = NUM_LINE.exec(line);
    if (num && num[2].trim()) { start(num[2].trim()); continue; }
    if (!cur) { start(line.trim()); continue; }
    if (!cur.options.length && !cur.answer) cur.stem.push(line.trim());
  }
  return blocks.map((b) => {
    let answer = b.answer;
    if (!answer && b.marked >= 0) answer = LETTERS[b.marked];
    if (judge) {
      const a = String(answer).trim().toUpperCase();
      answer = /^(C\b|CERTO|TRUE|VERDADEIRO|V\b)/.test(a) ? 'C' : /^(E\b|ERRADO|FALSE|FALSO|F\b)/.test(a) ? 'E' : a;
    } else {
      const a = String(answer).trim();
      const m = /^\(?([A-Ha-h])\b\)?/.exec(a);
      if (m) answer = m[1].toUpperCase();
      else {
        const at = b.options.findIndex((x) => x.toLowerCase() === a.toLowerCase());
        if (at >= 0) answer = LETTERS[at];
      }
    }
    return { stem: b.stem.join(' ').trim(), options: b.options, answer, explanation: b.explanation };
  }).filter((q) => q.stem && (judge || q.options.length));
}

/* ---------- TRI (3PL) ---------- */

/** 3PL parameters from a 1..5 difficulty: b in -2..2, a fixed discrimination, c the guessing floor. */
export function itemParams(difficulty = 3, options = 5) {
  return { a: 1.2, b: (Math.min(5, Math.max(1, difficulty)) - 3), c: options > 1 ? Math.round(100 / options) / 100 : 0 };
}

/** The 3PL chance of a right answer at ability theta. */
export const p3pl = (theta, { a, b, c }) => c + (1 - c) / (1 + Math.exp(-1.7 * a * (theta - b)));

/**
 * The EAP ability estimate with a standard normal prior (grid -4..4).
 * @param {Array<{ a: number, b: number, c: number }>} items
 * @param {Array<boolean|null>} right  null for a blank (an ENEM blank counts as wrong; pass false)
 * @returns {{ theta: number, se: number }}
 */
export function estimateTheta(items, right) {
  let num = 0, den = 0, sq = 0;
  for (let t = -4; t <= 4.0001; t += 0.05) {
    let l = Math.exp(-t * t / 2);
    items.forEach((it, i) => {
      if (right[i] == null) return;
      const p = p3pl(t, it);
      l *= right[i] ? p : 1 - p;
    });
    num += t * l; den += l; sq += t * t * l;
  }
  const theta = den ? num / den : 0;
  const se = den ? Math.sqrt(Math.max(0, sq / den - theta * theta)) : 1;
  return { theta, se };
}

/** The TRI style score on an ENEM like scale (500 + 100 theta), rounded to one decimal. */
export const triScore = (theta) => Math.round((500 + 100 * theta) * 10) / 10;

/* ---------- grading ---------- */

/**
 * Grades answers with the banca's rule.
 * @param {object[]} questions  normalized questions
 * @param {Record<string, string>|string[]} answers  by question id or by index; '' or null for blank
 * @returns {{ total, right, wrong, blank, net, percent, bySubject: Record<string, { total, right }>, tri?: { theta, se, score }, passed?: boolean, items: Array<{ id, given, answer, ok }> }}
 */
export function gradeQuiz(questions, answers, o = {}) {
  const banca = BANCAS[o.banca || questions[0]?.banca] ? o.banca || questions[0].banca : 'generic';
  const b = BANCAS[banca];
  const items = [];
  const bySubject = {};
  let right = 0, wrong = 0, blank = 0;
  questions.forEach((q, i) => {
    const raw = Array.isArray(answers) ? answers[i] : answers?.[q.id];
    const given = raw == null ? '' : String(raw).trim().toUpperCase().slice(0, 1);
    const ok = given ? given === q.answer : null;
    if (ok === true) right++; else if (ok === false) wrong++; else blank++;
    const s = q.subject || '';
    bySubject[s] ||= { total: 0, right: 0 };
    bySubject[s].total++;
    if (ok) bySubject[s].right++;
    items.push({ id: q.id, given, answer: q.answer, ok });
  });
  const total = questions.length;
  const net = b.kind === 'judge' ? right - wrong : right;
  const out = { banca, total, right, wrong, blank, net, percent: total ? Math.round((Math.max(0, net) / total) * 1000) / 10 : 0, bySubject, items };
  if (b.tri) {
    const params = questions.map((q) => (q.a != null ? { a: q.a, b: q.b, c: q.c } : itemParams(q.difficulty, q.options?.length || 5)));
    const est = estimateTheta(params, items.map((x) => x.ok === true));
    out.tri = { theta: Math.round(est.theta * 1000) / 1000, se: Math.round(est.se * 1000) / 1000, score: triScore(est.theta) };
  }
  if (b.passRatio) out.passed = right >= Math.ceil(total * b.passRatio);
  return out;
}

/**
 * Picks a simulado from a question bank: n per area (or overall), with the bell shaped difficulty mix,
 * questions answered least recently first.
 * @param {object[]} bank
 * @param {{ n?: number, subjects?: string[], seen?: Record<string, number>, seed?: number }} o
 */
export function assembleSimulado(bank, o = {}) {
  const n = o.n || 45;
  const pool = (bank || []).filter((q) => !o.subjects?.length || o.subjects.includes(q.subject));
  const mix = difficultyMix(Math.min(n, pool.length));
  let seed = o.seed ?? 1;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const seen = o.seen || {};
  const out = [];
  for (let d = 1; d <= 5; d++) {
    const tier = pool.filter((q) => q.difficulty === d).map((q) => ({ q, k: (seen[q.id] || 0) + rnd() })).sort((x, y) => x.k - y.k);
    out.push(...tier.slice(0, mix[d - 1]).map((x) => x.q));
  }
  // Fill from any difficulty when a tier was short.
  for (const q of pool) { if (out.length >= Math.min(n, pool.length)) break; if (!out.includes(q)) out.push(q); }
  return out.sort((x, y) => x.difficulty - y.difficulty || (x.subject || '').localeCompare(y.subject || ''));
}

/** The time a banca gives for n questions, in minutes. */
export const examMinutes = (banca, n) => Math.round((BANCAS[banca] || BANCAS.generic).minutesPerQuestion * n);

/** A quiz as Markdown (questions, then the answer key), for export and for the chat. */
export function quizMarkdown(questions, o = {}) {
  const key = o.lang && /^pt/.test(o.lang) ? 'Gabarito' : 'Answer key';
  const lines = [];
  questions.forEach((q, i) => {
    lines.push(`**${i + 1}.** ${q.stem}`, '');
    if (q.options?.length) for (let k = 0; k < q.options.length; k++) lines.push(`${LETTERS[k]}) ${q.options[k]}  `);
    else lines.push('( ) C  ( ) E');
    lines.push('');
  });
  lines.push(`## ${key}`, '');
  questions.forEach((q, i) => lines.push(`${i + 1}. **${q.answer}**${q.explanation ? `: ${q.explanation}` : ''}`));
  return lines.join('\n') + '\n';
}
