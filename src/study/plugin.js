// The study plug-in of the engine: thesis and paper projects, references, documents with answers that cite
// document and page, the literature matrix, the research plan, sample size, resumo and abstract, the defesa
// deck, flashcards with daily review, quizzes and simulados, ENEM redacao grading, study plans and progress
// per subject. Everything is stored under <home>/study (store.js); model calls go through the scheduler.
//
// Commands (local user only; data shapes in the JSDoc of each module):
//   study.info {}                                      levels, bancas, CEFR, styles, kinds, statuses
//   study.projects {}                                  -> { projects: projectSummary[] }
//   study.project.create { title, kind, style, ... }   -> { project }
//   study.project.get { id }                           -> { project, progress, checks }
//   study.project.update { id, patch?, chapter?: { id, patch }, add?: { title, after? }, move?: { id, dir }, remove?: chapterId }
//   study.project.remove { id }
//   study.project.outline { id, chapterId }            model proposes sections -> { sections }
//   study.project.draft { id, chapterId, section?, words?, notes?, replace? }   chunked drafting, live study.progress
//   study.project.export { id, formats: ['pdf'|'docx'|'latex'|'md'] }   -> { files: [{ name, mime, size, url }] }
//   study.refs.import { id, text }                     BibTeX, RIS or plain lines (model) -> { added, references }
//   study.refs.export { id, format: 'bibtex'|'ris'|'text', style? } -> { text, files }
//   study.refs.update { id, ref } / study.refs.remove { id, key }
//   study.refs.format { refs? | text?, style, lang? }   any CSL style -> { formatted, cites, narrative, style, attribution }
//   study.refs.styled { id, style?, lang? }             a project's references in a CSL style (style saved as citeStyle)
//   study.cite.styles {}                               the styles in the picker, the cached ones, the CSL credit
//   study.cite.search { query, limit? }                every CSL style (journal, university) -> { results, full }
//   study.cite.get { style }                           fetches and caches one style -> { style }
//   study.docs.add { id, name, text } / study.docs.remove { id, docId }
//   study.docs.ask { id, question }                    -> { text, cited, invalid, hits }
//   study.matrix { id }                                -> { rows, markdown, files }
//   study.research { id?, theme, area?, approach?, notes? } -> plan (saved in the project when id is given)
//   study.sample { kind, ...inputs }                   -> sampleSize result
//   study.abstract { id }                              -> { resumo, abstract } (saved)
//   study.tone { text }                                -> { text, checks }
//   study.defesa { id, minutes? }                      -> { deck, files }
//   study.summarize { text, length?, level?, focus? }  -> { text, parts }
//   study.paper { paper, formats }                     a paper model straight to files (the chat "paper" tool)
//   study.cards { subject? }                           -> { cards, stats, subjects }
//   study.cards.add { text? | cards?, subject? }       -> { added }
//   study.cards.make { topic | text, subject?, n? }    model writes cards -> { added }
//   study.cards.due { subject?, newPerDay? }           -> { queue: [{ card, intervals }], stats }
//   study.cards.review { id, grade }                   -> { card, intervals }
//   study.cards.remove { id }
//   study.quiz.make { topic? , text?, n?, banca?, level?, subjects?, subject? } -> { quizId, questions (no answers), minutes }
//   study.quiz.grade { quizId, answers }               -> grade (with answers and explanations), saved in progress
//   study.essay { text, theme?, motivating? }          -> ENEM grade and its Markdown
//   study.plan { subjects, start, exam?, hours?, ... } -> plan, markdown, files (xlsx)
//   study.edital { text }                              -> { subjects } from a concurso edital
//   study.progress {}                                  -> studyProgress + weakest
//   study.stats { csv, tests?, lang? }                 statistics of a pasted table (dataset.js), no model
//   study.grades {}  / study.grade.convert { value, from, to }   grading systems per country (grades.js)
//   study.templates {}                                 styles, university rules, journals and the person's own templates
//   study.template.save { template } / study.template.remove { id }   "minha universidade" (university.js)
//   study.journal { paper | id, journal, formats? }    an article formatted for a journal's submission rules
// study.paper, study.project.create and study.project.export take template: <pack or saved id>; study.essay and
// study.quiz.grade take gradeSystem: <grades.js id> and add { grade } in that scale.
// Route: GET /api/study/file?id=<id>[&download=1]       a file made by an export (kept in memory, the last 30)
// Live frames: study.progress { task, step, total, label }
import { checkContent, refusalKey } from '../policy/content.js';
import { createStudyStore } from './store.js';
import * as P from './project.js';
import * as R from './refs.js';
import * as Q from './quiz.js';
import * as S from './srs.js';
import { paperFiles, paperChecks, PAPER_STYLES, PAPER_KINDS } from './paper.js';
import { gradeEssay, gradeMarkdown } from './essay.js';
import { buildPlan, planMarkdown, planSheets } from './planner.js';
import { LEVELS, CEFR, levelPrompt, editalMessages, editalSubjects, EDITAL_SCHEMA } from './levels.js';
import { splitPages, passages, search, askDocuments, summarize, buildMatrix, matrixMarkdown, matrixSheets, buildResearch, sampleSize, writeAbstract, toneChecks, toneMessages, defesaDeck } from './research.js';
import { studyProgress, resultRecord, weakest } from './progress.js';
import { workbookXlsx } from '../files/xlsx.js';
import { createCite } from '../cite/index.js';
import { styledRefs, citeTexts, legacyStyle, CSL_ATTRIBUTION, STYLE_PICKS } from '../cite/study.js';
import { utf8 } from '../files/util.js';
import { tableStats } from './dataset.js';
import { GRADE_SYSTEMS, GRADE_IDS, fromPercent, convertGrade, systemForLang } from './grades.js';
import { PACKS, normalizeTemplate, applyTemplate, missingCover, journalChecks, packInfo, JOURNAL_PACKS } from './university.js';

const PASS = ['bad_request', 'not_found', 'conflict', 'forbidden', 'timeout', 'unavailable', 'offline', 'too_large', 'fetch_failed'];
const str = (v, max = 200000) => String(v ?? '').slice(0, max);
const bad = (msg) => Object.assign(new Error(msg), { code: 'bad_request' });
const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', md: 'text/markdown; charset=utf-8', bib: 'application/x-bibtex; charset=utf-8', ris: 'application/x-research-info-systems; charset=utf-8', txt: 'text/plain; charset=utf-8', zip: 'application/zip' };
const slug = (s) => String(s || 'estudo').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'estudo';

/** An ask(req) for the study modules from a scheduler (null when there is no model). */
export function studyAsk(scheduler) {
  if (!scheduler || typeof scheduler.turn !== 'function') return null;
  return async ({ messages, schema, maxTokens, temperature, signal }) => {
    if (scheduler.hasBrain === false) throw Object.assign(new Error('no model is ready yet'), { code: 'unavailable' });
    return scheduler.turn({ workerId: 'chat', messages, signal, options: { maxTokens, temperature, schema } });
  };
}

/** A small in-memory shelf of exported files, served by the download route. */
export function fileShelf(max = 30) {
  const files = new Map();
  let n = 0;
  return {
    put(name, mime, bytes) {
      const id = `sf${Date.now().toString(36)}${(n++).toString(36)}`;
      files.set(id, { name, mime, bytes });
      while (files.size > max) files.delete(files.keys().next().value);
      return { id, name, mime, size: bytes.length, url: `/api/study/file?id=${id}` };
    },
    get: (id) => files.get(id) || null
  };
}

/**
 * Registers the study commands.
 * @param {{ server: { command: Function, route: Function }, store: ReturnType<typeof createStudyStore>, ask?: Function|null, live?: (type: string, data: object) => void, now?: () => number, cite?: ReturnType<typeof createCite> }} o
 *   cite: the citation service (src/cite); without it a service without a cache (bundled styles, fetch on demand).
 */
export function registerStudy({ server, store, ask = null, live = () => {}, now = () => Date.now(), cite = createCite() }) {
  const shelf = fileShelf();
  const model = () => {
    if (!ask) throw Object.assign(new Error('no model is ready yet'), { code: 'unavailable' });
    return ask;
  };
  const refused = (text) => {
    const c = checkContent(text, { kind: 'text' });
    return c.blocked ? { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) } : null;
  };
  const cmd = (name, fn) => server.command(name, async (d) => {
    if (d && typeof d === 'object' && d.as) throw Object.assign(new Error('study data belongs to the person at this computer'), { code: 'forbidden' });
    try {
      return await fn(d || {});
    } catch (err) {
      const e = new Error(String(err.message || err));
      e.code = PASS.includes(err.code) ? err.code : 'internal';
      throw e;
    }
  });
  const progress = (task, step, total, label = '') => live('study.progress', { task, step, total, label });
  const shelve = (list) => list.map((f) => shelf.put(f.name, f.mime, f.bytes));
  const project = (id) => store.projects.get(String(id || ''));
  const save = (p) => store.projects.save(p);
  const view = (p) => ({ project: p, progress: P.projectProgress(p, now()), checks: paperChecks(P.projectToPaper(p)) });

  /* ---------- info ---------- */
  cmd('study.info', () => ({ levels: Object.keys(LEVELS), cefr: Object.keys(CEFR), bancas: Q.BANCA_IDS, enemAreas: Object.keys(Q.ENEM_AREAS), styles: PAPER_STYLES, kinds: PAPER_KINDS, statuses: P.STATUSES, hasModel: !!ask }));

  /* ---------- projects ---------- */
  cmd('study.projects', () => ({ projects: store.projects.list().map(P.projectSummary) }));
  cmd('study.project.create', (d) => {
    const style = legacyStyle(d.style) ? legacyStyle(d.style) : PAPER_STYLES.includes(d.style) ? d.style : 'abnt';
    const p = P.newProject({ ...d, style, title: str(d.title, 300), authors: Array.isArray(d.authors) ? d.authors.map((a) => str(a, 200)) : [] }, now());
    // any other CSL style (Vancouver, IEEE, a journal) formats the citations and references; the page layout is ABNT
    const csl = d.citeStyle || (d.style && !PAPER_STYLES.includes(d.style) && !legacyStyle(d.style) ? d.style : '');
    if (csl) p.citeStyle = cite.repo.styleName(str(csl, 200));
    if (d.template) {
      const tpl = templateOf(d.template);
      Object.assign(p, { template: tpl.id, style: tpl.base, ...(d.lang ? {} : { lang: tpl.lang }), ...(csl ? {} : { citeStyle: tpl.citeStyle }) });
      for (const [k, v] of Object.entries(tpl.defaults || {})) if (!p[k]) p[k] = v;
    }
    return view(save(p));
  });
  cmd('study.project.get', (d) => view(project(d.id)));
  cmd('study.project.update', (d) => {
    const p = project(d.id);
    if (d.patch && typeof d.patch === 'object') {
      for (const k of ['title', 'subtitle', 'style', 'lang', 'level', 'advisor', 'coadvisor', 'institution', 'program', 'course', 'discipline', 'area', 'degree', 'city', 'year', 'due', 'nature', 'dedication', 'acknowledgments', 'epigraph']) {
        if (typeof d.patch[k] === 'string' || typeof d.patch[k] === 'number') p[k] = str(d.patch[k], 4000);
      }
      if (Array.isArray(d.patch.authors)) p.authors = d.patch.authors.map((a) => str(a, 200)).filter(Boolean);
      if (typeof d.patch.citeStyle === 'string') p.citeStyle = cite.repo.styleName(str(d.patch.citeStyle, 200)) || undefined;
      if (!PAPER_STYLES.includes(p.style)) p.style = legacyStyle(p.style) || 'abnt';
    }
    if (d.add) P.addChapter(p, str(d.add.title, 300) || '...', d.add.after);
    if (d.move) P.moveChapter(p, d.move.id, d.move.dir);
    if (d.remove) p.chapters = p.chapters.filter((c) => c.id !== d.remove);
    if (d.chapter?.id) {
      if (!P.updateChapter(p, d.chapter.id, d.chapter.patch || {})) throw Object.assign(new Error('no chapter with that id'), { code: 'not_found' });
    }
    return view(save(p));
  });
  cmd('study.project.remove', (d) => ({ removed: store.projects.remove(String(d.id || '')) }));
  cmd('study.project.outline', async (d) => {
    const p = project(d.id);
    const r = await model()({ messages: P.outlineMessages(p, d.chapterId), schema: { type: 'object', properties: { sections: { type: 'array', items: { type: 'string' } } }, required: ['sections'] }, maxTokens: 400 });
    const j = r.json || safeJson(r.text);
    const sections = (j?.sections || []).map((s) => str(s, 200).trim()).filter(Boolean).slice(0, 8);
    if (sections.length) { P.updateChapter(p, d.chapterId, { sections, status: 'outline' }); save(p); }
    return { sections, ...view(p) };
  });
  cmd('study.project.draft', async (d) => {
    const p = project(d.id);
    const c = p.chapters.find((x) => x.id === d.chapterId);
    if (!c) throw Object.assign(new Error('no chapter with that id'), { code: 'not_found' });
    const stop = refused(`${p.title}\n${d.notes || c.notes}`);
    if (stop) return stop;
    const hitsFor = (q) => (p.docs?.length ? searchDocs(p, q) : []);
    await P.draftChapter(model(), p, c.id, {
      section: d.section ? str(d.section, 300) : undefined, words: Math.min(8000, Math.max(150, +d.words || 0)) || undefined,
      notes: d.notes ? str(d.notes, 20000) : undefined, replace: !!d.replace,
      passages: hitsFor(`${c.title} ${d.section || ''} ${c.notes || ''}`),
      onSection: (i, n, s) => progress('draft', i + 1, n, s || c.title)
    });
    try {
      const sum = await model()({ messages: P.chapterSummaryMessages(c, p.lang), maxTokens: 300 });
      if (sum?.text) c.summary = str(sum.text, 1200).trim();
    } catch { /* the summary only helps later chapters */ }
    return view(save(p));
  });
  cmd('study.project.export', async (d) => {
    const p = project(d.id);
    const formats = Array.isArray(d.formats) && d.formats.length ? d.formats : ['pdf', 'docx'];
    const paper = await citedPaper(p);
    const files = await paperFiles(paper, formats);
    if (formats.includes('md')) files.push({ name: `${slug(p.title)}.md`, mime: MIME.md, bytes: utf8(projectMarkdown(p, paper.referenceLines)) });
    return { files: shelve(files) };
  });

  /* ---------- references ---------- */
  cmd('study.refs.import', async (d) => {
    const p = project(d.id);
    const text = str(d.text, 2_000_000);
    let items = R.importReferences(text);
    if (!items.length && text.trim() && ask) {
      const r = await ask({ messages: [{ role: 'system', content: R.extractPrompt(text) }, { role: 'user', content: text.slice(0, 12000) }], maxTokens: 2500 });
      const j = r.json || safeJson(r.text);
      items = (Array.isArray(j) ? j : j?.references || []).map(R.normalize);
    }
    const lib = R.createLibrary(p.references || []);
    const before = lib.items.length;
    for (const it of items) lib.add(it);
    p.references = lib.items;
    save(p);
    return { added: lib.items.length - before, references: p.references, formatted: R.formatList(p.references, p.style) };
  });
  cmd('study.refs.export', async (d) => {
    const p = project(d.id);
    const fmt = d.format === 'ris' ? 'ris' : d.format === 'text' ? 'text' : 'bibtex';
    const text = fmt === 'ris' ? R.toRis(p.references || []) : fmt === 'text' ? (await formatIn(p.references || [], d.style || p.citeStyle || p.style, p.lang)).formatted.map(R.plainRef).join('\n\n') : R.toBibtex(p.references || []);
    const ext = fmt === 'ris' ? 'ris' : fmt === 'text' ? 'txt' : 'bib';
    return { text, files: shelve([{ name: `${slug(p.title)}.${ext}`, mime: MIME[ext], bytes: utf8(text) }]) };
  });
  cmd('study.refs.update', (d) => {
    const p = project(d.id);
    const lib = R.createLibrary(p.references || []);
    if (d.ref?.key && lib.get(d.ref.key)) lib.update(lib.get(d.ref.key).id, d.ref);
    else lib.add(d.ref || {});
    p.references = lib.items;
    save(p);
    return { references: p.references, formatted: R.formatList(p.references, p.style) };
  });
  cmd('study.refs.remove', (d) => {
    const p = project(d.id);
    p.references = (p.references || []).filter((r) => r.key !== d.key);
    save(p);
    return { references: p.references };
  });
  cmd('study.refs.format', async (d) => {
    const list = (Array.isArray(d.refs) ? d.refs : R.importReferences(str(d.text))).map(R.normalize);
    return { ...(await formatIn(list, str(d.style, 200) || 'abnt', d.lang)), records: list };
  });
  cmd('study.refs.styled', async (d) => {
    const p = project(d.id);
    if (typeof d.style === 'string') { p.citeStyle = d.style ? cite.repo.styleName(str(d.style, 200)) : undefined; save(p); }
    return formatIn(p.references || [], p.citeStyle || p.style, d.lang || p.lang);
  });

  /* ---------- citation styles (src/cite) ---------- */
  cmd('study.cite.styles', () => ({ picks: STYLE_PICKS, cached: cite.repo.cached().styles.map((s) => s.name), attribution: CSL_ATTRIBUTION }));
  cmd('study.cite.search', async (d) => {
    const r = await cite.search(str(d.query, 200), { limit: Math.min(60, Number(d.limit) || 30) });
    return { ...r, attribution: CSL_ATTRIBUTION };
  });
  cmd('study.cite.get', async (d) => {
    const st = await cite.repo.style(str(d.style, 300));
    return { style: { id: st.journal?.name || st.name, name: st.name, title: st.journal?.title || st.title, format: st.format, journal: st.journal, license: st.license }, attribution: CSL_ATTRIBUTION };
  });

  /**
   * References in any CSL style (the study formatter of refs.js only when the citation service fails for ABNT,
   * APA or MLA, for example a broken cache).
   */
  async function formatIn(list, style, lang) {
    try {
      const r = await styledRefs(cite, list, { style, lang: lang || undefined });
      const order = new Map(r.entries.map((e, i) => [e.key, i]));
      return {
        formatted: r.entries.map((e) => e.text),
        cites: list.map((x) => r.cites[x.key] || ''), narrative: list.map((x) => r.narrative[x.key] || ''),
        order: list.map((x) => order.get(x.key) ?? -1),
        style: { id: cite.repo.styleName(style), ...r.style }, lang: r.lang, attribution: CSL_ATTRIBUTION
      };
    } catch (err) {
      const old = legacyStyle(style) || (['abnt', 'apa', 'mla'].includes(style) ? style : null);
      if (!old) throw err;
      return { formatted: R.formatList(list, old), cites: list.map((r) => R.cite(r, { style: old })), narrative: list.map((r) => R.cite(r, { style: old, narrative: true })), style: { id: old, name: old }, attribution: CSL_ATTRIBUTION };
    }
  }

  /** The paper of a project, with its template's layout and its citations and references in its CSL style. */
  async function citedPaper(p) {
    let tpl = null;
    try { tpl = p.template ? templateOf(p.template) : null; } catch { tpl = null; }
    const paper = tpl ? applyTemplate(P.projectToPaper(p), tpl) : P.projectToPaper(p);
    return citeInto(paper, p.citeStyle || tpl?.citeStyle, p.lang);
  }

  /** Citations and references of a paper in a CSL style (the paper as it was when the style fails). */
  async function citeInto(paper, style, lang) {
    if (!style || !(paper.references || []).length) return paper;
    try {
      const r = await citeTexts(cite, paper.sections.map((x) => x.markdown), paper.references, { style, lang });
      // note styles (Chicago notes) mark notes as Markdown footnotes [^n]; the paper writers have no superscript,
      // so the mark is printed as (n) and the notes follow as a numbered section
      const mark = (t) => (r.notes.length ? String(t).replace(/\[\^(\d+)\]/g, '($1)') : t);
      paper = { ...paper, sections: paper.sections.map((x, i) => ({ ...x, markdown: mark(r.texts[i]) })), referenceLines: r.referenceLines };
      if (r.notes.length) paper.sections.push({ title: /^pt/.test(lang || 'pt') ? 'Notas' : 'Notes', level: 1, markdown: r.notes.map((n, i) => `${i + 1}. ${n}`).join('\n\n') });
    } catch { /* the paper's own style */ }
    return paper;
  }

  /* ---------- templates: styles, universities, journals, "minha universidade" ---------- */
  const mine = () => store.templates.all();
  function templateOf(id) {
    const key = String(id || '');
    const t = PACKS.find((x) => x.id === key) || mine().find((x) => x.id === key);
    if (!t) throw Object.assign(new Error(`no template called ${key}`), { code: 'not_found' });
    return t;
  }
  cmd('study.templates', () => ({
    styles: PACKS.filter((x) => x.kind === 'style').map(packInfo),
    universities: PACKS.filter((x) => x.kind === 'university').map(packInfo),
    journals: PACKS.filter((x) => x.kind === 'journal').map(packInfo),
    mine: mine().map(packInfo),
    grades: GRADE_SYSTEMS, attribution: CSL_ATTRIBUTION
  }));
  cmd('study.template.save', (d) => {
    const t = normalizeTemplate(d.template || d, { cslKnown: (n) => cite.repo.cached().styles.some((x) => x.name === cite.repo.styleName(n)) || STYLE_PICKS.some((x) => x.id === cite.repo.styleName(n)) });
    t.citeStyle = cite.repo.styleName(t.citeStyle);
    const all = mine();
    const i = t.id ? all.findIndex((x) => x.id === t.id) : -1;
    if (i < 0) t.id = `u-${(t.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'modelo')}-${Date.now().toString(36).slice(-5)}`;
    t.saved = now();
    if (i >= 0) all[i] = t; else all.push(t);
    store.templates.save(all);
    return { template: packInfo(t), mine: all.map(packInfo) };
  });
  cmd('study.template.remove', (d) => {
    const all = mine();
    const keep = all.filter((x) => x.id !== d.id);
    store.templates.save(keep);
    return { removed: all.length - keep.length, mine: keep.map(packInfo) };
  });
  cmd('study.journal', async (d) => {
    const want = str(d.journal, 200).trim();
    if (!want) throw bad('name the journal');
    const low = want.toLowerCase();
    let j = JOURNAL_PACKS.find((x) => x.id === low || x.name.toLowerCase() === low) || JOURNAL_PACKS.find((x) => x.name.toLowerCase().includes(low));
    if (!j) {
      // any journal of the CSL repository: its own citation style on the common submission manuscript
      let st;
      try { st = await cite.repo.style(want); } catch (err) { throw Object.assign(new Error(`no journal format for "${want}" here (${err.message})`), { code: err.code === 'offline' ? 'offline' : 'not_found' }); }
      j = { ...JOURNAL_PACKS[0], id: st.name, name: st.journal?.title || st.title || want, citeStyle: st.name, abstractMax: 0, keywords: [0, 0], sections: [], source: { title: 'Citation Style Language repository', url: `https://github.com/citation-style-language/styles/blob/master/${st.name}.csl` } };
    }
    const base = d.paper && typeof d.paper === 'object' ? d.paper : d.id ? P.projectToPaper(project(d.id)) : null;
    if (!base) throw bad('send the paper or a project id');
    const paper = await citeInto(applyTemplate({ ...base, citeStyle: undefined }, j), j.citeStyle, base.lang || j.lang);
    const formats = Array.isArray(d.formats) && d.formats.length ? d.formats : ['pdf', 'docx'];
    return { journal: packInfo(j), sections: j.sections, ...journalChecks(paper, j), files: shelve(await paperFiles(paper, formats)) };
  });

  /* ---------- statistics of a table and grading systems ---------- */
  cmd('study.stats', (d) => tableStats(str(d.csv || d.text, 2_000_000), { tests: Array.isArray(d.tests) ? d.tests : [], lang: d.lang }));
  cmd('study.grades', () => ({ systems: GRADE_SYSTEMS }));
  cmd('study.grade.convert', (d) => convertGrade(d.value, String(d.from || ''), String(d.to || '')));
  const gradeIn = (d, pct) => fromPercent(GRADE_IDS.includes(d.gradeSystem) ? d.gradeSystem : systemForLang(d.lang || 'pt-BR'), pct);

  /* ---------- documents ---------- */
  cmd('study.docs.add', (d) => {
    const p = project(d.id);
    const text = str(d.text, 5_000_000);
    if (!text.trim()) throw bad('the document has no text');
    const doc = { id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: str(d.name, 200) || 'documento', pages: splitPages(text), added: now() };
    p.docs = [...(p.docs || []), doc];
    save(p);
    return { doc: { id: doc.id, name: doc.name, pages: doc.pages.length }, docs: p.docs.map(docInfo) };
  });
  cmd('study.docs.remove', (d) => {
    const p = project(d.id);
    p.docs = (p.docs || []).filter((x) => x.id !== d.docId);
    save(p);
    return { docs: p.docs.map(docInfo) };
  });
  cmd('study.docs.ask', async (d) => {
    const p = project(d.id);
    const q = str(d.question, 4000);
    const stop = refused(q);
    if (stop) return stop;
    if (!p.docs?.length) throw bad('add a document to the project first');
    return askDocuments(model(), p.docs, q, { lang: p.lang });
  });
  cmd('study.matrix', async (d) => {
    const p = project(d.id);
    if (!p.docs?.length) throw bad('add a document to the project first');
    const rows = await buildMatrix(model(), p.docs, { lang: p.lang, question: p.research?.question, onDoc: (i, n) => progress('matrix', i + 1, n, p.docs[i]?.name || '') });
    p.matrix = rows;
    save(p);
    return { rows, markdown: matrixMarkdown(rows, p.lang), files: shelve([{ name: `${slug(p.title)}-matriz.xlsx`, mime: MIME.xlsx, bytes: workbookXlsx(matrixSheets(rows, p.lang)).bytes }]) };
  });

  /* ---------- research plan, methods, abstract, tone, defesa ---------- */
  cmd('study.research', async (d) => {
    const p = d.id ? project(d.id) : null;
    const theme = str(d.theme || p?.title, 2000);
    const stop = refused(`${theme}\n${d.notes || ''}`);
    if (stop) return stop;
    const plan = await buildResearch(model(), { theme, area: str(d.area, 300), approach: str(d.approach, 100), notes: str(d.notes, 8000), level: p?.level || d.level, lang: p?.lang || d.lang || 'pt-BR' });
    if (p) { p.research = plan; save(p); }
    return plan;
  });
  cmd('study.sample', (d) => sampleSize(String(d.kind || 'proportion'), d));
  cmd('study.abstract', async (d) => {
    const p = project(d.id);
    const text = p.chapters.map((c) => `${c.title}\n${c.summary || c.markdown}`).join('\n\n').slice(0, 30000);
    if (!text.replace(/\s/g, '')) throw bad('write or draft a chapter first');
    const r = await writeAbstract(model(), text, { kind: p.kind, lang: p.lang, title: p.title });
    p.abstract = { text: r.resumo.text, keywords: r.resumo.keywords };
    p.abstractEn = { text: r.abstract.text, keywords: r.abstract.keywords };
    save(p);
    return r;
  });
  cmd('study.tone', async (d) => {
    const text = str(d.text, 40000);
    const checks = toneChecks(text);
    if (!ask) return { text: '', checks };
    const r = await ask({ messages: toneMessages(text, { lang: d.lang }), maxTokens: 4000 });
    return { text: r.text, checks };
  });
  cmd('study.defesa', async (d) => {
    const p = project(d.id);
    const deck = defesaDeck({ ...p, author: (p.authors || []).join(', '), chapters: p.chapters, references: R.formatList(p.references || [], p.style).map(R.plainRef), minutes: +d.minutes || 20 });
    const files = [];
    try {
      const { deckPptx } = await import('../files/pptx.js');
      files.push({ name: `${slug(p.title)}-defesa.pptx`, mime: MIME.pptx, bytes: deckPptx(deck, { lang: p.lang }).bytes });
    } catch { /* without the slide writer the outline below still works */ }
    files.push({ name: `${slug(p.title)}-defesa.md`, mime: MIME.md, bytes: utf8(deckMarkdown(deck)) });
    return { deck, files: shelve(files) };
  });
  cmd('study.summarize', async (d) => {
    const text = str(d.text, 5_000_000);
    if (!text.trim()) throw bad('nothing to summarize');
    return summarize(model(), text, { lang: d.lang, length: d.length, level: d.level, focus: str(d.focus, 500), onPart: (i, n) => progress('summarize', i + 1, n) });
  });
  cmd('study.paper', async (d) => {
    if (!d.paper || typeof d.paper !== 'object') throw bad('paper is required');
    const tpl = d.template ? templateOf(d.template) : null;
    const paper = tpl ? await citeInto(applyTemplate(d.paper, tpl), d.paper.citeStyle || tpl.citeStyle, d.paper.lang || tpl.lang) : d.paper;
    const formats = Array.isArray(d.formats) && d.formats.length ? d.formats : ['pdf', 'docx'];
    return { files: shelve(await paperFiles(paper, formats)), checks: paperChecks(paper), ...(tpl ? { template: packInfo(tpl), missingCover: missingCover(paper, tpl) } : {}) };
  });

  /* ---------- flashcards ---------- */
  const cards = () => store.cards.all();
  const subjectsOf = (list) => [...new Set(list.map((c) => c.subject).filter(Boolean))].sort();
  cmd('study.cards', (d) => {
    const all = cards();
    const list = d.subject ? all.filter((c) => c.subject === d.subject) : all;
    return { cards: list, stats: S.deckStats(list, now()), subjects: subjectsOf(all) };
  });
  const addCards = (list) => {
    const all = cards();
    const seen = new Set(all.map((c) => `${c.subject}\u0001${c.front}`));
    const fresh = list.filter((c) => c.front && c.back && !seen.has(`${c.subject}\u0001${c.front}`));
    store.cards.save([...all, ...fresh]);
    return fresh.length;
  };
  cmd('study.cards.add', (d) => {
    const subject = str(d.subject, 120);
    const list = Array.isArray(d.cards) ? d.cards.map((c) => S.newCard({ ...c, subject: c.subject || subject, algo: d.algo }, now())) : S.parseCards(str(d.text, 2_000_000), { subject, algo: d.algo, now: now() });
    return { added: addCards(list) };
  });
  cmd('study.cards.make', async (d) => {
    const topic = str(d.topic || d.text, 30000);
    const stop = refused(topic);
    if (stop) return stop;
    const n = Math.min(60, Math.max(5, +d.n || 20));
    const r = await model()({ messages: [
      { role: 'system', content: [`Create ${n} flashcards for studying. Answer ONLY with a Markdown table with two columns: Front | Back. One fact per card, short and precise, in ${d.lang || 'the language of the request'}.`, levelPrompt({ level: d.level })].filter(Boolean).join('\n') },
      { role: 'user', content: topic }
    ], maxTokens: 3000 });
    const list = S.parseCards(r.text || '', { subject: str(d.subject, 120) || topic.slice(0, 60), now: now() });
    return { added: addCards(list), cards: list.length };
  });
  cmd('study.cards.due', (d) => {
    const all = cards();
    const t = now();
    const day = new Date(t).toISOString().slice(0, 10);
    const newToday = store.reviews.all().filter((l) => l.wasNew && new Date(l.at).toISOString().slice(0, 10) === day).length;
    const queue = S.dueQueue(all, { now: t, subject: d.subject || undefined, newPerDay: +d.newPerDay || 20, newToday });
    return { queue: queue.map((card) => ({ card, intervals: S.previewIntervals(card, t) })), stats: S.deckStats(all, t) };
  });
  cmd('study.cards.review', (d) => {
    const all = cards();
    const i = all.findIndex((c) => c.id === d.id);
    if (i < 0) throw Object.assign(new Error('no card with that id'), { code: 'not_found' });
    const wasNew = all[i].state === 'new';
    const { card, log } = S.review(all[i], d.grade, now());
    all[i] = card;
    store.cards.save(all);
    store.reviews.save([...store.reviews.all(), { ...log, wasNew }]);
    return { card, intervals: S.previewIntervals(card, now()) };
  });
  cmd('study.cards.remove', (d) => {
    const ids = new Set(Array.isArray(d.ids) ? d.ids : [d.id]);
    const all = cards();
    const keep = all.filter((c) => !ids.has(c.id) && (!d.subject || c.subject !== d.subject || d.id));
    store.cards.save(keep);
    return { removed: all.length - keep.length };
  });

  /* ---------- quizzes and simulados ---------- */
  cmd('study.quiz.make', async (d) => {
    const topic = str(d.topic, 4000);
    const text = str(d.text, 60000);
    const stop = refused(`${topic}\n${text}`);
    if (stop) return stop;
    const banca = Q.BANCA_IDS.includes(d.banca) ? d.banca : 'generic';
    const n = Math.min(90, Math.max(1, +d.n || 10));
    // A small model sometimes writes questions that do not hold together (no answer among the options): one more
    // try before saying so, as a person would press "try again".
    let questions = [];
    let dropped = 0;
    // The second try asks for a plain numbered list instead of JSON: easier for a very small model.
    for (let attempt = 0; attempt < 2 && !questions.length; attempt++) {
      const plain = attempt > 0;
      const r = await model()(plain
        ? { messages: Q.quizTextMessages({ topic, text, n, banca, lang: d.lang }), maxTokens: Math.min(16000, 400 + n * 350), temperature: 0.7 }
        : { messages: Q.quizMessages({ topic, text, n, banca, level: d.level, lang: d.lang, subjects: d.subjects }), schema: Q.quizSchema(banca), maxTokens: Math.min(16000, 500 + n * 450) });
      ({ questions, dropped } = Q.normalizeQuiz(r.json || safeJson(r.text), { banca }));
      if (!questions.length) ({ questions, dropped } = Q.normalizeQuiz(Q.parseQuizText(r.text, { banca }), { banca }));
    }
    if (!questions.length) throw Object.assign(new Error('the model did not return usable questions, try again'), { code: 'unavailable' });
    const quizId = `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    store.quizzes.save([...store.quizzes.all(), { id: quizId, at: now(), topic, banca, subject: str(d.subject, 120), questions }]);
    return { quizId, banca, dropped, minutes: Q.examMinutes(banca, questions.length), questions: questions.map(({ answer, explanation, ...q }) => q) };
  });
  cmd('study.quiz.grade', (d) => {
    const quiz = store.quizzes.all().find((q) => q.id === d.quizId);
    if (!quiz) throw Object.assign(new Error('that quiz is no longer kept'), { code: 'not_found' });
    const grade = Q.gradeQuiz(quiz.questions, d.answers || {}, { banca: quiz.banca });
    store.results.save([...store.results.all(), resultRecord(grade, { topic: quiz.topic, banca: quiz.banca, subject: quiz.subject, at: now() })]);
    return { ...grade, grade: gradeIn(d, grade.percent), questions: quiz.questions, markdown: Q.quizMarkdown(quiz.questions, { banca: quiz.banca }) };
  });

  /* ---------- redacao, plans, progress ---------- */
  cmd('study.essay', async (d) => {
    const text = str(d.text, 20000);
    if (!text.trim()) throw bad('paste the essay first');
    const g = await gradeEssay(model(), text, { theme: str(d.theme, 1000), motivating: str(d.motivating, 8000), lang: d.lang });
    return { ...g, grade: gradeIn(d, g.total / 10), markdown: gradeMarkdown(g, d.lang || 'pt-BR') };
  });
  cmd('study.plan', (d) => {
    const subjects = (Array.isArray(d.subjects) ? d.subjects : []).map((s) => (typeof s === 'string' ? { name: s } : s)).filter((s) => s?.name);
    if (!subjects.length) throw bad('add at least one subject');
    const start = /^\d{4}-\d{2}-\d{2}$/.test(d.start || '') ? d.start : new Date(now()).toISOString().slice(0, 10);
    const plan = buildPlan({ ...d, subjects, start });
    const lang = d.lang || 'pt-BR';
    const saved = { id: `pl${Date.now().toString(36)}`, at: now(), title: str(d.title, 200), plan };
    store.plans.save([...store.plans.all(), saved]);
    return { ...plan, id: saved.id, markdown: planMarkdown(plan, lang), files: shelve([{ name: 'plano-de-estudos.xlsx', mime: MIME.xlsx, bytes: workbookXlsx(planSheets(plan, lang)).bytes }]) };
  });
  cmd('study.plans', () => ({ plans: store.plans.all().map((x) => ({ id: x.id, at: x.at, title: x.title, days: x.plan.days, sessions: x.plan.sessions.length })) }));
  cmd('study.edital', async (d) => {
    const r = await model()({ messages: editalMessages(str(d.text, 120000), { lang: d.lang }), schema: EDITAL_SCHEMA, maxTokens: 3000 });
    const j = r.json || safeJson(r.text) || {};
    return { ...j, subjects: editalSubjects(j) };
  });
  cmd('study.progress', () => {
    const pr = studyProgress({ results: store.results.all(), cards: cards(), reviews: store.reviews.all(), now: now() });
    return { ...pr, weakest: weakest(pr) };
  });

  /* ---------- downloads ---------- */
  server.route('GET', '/api/study/file', (req, res, url) => {
    const f = shelf.get(url.searchParams.get('id') || '');
    const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    if (!f) { res.writeHead(404, { 'content-type': 'application/json', ...head }); return res.end(JSON.stringify({ error: { code: 'not_found' } })); }
    const disp = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
    res.writeHead(200, { 'content-type': f.mime, 'content-length': f.bytes.length, 'content-disposition': `${disp}; filename="${f.name.replace(/[^\w.-]/g, '_')}"`, ...head });
    res.end(Buffer.from(f.bytes));
  });
  return { shelf };
}

function safeJson(text) {
  const s = String(text || '');
  const a = s.search(/[[{]/);
  if (a < 0) return null;
  const b = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

const docInfo = (d) => ({ id: d.id, name: d.name, pages: d.pages.length, added: d.added });

/** The best passages of the project's documents for a chapter or section (BM25, research.js). */
const searchDocs = (p, q) => search(passages(p.docs), q, 4);

/** The whole project as one Markdown file (for any editor). */
export function projectMarkdown(p, lines = null) {
  const head = [`# ${p.title || ''}`, (p.authors || []).join(', ')].filter(Boolean).join('\n\n');
  const body = p.chapters.map((c) => `## ${c.title}\n\n${String(c.markdown || '').replace(/^(#{2,5}) /gm, '#$1 ')}`).join('\n\n');
  const refs = (p.references || []).length ? `\n\n## ${/^pt/.test(p.lang || 'pt') ? 'Referências' : 'References'}\n\n${(lines || R.formatList(p.references, p.style)).join('\n\n')}` : '';
  return `${head}\n\n${body}${refs}\n`;
}

function deckMarkdown(deck) {
  return [`# ${deck.title}`, deck.subtitle, ...deck.slides.map((s, i) => [`## ${i + 1}. ${s.title}`, ...s.bullets.map((b) => `- ${b}`), s.notes ? `\n> ${s.notes}` : ''].join('\n'))].filter(Boolean).join('\n\n') + '\n';
}

/** The plug-in entry (see src/voice/index.js for the shape). */
export default function studyPlugin({ bus, scheduler, server, config = {} }) {
  if (!config.home || !server) return null;
  const store = createStudyStore(config.home);
  return registerStudy({ server, store, ask: studyAsk(scheduler), live: (type, data) => bus?.live?.(type, data), cite: createCite({ home: config.home }) });
}
