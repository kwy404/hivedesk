// Research tools for students and graduate students, built on the text of the user's own documents:
// pages from the PDF text (src/extract/pdf.js writes "[page N]" markers), passages found by a BM25 search,
// answers that cite document and page (and a check that each citation exists), long summaries written
// chunk by chunk and then combined, the literature review matrix (one row per document, every cell with
// its page), the research question, hypotheses and objectives builder, sample size calculations, the
// abstract in Portuguese and English (NBR 6028), an academic tone review and the defesa slide deck.
// Isomorphic: no node: imports. Model calls go through `ask({ messages, schema?, maxTokens?, signal? })`.

import { normalCdf, normalInv } from './stats.js';

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/* ---------------------------------------------------------------- pages and passages */

/**
 * The pages of an extracted text. Text without markers is one page.
 * @param {string} text
 * @returns {Array<{ page: number, text: string }>}
 */
export function splitPages(text) {
  const s = String(text ?? '');
  const re = /\[page (\d+)\]\n?/g;
  const out = [];
  let m;
  let last = null;
  while ((m = re.exec(s))) {
    if (last) out.push({ page: last.page, text: s.slice(last.at, m.index).trim() });
    last = { page: +m[1], at: re.lastIndex };
  }
  if (last) out.push({ page: last.page, text: s.slice(last.at).trim() });
  // text taken from a PDF by other tools often marks each new page with a form feed
  else if (s.includes('\f')) s.split('\f').forEach((t, i) => out.push({ page: i + 1, text: t.trim() }));
  else if (s.trim()) out.push({ page: 1, text: s.trim() });
  return out.filter((p) => p.text);
}

/**
 * Splits documents into passages of about `size` characters that never cross a page, so each keeps its page.
 * @param {Array<{ id: string, name?: string, text?: string, pages?: Array<{ page: number, text: string }> }>} docs
 * @param {{ size?: number }} [o]
 * @returns {Array<{ doc: string, name: string, page: number, text: string }>}
 */
export function passages(docs, o = {}) {
  const size = Math.max(200, o.size || 900);
  const out = [];
  for (const d of docs || []) {
    const pages = d.pages || splitPages(d.text);
    for (const p of pages) {
      const paras = String(p.text).split(/\n\s*\n|(?<=[.!?])\s+(?=[A-ZÀ-Ý])/);
      let buf = '';
      for (const para of paras) {
        if (buf && buf.length + para.length > size) { out.push({ doc: d.id, name: d.name || d.id, page: p.page, text: clean(buf) }); buf = ''; }
        buf += (buf ? ' ' : '') + para;
        while (buf.length > size * 1.6) { out.push({ doc: d.id, name: d.name || d.id, page: p.page, text: clean(buf.slice(0, size)) }); buf = buf.slice(size); }
      }
      if (clean(buf)) out.push({ doc: d.id, name: d.name || d.id, page: p.page, text: clean(buf) });
    }
  }
  return out;
}

const STOP = new Set('a o as os um uma de da do das dos e em no na nos nas por para com que se ao aos the of and to in on for with is are be by an or as at this that it from what which how qual quais como sobre entre mais'.split(' '));
const terms = (s) => fold(s).match(/[a-z0-9]{2,}/g)?.filter((w) => !STOP.has(w)).map((w) => (w.length > 5 ? w.slice(0, w.length - 1) : w)) || [];

/**
 * The passages that best match a query (BM25).
 * @returns {Array<{ doc, name, page, text, score }>}
 */
export function search(list, query, k = 6) {
  const q = [...new Set(terms(query))];
  if (!q.length || !list?.length) return [];
  const docs = list.map((p) => terms(p.text));
  const avg = docs.reduce((a, d) => a + d.length, 0) / docs.length || 1;
  const df = new Map(q.map((t) => [t, docs.filter((d) => d.includes(t)).length]));
  const N = docs.length;
  const scored = list.map((p, i) => {
    const d = docs[i];
    let s = 0;
    for (const t of q) {
      const f = d.filter((w) => w === t).length;
      if (!f) continue;
      const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
      s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg));
    }
    return { ...p, score: s };
  }).filter((p) => p.score > 0);
  return scored.sort((a, b) => b.score - a.score).slice(0, k);
}

/* ---------------------------------------------------------------- answers that cite document and page */

/** Messages for an answer grounded in passages; every claim cites [n, p. X] where n is the document number. */
export function groundedMessages(question, hits, o = {}) {
  const names = [...new Map(hits.map((h) => [h.doc, h.name])).entries()];
  const num = new Map(names.map(([id], i) => [id, i + 1]));
  const ctx = hits.map((h) => `[${num.get(h.doc)}, p. ${h.page}] ${h.text}`).join('\n\n');
  const sys = [
    'Answer the question using ONLY the excerpts from the user\'s documents below.',
    'After every claim put the citation in square brackets with the document number and page exactly as given, like [1, p. 12]. Never cite a page that is not in the excerpts.',
    'If the excerpts do not answer the question, say so plainly and say what is missing. Do not use outside knowledge.',
    `Write in ${o.lang || 'the language of the question'}.`,
    `Documents: ${names.map(([, n], i) => `${i + 1} = ${n}`).join('; ')}.`
  ].join('\n');
  return [{ role: 'system', content: sys }, { role: 'user', content: `Excerpts:\n${ctx}\n\nQuestion: ${question}` }];
}

/**
 * Checks the citations of an answer against the passages it was given.
 * @returns {{ cited: Array<{ n: number, doc: string, name: string, page: number }>, invalid: string[] }}
 */
export function checkCitations(answer, hits) {
  const ids = [...new Map(hits.map((h) => [h.doc, h.name])).entries()];
  const seen = new Set(hits.map((h) => `${h.doc}#${h.page}`));
  const cited = [];
  const invalid = [];
  for (const m of String(answer).matchAll(/\[(\d+),\s*p+\.\s*(\d+)(?:\s*[-\u2013]\s*\d+)?\]/g)) {
    const doc = ids[+m[1] - 1];
    if (doc && seen.has(`${doc[0]}#${+m[2]}`)) {
      if (!cited.some((c) => c.doc === doc[0] && c.page === +m[2])) cited.push({ n: +m[1], doc: doc[0], name: doc[1], page: +m[2] });
    } else invalid.push(m[0]);
  }
  return { cited, invalid };
}

/**
 * Answers a question about the user's documents with citations of document and page.
 * @returns {Promise<{ text: string, cited: object[], invalid: string[], hits: object[] }>}
 */
export async function askDocuments(ask, docs, question, o = {}) {
  const hits = search(passages(docs), question, o.k || 8);
  if (!hits.length) return { text: '', cited: [], invalid: [], hits: [], empty: true };
  const r = await ask({ messages: groundedMessages(question, hits, o), maxTokens: o.maxTokens || 1200, signal: o.signal, onToken: o.onToken });
  return { text: r.text, ...checkCitations(r.text, hits), hits };
}

/* ---------------------------------------------------------------- long summaries */

/** Groups pages into parts of at most `size` characters (outline first, then each part). */
export function parts(pages, size = 9000) {
  const out = [];
  let cur = null;
  for (const p of pages) {
    if (!cur || cur.text.length + p.text.length > size) { cur = { from: p.page, to: p.page, text: '' }; out.push(cur); }
    cur.to = p.page;
    cur.text += `\n[page ${p.page}]\n${p.text.slice(0, size)}`;
  }
  return out;
}

const LENGTHS = { short: 'about 120 words', medium: 'about 300 words', long: 'about 700 words, with headings' };

/**
 * Summarizes a long text: each part first (keeping its pages), then one summary of the parts.
 * @param {(req: object) => Promise<{ text: string }>} ask
 * @param {string} text the extracted text, with or without page markers
 * @param {{ lang?: string, length?: 'short'|'medium'|'long', level?: string, focus?: string, signal?: AbortSignal, onPart?: (i: number, n: number) => void }} [o]
 * @returns {Promise<{ text: string, parts: Array<{ from: number, to: number, text: string }> }>}
 */
export async function summarize(ask, text, o = {}) {
  const ps = parts(splitPages(text), o.partSize || 9000);
  const lang = o.lang || 'the language of the text';
  const sys = (extra) => [
    'You summarize study material faithfully. Keep names, numbers, definitions and the author\'s argument. Do not add facts.',
    o.level ? `Reader: ${o.level}.` : '',
    o.focus ? `Focus on: ${o.focus}.` : '',
    extra, `Write in ${lang}.`
  ].filter(Boolean).join('\n');
  const done = [];
  for (let i = 0; i < ps.length; i++) {
    o.onPart?.(i, ps.length);
    if (ps.length === 1) break;
    const r = await ask({ messages: [{ role: 'system', content: sys('Summarize this part in bullet points. End each bullet with the page in parentheses, like (p. 4).') }, { role: 'user', content: ps[i].text }], maxTokens: 700, signal: o.signal });
    done.push({ from: ps[i].from, to: ps[i].to, text: String(r.text).trim() });
  }
  const body = ps.length === 1 ? ps[0]?.text || '' : done.map((d) => `Pages ${d.from} to ${d.to}:\n${d.text}`).join('\n\n');
  const r = await ask({
    messages: [{ role: 'system', content: sys(`Write the final summary, ${LENGTHS[o.length] || LENGTHS.medium}, in Markdown: a one line thesis of the text, the main ideas in order with their pages (p. X), key terms with short definitions, and a closing line on why it matters. Then 3 review questions.`) }, { role: 'user', content: body }],
    maxTokens: o.length === 'long' ? 1800 : 1000, signal: o.signal, onToken: o.onToken
  });
  return { text: String(r.text).trim(), parts: done };
}

/* ---------------------------------------------------------------- literature review matrix */

export const MATRIX_COLUMNS = ['reference', 'objective', 'method', 'sample', 'findings', 'limitations', 'gap'];

const cell = { type: 'object', properties: { text: { type: 'string' }, page: { type: 'integer' } }, required: ['text'] };
export const MATRIX_SCHEMA = {
  type: 'object',
  properties: { authors: { type: 'string' }, year: { type: 'string' }, title: { type: 'string' }, objective: cell, method: cell, sample: cell, findings: cell, limitations: cell, gap: cell },
  required: ['objective', 'method', 'findings']
};

/** Messages that fill one row of the matrix from the start, the method and the conclusion of a document. */
export function matrixMessages(doc, o = {}) {
  const pages = doc.pages || splitPages(doc.text);
  const pick = [...pages.slice(0, 3), ...search(passages([{ ...doc, pages }]), 'method methodology metodo metodologia sample amostra participants participantes procedimentos', 3).map((h) => ({ page: h.page, text: h.text })), ...pages.slice(-2)];
  const seen = new Set();
  const ctx = pick.filter((p) => !seen.has(`${p.page}:${p.text.slice(0, 40)}`) && seen.add(`${p.page}:${p.text.slice(0, 40)}`))
    .map((p) => `[page ${p.page}]\n${p.text.slice(0, 2500)}`).join('\n\n');
  return [
    { role: 'system', content: ['You fill a literature review matrix from one academic document. Answer ONLY with JSON matching the schema.', 'Each cell has a short "text" (one or two sentences) and the "page" where it is stated. If the document does not say it, write "not stated" and leave page out. Never invent.', '"gap" is what the study leaves open (from its limitations or future work).', o.question ? `The review is about: ${o.question}.` : '', `Write in ${o.lang || 'Brazilian Portuguese'}.`].filter(Boolean).join('\n') },
    { role: 'user', content: `Document: ${doc.name || doc.id}\n\n${ctx}` }
  ];
}

const parseJson = (r) => {
  if (r?.json) return r.json;
  try { return JSON.parse(String(r?.text || '').replace(/^[^{]*/, '').replace(/[^}]*$/, '')); } catch { return {}; }
};

/** Normalizes a matrix row; pages outside the document are dropped. */
export function matrixRow(json, doc) {
  const pages = new Set((doc.pages || splitPages(doc.text)).map((p) => p.page));
  const row = { doc: doc.id, name: doc.name || doc.id, reference: clean([json.authors, json.year && `(${json.year})`, json.title].filter(Boolean).join(' ')) || doc.name || doc.id };
  for (const k of MATRIX_COLUMNS.slice(1)) {
    const c = json[k] || {};
    const page = Number.isInteger(+c.page) && pages.has(+c.page) ? +c.page : null;
    row[k] = { text: clean(c.text) || '', page };
  }
  return row;
}

/** Builds the matrix, one model call per document. */
export async function buildMatrix(ask, docs, o = {}) {
  const rows = [];
  for (let i = 0; i < docs.length; i++) {
    o.onDoc?.(i, docs.length);
    const r = await ask({ messages: matrixMessages(docs[i], o), schema: MATRIX_SCHEMA, maxTokens: 900, signal: o.signal });
    rows.push(matrixRow(parseJson(r), docs[i]));
  }
  return rows;
}

const HEAD = {
  pt: { reference: 'Referência', objective: 'Objetivo', method: 'Método', sample: 'Amostra', findings: 'Resultados', limitations: 'Limitações', gap: 'Lacuna' },
  en: { reference: 'Reference', objective: 'Objective', method: 'Method', sample: 'Sample', findings: 'Findings', limitations: 'Limitations', gap: 'Gap' }
};
const cellText = (c) => (c?.text ? `${c.text}${c.page ? ` (p. ${c.page})` : ''}` : '');

/** The matrix as a Markdown table. */
export function matrixMarkdown(rows, lang = 'pt-BR') {
  const H = /^pt/.test(lang) ? HEAD.pt : HEAD.en;
  const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return [`| ${MATRIX_COLUMNS.map((k) => H[k]).join(' | ')} |`, `|${MATRIX_COLUMNS.map(() => '---').join('|')}|`,
    ...rows.map((r) => `| ${MATRIX_COLUMNS.map((k) => esc(k === 'reference' ? r.reference : cellText(r[k]))).join(' | ')} |`)].join('\n') + '\n';
}

/** The matrix as a spreadsheet spec (src/files/xlsx.js). */
export function matrixSheets(rows, lang = 'pt-BR') {
  const H = /^pt/.test(lang) ? HEAD.pt : HEAD.en;
  return { sheets: [{ name: /^pt/.test(lang) ? 'Matriz' : 'Matrix', rows: [MATRIX_COLUMNS.map((k) => H[k]), ...rows.map((r) => MATRIX_COLUMNS.map((k) => (k === 'reference' ? r.reference : cellText(r[k]))))] }] };
}

/* ---------------------------------------------------------------- research question, hypotheses, objectives */

export const RESEARCH_SCHEMA = {
  type: 'object',
  properties: {
    theme: { type: 'string' }, problem: { type: 'string' }, question: { type: 'string' },
    alternatives: { type: 'array', items: { type: 'string' } },
    hypotheses: { type: 'array', items: { type: 'object', properties: { h0: { type: 'string' }, h1: { type: 'string' } } } },
    general: { type: 'string' }, specific: { type: 'array', items: { type: 'string' } },
    variables: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, role: { type: 'string' }, measure: { type: 'string' } } } },
    justification: { type: 'string' }, approach: { type: 'string' }
  },
  required: ['question', 'general', 'specific']
};

/** Messages for the research question, hypotheses and objectives from a theme and the user's notes. */
export function researchMessages(o = {}) {
  return [
    { role: 'system', content: [
      'You help a student plan academic research. Answer ONLY with JSON matching the schema.',
      'problem: the research problem in two or three sentences. question: one clear, answerable research question (FINER: feasible, interesting, novel, ethical, relevant); alternatives: two other ways to ask it.',
      'hypotheses: only for quantitative or mixed studies, each with a testable H0 and H1; empty for qualitative studies.',
      'general: the general objective starting with one infinitive verb (Analisar, Avaliar, Compreender...). specific: three to five specific objectives, each starting with an infinitive verb from Bloom\'s taxonomy (Identificar, Descrever, Comparar, Verificar, Mensurar...), together covering the general one.',
      'variables: for quantitative studies, each variable with its role (independent, dependent, control) and how it is measured. approach: qualitative, quantitative or mixed, with one sentence why.',
      'Do not invent data or references.', `Write in ${o.lang || 'Brazilian Portuguese'}.`
    ].join('\n') },
    { role: 'user', content: [`Theme: ${o.theme || ''}`, o.area ? `Area: ${o.area}` : '', o.level ? `Level: ${o.level}` : '', o.approach ? `Preferred approach: ${o.approach}` : '', o.notes ? `My notes:\n${String(o.notes).slice(0, 6000)}` : ''].filter(Boolean).join('\n') }
  ];
}

const BLOOM = /^(?:identificar|descrever|listar|definir|reconhecer|compreender|explicar|interpretar|classificar|comparar|discutir|aplicar|demonstrar|calcular|utilizar|analisar|examinar|investigar|verificar|diferenciar|relacionar|mensurar|medir|estimar|avaliar|julgar|validar|propor|elaborar|desenvolver|criar|construir|mapear|caracterizar|levantar|testar|implementar|selecionar|correlacionar|discriminar|apontar|identify|describe|list|define|recognize|understand|explain|interpret|classify|compare|discuss|apply|demonstrate|calculate|use|analy[sz]e|examine|investigate|verify|assess|evaluate|measure|estimate|propose|develop|design|create|build|map|characteri[sz]e|test|implement|select|correlate|determine|explore)\b/;

/** Checks the objectives: each starts with an infinitive (Bloom) verb, no "conhecer"/"saber" style vague verbs, 3 to 5 specific ones. */
export function checkObjectives(general, specific = []) {
  const issues = [];
  const verb = (s) => fold(clean(s)).split(' ')[0];
  if (!BLOOM.test(verb(general)) && !/(ar|er|ir)$/.test(verb(general))) issues.push({ code: 'general_verb', text: general });
  specific.forEach((s, i) => {
    const v = verb(s);
    if (/^(?:conhecer|saber|entender|aprender|know|learn)$/.test(v)) issues.push({ code: 'vague_verb', index: i, text: s });
    else if (!BLOOM.test(v) && !/(ar|er|ir)$/.test(v)) issues.push({ code: 'not_infinitive', index: i, text: s });
  });
  if (specific.length < 3) issues.push({ code: 'too_few' });
  if (specific.length > 6) issues.push({ code: 'too_many' });
  return issues;
}

/** Builds the research plan with the model and checks it. */
export async function buildResearch(ask, o = {}) {
  const r = await ask({ messages: researchMessages(o), schema: RESEARCH_SCHEMA, maxTokens: 1400, signal: o.signal });
  const j = parseJson(r);
  const plan = {
    theme: clean(j.theme || o.theme), problem: clean(j.problem), question: clean(j.question), alternatives: (j.alternatives || []).map(clean),
    hypotheses: (j.hypotheses || []).filter((x) => x?.h1).map((x) => ({ h0: clean(x.h0), h1: clean(x.h1) })),
    general: clean(j.general), specific: (j.specific || []).map(clean).filter(Boolean),
    variables: (j.variables || []).filter((v) => v?.name).map((v) => ({ name: clean(v.name), role: clean(v.role), measure: clean(v.measure) })),
    justification: clean(j.justification), approach: clean(j.approach)
  };
  return { ...plan, issues: checkObjectives(plan.general, plan.specific) };
}

/* ---------------------------------------------------------------- methodology: sample size and power */

const zOf = (conf) => normalInv(1 - (1 - conf) / 2);
const fpc = (n0, N) => (N && N > 0 ? n0 / (1 + (n0 - 1) / N) : n0);

/**
 * Sample size calculations (normal approximation, rounded up).
 * kinds:
 *   proportion   { p = 0.5, margin = 0.05, confidence = 0.95, population? }   survey (Cochran with finite correction)
 *   mean         { sd, margin, confidence = 0.95, population? }
 *   twoMeans     { d (Cohen's d) | diff+sd, alpha = 0.05, power = 0.8, ratio = 1 }   per group
 *   twoProportions { p1, p2, alpha = 0.05, power = 0.8 }   per group
 *   correlation  { r, alpha = 0.05, power = 0.8 }
 *   anova        { f (Cohen's f), groups, alpha = 0.05, power = 0.8 }   per group (approximation by the noncentral chi-square)
 *   loss         any kind plus { dropout } to inflate for expected losses
 * @returns {{ n: number, perGroup?: number, total: number, formula: string, inputs: object }}
 */
export function sampleSize(kind, o = {}) {
  const alpha = o.alpha ?? 0.05;
  const power = o.power ?? 0.8;
  const za = normalInv(1 - alpha / 2);
  const zb = normalInv(power);
  const inflate = (n) => Math.ceil(n / (1 - Math.min(0.9, Math.max(0, o.dropout || 0))));
  let n;
  let groups = 1;
  let formula;
  if (kind === 'proportion') {
    const p = o.p ?? 0.5; const e = o.margin ?? 0.05; const z = zOf(o.confidence ?? 0.95);
    n = fpc((z * z * p * (1 - p)) / (e * e), o.population);
    formula = 'n0 = z^2 p (1 - p) / e^2; n = n0 / (1 + (n0 - 1) / N)';
  } else if (kind === 'mean') {
    if (!(o.sd > 0) || !(o.margin > 0)) throw Object.assign(new Error('sd and margin are needed'), { code: 'bad_input' });
    const z = zOf(o.confidence ?? 0.95);
    n = fpc((z * o.sd / o.margin) ** 2, o.population);
    formula = 'n0 = (z sd / e)^2; n = n0 / (1 + (n0 - 1) / N)';
  } else if (kind === 'twoMeans') {
    const d = o.d ?? (o.diff && o.sd ? o.diff / o.sd : NaN);
    if (!(d > 0)) throw Object.assign(new Error('an effect size is needed'), { code: 'bad_input' });
    const k = o.ratio || 1;
    // Normal approximation plus the usual small sample correction z_a^2 / 4 for the t test.
    n = ((1 + 1 / k) * (za + zb) ** 2) / (d * d) + (za * za) / 4;
    groups = 2;
    formula = 'n per group = (1 + 1/k)(z_a/2 + z_b)^2 / d^2 + z_a/2^2 / 4';
  } else if (kind === 'twoProportions') {
    const { p1, p2 } = o;
    if (!(p1 > 0 && p1 < 1 && p2 > 0 && p2 < 1) || p1 === p2) throw Object.assign(new Error('two different proportions are needed'), { code: 'bad_input' });
    const pb = (p1 + p2) / 2;
    n = (za * Math.sqrt(2 * pb * (1 - pb)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p1 - p2) ** 2;
    groups = 2;
    formula = 'n per group = (z_a/2 sqrt(2 p(1-p)) + z_b sqrt(p1(1-p1) + p2(1-p2)))^2 / (p1 - p2)^2';
  } else if (kind === 'correlation') {
    const r = Math.abs(o.r);
    if (!(r > 0 && r < 1)) throw Object.assign(new Error('a correlation between 0 and 1 is needed'), { code: 'bad_input' });
    n = ((za + zb) / (0.5 * Math.log((1 + r) / (1 - r)))) ** 2 + 3;
    formula = 'n = ((z_a/2 + z_b) / atanh(r))^2 + 3';
  } else if (kind === 'anova') {
    const f = o.f; const k = Math.max(2, o.groups || 3);
    if (!(f > 0)) throw Object.assign(new Error('an effect size f is needed'), { code: 'bad_input' });
    // Noncentrality needed for the chi-square approximation of the F test: lambda = f^2 N.
    const lambda = noncentralLambda(k - 1, alpha, power);
    n = lambda / (f * f) / k;
    groups = k;
    formula = 'N = lambda / f^2 (lambda from the noncentral chi-square with k - 1 df); n per group = N / k';
  } else throw Object.assign(new Error(`unknown kind ${kind}`), { code: 'bad_input' });
  const per = inflate(Math.ceil(n - 1e-9));
  return { n: per, ...(groups > 1 ? { perGroup: per } : {}), total: per * groups, formula, inputs: { kind, ...o } };
}

/** Power of a two sided two sample t test (normal approximation) for n per group and effect d. */
export function powerTwoMeans(n, d, alpha = 0.05) {
  const za = normalInv(1 - alpha / 2);
  const ncp = d * Math.sqrt(n / 2);
  return normalCdf(ncp - za) + normalCdf(-ncp - za);
}

/** The noncentrality lambda at which a chi-square test with df degrees reaches the power (Patnaik approximation). */
function noncentralLambda(df, alpha, power) {
  // Central critical value by Wilson Hilferty.
  const z = normalInv(1 - alpha);
  const crit = df * (1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df))) ** 3;
  const pow = (lam) => {
    // Noncentral chi-square as a scaled central one: c chi2(h), c = (df + 2 lam) / (df + lam), h = (df + lam)^2 / (df + 2 lam).
    const c = (df + 2 * lam) / (df + lam);
    const h = (df + lam) ** 2 / (df + 2 * lam);
    const x = crit / c;
    const zz = ((x / h) ** (1 / 3) - (1 - 2 / (9 * h))) / Math.sqrt(2 / (9 * h));
    return 1 - normalCdf(zz);
  };
  let lo = 0; let hi = 200;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (pow(mid) < power) lo = mid; else hi = mid; }
  return hi;
}

/** Messages for the methodology helper: design, instruments, procedures, analysis and ethics. */
export function methodMessages(o = {}) {
  return [
    { role: 'system', content: [
      'You are a research methods advisor. Propose a methodology in Markdown with these headings: Tipo de pesquisa (nature, approach, objectives, procedures), Universo e amostra (with the sampling technique and, for quantitative work, the sample size given below), Instrumentos de coleta (questionnaire, interview script, scales such as Likert, documents), Procedimentos, Analise dos dados (statistical tests that match the variables, or content analysis by Bardin, thematic analysis), Aspectos eticos (CEP/Plataforma Brasil and TCLE when people take part), Limitacoes.',
      'Justify each choice in one sentence. Never invent references; mark [source] where a citation is needed.',
      `Write in ${o.lang || 'Brazilian Portuguese'}.`
    ].join('\n') },
    { role: 'user', content: [o.question ? `Research question: ${o.question}` : '', o.objectives ? `Objectives: ${[].concat(o.objectives).join('; ')}` : '', o.approach ? `Approach: ${o.approach}` : '', o.sample ? `Computed sample size: ${o.sample.total} (${o.sample.formula})` : '', o.notes ? `Notes: ${String(o.notes).slice(0, 4000)}` : ''].filter(Boolean).join('\n') }
  ];
}

/* ---------------------------------------------------------------- abstract (resumo and abstract) */

/** Word limits of the resumo by NBR 6028:2021. */
export const ABSTRACT_WORDS = { tese: [150, 500], dissertacao: [150, 500], tcc: [150, 500], monografia: [150, 500], relatorio: [150, 500], artigo: [100, 250], trabalho: [100, 250], evento: [50, 100] };

export const ABSTRACT_SCHEMA = {
  type: 'object',
  properties: { resumo: { type: 'string' }, palavrasChave: { type: 'array', items: { type: 'string' } }, abstract: { type: 'string' }, keywords: { type: 'array', items: { type: 'string' } } },
  required: ['resumo', 'abstract']
};

/** Messages for the resumo (Portuguese) and the abstract (English) of a text. */
export function abstractMessages(text, o = {}) {
  const [lo, hi] = ABSTRACT_WORDS[o.kind] || ABSTRACT_WORDS.artigo;
  return [
    { role: 'system', content: [
      'Write the resumo in Portuguese and its faithful translation, the abstract, in academic English. Answer ONLY with JSON matching the schema.',
      `Follow ABNT NBR 6028: one single paragraph, ${lo} to ${hi} words, third person, active voice, covering objective, method, results and conclusions, no citations, no formulas or tables.`,
      'palavrasChave and keywords: 3 to 5 terms each, matching each other.',
      'Use only what the text says.'
    ].join('\n') },
    { role: 'user', content: String(text ?? '').slice(0, 24000) }
  ];
}

const words = (s) => (String(s).match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) || []).length;

/** Checks a resumo against NBR 6028 (length, one paragraph, keywords). */
export function checkAbstract(text, keywords = [], kind = 'artigo') {
  const [lo, hi] = ABSTRACT_WORDS[kind] || ABSTRACT_WORDS.artigo;
  const n = words(text);
  const issues = [];
  if (n < lo) issues.push({ code: 'short', words: n, min: lo });
  if (n > hi) issues.push({ code: 'long', words: n, max: hi });
  if (/\n\s*\n/.test(String(text).trim())) issues.push({ code: 'paragraphs' });
  if (keywords.length < 3 || keywords.length > 5) issues.push({ code: 'keywords', count: keywords.length });
  if (/\(\s*[A-ZÀ-Ý]{2,}[^)]*\d{4}\s*\)/.test(text)) issues.push({ code: 'citation' });
  return { words: n, issues };
}

/** Writes and checks the resumo and abstract. */
export async function writeAbstract(ask, text, o = {}) {
  const j = parseJson(await ask({ messages: abstractMessages(text, o), schema: ABSTRACT_SCHEMA, maxTokens: 1800, signal: o.signal }));
  const pt = { text: clean(j.resumo), keywords: (j.palavrasChave || []).map(clean).filter(Boolean) };
  const en = { text: clean(j.abstract), keywords: (j.keywords || []).map(clean).filter(Boolean) };
  return { resumo: { ...pt, check: checkAbstract(pt.text, pt.keywords, o.kind) }, abstract: { ...en, check: checkAbstract(en.text, en.keywords, o.kind) } };
}

/* ---------------------------------------------------------------- academic tone review */

const TONE = [
  { code: 'first_person', re: /\b(?:eu|meu|minha|acho que|i think|in my opinion|na minha opiniao)\b/ },
  { code: 'colloquial', re: /\b(?:tipo assim|a gente|pra |ta |ne\b|muito legal|super |coisa[s]? |gonna|wanna|kinda|stuff|a lot of)\b/ },
  { code: 'vague', re: /\b(?:varios autores|muitos estudos|diversos estudos|todo mundo|sempre|nunca|obviamente|claramente|everyone knows|many studies|obviously|clearly)\b/ },
  { code: 'intensifier', re: /\b(?:extremamente|absolutamente|totalmente|incrivelmente|extremely|absolutely|incredibly)\b/ },
  { code: 'exclamation', re: /!/ }
];

/**
 * Local checks of academic tone per sentence (the model review goes deeper).
 * @returns {Array<{ code: string, sentence: string }>}
 */
export function toneChecks(text) {
  const out = [];
  for (const s of String(text ?? '').split(/(?<=[.!?])\s+/)) {
    const f = fold(s);
    for (const r of TONE) if (r.re.test(f)) out.push({ code: r.code, sentence: clean(s) });
    if (words(s) > 55) out.push({ code: 'long_sentence', sentence: clean(s).slice(0, 160) });
  }
  return out;
}

/** Messages for an academic tone review that keeps the author's content and voice. */
export function toneMessages(text, o = {}) {
  const hints = toneChecks(text).slice(0, 20).map((x) => `${x.code}: ${x.sentence}`).join('\n');
  return [
    { role: 'system', content: ['Review the text for academic tone. Keep the content, the citations and the author\'s argument. Use impersonal or first person plural as the field expects, precise verbs, no colloquial words, no unsupported generalizations (mark [source] where a citation is needed), sentences of reasonable length.', 'Answer in Markdown: first the revised text, then a short list "What changed" with the main fixes.', `Write in ${o.lang || 'the language of the text'}.`].join('\n') },
    { role: 'user', content: `${hints ? `Automatic hints:\n${hints}\n\n` : ''}Text:\n"""\n${String(text ?? '').slice(0, 16000)}\n"""` }
  ];
}

/* ---------------------------------------------------------------- defesa slide deck */

/**
 * The defesa (defense) deck from a project: title, problem and question, objectives, method, results by
 * chapter, conclusions, contributions, limitations and future work, references, thanks. Speaker notes say
 * what to say and for how long. Returns the deck content of src/files/pptx.js (deckOf).
 * @param {{ title: string, author?: string, advisor?: string, institution?: string, program?: string, year?: string|number,
 *   research?: object, chapters?: Array<{ title: string, summary?: string, markdown?: string }>, references?: string[], minutes?: number, lang?: string }} p
 */
export function defesaDeck(p = {}) {
  const pt = /^pt/.test(p.lang || 'pt-BR');
  const r = p.research || {};
  const L = pt
    ? { intro: 'Problema e pergunta de pesquisa', obj: 'Objetivos', method: 'Metodologia', concl: 'Conclusões', future: 'Limitações e trabalhos futuros', refs: 'Referências principais', thanks: 'Obrigado(a)', general: 'Geral', q: 'Pergunta' }
    : { intro: 'Problem and research question', obj: 'Objectives', method: 'Methodology', concl: 'Conclusions', future: 'Limitations and future work', refs: 'Key references', thanks: 'Thank you', general: 'General', q: 'Question' };
  const firstSentences = (s, n = 3) => (clean(String(s || '').replace(/[#*_>`]/g, '')).match(/[^.!?]+[.!?]+/g) || []).slice(0, n).map(clean);
  const chapters = (p.chapters || []).filter((c) => c?.title);
  const pick = (re) => chapters.find((c) => re.test(fold(c.title)));
  const method = pick(/metod|method/);
  const concl = pick(/conclus|consideracoes finais|conclusion/);
  const results = chapters.filter((c) => /resultado|discuss|analise|results|findings|analysis/.test(fold(c.title)));
  const slides = [];
  const total = Math.max(10, p.minutes || 20);
  const say = (min, text) => `${text} (${min} min)`;
  slides.push({ title: L.intro, bullets: [r.problem, r.question && `${L.q}: ${r.question}`].filter(Boolean), notes: say(Math.round(total * 0.15), pt ? 'Contextualize o tema, mostre a lacuna e leia a pergunta.' : 'Set the context, show the gap and read the question.') });
  slides.push({ title: L.obj, bullets: [r.general && `${L.general}: ${r.general}`, ...(r.specific || [])].filter(Boolean), notes: say(Math.round(total * 0.1), pt ? 'Apresente o objetivo geral e os específicos.' : 'Present the general and specific objectives.') });
  slides.push({ title: L.method, bullets: method ? firstSentences(method.summary || method.markdown, 4) : [r.approach].filter(Boolean), notes: say(Math.round(total * 0.2), pt ? 'Explique o desenho, a amostra, os instrumentos e a análise.' : 'Explain the design, sample, instruments and analysis.') });
  for (const c of results.length ? results : chapters.filter((c) => c !== method && c !== concl).slice(1, 4)) {
    slides.push({ title: c.title, bullets: firstSentences(c.summary || c.markdown, 4), notes: say(Math.max(2, Math.round(total * 0.3 / Math.max(1, results.length || 3))), pt ? 'Mostre o principal achado com um gráfico ou tabela.' : 'Show the main finding with a chart or table.') });
  }
  slides.push({ title: L.concl, bullets: concl ? firstSentences(concl.summary || concl.markdown, 4) : [], notes: say(Math.round(total * 0.15), pt ? 'Responda à pergunta de pesquisa diretamente.' : 'Answer the research question directly.') });
  slides.push({ title: L.future, bullets: [], notes: say(Math.round(total * 0.05), pt ? 'Seja honesto sobre os limites; a banca valoriza.' : 'Be honest about the limits; the committee values it.') });
  if (p.references?.length) slides.push({ title: L.refs, bullets: p.references.slice(0, 8).map((x) => String(x).replace(/\*\*?/g, '')), notes: '' });
  slides.push({ title: L.thanks, bullets: [p.author, p.advisor && (pt ? `Orientador(a): ${p.advisor}` : `Advisor: ${p.advisor}`)].filter(Boolean), notes: pt ? 'Agradeça e abra para as perguntas da banca.' : 'Thank the committee and open for questions.' });
  return {
    title: p.title || '', author: p.author || '',
    subtitle: [p.program, p.institution, p.year].filter(Boolean).join(', '),
    slides: slides.map((s) => ({ ...s, bullets: s.bullets.filter(Boolean) }))
  };
}
