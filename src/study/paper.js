// Academic papers: ABNT (NBR 14724:2011 trabalhos academicos, NBR 6022:2018 artigos, NBR 6024 numbering,
// NBR 6027 sumario, NBR 6028 resumo, NBR 6023 references, NBR 10520:2023 citations), APA 7 student papers
// and MLA 9, built as one document model and rendered to PDF and DOCX with the repo's own writers
// (src/files). Isomorphic: no node: imports, so the phone app can run it too.
//
// Paper: {
//   style: 'abnt'|'apa'|'mla', kind: 'trabalho'|'tcc'|'monografia'|'dissertacao'|'tese'|'artigo'|'relatorio',
//   lang?: 'pt-BR'|'en'|..., font?: 'Times'|'Arial', title, subtitle?, authors: string[], institution?,
//   faculty?, course?, discipline?, program?, area?, degree?, advisor?, coadvisor?, instructor?, city?, year?,
//   date? (YYYY-MM-DD), nature?, dedication?, acknowledgments?, epigraph?, abstract?: { text, keywords: [] },
//   abstractEn?: { text, keywords: [] }, sections: [{ title, level?: 1..5, markdown, numbered?: boolean }],
//   references?: object[] (src/study/refs.js records), referenceLines?: string[] (the list already formatted in
//   another citation style, src/cite/study.js), appendices?: [{ title, markdown }], annexes?: [{ title, markdown }]
// }
// Section text is Markdown. Citations in the text: [@key], [@key, p. 12], [@a; @b] become in text citations
// in the paper's style from the references.
import { parseMarkdown, parseInline } from '../files/markdown.js';
import { Layout, mergeTheme, renderBlocks, layoutWithToc, tocFromMarks, layoutNotes, CM } from '../files/pdf.js';
import { documentDocx } from '../files/docx.js';
import { zip, unzip } from '../files/zip.js';
import { utf8, fromUtf8 } from '../files/util.js';
import { normalize, formatList, cite } from './refs.js';

export const PAPER_STYLES = ['abnt', 'apa', 'mla'];
export const PAPER_KINDS = ['trabalho', 'tcc', 'monografia', 'dissertacao', 'tese', 'artigo', 'relatorio'];
const ACADEMIC = new Set(['tcc', 'monografia', 'dissertacao', 'tese']);

const upper = (s) => String(s ?? '').toLocaleUpperCase('pt-BR');
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const isPt = (lang) => /^pt/i.test(lang || 'pt-BR');

const LABELS = {
  pt: { toc: 'SUMÁRIO', abstract: 'RESUMO', abstractEn: 'ABSTRACT', keywords: 'Palavras-chave', keywordsEn: 'Keywords', refs: 'REFERÊNCIAS', appendix: 'APÊNDICE', annex: 'ANEXO', dedication: 'DEDICATÓRIA', ack: 'AGRADECIMENTOS', approval: 'BANCA EXAMINADORA', approvedOn: 'Aprovado em: ____/____/________', advisor: 'Orientador(a)', coadvisor: 'Coorientador(a)', apaRefs: 'Referências', apaAbstract: 'Resumo', mlaRefs: 'Obras Citadas', prof: 'Prof.' },
  en: { toc: 'CONTENTS', abstract: 'RESUMO', abstractEn: 'ABSTRACT', keywords: 'Palavras-chave', keywordsEn: 'Keywords', refs: 'REFERÊNCIAS', appendix: 'APÊNDICE', annex: 'ANEXO', dedication: 'DEDICATÓRIA', ack: 'AGRADECIMENTOS', approval: 'BANCA EXAMINADORA', approvedOn: 'Aprovado em: ____/____/________', advisor: 'Orientador(a)', coadvisor: 'Coorientador(a)', apaRefs: 'References', apaAbstract: 'Abstract', mlaRefs: 'Works Cited', prof: 'Prof.' }
};
const labels = (lang) => (isPt(lang) ? LABELS.pt : LABELS.en);
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/* ---------- themes ---------- */

/**
 * The page and type settings of a style (src/files/pdf.js theme shape).
 * @param {'abnt'|'apa'|'mla'} style
 * @param {{ font?: string, kind?: string, surname?: string }} [o]
 */
export function paperTheme(style, o = {}) {
  const font = /arial|helvetica/i.test(o.font || '') ? 'Helvetica' : 'Times';
  if (style === 'apa' || style === 'mla') {
    const h = { size: 12, bold: true, before: 0, after: 0, lineSpacing: 2 };
    return mergeTheme({
      font, size: 12, lineSpacing: 2, page: 'Letter',
      margins: { top: 2.54, right: 2.54, bottom: 2.54, left: 2.54 },
      paragraph: { align: 'left', indentFirst: 1.27, before: 0, after: 0 },
      headings: style === 'apa'
        ? [null, { ...h, align: 'center' }, { ...h }, { ...h, italic: true }, { ...h }, { ...h, italic: true }, { ...h }]
        : [null, { ...h, bold: false, align: 'center' }, { ...h }, { ...h, bold: false, italic: true }, h, h, h],
      quote: { indentLeft: 1.27, italic: false, after: 0 },
      list: { indent: 1.27 },
      table: { size: 11 },
      pageNumbers: { position: 'top-right', size: 12, offset: 1.27, ...(style === 'mla' && o.surname ? { prefix: `${o.surname} ` } : {}) },
      tocTitleAlign: 'center'
    });
  }
  // ABNT: A4, 3 cm top and left, 2 cm right and bottom, 12 pt, 1.5 spacing, 1.25 cm first line indent,
  // page numbers at the top right 2 cm from the edge, counted from the folha de rosto, shown from the text on.
  const hd = { size: 12, before: 18, after: 18, lineSpacing: 1.5, align: 'left' };
  return mergeTheme({
    font, size: 12, lineSpacing: 1.5, page: 'A4',
    margins: { top: 3, right: 2, bottom: 2, left: 3 },
    paragraph: { align: 'justify', indentFirst: 1.25, before: 0, after: 0 },
    headings: [null,
      { ...hd, bold: true, pageBreak: o.kind !== 'artigo', before: 0 },
      { ...hd, bold: false },
      { ...hd, bold: true },
      { ...hd, italic: true },
      { ...hd },
      { ...hd }],
    quote: { indentLeft: 4, size: 10, lineSpacing: 1.0, italic: false, align: 'justify', after: 18 },
    list: { indent: 1.25 },
    table: { size: 10 },
    code: { size: 10 },
    pageNumbers: { position: 'top-right', size: 10, offset: 2, countFrom: 1 },
    tocTitleAlign: 'center',
    tocBoldTop: true
  });
}

/**
 * A theme with a template's page layout over it (src/study/university.js): page size, margins in cm, font,
 * body size, line spacing, paragraph alignment and first line indent. Headings keep their style and follow the
 * line spacing.
 * @param {object} t a paperTheme
 * @param {{ page?: string, margins?: object, font?: string, size?: number, lineSpacing?: number, align?: string, indentFirst?: number }} [layout]
 */
export function withLayout(t, layout) {
  if (!layout || typeof layout !== 'object') return t;
  const out = { ...t, paragraph: { ...t.paragraph }, headings: t.headings.map((h) => (h ? { ...h } : h)) };
  if (layout.page === 'A4' || layout.page === 'Letter') out.page = layout.page;
  if (layout.margins) out.margins = { ...t.margins, ...Object.fromEntries(Object.entries(layout.margins).filter(([, v]) => Number.isFinite(v))) };
  if (layout.font) out.font = /arial|helvetica|sans/i.test(layout.font) ? 'Helvetica' : 'Times';
  if (Number.isFinite(layout.size)) out.size = layout.size;
  if (Number.isFinite(layout.lineSpacing)) {
    out.lineSpacing = layout.lineSpacing;
    for (const h of out.headings) if (h && h.lineSpacing) h.lineSpacing = layout.lineSpacing;
  }
  if (layout.align === 'left' || layout.align === 'justify') out.paragraph.align = layout.align;
  if (Number.isFinite(layout.indentFirst)) out.paragraph.indentFirst = layout.indentFirst;
  return out;
}

/* ---------- citations in the text ---------- */

/**
 * Replaces [@key], [@key, p. 12] and [@a; @b] with in text citations of the style.
 * @param {string} md
 * @param {object[]} refs
 * @param {'abnt'|'apa'|'mla'} style
 * @returns {{ text: string, used: string[], missing: string[] }}
 */
export function resolveCitations(md, refs = [], style = 'abnt') {
  const byKey = new Map(refs.map(normalize).map((r) => [r.key, r]));
  const used = new Set();
  const missing = new Set();
  const text = String(md ?? '').replace(/\[((?:\s*@[\w:.-]+(?:\s*,\s*[^;\]]+)?\s*;?)+)\]/g, (all, inner) => {
    const items = inner.split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
      const m = /^@([\w:.-]+?)(?:\s*,\s*(.+))?$/.exec(s);
      if (!m) return null;
      const r = byKey.get(m[1]);
      if (!r) { missing.add(m[1]); return null; }
      used.add(m[1]);
      const page = m[2] ? m[2].replace(/^(p{1,2}\.|pages?|paginas?)\s*/i, '') : '';
      return cite(r, { style, page }).replace(/^\(|\)$/g, '');
    });
    if (items.some((x) => x === null)) return all;
    return `(${items.join(style === 'mla' ? '; ' : '; ')})`;
  });
  return { text, used: [...used], missing: [...missing] };
}

/* ---------- the document ---------- */

const P = (text, st = {}) => ({ type: 'paragraph', text, st });
const center = (text, st = {}) => P(text, { align: 'center', indentFirst: 0, ...st });
const space = (lines) => ({ type: 'spacer', lines });
const bottom = (lines, docx) => ({ type: 'spacer', bottom: lines, docxLines: docx });
const titleHead = (text, o = {}) => ({ type: 'heading', level: 1, text, align: 'center', toc: o.toc ?? false, mark: o.mark, pageBreak: o.pageBreak ?? true });

/** The "natureza do trabalho" text of the folha de rosto (given, or written from the paper's fields). */
export function natureText(p) {
  if (p.nature) return clean(p.nature);
  const inst = p.institution || 'Instituição';
  const where = p.faculty ? `${p.faculty} da ${inst}` : inst;
  switch (p.kind) {
    case 'tese': return `Tese apresentada ao Programa de Pós-Graduação${p.program ? ` em ${p.program}` : ''} da ${where}, como requisito parcial para obtenção do título de ${p.degree || `Doutor${p.area ? ` em ${p.area}` : ''}`}.`;
    case 'dissertacao': return `Dissertação apresentada ao Programa de Pós-Graduação${p.program ? ` em ${p.program}` : ''} da ${where}, como requisito parcial para obtenção do título de ${p.degree || `Mestre${p.area ? ` em ${p.area}` : ''}`}.`;
    case 'monografia': return `Monografia apresentada ao curso${p.course ? ` de ${p.course}` : ''} da ${where}, como requisito parcial para obtenção do título de ${p.degree || 'Especialista'}.`;
    case 'tcc': return `Trabalho de Conclusão de Curso apresentado ao curso${p.course ? ` de ${p.course}` : ''} da ${where}, como requisito parcial para obtenção do título de ${p.degree || 'Bacharel'}.`;
    case 'relatorio': return `Relatório apresentado${p.discipline ? ` à disciplina ${p.discipline}` : ''}${p.course ? ` do curso de ${p.course}` : ''} da ${where}.`;
    default: return `Trabalho apresentado${p.discipline ? ` à disciplina ${p.discipline}` : ''}${p.course ? ` do curso de ${p.course}` : ''} da ${where}, como requisito parcial para avaliação.`;
  }
}

const yearOf = (p) => String(p.year || (p.date ? String(p.date).slice(0, 4) : new Date().getFullYear()));

function dateText(p, style) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(p.date || '');
  const d = m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
  if (!d) return p.date || yearOf(p);
  if (isPt(p.lang)) return `${d.d} de ${MONTHS_PT[d.m - 1]} de ${d.y}`;
  return style === 'mla' ? `${d.d} ${MONTHS_EN[d.m - 1]} ${d.y}` : `${MONTHS_EN[d.m - 1]} ${d.d}, ${d.y}`;
}

/** Numbers headings the ABNT way (1, 1.1, 1.1.1) and applies the NBR 6024 typography of each level. */
function sectionBlocks(sections, style, refs, ctx) {
  const counters = [0, 0, 0, 0, 0];
  const out = [];
  for (const s of sections || []) {
    const level = Math.min(5, Math.max(1, s.level || 1));
    let title = clean(s.title);
    if (title) {
      if (style === 'abnt' && s.numbered !== false) {
        counters[level - 1]++;
        for (let k = level; k < counters.length; k++) counters[k] = 0;
        const num = counters.slice(0, level).map((n) => n || 1).join('.');
        title = `${num} ${level <= 2 ? upper(title) : title}`;
        out.push({ type: 'heading', level, text: title, ...(level === 1 ? {} : {}) });
      } else if (style === 'abnt') {
        out.push(titleHead(upper(title), { toc: true }));
      } else {
        out.push({ type: 'heading', level, text: title });
      }
    }
    const r = resolveCitations(s.markdown || s.text || '', refs, style);
    for (const k of r.missing) ctx.missing.add(k);
    for (const k of r.used) ctx.used.add(k);
    out.push(...parseMarkdown(r.text).blocks.filter((b) => !(b.type === 'heading' && b.level === 1 && clean(b.text) === clean(s.title))));
  }
  return out;
}

function abntDoc(p, refs, ctx) {
  const L = labels('pt');
  const authors = (p.authors || []).map(clean).filter(Boolean);
  const title = `**${upper(clean(p.title))}${p.subtitle ? `:** ${upper(clean(p.subtitle))}` : '**'}`;
  const city = upper(p.city || '');
  const year = yearOf(p);
  const blocks = [];
  const article = p.kind === 'artigo';
  if (!article) {
    // Capa
    if (p.institution) blocks.push(center(`**${upper(p.institution)}**`, { after: 0 }));
    if (p.faculty) blocks.push(center(`**${upper(p.faculty)}**`));
    if (p.course || p.program) blocks.push(center(`**${upper(p.program || p.course)}**`));
    blocks.push(space(3));
    for (const a of authors) blocks.push(center(upper(a)));
    blocks.push(space(6));
    blocks.push(center(title));
    blocks.push(bottom(2, 10));
    blocks.push(center(city));
    blocks.push(center(year));
    blocks.push({ type: 'pagebreak' });
    // Folha de rosto
    for (const a of authors) blocks.push(center(upper(a)));
    blocks.push(space(6));
    blocks.push(center(title));
    blocks.push(space(3));
    blocks.push(P(natureText(p), { indentLeft: 8, indentFirst: 0, align: 'justify', lineSpacing: 1, size: 10 }));
    if (p.advisor) blocks.push(space(1), P(`${L.advisor}: ${clean(p.advisor)}`, { indentLeft: 8, indentFirst: 0, align: 'left', lineSpacing: 1, size: 10 }));
    if (p.coadvisor) blocks.push(P(`${L.coadvisor}: ${clean(p.coadvisor)}`, { indentLeft: 8, indentFirst: 0, align: 'left', lineSpacing: 1, size: 10 }));
    blocks.push(bottom(2, 8));
    blocks.push(center(city));
    blocks.push(center(year));
    // Folha de aprovacao (theses and final papers)
    if (ACADEMIC.has(p.kind)) {
      blocks.push({ type: 'pagebreak' });
      for (const a of authors) blocks.push(center(upper(a)));
      blocks.push(space(2), center(title), space(2));
      blocks.push(P(natureText(p), { indentLeft: 8, indentFirst: 0, align: 'justify', lineSpacing: 1, size: 10 }));
      blocks.push(space(1), P(L.approvedOn, { indentFirst: 0, align: 'left' }), space(1), center(`**${L.approval}**`), space(1));
      const members = [p.advisor && `${clean(p.advisor)} (${L.advisor})`, ...(p.committee || [])].filter(Boolean);
      while (members.length < 3) members.push('');
      for (const m of members) blocks.push(space(1), center('_______________________________________', { after: 0 }), center(m || ' ', { lineSpacing: 1 }));
    }
    if (p.dedication) blocks.push({ type: 'pagebreak' }, bottom(6, 20), P(clean(p.dedication), { indentLeft: 8, indentFirst: 0, align: 'justify' }));
    if (p.acknowledgments) blocks.push(titleHead(L.ack), ...parseMarkdown(p.acknowledgments).blocks);
    if (p.epigraph) blocks.push({ type: 'pagebreak' }, bottom(6, 20), P(`*${clean(p.epigraph)}*`, { indentLeft: 8, indentFirst: 0, align: 'right' }));
  } else {
    // Artigo (NBR 6022): title and authors on the first page, then the resumo.
    blocks.push(center(title, { after: 12 }));
    for (const a of authors) blocks.push(P(a, { align: 'right', indentFirst: 0, lineSpacing: 1 }));
    blocks.push(space(1));
  }
  const resumo = (head, a, kw) => {
    if (!a?.text) return;
    if (article) blocks.push(P(`**${head}**`, { align: 'center', indentFirst: 0 }));
    else blocks.push(titleHead(head));
    blocks.push(P(clean(a.text), { indentFirst: 0, lineSpacing: article ? 1 : 1.5, align: 'justify', after: 12 }));
    if (a.keywords?.length) blocks.push(P(`**${kw}:** ${a.keywords.map(clean).join('; ')}.`, { indentFirst: 0, align: 'left', after: 12 }));
  };
  resumo(L.abstract, p.abstract, L.keywords);
  resumo(L.abstractEn, p.abstractEn, L.keywordsEn);
  if (!article) blocks.push({ type: 'pagebreak' }, { type: 'toc', title: L.toc });
  // The text starts a section whose pages show their number.
  blocks.push({ type: 'section', pageNumbers: true });
  blocks.push(...sectionBlocks(p.sections, 'abnt', refs, ctx));
  if (refs.length) {
    blocks.push(titleHead(L.refs, { toc: true, pageBreak: !article }));
    for (const line of p.referenceLines || formatList(refs, 'abnt')) blocks.push(P(line, { indentFirst: 0, align: 'left', lineSpacing: 1, after: 12 }));
  }
  (p.appendices || []).forEach((a, i) => blocks.push(titleHead(`${L.appendix} ${LETTERS[i % 26]} - ${upper(clean(a.title))}`, { toc: true }), ...parseMarkdown(a.markdown || '').blocks));
  (p.annexes || []).forEach((a, i) => blocks.push(titleHead(`${L.annex} ${LETTERS[i % 26]} - ${upper(clean(a.title))}`, { toc: true }), ...parseMarkdown(a.markdown || '').blocks));
  return blocks;
}

function apaDoc(p, refs, ctx) {
  const L = labels(p.lang);
  const blocks = [];
  blocks.push(space(3));
  blocks.push(center(`**${clean(p.title)}${p.subtitle ? `: ${clean(p.subtitle)}` : ''}**`));
  blocks.push(space(1));
  for (const line of [(p.authors || []).join(', '), [p.faculty, p.institution].filter(Boolean).join(', '), p.course || p.discipline, p.instructor, dateText(p, 'apa')]) {
    if (clean(line)) blocks.push(center(clean(line)));
  }
  if (p.abstract?.text) {
    blocks.push(titleHead(L.apaAbstract, { toc: false }));
    blocks.push(P(clean(p.abstract.text), { indentFirst: 0 }));
    if (p.abstract.keywords?.length) blocks.push(P(`*${isPt(p.lang) ? 'Palavras-chave' : 'Keywords'}:* ${p.abstract.keywords.join(', ')}`, { indentFirst: 1.27 }));
  }
  blocks.push({ type: 'pagebreak' });
  blocks.push(center(`**${clean(p.title)}${p.subtitle ? `: ${clean(p.subtitle)}` : ''}**`));
  blocks.push(...sectionBlocks(p.sections, 'apa', refs, ctx));
  if (refs.length) {
    blocks.push(titleHead(L.apaRefs));
    for (const line of p.referenceLines || formatList(refs, 'apa')) blocks.push(P(line, { hanging: 1.27 }));
  }
  return blocks;
}

function mlaDoc(p, refs, ctx) {
  const L = labels(p.lang);
  const blocks = [];
  for (const line of [(p.authors || []).join(', '), p.instructor, p.course || p.discipline, dateText(p, 'mla')]) {
    if (clean(line)) blocks.push(P(clean(line), { indentFirst: 0 }));
  }
  blocks.push(center(`${clean(p.title)}${p.subtitle ? `: ${clean(p.subtitle)}` : ''}`));
  blocks.push(...sectionBlocks(p.sections, 'mla', refs, ctx));
  if (refs.length) {
    blocks.push({ type: 'heading', level: 1, text: L.mlaRefs, align: 'center', toc: false, pageBreak: true });
    for (const line of p.referenceLines || formatList(refs, 'mla')) blocks.push(P(line, { hanging: 1.27 }));
  }
  return blocks;
}

/**
 * The document model of a paper (src/files/markdown.js blocks plus 'spacer', 'section' and paragraph `st`).
 * @param {object} p
 * @returns {{ title: string, blocks: object[], style: string, theme: object, missing: string[], used: string[] }}
 */
export function paperDocument(p = {}) {
  const style = PAPER_STYLES.includes(p.style) ? p.style : 'abnt';
  const kind = PAPER_KINDS.includes(p.kind) ? p.kind : 'trabalho';
  const paper = { ...p, style, kind, lang: p.lang || (style === 'abnt' ? 'pt-BR' : 'en') };
  const refs = (p.references || []).map(normalize);
  const ctx = { missing: new Set(), used: new Set() };
  const surname = clean((p.authors || [])[0] || '').split(' ').pop();
  const blocks = style === 'apa' ? apaDoc(paper, refs, ctx) : style === 'mla' ? mlaDoc(paper, refs, ctx) : abntDoc(paper, refs, ctx);
  return { title: clean(p.title), blocks, style, kind, lang: paper.lang, theme: withLayout(paperTheme(style, { font: p.layout?.font || p.font, kind, surname }), p.layout), missing: [...ctx.missing], used: [...ctx.used] };
}

/* ---------- PDF ---------- */

function paraStyle(L, t, st = {}) {
  const hanging = st.hanging ? st.hanging * CM : 0;
  return {
    size: st.size || t.size,
    lineSpacing: st.lineSpacing || t.lineSpacing,
    align: st.align || t.paragraph.align,
    indentLeft: (st.indentLeft || 0) * CM + hanging,
    indentFirst: hanging ? -hanging : (st.indentFirst ?? t.paragraph.indentFirst ?? 0) * CM,
    before: st.before || 0,
    after: st.after ?? t.paragraph.after ?? 0,
    bold: st.bold
  };
}

/** Renders paper blocks on a layout (the extra block types included). */
export function renderPaper(L, blocks, t, ctx = {}) {
  const lineH = t.size * 1.15 * t.lineSpacing;
  for (const b of blocks) {
    if (b.type === 'section') {
      L.showNumbers = !!b.pageNumbers;
      if (L.fresh) L.page.show = L.showNumbers; else L.newPage();
      continue;
    }
    if (b.type === 'spacer') {
      if (b.bottom != null) {
        const target = L.bottom + b.bottom * lineH;
        if (L.y > target) L.y = target;
      } else L.y -= (b.lines || 1) * lineH;
      L.fresh = false;
      continue;
    }
    if (b.type === 'paragraph' && b.st) {
      L.paragraph(parseInline(b.text), paraStyle(L, t, b.st));
      continue;
    }
    if (b.type === 'heading' && (b.align || b.pageBreak !== undefined)) {
      const lvl = Math.min(6, Math.max(1, b.level || 1));
      const headings = t.headings.slice();
      headings[lvl] = { ...(headings[lvl] || {}), ...(b.align ? { align: b.align } : {}), ...(b.pageBreak !== undefined ? { pageBreak: b.pageBreak } : {}) };
      renderBlocks(L, [b], { ...t, headings }, ctx);
      continue;
    }
    renderBlocks(L, [b], t, ctx);
  }
}

function layoutPaper(doc) {
  const t = doc.theme;
  return layoutWithToc(doc.blocks, (toc) => {
    const L = new Layout({ page: t.page, margins: t.margins, font: t.font, size: t.size, lineSpacing: t.lineSpacing, pageNumbers: t.pageNumbers });
    if (doc.blocks.some((b) => b.type === 'section')) { L.showNumbers = false; L.page.show = false; }
    renderPaper(L, doc.blocks, t, { toc, tocTitle: labels(doc.lang).toc });
    return L;
  });
}

/**
 * The PDF of a paper.
 * @param {object} p   paper (see the top of this file) or a document from paperDocument
 * @returns {{ bytes: Uint8Array, pages: number, notes: string[], toc: object[], missing: string[], textStart: number }}
 */
export function paperPdf(p) {
  const doc = p.blocks ? p : paperDocument(p);
  const L = layoutPaper(doc);
  const bytes = L.toPdf({ title: doc.title, author: (p.authors || []).join(', '), subject: doc.style.toUpperCase(), lang: doc.style === 'abnt' ? 'pt-BR' : p.lang });
  const textStart = L.pages.findIndex((pg) => pg.show);
  return { bytes, pages: L.pages.length, notes: layoutNotes(L), toc: tocFromMarks(L), missing: doc.missing || [], textStart: textStart < 0 ? 0 : L.numberOf(textStart) };
}

/* ---------- DOCX ---------- */

// Paragraph settings the DOCX writer has no block field for travel as a private use marker at the start of
// the text and are applied to the paragraph properties after the file is written.
const M0 = '';
const M1 = '';

function docxProps(st, t) {
  const tw = (pt) => Math.round(pt * 20);
  const cmTw = (cm) => Math.round(cm * 567);
  const parts = {};
  const ls = st.lineSpacing || t.lineSpacing;
  parts.spacing = `<w:spacing w:before="${tw(st.before || 0)}" w:after="${tw(st.after ?? t.paragraph.after ?? 0)}" w:line="${Math.round(240 * ls)}" w:lineRule="auto"/>`;
  const left = (st.indentLeft || 0) + (st.hanging || 0);
  const first = st.hanging ? -st.hanging : (st.indentFirst ?? t.paragraph.indentFirst ?? 0);
  parts.ind = `<w:ind w:left="${cmTw(left)}" ${first < 0 ? `w:hanging="${cmTw(-first)}"` : `w:firstLine="${cmTw(first)}"`}/>`;
  if (st.align) parts.jc = `<w:jc w:val="${{ justify: 'both', center: 'center', right: 'right', left: 'left' }[st.align] || 'left'}"/>`;
  return parts;
}

function applyMarkers(xml, styles) {
  return xml.replace(/<w:p>((?:(?!<\/w:p>)[\s\S])*?)<\/w:p>/g, (whole, inner) => {
    const m = new RegExp(`${M0}(\\d+)${M1}`).exec(inner);
    if (!m) return whole;
    const st = styles[+m[1]];
    let body = inner.replace(m[0], '');
    let pPr = '';
    const pm = /^<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(body);
    if (pm) { pPr = pm[1]; body = body.slice(pm[0].length); }
    pPr = pPr.replace(/<w:spacing [^>]*\/>|<w:ind [^>]*\/>|<w:jc [^>]*\/>/g, '');
    const parts = st.props;
    const sect = /<w:sectPr>[\s\S]*<\/w:sectPr>/.exec(pPr)?.[0] || '';
    pPr = pPr.replace(sect, '') + (parts.spacing || '') + (parts.ind || '') + (parts.jc || '') + sect;
    if (st.size || st.bold) {
      const rp = `${st.bold ? '<w:b/><w:bCs/>' : ''}${st.size ? `<w:sz w:val="${Math.round(st.size * 2)}"/><w:szCs w:val="${Math.round(st.size * 2)}"/>` : ''}`;
      body = body.replace(/<w:r>(<w:rPr>)?/g, (_, has) => (has ? `<w:r><w:rPr>${rp}` : `<w:r><w:rPr>${rp}</w:rPr>`));
    }
    body = body.replace(/<w:r>(?:<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<\/w:rPr>)?<w:t xml:space="preserve"><\/w:t><\/w:r>/g, '');
    return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${body}</w:p>`;
  });
}

/**
 * The DOCX of a paper (the same layout rules; Word refreshes the table of contents with "Update field").
 * @param {object} p
 * @returns {{ bytes: Uint8Array, notes: string[], missing: string[] }}
 */
export function paperDocx(p) {
  const doc = p.blocks ? p : paperDocument(p);
  const t = doc.theme;
  const L = layoutPaper(doc);
  const toc = tocFromMarks(L);
  const startIdx = L.pages.findIndex((pg) => pg.show);
  const styles = [];
  const mark = (st) => { styles.push({ ...st, props: docxProps(st, t) }); return `${M0}${styles.length - 1}${M1}`; };
  const blocks = [];
  const hasSection = doc.blocks.some((b) => b.type === 'section');
  for (const b of doc.blocks) {
    if (b.type === 'spacer') {
      const n = b.bottom != null ? (b.docxLines ?? 4) : (b.lines || 1);
      for (let i = 0; i < n; i++) blocks.push({ type: 'paragraph', text: mark({ indentFirst: 0, lineSpacing: t.lineSpacing }) });
    } else if (b.type === 'paragraph' && b.st) blocks.push({ type: 'paragraph', text: mark(b.st) + b.text });
    else if (b.type === 'section') blocks.push({ type: 'section', pageNumbers: b.pageNumbers, start: b.pageNumbers && startIdx >= 0 ? L.numberOf(startIdx) : undefined });
    else if (b.type === 'heading' && b.align) blocks.push({ ...b, text: mark({ align: b.align, indentFirst: 0, before: 0, after: t.headings[b.level || 1]?.after ?? 0, lineSpacing: t.headings[b.level || 1]?.lineSpacing }) + b.text });
    else blocks.push(b);
  }
  // A heading that does not open a new page in the PDF must not in Word either.
  const theme = { ...t };
  const out = documentDocx({ title: doc.title, blocks }, {
    theme, toc, tocTitle: labels(doc.lang).toc,
    firstSection: hasSection ? { pageNumbers: false } : undefined,
    meta: { title: doc.title, author: (p.authors || []).join(', '), lang: doc.style === 'abnt' ? 'pt-BR' : 'en-US' }
  });
  const entries = unzip(out.bytes).map(({ name, data }) => ({ name, data: name === 'word/document.xml' ? utf8(applyMarkers(fromUtf8(data), styles)) : data }));
  return { bytes: zip(entries), notes: out.notes || [], missing: doc.missing || [] };
}

/* ---------- outlines ---------- */

const OUTLINES = {
  tese: ['Introdução', 'Referencial teórico', 'Metodologia', 'Resultados', 'Discussão', 'Conclusão'],
  dissertacao: ['Introdução', 'Referencial teórico', 'Metodologia', 'Resultados e discussão', 'Conclusão'],
  tcc: ['Introdução', 'Referencial teórico', 'Metodologia', 'Resultados e discussão', 'Considerações finais'],
  monografia: ['Introdução', 'Referencial teórico', 'Metodologia', 'Análise', 'Considerações finais'],
  artigo: ['Introdução', 'Referencial teórico', 'Método', 'Resultados', 'Discussão', 'Considerações finais'],
  relatorio: ['Introdução', 'Objetivos', 'Procedimentos', 'Resultados', 'Conclusão'],
  trabalho: ['Introdução', 'Desenvolvimento', 'Conclusão']
};
const OUTLINES_EN = { Introdução: 'Introduction', 'Referencial teórico': 'Literature review', Metodologia: 'Method', Método: 'Method', Resultados: 'Results', Discussão: 'Discussion', Conclusão: 'Conclusion', 'Resultados e discussão': 'Results and discussion', 'Considerações finais': 'Conclusion', Análise: 'Analysis', Objetivos: 'Objectives', Procedimentos: 'Procedures', Desenvolvimento: 'Body' };

/**
 * The chapters a kind of work has (NBR 14724 textual part; NBR 6022 for articles).
 * @param {string} kind
 * @param {string} [lang]
 * @returns {Array<{ title: string, level: number, markdown: string }>}
 */
export function paperOutline(kind = 'trabalho', lang = 'pt-BR') {
  const list = OUTLINES[kind] || OUTLINES.trabalho;
  return list.map((title) => ({ title: isPt(lang) ? title : OUTLINES_EN[title] || title, level: 1, markdown: '' }));
}

/** Extra checks the ABNT rules ask for that a model draft often misses (plain codes for the UI). */
export function paperChecks(p = {}) {
  const out = [];
  const style = p.style || 'abnt';
  if (!clean(p.title)) out.push('no_title');
  if (!(p.authors || []).some((a) => clean(a))) out.push('no_author');
  if (style === 'abnt' && p.kind !== 'artigo' && !clean(p.city)) out.push('no_city');
  if (style === 'abnt' && ACADEMIC.has(p.kind)) {
    if (!p.abstract?.text) out.push('no_resumo');
    if (!p.abstractEn?.text) out.push('no_abstract');
    if (!p.advisor) out.push('no_advisor');
  }
  const words = clean(p.abstract?.text).split(' ').filter(Boolean).length;
  if (p.abstract?.text && style === 'abnt') {
    const [lo, hi] = ACADEMIC.has(p.kind) ? [150, 500] : p.kind === 'artigo' ? [100, 250] : [50, 500];
    if (words < lo || words > hi) out.push('resumo_length');
    const kw = p.abstract.keywords || [];
    if (kw.length < 3 || kw.length > 5) out.push('keywords_count');
  }
  if (!(p.references || []).length) out.push('no_references');
  if (p.sections?.length && !p.sections.some((s) => /introdu|introduction/i.test(s.title || ''))) out.push('no_introduction');
  const doc = paperDocument(p);
  if (doc.missing.length) out.push('missing_citations');
  return out;
}

/** The files of a paper in one call: PDF, DOCX and the LaTeX project as ZIP (see latex.js). */
export async function paperFiles(p, formats = ['pdf', 'docx']) {
  const base = clean(p.title || 'trabalho').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'trabalho';
  const out = [];
  if (formats.includes('pdf')) out.push({ name: `${base}.pdf`, mime: 'application/pdf', bytes: paperPdf(p).bytes });
  if (formats.includes('docx')) out.push({ name: `${base}.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: paperDocx(p).bytes });
  if (formats.includes('latex') || formats.includes('tex')) {
    const { latexZip } = await import('./latex.js');
    out.push({ name: `${base}-latex.zip`, mime: 'application/zip', bytes: latexZip(p) });
  }
  return out;
}
