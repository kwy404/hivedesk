// A study project: a trabalho, TCC, dissertacao, tese or artigo with its chapters, its sources (the
// reference library of refs.js), the user's uploaded documents (text per page, for answers that cite
// document and page and for the literature matrix), the research plan and the deadlines. Long documents
// work outline first: each chapter has its own sections, notes and status, and is drafted one section at a
// time with the user's notes, the previous chapter's summary and the sources it may cite. The project turns
// into the paper model of paper.js for PDF, DOCX and LaTeX export. Isomorphic, plain JSON in and out.

import { paperOutline } from './paper.js';
import { createLibrary, formatList } from './refs.js';
import { levelPrompt } from './levels.js';

/** Words each chapter should have, by kind of work (a guide shown as progress, not a rule). */
export const TARGET_WORDS = { tese: 60000, dissertacao: 35000, tcc: 12000, monografia: 12000, artigo: 6000, relatorio: 4000, trabalho: 2500 };

/** Sections suggested inside the usual chapters (outline first). */
const SECTIONS = {
  'Introdução': ['Contextualização', 'Problema de pesquisa', 'Objetivos', 'Justificativa', 'Estrutura do trabalho'],
  'Referencial teórico': ['Conceitos centrais', 'Estado da arte', 'Síntese e lacunas'],
  'Metodologia': ['Tipo de pesquisa', 'Universo e amostra', 'Instrumentos de coleta', 'Procedimentos', 'Análise dos dados', 'Aspectos éticos'],
  'Método': ['Participantes', 'Instrumentos', 'Procedimentos', 'Análise dos dados'],
  'Resultados e discussão': ['Resultados', 'Discussão'],
  'Conclusão': ['Retomada dos objetivos', 'Contribuições', 'Limitações e trabalhos futuros'],
  'Considerações finais': ['Retomada dos objetivos', 'Contribuições', 'Limitações e trabalhos futuros']
};

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const wordCount = (s) => (String(s ?? '').match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) || []).length;
const newId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const STATUSES = ['todo', 'outline', 'draft', 'review', 'done'];

/**
 * A new project with the chapters of its kind (NBR 14724 textual part, NBR 6022 for articles).
 * @param {{ title?: string, kind?: string, style?: 'abnt'|'apa'|'mla', lang?: string, level?: string, authors?: string[], advisor?: string, institution?: string, program?: string, city?: string, year?: string|number, due?: string }} o
 */
export function newProject(o = {}, now = Date.now()) {
  const kind = TARGET_WORDS[o.kind] ? o.kind : 'trabalho';
  const outline = paperOutline(kind, o.lang || 'pt-BR');
  const target = TARGET_WORDS[kind];
  return {
    id: o.id || newId('p'), title: clean(o.title) || '', kind, style: o.style || 'abnt', lang: o.lang || 'pt-BR',
    level: o.level || (kind === 'tese' ? 'doutorado' : kind === 'dissertacao' ? 'mestrado' : kind === 'trabalho' ? '' : 'graduacao'),
    authors: o.authors || [], advisor: o.advisor || '', institution: o.institution || '', program: o.program || '', city: o.city || '',
    year: String(o.year || new Date(now).getUTCFullYear()), due: o.due || '',
    chapters: outline.map((c, i) => ({
      id: `c${i + 1}`, title: c.title, status: 'todo', notes: '', markdown: '', summary: '',
      sections: (SECTIONS[c.title] || []).slice(), target: Math.round(target * chapterShare(c.title, outline.length)), sources: []
    })),
    references: [], docs: [], research: null, abstract: null, abstractEn: null, created: now, updated: now
  };
}

function chapterShare(title, n) {
  if (/Introdu|Introduction/.test(title)) return 0.1;
  if (/Conclus|Considera|Conclusion/.test(title)) return 0.07;
  if (/Referencial|Literature/.test(title)) return 0.3;
  return (1 - 0.47) / Math.max(1, n - 3);
}

/** Adds a chapter after `after` (or at the end). */
export function addChapter(p, title, after) {
  const id = newId('c');
  const ch = { id, title: clean(title), status: 'todo', notes: '', markdown: '', summary: '', sections: [], target: 0, sources: [] };
  const i = p.chapters.findIndex((c) => c.id === after);
  p.chapters.splice(i < 0 ? p.chapters.length : i + 1, 0, ch);
  p.updated = Date.now();
  return ch;
}

/** Moves a chapter up (-1) or down (+1). */
export function moveChapter(p, id, dir) {
  const i = p.chapters.findIndex((c) => c.id === id);
  const j = i + Math.sign(dir);
  if (i < 0 || j < 0 || j >= p.chapters.length) return false;
  [p.chapters[i], p.chapters[j]] = [p.chapters[j], p.chapters[i]];
  return true;
}

/** Updates a chapter (title, notes, markdown, status, sections, summary, sources). */
export function updateChapter(p, id, patch = {}) {
  const c = p.chapters.find((x) => x.id === id);
  if (!c) return null;
  for (const k of ['title', 'notes', 'markdown', 'summary']) if (typeof patch[k] === 'string') c[k] = patch[k];
  if (STATUSES.includes(patch.status)) c.status = patch.status;
  if (Array.isArray(patch.sections)) c.sections = patch.sections.map(clean).filter(Boolean);
  if (Array.isArray(patch.sources)) c.sources = patch.sources.map(String);
  if (typeof patch.markdown === 'string' && c.status === 'todo' && wordCount(patch.markdown) > 30) c.status = 'draft';
  p.updated = Date.now();
  return c;
}

/**
 * The progress of the project: words per chapter against the target, statuses, sources and documents,
 * chapters missing citations, and days to the due date.
 */
export function projectProgress(p, now = Date.now()) {
  const chapters = p.chapters.map((c) => {
    const words = wordCount(c.markdown);
    return { id: c.id, title: c.title, status: c.status, words, target: c.target, pct: c.target ? Math.min(100, Math.round((words / c.target) * 100)) : null, citations: (String(c.markdown).match(/\[@[^\]]+\]/g) || []).length };
  });
  const words = chapters.reduce((a, c) => a + c.words, 0);
  const target = TARGET_WORDS[p.kind] || 0;
  const done = chapters.filter((c) => c.status === 'done').length;
  const due = /^\d{4}-\d{2}-\d{2}/.test(p.due || '') ? Math.ceil((Date.parse(`${p.due.slice(0, 10)}T23:59:59Z`) - now) / 86_400_000) : null;
  const needed = due && due > 0 ? Math.ceil(Math.max(0, target - words) / due) : null;
  return {
    words, target, pct: target ? Math.min(100, Math.round((words / target) * 100)) : 0, chapters, done, total: chapters.length,
    references: (p.references || []).length, docs: (p.docs || []).length, daysLeft: due, wordsPerDay: needed,
    uncited: chapters.filter((c) => c.words > 300 && !c.citations && !/Introdu|Conclus|Considera|Introduction|Conclusion/.test(c.title)).map((c) => c.id)
  };
}

/** The outline of the project as Markdown (chapters, sections, statuses). */
export function outlineMarkdown(p) {
  const n = (i) => (p.style === 'abnt' ? `${i + 1} ` : '');
  return p.chapters.map((c, i) => [`## ${n(i)}${c.title.toLocaleUpperCase('pt-BR')}`, ...c.sections.map((s, j) => `### ${p.style === 'abnt' ? `${i + 1}.${j + 1} ` : ''}${s}`)].join('\n')).join('\n\n') + '\n';
}

/** Messages that propose the sections of a chapter (outline first), from the research plan and notes. */
export function outlineMessages(p, chapterId) {
  const c = p.chapters.find((x) => x.id === chapterId);
  return [
    { role: 'system', content: ['You plan one chapter of an academic work. Answer ONLY with JSON: {"sections": ["..."]} with 3 to 7 section titles in order, short, without numbers.', `Kind: ${p.kind}. Style: ${p.style}. Write in ${p.lang === 'pt-BR' ? 'Brazilian Portuguese' : p.lang}.`].join('\n') },
    { role: 'user', content: [`Work: ${p.title}`, p.research?.question ? `Research question: ${p.research.question}` : '', `Chapter: ${c?.title}`, c?.notes ? `My notes:\n${String(c.notes).slice(0, 6000)}` : ''].filter(Boolean).join('\n') }
  ];
}

/**
 * Messages that draft ONE section of a chapter (chunked writing): the user's notes, the outline, a summary of
 * what came before, and the sources with their citation keys. The model must cite only those keys as [@key].
 * @param {object} p project
 * @param {string} chapterId
 * @param {{ section?: string, notes?: string, words?: number, before?: string, passages?: Array<{ name: string, page: number, text: string }> }} [o]
 */
export function draftMessages(p, chapterId, o = {}) {
  const c = p.chapters.find((x) => x.id === chapterId);
  if (!c) throw Object.assign(new Error('chapter not found'), { code: 'not_found' });
  const lib = createLibrary(p.references || []);
  const allowed = (c.sources?.length ? c.sources.map((k) => lib.get(k)).filter(Boolean) : lib.items).slice(0, 40);
  const prev = p.chapters.slice(0, p.chapters.indexOf(c)).filter((x) => x.summary).map((x) => `${x.title}: ${x.summary}`).join('\n');
  const sys = [
    `You are drafting a ${p.kind} in ${p.style.toUpperCase()} style, writing in ${p.lang === 'pt-BR' ? 'Brazilian Portuguese' : p.lang} with formal academic tone (impersonal, precise, no filler).`,
    levelPrompt({ level: p.level }),
    'Write ONLY the requested section in Markdown paragraphs (no heading). Build on the student\'s notes: they are the content; you give it form, order and argument.',
    allowed.length
      ? `Cite only these sources, with their keys, as [@key] or [@key, p. 12] when a page is known: ${allowed.map((r) => `${r.key} = ${clean(formatList([r], p.style)[0]).replace(/\*/g, '').replace(/\.$/, '').slice(0, 140)}`).join(' | ')}.`
      : 'There are no sources yet: where a claim needs a citation write [source] instead of inventing one.',
    'Never invent references, data, page numbers or quotes.',
    o.passages?.length ? 'Excerpts from the student\'s documents are given with their pages; use them faithfully.' : ''
  ].filter(Boolean).join('\n');
  const user = [
    `Work: ${p.title}`,
    p.research?.question ? `Research question: ${p.research.question}` : '',
    p.research?.general ? `General objective: ${p.research.general}` : '',
    prev ? `Summary of the previous chapters:\n${prev.slice(0, 3000)}` : '',
    `Chapter: ${c.title}${c.sections.length ? ` (sections: ${c.sections.join('; ')})` : ''}`,
    o.section ? `Write the section: ${o.section}` : 'Write the whole chapter.',
    o.before ? `The chapter so far ends with:\n${String(o.before).slice(-1500)}` : '',
    `Length: about ${o.words || 600} words.`,
    (o.notes || c.notes) ? `My notes:\n${String(o.notes || c.notes).slice(0, 8000)}` : '',
    o.passages?.length ? `Excerpts:\n${o.passages.map((h) => `(${h.name}, p. ${h.page}) ${h.text}`).join('\n').slice(0, 6000)}` : ''
  ].filter(Boolean).join('\n\n');
  return [{ role: 'system', content: sys }, { role: 'user', content: user }];
}

/**
 * Drafts a chapter section by section (or whole when it has no sections), appending to its Markdown.
 * @param {(req: object) => Promise<{ text: string }>} ask
 */
export async function draftChapter(ask, p, chapterId, o = {}) {
  const c = p.chapters.find((x) => x.id === chapterId);
  if (!c) throw Object.assign(new Error('chapter not found'), { code: 'not_found' });
  const sections = o.section ? [o.section] : c.sections.length ? c.sections : [null];
  const per = Math.max(200, Math.round((o.words || Math.min(c.target || 1500, 4000)) / sections.length));
  let md = o.replace ? '' : String(c.markdown || '').trim();
  for (let i = 0; i < sections.length; i++) {
    o.onSection?.(i, sections.length, sections[i]);
    const r = await ask({ messages: draftMessages(p, chapterId, { ...o, section: sections[i] || undefined, words: per, before: md }), maxTokens: Math.min(4000, Math.round(per * 2.2)), signal: o.signal });
    const text = String(r.text || '').trim().replace(/^#{1,6} .*\n+/, '');
    md += `${md ? '\n\n' : ''}${sections[i] ? `## ${sections[i]}\n\n` : ''}${text}`;
  }
  updateChapter(p, chapterId, { markdown: md, status: c.status === 'todo' || c.status === 'outline' ? 'draft' : c.status });
  return c;
}

/** Messages for a short summary of a chapter (kept so later chapters stay consistent in long works). */
export function chapterSummaryMessages(c, lang = 'pt-BR') {
  return [
    { role: 'system', content: `Summarize this chapter of an academic work in at most 80 words: its main claims and results. Write in ${lang === 'pt-BR' ? 'Brazilian Portuguese' : lang}.` },
    { role: 'user', content: String(c.markdown || '').slice(0, 20000) }
  ];
}

/** The paper model of paper.js from a project (for PDF, DOCX and LaTeX export). */
export function projectToPaper(p) {
  const shift = p.chapters.some((c) => /^## /m.test(c.markdown || ''));
  return {
    style: p.style, kind: p.kind, lang: p.lang, title: p.title, subtitle: p.subtitle || '', authors: p.authors, advisor: p.advisor,
    coadvisor: p.coadvisor, institution: p.institution, program: p.program, course: p.course, discipline: p.discipline, area: p.area,
    degree: p.degree, city: p.city, year: p.year, nature: p.nature, dedication: p.dedication, acknowledgments: p.acknowledgments, epigraph: p.epigraph,
    abstract: p.abstract || undefined, abstractEn: p.abstractEn || undefined,
    sections: p.chapters.filter((c) => clean(c.markdown) || c.title).map((c) => ({ title: c.title, level: 1, markdown: shift ? String(c.markdown || '').replace(/^(#{2,5}) /gm, '$1# ') : String(c.markdown || '') })),
    references: p.references || [], appendices: p.appendices || [], annexes: p.annexes || []
  };
}

/** A short view of a project for lists. */
export function projectSummary(p) {
  const pr = projectProgress(p);
  return { id: p.id, title: p.title, kind: p.kind, style: p.style, updated: p.updated, words: pr.words, pct: pr.pct, chapters: pr.total, done: pr.done, references: pr.references, docs: pr.docs, due: p.due };
}
