// Thesis and paper templates beyond ABNT, as data: citation and layout styles (APA 7, Vancouver, IEEE, Chicago,
// Harvard, MLA 9, ISO 690), a few well known university rules, journal submission formats, and the person's own
// institution ("minha universidade": margins, font, spacing, cover fields, citation style, grading system) saved
// on this computer and reused. A template turns a paper (src/study/paper.js) into: the structure of its base
// style (abnt, apa or mla pages), the page layout (theme overrides), the CSL style of citations and references
// (src/cite, bundled styles work offline) and the grading system of its country (grades.js).
// The university rules are page facts from each institution's published guide (source recorded); rules change,
// so the app shows the source and asks the person to check the current guide. Isomorphic (no node: imports).
import { GRADE_IDS } from './grades.js';

const A4 = 'A4';
const LETTER = 'Letter';
const m = (top, right, bottom, left) => ({ top, right, bottom, left });
const IN = 2.54;

/** Citation and layout styles (thesis or paper), every one with a bundled CSL style. */
export const STYLE_PACKS = [
  { id: 'abnt', name: 'ABNT (NBR 14724)', base: 'abnt', citeStyle: 'associacao-brasileira-de-normas-tecnicas', lang: 'pt-BR', grades: 'br',
    layout: { page: A4, margins: m(3, 2, 2, 3), font: 'Times', size: 12, lineSpacing: 1.5 } },
  { id: 'apa7', name: 'APA 7th edition', base: 'apa', citeStyle: 'apa', lang: 'en', grades: 'us',
    layout: { page: LETTER, margins: m(IN, IN, IN, IN), font: 'Times', size: 12, lineSpacing: 2 } },
  { id: 'vancouver', name: 'Vancouver (ICMJE, medicine and health)', base: 'apa', citeStyle: 'nlm-citation-sequence', lang: 'en', grades: 'ects',
    layout: { page: A4, margins: m(2.5, 2.5, 2.5, 2.5), font: 'Times', size: 12, lineSpacing: 2, align: 'left' } },
  { id: 'ieee', name: 'IEEE (engineering and computing)', base: 'apa', citeStyle: 'ieee', lang: 'en', grades: 'us',
    layout: { page: LETTER, margins: m(IN, IN, IN, IN), font: 'Times', size: 12, lineSpacing: 1.5, align: 'justify' } },
  { id: 'chicago', name: 'Chicago 17th (notes and bibliography)', base: 'apa', citeStyle: 'chicago-notes-bibliography', lang: 'en', grades: 'us',
    layout: { page: LETTER, margins: m(IN, IN, IN, IN), font: 'Times', size: 12, lineSpacing: 2 } },
  { id: 'chicago-ad', name: 'Chicago 17th (author-date)', base: 'apa', citeStyle: 'chicago-author-date', lang: 'en', grades: 'us',
    layout: { page: LETTER, margins: m(IN, IN, IN, IN), font: 'Times', size: 12, lineSpacing: 2 } },
  { id: 'harvard', name: 'Harvard (Cite Them Right)', base: 'apa', citeStyle: 'harvard-cite-them-right', lang: 'en', grades: 'uk',
    layout: { page: A4, margins: m(2.5, 2.5, 2.5, 2.5), font: 'Helvetica', size: 12, lineSpacing: 1.5 } },
  { id: 'mla9', name: 'MLA 9th edition', base: 'mla', citeStyle: 'modern-language-association', lang: 'en', grades: 'us',
    layout: { page: LETTER, margins: m(IN, IN, IN, IN), font: 'Times', size: 12, lineSpacing: 2 } },
  { id: 'iso690', name: 'ISO 690 (author-date)', base: 'apa', citeStyle: 'iso690-author-date-en', lang: 'en', grades: 'ects',
    layout: { page: A4, margins: m(2.5, 2.5, 2.5, 2.5), font: 'Times', size: 12, lineSpacing: 1.5, align: 'justify' } }
].map((p) => ({ ...p, kind: 'style' }));

/** University and country rules (page facts from the published guides; the source is shown in the app). */
export const UNIVERSITY_PACKS = [
  { id: 'usp', name: 'Universidade de Sao Paulo (USP)', country: 'BR', base: 'abnt', citeStyle: 'associacao-brasileira-de-normas-tecnicas', lang: 'pt-BR', grades: 'br',
    layout: { page: A4, margins: m(3, 2, 2, 3), font: 'Times', size: 12, lineSpacing: 1.5 },
    cover: ['institution', 'program', 'authors', 'title', 'city', 'year'],
    source: { title: 'Diretrizes para apresentacao de dissertacoes e teses da USP (ABNT)', url: 'https://www.livrosabertos.abcd.usp.br/portaldelivrosUSP/catalog/book/111' } },
  { id: 'usp-vancouver', name: 'USP, area da saude (Vancouver)', country: 'BR', base: 'abnt', citeStyle: 'nlm-citation-sequence', lang: 'pt-BR', grades: 'br',
    layout: { page: A4, margins: m(3, 2, 2, 3), font: 'Times', size: 12, lineSpacing: 1.5 },
    cover: ['institution', 'program', 'authors', 'title', 'city', 'year'],
    source: { title: 'Diretrizes para apresentacao de dissertacoes e teses da USP (Vancouver)', url: 'https://www.livrosabertos.abcd.usp.br/portaldelivrosUSP/catalog/book/112' } },
  { id: 'mit', name: 'Massachusetts Institute of Technology (MIT thesis)', country: 'US', base: 'apa', citeStyle: 'ieee', lang: 'en', grades: 'us',
    layout: { page: LETTER, margins: m(IN, IN, IN, IN), font: 'Times', size: 12, lineSpacing: 1.5 },
    cover: ['title', 'authors', 'program', 'degree', 'institution', 'date', 'advisor'],
    source: { title: 'MIT Libraries, Specifications for thesis preparation', url: 'https://libraries.mit.edu/distinctive-collections/thesis-specs/' } },
  { id: 'harvard-gsas', name: 'Harvard University (GSAS dissertation)', country: 'US', base: 'apa', citeStyle: 'chicago-author-date', lang: 'en', grades: 'us',
    layout: { page: LETTER, margins: m(IN, IN, IN, IN), font: 'Times', size: 12, lineSpacing: 2 },
    cover: ['title', 'authors', 'program', 'degree', 'institution', 'date', 'advisor'],
    source: { title: 'Harvard GSAS, Dissertation formatting guidelines', url: 'https://gsas.harvard.edu/resources/policy/dissertations' } },
  { id: 'oxford', name: 'University of Oxford (DPhil thesis)', country: 'GB', base: 'apa', citeStyle: 'harvard-cite-them-right', lang: 'en-GB', grades: 'uk',
    layout: { page: A4, margins: m(2, 2, 2, 3.5), font: 'Times', size: 12, lineSpacing: 1.5 },
    cover: ['title', 'authors', 'institution', 'degree', 'date'],
    source: { title: 'Oxford Examination Regulations, presentation of theses', url: 'https://examregs.admin.ox.ac.uk/' } },
  { id: 'de-dissertation', name: 'Deutschland: Dissertation (allgemeine Vorlage)', country: 'DE', base: 'apa', citeStyle: 'harvard-cite-them-right', lang: 'de', grades: 'de',
    layout: { page: A4, margins: m(2.5, 2.5, 2, 3), font: 'Times', size: 12, lineSpacing: 1.5, align: 'justify' },
    cover: ['title', 'authors', 'institution', 'faculty', 'degree', 'advisor', 'city', 'year'],
    source: { title: 'Common German faculty rules (check your Promotionsordnung)', url: '' } },
  { id: 'fr-these', name: 'France: these de doctorat (modele general)', country: 'FR', base: 'apa', citeStyle: 'iso690-author-date-en', lang: 'fr', grades: 'fr',
    layout: { page: A4, margins: m(2.5, 2.5, 2.5, 2.5), font: 'Times', size: 12, lineSpacing: 1.5, align: 'justify' },
    cover: ['institution', 'faculty', 'title', 'authors', 'advisor', 'date'],
    source: { title: 'Common French doctoral school rules (check your ecole doctorale)', url: '' } },
  { id: 'pt-dissertacao', name: 'Portugal: dissertacao de mestrado (modelo geral)', country: 'PT', base: 'apa', citeStyle: 'apa', lang: 'pt-PT', grades: 'pt',
    layout: { page: A4, margins: m(2.5, 2.5, 2.5, 3), font: 'Times', size: 12, lineSpacing: 1.5, align: 'justify' },
    cover: ['institution', 'faculty', 'title', 'authors', 'advisor', 'program', 'year'],
    source: { title: 'Common Portuguese university rules (check your faculty)', url: '' } },
  { id: 'es-tfm', name: 'Espana: TFG o TFM (modelo general)', country: 'ES', base: 'apa', citeStyle: 'apa', lang: 'es', grades: 'es',
    layout: { page: A4, margins: m(2.5, 2.5, 2.5, 3), font: 'Times', size: 12, lineSpacing: 1.5, align: 'justify' },
    cover: ['institution', 'faculty', 'title', 'authors', 'advisor', 'program', 'year'],
    source: { title: 'Common Spanish university rules (check your faculty)', url: '' } }
].map((p) => ({ ...p, kind: 'university' }));

/**
 * Journal submission formats: the manuscript most journals ask for (one column, double spaced, numbered pages),
 * the journal's citation style and the abstract limits.
 */
export const JOURNAL_PACKS = [
  { id: 'plos-one', name: 'PLOS ONE', citeStyle: 'nlm-citation-sequence', lang: 'en', abstractMax: 300, keywords: [0, 0], sections: ['Introduction', 'Materials and methods', 'Results', 'Discussion', 'Conclusion'],
    source: { title: 'PLOS ONE submission guidelines', url: 'https://journals.plos.org/plosone/s/submission-guidelines' } },
  { id: 'ieee-access', name: 'IEEE Access', citeStyle: 'ieee', lang: 'en', abstractMax: 250, keywords: [3, 10], sections: ['Introduction', 'Related work', 'Method', 'Results', 'Conclusion'],
    source: { title: 'IEEE Access, preparing your article', url: 'https://ieeeaccess.ieee.org/guide-for-authors/preparing-your-article/' } },
  { id: 'apa-journal', name: 'APA journals (APA 7 manuscript)', citeStyle: 'apa', lang: 'en', abstractMax: 250, keywords: [3, 5], sections: ['Introduction', 'Method', 'Results', 'Discussion'],
    source: { title: 'APA Style, paper format', url: 'https://apastyle.apa.org/style-grammar-guidelines/paper-format' } },
  { id: 'elsevier-harvard', name: 'Elsevier journals (Harvard references)', citeStyle: 'harvard-cite-them-right', lang: 'en', abstractMax: 250, keywords: [1, 7], sections: ['Introduction', 'Material and methods', 'Results', 'Discussion', 'Conclusions'],
    source: { title: 'Elsevier, guide for authors (per journal)', url: 'https://www.elsevier.com/researcher/author/policies-and-guidelines' } },
  { id: 'scielo-abnt', name: 'Revistas SciELO com ABNT (NBR 6022)', citeStyle: 'associacao-brasileira-de-normas-tecnicas', lang: 'pt-BR', base: 'abnt', abstractMax: 250, abstractMin: 100, keywords: [3, 5], sections: ['Introdução', 'Método', 'Resultados', 'Discussão', 'Considerações finais'],
    source: { title: 'ABNT NBR 6022:2018 artigo em publicacao periodica', url: 'https://www.scielo.br/about/instrucoes' } }
].map((p) => ({ ...p, kind: 'journal', base: p.base || 'apa', grades: null, layout: { page: A4, margins: m(2.5, 2.5, 2.5, 2.5), font: 'Times', size: 12, lineSpacing: 2, align: 'left' } }));

export const PACKS = [...STYLE_PACKS, ...UNIVERSITY_PACKS, ...JOURNAL_PACKS];

const FONTS = ['Times', 'Helvetica'];
const COVER_FIELDS = ['institution', 'faculty', 'program', 'course', 'discipline', 'area', 'degree', 'authors', 'title', 'subtitle', 'advisor', 'coadvisor', 'instructor', 'city', 'year', 'date', 'nature'];
const num = (v, lo, hi, d) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

/**
 * A person's own template ("minha universidade") from what the form or the chat sends, checked and bounded.
 * Unknown fields are dropped; numbers are clamped to sane page values (margins 1 to 6 cm, 9 to 16 pt, spacing 1 to 3).
 * @param {object} t
 * @param {{ cslKnown?: (name: string) => boolean }} [o]
 */
export function normalizeTemplate(t = {}, o = {}) {
  const name = str(t.name, 120);
  if (!name) throw Object.assign(new Error('give the template a name (for example your university)'), { code: 'bad_request' });
  const from = PACKS.find((p) => p.id === t.from) || null;
  const L = { ...(from?.layout || STYLE_PACKS[0].layout), ...(t.layout || {}) };
  const mg = { ...(from?.layout?.margins || STYLE_PACKS[0].layout.margins), ...(L.margins || {}) };
  const base = ['abnt', 'apa', 'mla'].includes(t.base) ? t.base : from?.base || 'abnt';
  const font = FONTS.find((f) => f.toLowerCase() === String(L.font || '').toLowerCase()) || (/arial|helvetica|sans/i.test(L.font || '') ? 'Helvetica' : 'Times');
  const cite = str(t.citeStyle || from?.citeStyle || 'associacao-brasileira-de-normas-tecnicas', 200);
  if (o.cslKnown && !o.cslKnown(cite)) throw Object.assign(new Error(`unknown citation style: ${cite}`), { code: 'bad_request' });
  return {
    id: /^u-[a-z0-9-]{3,40}$/.test(t.id || '') ? t.id : undefined,
    kind: 'mine', name, country: str(t.country, 4).toUpperCase() || from?.country || '', base, citeStyle: cite,
    lang: str(t.lang, 10) || from?.lang || (base === 'abnt' ? 'pt-BR' : 'en'),
    grades: GRADE_IDS.includes(t.grades) ? t.grades : from?.grades || 'br',
    layout: {
      page: L.page === LETTER ? LETTER : A4,
      margins: { top: num(mg.top, 1, 6, 3), right: num(mg.right, 1, 6, 2), bottom: num(mg.bottom, 1, 6, 2), left: num(mg.left, 1, 6, 3) },
      font, size: num(L.size, 9, 16, 12), lineSpacing: num(L.lineSpacing, 1, 3, 1.5),
      ...(['left', 'justify'].includes(L.align) ? { align: L.align } : {}),
      ...(L.indentFirst !== undefined ? { indentFirst: num(L.indentFirst, 0, 3, 1.25) } : {})
    },
    cover: (Array.isArray(t.cover) ? t.cover : from?.cover || []).filter((f) => COVER_FIELDS.includes(f)).slice(0, 12),
    defaults: Object.fromEntries(Object.entries(t.defaults || {}).filter(([k]) => COVER_FIELDS.includes(k) && k !== 'title' && k !== 'authors').map(([k, v]) => [k, str(v, 300)])),
    from: from?.id || undefined,
    source: { title: str(t.source?.title || 'Criado por voce', 200), url: /^https?:\/\//.test(t.source?.url || '') ? str(t.source.url, 500) : '' }
  };
}

/**
 * A paper with a template applied: base structure, layout, citation style and the saved cover values the paper
 * does not set itself.
 * @param {object} paper see src/study/paper.js
 * @param {object} tpl a pack or a saved template
 */
export function applyTemplate(paper, tpl) {
  if (!tpl) return paper;
  const out = { ...(tpl.defaults || {}), ...paper, style: tpl.base, layout: tpl.layout, template: tpl.id, citeStyle: paper.citeStyle || tpl.citeStyle };
  if (!paper.lang) out.lang = tpl.lang;
  if (tpl.kind === 'journal') out.kind = 'artigo';
  return out;
}

/** Cover fields of a template the paper does not fill (to ask for them). */
export function missingCover(paper, tpl) {
  return (tpl?.cover || []).filter((f) => {
    const v = f === 'date' ? paper.date || paper.year : paper[f];
    return Array.isArray(v) ? !v.some((x) => String(x).trim()) : !String(v ?? '').trim();
  });
}

/** Journal checks of a paper: abstract word count and keywords against the journal's limits. */
export function journalChecks(paper, j) {
  const out = [];
  const words = String(paper.abstract?.text || '').split(/\s+/).filter(Boolean).length;
  if (!words) out.push('no_abstract');
  else {
    if (j.abstractMax && words > j.abstractMax) out.push('abstract_too_long');
    if (j.abstractMin && words < j.abstractMin) out.push('abstract_too_short');
  }
  const kw = (paper.abstract?.keywords || []).length;
  const [lo, hi] = j.keywords || [0, 0];
  if (hi && (kw < lo || kw > hi)) out.push('keywords_count');
  return { checks: out, abstractWords: words, keywords: kw, abstractMax: j.abstractMax || null };
}

/** A short public view of a pack for lists. */
export const packInfo = (p) => ({ id: p.id, kind: p.kind, name: p.name, country: p.country || '', base: p.base, citeStyle: p.citeStyle, lang: p.lang, grades: p.grades, layout: p.layout, cover: p.cover || [], source: p.source || null, ...(p.abstractMax ? { abstractMax: p.abstractMax } : {}) });
