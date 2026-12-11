// The template engine: a template (data, see src/files/templates/index.js) plus content gives a designed
// PDF. Kinds of template:
//   document     reports, papers, ebooks: a cover page (band, full, split, minimal, abnt), a title block,
//                header and footer with {title} {n} {total} {date} {author} {org}, one or two columns
//   resume       a colored sidebar (contact, skills, languages) beside the main column
//   invoice      company and client blocks, an items table with computed subtotal, tax, discount and total
//   slides       16:9 pages, a title slide and one slide per section
//   flyer        a one page poster: a colored band with a big title, the text and a call to action
//   certificate  a landscape page with a border, the recipient's name and signature lines
//   letter       letterhead, date, recipient, subject, text, closing and signature
// Content: markdown, a document ({ title, blocks }) or { markdown|blocks, title, subtitle, author, org,
// date, fields }. Markdown extras: "> [!NOTE] Title" (also TIP, WARNING, IMPORTANT, CAUTION) gives a
// callout, a ```chart fence with JSON gives a chart, a ```stats fence gives key figures.
// No node: imports, so the Android app renders the same templates.
import { CM, layoutWithToc, layoutNotes, measureText } from './pdf.js';
import { parseMarkdown, toDocument, plainText, parseInline } from './markdown.js';
import { resolveTokens, designLayout, renderDesign, heading, label, labelWidth, box, circle, frame, mix, fillText, bodyStyle, tableStyle, upper } from './design.js';
import { pageSvg } from './svg.js';

export const KINDS = ['document', 'resume', 'invoice', 'slides', 'flyer', 'certificate', 'letter'];
export const CATEGORIES = ['report', 'academic', 'resume', 'invoice', 'slides', 'flyer', 'certificate', 'letter', 'ebook'];

const KIND_OF = { report: 'document', academic: 'document', ebook: 'document', resume: 'resume', invoice: 'invoice', slides: 'slides', flyer: 'flyer', certificate: 'certificate', letter: 'letter' };

/** Words the templates print themselves, for the languages the PDF fonts can show. */
const LABELS = {
  en: { invoice: 'Invoice', number: 'Number', date: 'Date', due: 'Due date', from: 'From', to: 'Bill to', item: 'Description', qty: 'Qty', price: 'Unit price', amount: 'Amount', subtotal: 'Subtotal', tax: 'Tax', discount: 'Discount', total: 'Total', notes: 'Notes', payment: 'Payment', certificate: 'Certificate', presented: 'This certificate is presented to', signature: 'Signature', contents: 'Contents', page: 'Page', of: 'of', contact: 'Contact', skills: 'Skills', languages: 'Languages', subject: 'Subject' },
  pt: { invoice: 'Fatura', number: 'Número', date: 'Data', due: 'Vencimento', from: 'De', to: 'Para', item: 'Descrição', qty: 'Qtd.', price: 'Preço unit.', amount: 'Valor', subtotal: 'Subtotal', tax: 'Impostos', discount: 'Desconto', total: 'Total', notes: 'Observações', payment: 'Pagamento', certificate: 'Certificado', presented: 'Certificamos que', signature: 'Assinatura', contents: 'Sumário', page: 'Página', of: 'de', contact: 'Contato', skills: 'Habilidades', languages: 'Idiomas', subject: 'Assunto' },
  es: { invoice: 'Factura', number: 'Número', date: 'Fecha', due: 'Vencimiento', from: 'De', to: 'Facturar a', item: 'Descripción', qty: 'Cant.', price: 'Precio unit.', amount: 'Importe', subtotal: 'Subtotal', tax: 'Impuestos', discount: 'Descuento', total: 'Total', notes: 'Notas', payment: 'Pago', certificate: 'Certificado', presented: 'Se otorga el presente certificado a', signature: 'Firma', contents: 'Índice', page: 'Página', of: 'de', contact: 'Contacto', skills: 'Habilidades', languages: 'Idiomas', subject: 'Asunto' },
  fr: { invoice: 'Facture', number: 'Numéro', date: 'Date', due: 'Échéance', from: 'De', to: 'Facturé à', item: 'Description', qty: 'Qté', price: 'Prix unit.', amount: 'Montant', subtotal: 'Sous-total', tax: 'TVA', discount: 'Remise', total: 'Total', notes: 'Notes', payment: 'Paiement', certificate: 'Certificat', presented: 'Ce certificat est décerné à', signature: 'Signature', contents: 'Sommaire', page: 'Page', of: 'sur', contact: 'Contact', skills: 'Compétences', languages: 'Langues', subject: 'Objet' },
  de: { invoice: 'Rechnung', number: 'Nummer', date: 'Datum', due: 'Fällig am', from: 'Von', to: 'Rechnung an', item: 'Beschreibung', qty: 'Menge', price: 'Einzelpreis', amount: 'Betrag', subtotal: 'Zwischensumme', tax: 'MwSt.', discount: 'Rabatt', total: 'Gesamt', notes: 'Hinweise', payment: 'Zahlung', certificate: 'Urkunde', presented: 'Diese Urkunde erhält', signature: 'Unterschrift', contents: 'Inhalt', page: 'Seite', of: 'von', contact: 'Kontakt', skills: 'Kenntnisse', languages: 'Sprachen', subject: 'Betreff' },
  it: { invoice: 'Fattura', number: 'Numero', date: 'Data', due: 'Scadenza', from: 'Da', to: 'Intestata a', item: 'Descrizione', qty: 'Q.tà', price: 'Prezzo unit.', amount: 'Importo', subtotal: 'Subtotale', tax: 'IVA', discount: 'Sconto', total: 'Totale', notes: 'Note', payment: 'Pagamento', certificate: 'Attestato', presented: 'Si attesta che', signature: 'Firma', contents: 'Indice', page: 'Pagina', of: 'di', contact: 'Contatti', skills: 'Competenze', languages: 'Lingue', subject: 'Oggetto' }
};

/** The printed words for a locale (the PDF fonts show Latin scripts, so other locales use English). */
export function labelsFor(lang, extra = {}) {
  const base = String(lang || 'en').slice(0, 2).toLowerCase();
  return { ...LABELS.en, ...(LABELS[base] || {}), ...extra };
}

/* ---------------- content ---------------- */

const ALERTS = { NOTE: 'info', TIP: 'tip', IMPORTANT: 'note', WARNING: 'warn', CAUTION: 'danger', SUCCESS: 'ok' };

/** Turns markdown extras into design blocks: alert quotes into callouts, chart and stats fences into charts and figures. */
export function enrichBlocks(blocks = []) {
  return blocks.map((b) => {
    if (b.type === 'quote' && b.blocks?.[0]?.type === 'paragraph') {
      const m = /^\[!(\w+)\]\s*([^\n]*)\n?([\s\S]*)$/.exec(b.blocks[0].text);
      if (m && ALERTS[m[1].toUpperCase()]) {
        const rest = [m[3], ...b.blocks.slice(1).map((x) => x.text || '')].filter((x) => x && x.trim()).join('\n\n');
        return { type: 'callout', tone: ALERTS[m[1].toUpperCase()], title: m[2].trim() || undefined, text: rest };
      }
    }
    if (b.type === 'code' && (b.lang === 'chart' || b.lang === 'stats')) {
      try {
        const spec = JSON.parse(b.text);
        if (b.lang === 'stats') return { type: 'stats', items: Array.isArray(spec) ? spec : spec.items || [] };
        return { type: 'chart', ...spec, kind: spec.kind || spec.type || 'bar' };
      } catch { return b; }
    }
    if (b.type === 'list') return { ...b, items: b.items.map((it) => (it.children ? { ...it, children: enrichBlocks(it.children) } : it)) };
    if (b.type === 'columns') return { ...b, columns: (b.columns || []).map(enrichBlocks) };
    return b;
  });
}

/**
 * The content a template renders: { title, subtitle, author, org, date, fields, blocks }.
 * @param {string|object} input markdown, a document or { markdown|blocks|text, title, subtitle, author, org, date, fields }
 */
export function normalizeInput(input, defaults = {}) {
  const src = typeof input === 'string' ? { markdown: input } : input || {};
  const doc = toDocument(src.blocks ? { blocks: src.blocks, title: src.title } : src.markdown != null ? { markdown: src.markdown, title: src.title } : src.text != null ? { text: src.text, title: src.title } : { blocks: [] });
  let blocks = enrichBlocks(doc.blocks);
  let title = src.title || doc.title || defaults.title || '';
  // The first level one heading is the title (it goes on the cover or the title block, not twice).
  const h1 = blocks.findIndex((b) => b.type === 'heading' && b.level === 1);
  if (h1 === 0 && (!src.title || plainText(blocks[0].text) === src.title)) {
    title = title || plainText(blocks[0].text);
    blocks = blocks.slice(1);
  }
  const fields = { ...(defaults.fields || {}), ...(src.fields || {}) };
  return {
    title: plainText(title),
    subtitle: src.subtitle ?? defaults.subtitle ?? '',
    author: src.author ?? defaults.author ?? '',
    org: src.org ?? defaults.org ?? '',
    date: src.date ?? defaults.date ?? '',
    lang: src.lang || defaults.lang || 'en',
    fields,
    blocks
  };
}

/* ---------------- shared pieces ---------------- */

/** Collects drawing commands made with the layout's drawing helpers on page i, without touching its content. */
function capture(L, i, fn) {
  const out = [];
  const page = L.pages[i];
  const saved = { at: L.at, fill: page.fill, tw: page.tw, fresh: L.fresh, y: L.y };
  L.at = i;
  page.fill = 'unset';
  page.tw = -1;
  L.op = (s) => out.push(s);
  try { fn(); } finally {
    delete L.op;
    L.at = saved.at;
    page.fill = saved.fill;
    page.tw = saved.tw;
    L.fresh = saved.fresh;
    L.y = saved.y;
  }
  return out.length ? ['q', ...out, 'Q'] : [];
}

/** Header and footer text with the page variables filled. */
function bandText(spec, vars) {
  if (!spec) return null;
  if (typeof spec === 'string') return { center: fillText(spec, vars) };
  const out = {};
  for (const k of ['left', 'center', 'right']) if (spec[k]) out[k] = fillText(spec[k], vars);
  if (spec.text) out[spec.align || 'center'] = fillText(spec.text, vars);
  return out;
}

function drawBand(L, T, spec, vars, y, ruleY) {
  const t = bandText(spec, vars);
  if (!t) return;
  const x = L.m.left;
  const w = L.pw - L.m.left - L.m.right;
  const o = { size: T.sizes.small, family: T.fonts.body, color: T.colors.muted, width: w };
  if (t.left) label(L, t.left, x, y, { ...o, align: 'left' });
  if (t.center) label(L, t.center, x, y, { ...o, align: 'center' });
  if (t.right) label(L, t.right, x, y, { ...o, align: 'right' });
  if (spec.rule && ruleY != null) L.rule(x, ruleY, x + w, ruleY, 0.5, T.colors.line);
}

/** A decorate() for headers and footers on the pages from `start` on. */
function headerFooter(T, meta, start, extra) {
  return (L, i) => {
    if (i < start) return [];
    const vars = { ...meta, n: String(i - start + 1), p: String(i + 1), total: String(L.pages.length - start) };
    return capture(L, i, () => {
      const top = T.headerOffset ? L.ph - T.headerOffset * CM - T.sizes.small * 0.75 : L.ph - Math.max(0.9 * CM, L.m.top * 0.45);
      if (T.header) drawBand(L, T, T.header, vars, top, top - T.sizes.small * 0.7);
      if (T.footer) drawBand(L, T, T.footer, vars, Math.max(0.8 * CM, L.m.bottom * 0.4), Math.max(0.8 * CM, L.m.bottom * 0.4) + T.sizes.small * 1.4);
      if (extra) extra(L, i, vars);
    });
  };
}

/** A page background painter for accent bars and side panels. */
function background(T, from = 0) {
  return (L, i) => {
    if (i < from) return;
    if (T.background && T.background !== '#ffffff') box(L, 0, 0, L.pw, L.ph, { fill: T.background });
    if (T.accentBar === 'top') box(L, 0, L.ph - 0.25 * CM, L.pw, 0.25 * CM, { fill: T.colors.primary });
    if (T.accentBar === 'left') box(L, 0, 0, 0.3 * CM, L.ph, { fill: T.colors.primary });
    if (T.accentBar === 'right') box(L, L.pw - 0.9 * CM, 0, 0.9 * CM, L.ph, { fill: T.colors.accent });
    if (T.accentBar === 'bottom') box(L, 0, 0, L.pw, 0.2 * CM, { fill: T.colors.accent });
  };
}

/** A paragraph of text centered or aligned inside an absolute frame (used on covers and certificates). */
function textAt(L, T, text, { x, y, w, size, bold = false, italic = false, family, color, align = 'left', lineSpacing = 1.15, upper: up = false }) {
  if (!text) return y;
  // Big type shrinks until its longest word fits the width (a word is never broken in the middle).
  const longest = Math.max(...String(up ? upper(text) : text).split(/\s+/).map((wd) => measureText(wd, family || T.fonts.body, size, bold, italic)));
  if (longest > w) size = Math.max(6, size * (w / longest) * 0.98);
  frame(L, { x, w, y }, () => {
    L.fresh = true;
    L.paragraph(parseInline(up ? upper(text) : text), { size, bold, italic, family: family || T.fonts.body, color: color ?? T.colors.text, align, lineSpacing, after: 0 });
  });
  return L.y;
}

/** A compact meta line: author, organization and date joined with a middle dot. */
const metaLine = (c) => [c.author, c.org, c.date].filter(Boolean).join('  ·  ');

/* ---------------- covers ---------------- */

function cover(L, T, c, style) {
  const pw = L.pw;
  const ph = L.ph;
  const mx = L.m.left;
  const w = pw - L.m.left - L.m.right;
  const C = T.colors;
  const display = T.sizes.display;
  if (style === 'full') {
    box(L, 0, 0, pw, ph, { fill: C.primary });
    box(L, mx, ph * 0.62, 1.6 * CM, 0.12 * CM, { fill: C.accent });
    let y = textAt(L, T, c.title, { x: mx, y: ph * 0.6, w, size: display, bold: true, family: T.fonts.heading, color: C.onPrimary, lineSpacing: 1.05 });
    y = textAt(L, T, c.subtitle, { x: mx, y: y - T.unit * 3, w: w * 0.85, size: T.sizes.h3, family: T.fonts.body, color: mix(C.onPrimary, C.primary, 0.25) });
    textAt(L, T, metaLine(c), { x: mx, y: L.m.bottom + T.sizes.body * 2, w, size: T.sizes.body, color: mix(C.onPrimary, C.primary, 0.3) });
  } else if (style === 'split') {
    const side = pw * 0.36;
    box(L, 0, 0, side, ph, { fill: C.primary });
    box(L, side, 0, 0.18 * CM, ph, { fill: C.accent });
    if (c.org) label(L, c.org, 1.2 * CM, ph - 2.2 * CM, { size: T.sizes.small, bold: true, color: C.onPrimary, upper: true, tracking: 1.2 });
    const x = side + 1.6 * CM;
    const tw = pw - x - L.m.right;
    let y = textAt(L, T, c.title, { x, y: ph * 0.62, w: tw, size: display * 0.9, bold: true, family: T.fonts.heading, color: C.heading, lineSpacing: 1.05 });
    y = textAt(L, T, c.subtitle, { x, y: y - T.unit * 3, w: tw, size: T.sizes.h4, color: C.muted });
    textAt(L, T, [c.author, c.date].filter(Boolean).join('  ·  '), { x, y: L.m.bottom + T.sizes.body * 2, w: tw, size: T.sizes.body, color: C.muted });
  } else if (style === 'abnt') {
    const f = c.fields;
    const o = { x: mx, w, size: T.sizes.body, bold: true, align: 'center', family: T.fonts.body, color: C.text };
    let y = textAt(L, T, c.org || f.institution, { ...o, y: L.top, upper: true });
    textAt(L, T, c.author, { ...o, y: Math.min(y - T.sizes.body * 4, L.top - 4 * CM), upper: true });
    y = textAt(L, T, c.title, { ...o, y: ph * 0.56, upper: true, lineSpacing: 1.5 });
    if (c.subtitle) textAt(L, T, c.subtitle, { ...o, bold: false, y: y - T.sizes.body * 0.5 });
    textAt(L, T, [f.city, f.year || String(c.date || '').slice(0, 4)].filter(Boolean).join('\n'), { ...o, y: L.m.bottom + T.sizes.body * 3.5 });
  } else if (style === 'apa') {
    const f = c.fields;
    const o = { x: mx, w, size: T.sizes.body, align: 'center', family: T.fonts.body, color: C.text, lineSpacing: T.lineSpacing };
    let y = textAt(L, T, c.title, { ...o, bold: true, y: ph * 0.72 });
    if (c.subtitle) y = textAt(L, T, c.subtitle, { ...o, bold: true, y });
    textAt(L, T, [c.author, c.org, f.course, f.instructor, c.date].filter(Boolean).join('\n'), { ...o, y: y - T.sizes.body * T.lineSpacing * 1.2 });
  } else if (style === 'minimal') {
    if (c.org) label(L, c.org, mx, L.top - T.sizes.small, { size: T.sizes.small, bold: true, color: C.accent, upper: true, tracking: 1.4 });
    let y = textAt(L, T, c.title, { x: mx, y: ph * 0.55, w: w * 0.9, size: display, bold: true, family: T.fonts.heading, color: C.heading, lineSpacing: 1.05 });
    L.rule(mx, y - T.unit * 3, mx + 2.4 * CM, y - T.unit * 3, 2.4, C.accent);
    y = textAt(L, T, c.subtitle, { x: mx, y: y - T.unit * 6, w: w * 0.8, size: T.sizes.h4, color: C.muted });
    textAt(L, T, [c.author, c.date].filter(Boolean).join('  ·  '), { x: mx, y: L.m.bottom + T.sizes.body * 2, w, size: T.sizes.body, color: C.muted });
  } else {
    // band: a colored band across the top third with the title in it.
    const bandH = ph * 0.42;
    box(L, 0, ph - bandH, pw, bandH, { fill: C.primary });
    box(L, 0, ph - bandH - 0.15 * CM, pw, 0.15 * CM, { fill: C.accent });
    if (c.org) label(L, c.org, mx, ph - 2 * CM, { size: T.sizes.small, bold: true, color: C.onPrimary, upper: true, tracking: 1.4 });
    const y = textAt(L, T, c.title, { x: mx, y: ph - bandH * 0.45, w: w * 0.92, size: display, bold: true, family: T.fonts.heading, color: C.onPrimary, lineSpacing: 1.05 });
    textAt(L, T, c.subtitle, { x: mx, y: Math.min(y - T.unit * 2, ph - bandH - 1.2 * CM), w: w * 0.85, size: T.sizes.h4, color: y - T.unit * 2 > ph - bandH ? mix(C.onPrimary, C.primary, 0.25) : C.muted });
    textAt(L, T, metaLine(c), { x: mx, y: L.m.bottom + T.sizes.body * 2, w, size: T.sizes.body, color: C.muted });
  }
  L.fresh = false;
}

/** The ABNT title page (folha de rosto): author, title, the nature of the work on the right half, city and year. */
function titlePage(L, T, c) {
  const f = c.fields;
  const w = L.contentWidth;
  const o = { x: L.m.left, w, size: T.sizes.body, align: 'center', family: T.fonts.body, color: T.colors.text };
  textAt(L, T, c.author, { ...o, bold: true, y: L.top, upper: true });
  let y = textAt(L, T, c.title, { ...o, bold: true, y: L.ph * 0.62, upper: true, lineSpacing: 1.5 });
  if (c.subtitle) y = textAt(L, T, c.subtitle, { ...o, y: y - 4 });
  const nature = [f.nature, f.advisor ? `${f.advisorLabel || 'Orientador(a)'}: ${f.advisor}` : ''].filter(Boolean).join('\n\n');
  textAt(L, T, nature, { x: L.m.left + w / 2, w: w / 2, size: T.sizes.small, y: y - 2 * CM, align: 'justify', lineSpacing: 1.0 });
  textAt(L, T, [f.city, f.year || String(c.date || '').slice(0, 4)].filter(Boolean).join('\n'), { ...o, bold: true, y: L.m.bottom + T.sizes.body * 3.5 });
  L.fresh = false;
}

/** The title block at the top of the first body page when there is no cover. */
function titleBlock(L, T, c) {
  if (!c.title) return;
  const C = T.colors;
  if (c.org) { label(L, c.org, L.m.left, L.y - T.sizes.small, { size: T.sizes.small, bold: true, color: C.accent, upper: true, tracking: 1.2 }); L.y -= T.sizes.small * 2.2; }
  L.fresh = false;
  L.paragraph(parseInline(c.title), { size: T.sizes.h1 * 1.15, bold: true, family: T.fonts.heading, color: C.heading, lineSpacing: 1.05, after: T.unit * 1.5 });
  if (c.subtitle) L.paragraph(parseInline(c.subtitle), { size: T.sizes.h4, family: T.fonts.body, color: C.muted, lineSpacing: 1.15, after: T.unit });
  const meta = metaLine({ ...c, org: '' });
  if (meta) L.paragraph([{ text: meta }], { size: T.sizes.small, color: C.muted, after: T.unit * 2 });
  L.rule(L.m.left, L.y, L.m.left + 2 * CM, L.y, 2, C.accent);
  L.y -= T.unit * 6;
}

/** Makes the layout flow its text in two columns: a page break first moves to the right column. */
function twoColumns(L, T) {
  const gap = T.unit * 6;
  const full = { left: L.m.left, right: L.m.right };
  const colW = (L.pw - full.left - full.right - gap) / 2;
  const real = L.newPage.bind(L);
  let col = 0;
  let colTop = L.y;
  const setCol = (k) => { col = k; L.m.left = full.left + k * (colW + gap); L.m.right = L.pw - L.m.left - colW; };
  setCol(0);
  L.newPage = (opts) => {
    if (col === 0 && L.at == null) { setCol(1); L.y = colTop; L.fresh = true; return; }
    setCol(0);
    real(opts);
    colTop = L.y;
  };
  return { restore: () => { delete L.newPage; L.m.left = full.left; L.m.right = full.right; } };
}

/* ---------------- kinds ---------------- */

function renderDocument(L, T, c, ctx) {
  const style = T.cover;
  let start = 0;
  if (style && style !== 'none') {
    cover(L, T, c, style);
    L.newPage();
    start = 1;
    if (style === 'abnt' && c.fields.nature) { titlePage(L, T, c); L.newPage(); start = 2; }
  } else titleBlock(L, T, c);
  const cols = T.columns === 2 ? twoColumns(L, T) : null;
  renderDesign(L, T, c.blocks, { toc: ctx.toc, tocTitle: ctx.labels.contents });
  cols?.restore();
  return start;
}

const SIDEBAR_HEADINGS = /^(contact|contato|contacto|kontakt|contatti|skills|habilidades|compet[eê]ncias|comp[ée]tences|kenntnisse|competenze|languages|idiomas|langues|sprachen|lingue|links|interests|interesses|intereses|tools|ferramentas|herramientas|certifications|certifica[cç][oõ]es|education|forma[cç][aã]o|formaci[oó]n)\b/i;

/** Splits resume content: sections with sidebar headings go to the sidebar. */
export function splitResume(blocks) {
  const side = [];
  const main = [];
  let target = main;
  for (const b of blocks) {
    if (b.type === 'heading' && b.level <= 2) target = SIDEBAR_HEADINGS.test(plainText(b.text).trim()) ? side : main;
    target.push(b.type === 'heading' ? { ...b, level: Math.max(2, b.level) } : b);
  }
  return { side, main };
}

/** A one column resume (layout.sidebar 'none'): centered name and contact line, ruled section headings. */
function renderResumeSingle(L, T, c, ctx) {
  const C = T.colors;
  const f = c.fields;
  const name = c.title || f.name || '';
  const x = L.m.left;
  const w = L.contentWidth;
  if (name) L.paragraph(parseInline(name), { size: T.sizes.display * 0.75, bold: true, family: T.fonts.heading, color: C.heading, align: 'center', lineSpacing: 1.0, after: T.unit * 1.5 });
  if (c.subtitle || f.role) L.paragraph(parseInline(c.subtitle || f.role), { size: T.sizes.h4, family: T.fonts.body, color: C.accent, align: 'center', after: T.unit });
  const contact = [f.email, f.phone, f.location, f.website, ...(f.links || [])].filter(Boolean).join('  |  ');
  if (contact) L.paragraph([{ text: contact }], { size: T.sizes.small, family: T.fonts.body, color: C.muted, align: 'center', after: T.unit * 2 });
  if (f.summary) L.paragraph(parseInline(f.summary), bodyStyle(T, {}, { indentFirst: 0, after: T.unit * 2 }));
  L.rule(x, L.y, x + w, L.y, 0.8, C.primary);
  L.y -= T.unit * 2;
  const extra = [];
  if (f.skills?.length) extra.push({ type: 'heading', level: 2, text: ctx.labels.skills }, { type: 'paragraph', text: f.skills.join(', ') });
  if (f.languages?.length) extra.push({ type: 'heading', level: 2, text: ctx.labels.languages }, { type: 'paragraph', text: f.languages.join(', ') });
  const blocks = [...c.blocks, ...extra].map((b) => (b.type === 'heading' ? { ...b, level: Math.max(2, b.level) } : b));
  renderDesign(L, { ...T, headingStyle: T.headingStyle === 'plain' ? 'rule' : T.headingStyle, headingCase: 'upper' }, blocks, {});
  return 0;
}

function renderResume(L, T, c, ctx) {
  if (T.sidebar === 'none') return renderResumeSingle(L, T, c, ctx);
  const C = T.colors;
  const sideW = (T.sidebar?.width || 6.2) * CM;
  const sideLeft = T.sidebar?.side !== 'right';
  const pad = 0.9 * CM;
  const f = c.fields;
  const { side, main } = splitResume(c.blocks);
  const contact = [f.email, f.phone, f.location, f.website, ...(f.links || [])].filter(Boolean);
  const sideBlocks = [];
  if (contact.length) sideBlocks.push({ type: 'heading', level: 2, text: ctx.labels.contact }, { type: 'list', ordered: false, items: contact.map((t) => ({ text: String(t) })) });
  if (f.skills?.length) sideBlocks.push({ type: 'heading', level: 2, text: ctx.labels.skills }, { type: 'list', ordered: false, items: f.skills.map((t) => ({ text: String(t) })) });
  if (f.languages?.length) sideBlocks.push({ type: 'heading', level: 2, text: ctx.labels.languages }, { type: 'list', ordered: false, items: f.languages.map((t) => ({ text: String(t) })) });
  sideBlocks.push(...side);
  const sideX = sideLeft ? 0 : L.pw - sideW;
  const mainX = sideLeft ? sideW + pad : L.m.left;
  const mainW = L.pw - sideW - pad - (sideLeft ? L.m.right : L.m.left);
  const dark = T.sidebar?.fill !== 'light';
  const sideFill = dark ? C.primary : C.surface;
  const ST = { ...T, headingStyle: 'caps', colors: { ...C, text: dark ? C.onPrimary : C.text, heading: dark ? C.onPrimary : C.heading, muted: dark ? mix(C.onPrimary, sideFill, 0.3) : C.muted, accent: dark ? mix(C.accent, '#ffffff', 0.2) : C.accent, line: dark ? mix(C.onPrimary, sideFill, 0.7) : C.line } };
  L.onPage = (lay) => box(lay, sideX, 0, sideW, lay.ph, { fill: sideFill });
  L.onPage(L, 0);
  L.fresh = true;
  // Initials badge and name in the sidebar.
  const name = c.title || f.name || '';
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const top = L.ph - L.m.top;
  if (initials) {
    const r = 1.25 * CM;
    circle(L, sideX + sideW / 2, top - r, r, { fill: dark ? mix(C.primary, '#ffffff', 0.16) : C.primary });
    label(L, initials, sideX, top - r - T.sizes.h2 * 0.36, { size: T.sizes.h2, bold: true, family: T.fonts.heading, color: dark ? C.onPrimary : C.onPrimary, align: 'center', width: sideW });
  }
  frame(L, { x: sideX + pad * 0.8, w: sideW - pad * 1.6, y: top - (initials ? 2.5 * CM + T.unit * 4 : 0) }, () => {
    L.fresh = true;
    renderDesign(L, ST, sideBlocks, {});
  });
  const sideEnd = { page: L.pageIndex, y: L.y };
  // The main column on the first page.
  L.at = 0;
  L.fresh = true;
  frame(L, { x: mainX, w: mainW, y: top }, () => {
    L.paragraph(parseInline(name), { size: T.sizes.display * 0.8, bold: true, family: T.fonts.heading, color: C.heading, lineSpacing: 1.0, after: T.unit });
    if (c.subtitle || f.role) L.paragraph(parseInline(c.subtitle || f.role), { size: T.sizes.h4, color: C.accent, family: T.fonts.body, after: T.unit * 2 });
    if (f.summary) L.paragraph(parseInline(f.summary), bodyStyle(T, {}, { color: C.muted, after: T.unit * 2, indentFirst: 0 }));
    L.rule(L.m.left, L.y, L.m.left + mainW, L.y, 0.6, C.line);
    L.y -= T.unit * 2;
    renderDesign(L, { ...T, headingStyle: T.headingStyle === 'plain' ? 'caps' : T.headingStyle }, main, {});
  });
  if (L.pageIndex === L.pages.length - 1) L.at = null;
  if (sideEnd.page > L.pageIndex) L.at = null;
  return 0;
}

const money = (v, currency, lang) => {
  try {
    return new Intl.NumberFormat(lang || 'en', { style: 'currency', currency: currency || 'USD' }).format(v).replace(/[  ]/g, ' ');
  } catch { return `${currency || ''} ${Number(v).toFixed(2)}`.trim(); }
};

/** Invoice totals from items: { subtotal, tax, discount, total } (tax and discount as rates or amounts). */
export function invoiceTotals(items = [], o = {}) {
  const subtotal = items.reduce((a, it) => a + (Number(it.qty ?? 1) || 0) * (Number(it.price ?? it.amount ?? 0) || 0), 0);
  const discount = o.discountRate ? subtotal * Number(o.discountRate) : Number(o.discount || 0);
  const tax = o.taxRate ? (subtotal - discount) * Number(o.taxRate) : Number(o.tax || 0);
  const r = (x) => Math.round(x * 100) / 100;
  return { subtotal: r(subtotal), discount: r(discount), tax: r(tax), total: r(subtotal - discount + tax) };
}

function partyBlock(L, T, title, p, x, w, y) {
  label(L, title, x, y, { size: T.sizes.small, bold: true, color: T.colors.accent, upper: true, tracking: 1 });
  const lines = typeof p === 'string' ? p.split('\n') : [p?.name, ...(p?.lines || p?.address || [])].flat().filter(Boolean);
  return textAt(L, T, lines.join('\n'), { x, y: y - T.unit * 2, w, size: T.sizes.body, color: T.colors.text, lineSpacing: 1.25 });
}

function renderInvoice(L, T, c, ctx) {
  const C = T.colors;
  const f = c.fields;
  const lb = ctx.labels;
  const x = L.m.left;
  const w = L.contentWidth;
  const top = L.y;
  const lang = c.lang;
  const cur = f.currency || 'USD';
  // Header: who issues it on the left, the word Invoice and its numbers on the right.
  const from = f.from || { name: c.org || c.author };
  label(L, (typeof from === 'string' ? from.split('\n')[0] : from.name) || '', x, top - T.sizes.h2, { size: T.sizes.h2, bold: true, family: T.fonts.heading, color: C.heading });
  label(L, c.title || lb.invoice, x, top - T.sizes.h1, { size: T.sizes.h1, bold: true, family: T.fonts.heading, color: C.primary, upper: true, tracking: 2, align: 'right', width: w });
  const meta = [[lb.number, f.number], [lb.date, f.date || c.date], [lb.due, f.due]].filter((r) => r[1]);
  let my = top - T.sizes.h1 - T.unit * 4;
  for (const [k, v] of meta) {
    label(L, k, x + w * 0.55, my, { size: T.sizes.small, color: C.muted, width: w * 0.25 });
    label(L, String(v), x, my, { size: T.sizes.small, bold: true, color: C.text, align: 'right', width: w });
    my -= T.sizes.small * 1.7;
  }
  const fromRest = typeof from === 'string' ? from.split('\n').slice(1).join('\n') : (from.lines || from.address || []).join('\n');
  let ly = textAt(L, T, fromRest, { x, y: top - T.sizes.h2 - T.unit * 2, w: w * 0.5, size: T.sizes.small, color: C.muted, lineSpacing: 1.3 });
  const py = Math.min(ly, my) - T.unit * 6;
  const yTo = partyBlock(L, T, lb.to, f.to || '', x, w * 0.45, py);
  L.y = yTo - T.unit * 6;
  L.fresh = false;
  // Items.
  const items = Array.isArray(f.items) ? f.items : [];
  if (items.length) {
    const rows = [[lb.item, lb.qty, lb.price, lb.amount], ...items.map((it) => {
      const q = Number(it.qty ?? 1) || 0;
      const p = Number(it.price ?? it.amount ?? 0) || 0;
      return [String(it.description ?? it.item ?? ''), String(q), money(p, cur, lang), money(q * p, cur, lang)];
    })].map((r) => r.map((cell) => parseInline(cell)));
    L.table(rows, { header: true, align: [null, 'right', 'right', 'right'], widths: [w * 0.52, w * 0.1, w * 0.19, w * 0.19], size: T.sizes.body, lineSpacing: 1.2, style: tableStyle({ ...T, tableStyle: T.tableStyle === 'lines' ? 'solid' : T.tableStyle }) });
    const tt = invoiceTotals(items, f);
    const lines = [[lb.subtotal, tt.subtotal], ...(tt.discount ? [[lb.discount, -tt.discount]] : []), ...(tt.tax || f.taxRate ? [[`${lb.tax}${f.taxRate ? ` (${Math.round(f.taxRate * 1000) / 10}%)` : ''}`, tt.tax]] : [])];
    L.y -= T.unit * 2;
    const tx = x + w * 0.55;
    const tw = w * 0.45;
    L.ensure(lines.length * T.sizes.body * 1.8 + T.sizes.h3 * 2.4);
    for (const [k, v] of lines) {
      label(L, k, tx + 6, L.y - T.sizes.body, { size: T.sizes.body, color: C.muted });
      label(L, money(v, cur, lang), tx, L.y - T.sizes.body, { size: T.sizes.body, color: C.text, align: 'right', width: tw - 6 });
      L.y -= T.sizes.body * 1.8;
    }
    const th = T.sizes.h3 * 2.2;
    box(L, tx, L.y - th, tw, th, { fill: C.primary, radius: T.radius });
    label(L, lb.total, tx + 8, L.y - th / 2 - T.sizes.h4 * 0.35, { size: T.sizes.h4, bold: true, color: C.onPrimary });
    label(L, money(tt.total, cur, lang), tx, L.y - th / 2 - T.sizes.h3 * 0.35, { size: T.sizes.h3, bold: true, color: C.onPrimary, align: 'right', width: tw - 8 });
    L.y -= th + T.unit * 6;
    L.fresh = false;
  }
  renderDesign(L, T, c.blocks, {});
  if (f.notes || f.payment) {
    renderDesign(L, T, [
      ...(f.payment ? [{ type: 'callout', tone: 'info', title: lb.payment, text: String(f.payment) }] : []),
      ...(f.notes ? [{ type: 'callout', tone: 'note', title: lb.notes, text: String(f.notes) }] : [])
    ], {});
  }
  return 0;
}

/** Slides from the content: input.slides, or one slide per level 1 or 2 heading. */
export function slidesFrom(c) {
  if (Array.isArray(c.fields.slides) && c.fields.slides.length) {
    return c.fields.slides.map((s) => ({ title: s.title || '', blocks: s.blocks || [...(s.text ? [{ type: 'paragraph', text: s.text }] : []), ...(s.bullets?.length ? [{ type: 'list', ordered: false, items: s.bullets.map((t) => ({ text: String(t) })) }] : [])], notes: s.notes || '' }));
  }
  const slides = [];
  let cur = null;
  for (const b of c.blocks) {
    if (b.type === 'heading' && b.level <= 2) { cur = { title: plainText(b.text).replace(/^(slide|slides|diapositivo|diapositiva|folie|diapo)\s*\d*\s*[:.)-]?\s*/i, ''), blocks: [], notes: '' }; slides.push(cur); continue; }
    if (b.type === 'pagebreak') { cur = null; continue; }
    if (!cur) { cur = { title: '', blocks: [], notes: '' }; slides.push(cur); }
    if (b.type === 'paragraph' && /^(notes?|notas?|notizen)\s*:/i.test(b.text)) { cur.notes = b.text.replace(/^[^:]+:\s*/, ''); continue; }
    cur.blocks.push(b);
  }
  return slides;
}

function renderSlides(L, T, c, ctx) {
  const C = T.colors;
  const big = { ...T, sizes: { ...T.sizes, body: T.sizes.body * 1.45, small: T.sizes.small * 1.3, h3: T.sizes.h3 * 1.3, h4: T.sizes.h4 * 1.3 }, align: 'left', indentFirst: 0, paragraphAfter: T.unit * 3 };
  // Title slide.
  box(L, 0, 0, L.pw, L.ph, { fill: C.primary });
  box(L, L.m.left, L.ph * 0.6, 1.8 * CM, 0.14 * CM, { fill: C.accent });
  const y = textAt(L, T, c.title, { x: L.m.left, y: L.ph * 0.57, w: L.contentWidth * 0.85, size: T.sizes.display, bold: true, family: T.fonts.heading, color: C.onPrimary, lineSpacing: 1.05 });
  textAt(L, T, c.subtitle || metaLine(c), { x: L.m.left, y: y - T.unit * 3, w: L.contentWidth * 0.8, size: T.sizes.h3, color: mix(C.onPrimary, C.primary, 0.25) });
  L.onPage = (lay) => {
    box(lay, 0, lay.ph - 0.22 * CM, lay.pw, 0.22 * CM, { fill: C.primary });
    box(lay, 0, 0, lay.pw, 0.12 * CM, { fill: C.accent });
  };
  ctx.slides = [];
  for (const s of slidesFrom(c)) {
    L.newPage();
    ctx.slides.push({ page: L.pageIndex, notes: s.notes });
    if (s.title) {
      L.paragraph(parseInline(s.title), { size: T.sizes.h1 * 1.1, bold: true, family: T.fonts.heading, color: C.heading, lineSpacing: 1.05, after: T.unit * 2 });
      L.rule(L.m.left, L.y, L.m.left + 1.6 * CM, L.y, 2.2, C.accent);
      L.y -= T.unit * 5;
    }
    renderDesign(L, big, s.blocks, {});
  }
  return 1;
}

function renderFlyer(L, T, c) {
  const C = T.colors;
  const f = c.fields;
  const bandH = L.ph * 0.4;
  box(L, 0, L.ph - bandH, L.pw, bandH, { fill: C.primary });
  box(L, L.pw * 0.62, L.ph - bandH, L.pw * 0.38, bandH, { fill: mix(C.primary, '#ffffff', 0.12) });
  circle(L, L.pw * 0.86, L.ph - bandH * 0.35, bandH * 0.32, { fill: C.accent });
  if (c.org) label(L, c.org, L.m.left, L.ph - 1.8 * CM, { size: T.sizes.small, bold: true, color: C.onPrimary, upper: true, tracking: 1.6 });
  let y = textAt(L, T, c.title, { x: L.m.left, y: L.ph - bandH * 0.3, w: L.pw * 0.58 - L.m.left, size: T.sizes.display * 1.1, bold: true, family: T.fonts.heading, color: C.onPrimary, lineSpacing: 1.0 });
  textAt(L, T, c.subtitle, { x: L.m.left, y: y - T.unit * 2, w: L.pw * 0.55 - L.m.left, size: T.sizes.h4, color: mix(C.onPrimary, C.primary, 0.2) });
  if (f.when) label(L, f.when, L.pw * 0.62, L.ph - bandH * 0.35 - T.sizes.h4 * 0.35, { size: T.sizes.h4, bold: true, color: C.onAccent, align: 'center', width: L.pw * 0.48 });
  L.y = L.ph - bandH - 1.2 * CM;
  L.fresh = true;
  const ctaH = (f.cta || f.contact) ? 3 * CM : 0;
  const bottom = L.m.bottom;
  L.m.bottom = bottom + ctaH;
  renderDesign(L, { ...T, sizes: { ...T.sizes, body: T.sizes.body * 1.15 } }, c.blocks, {});
  L.m.bottom = bottom;
  if (ctaH) {
    const pi = L.pageIndex;
    L.at = pi;
    box(L, L.m.left, bottom, L.contentWidth, ctaH - 0.6 * CM, { fill: C.surface, radius: T.radius + 2 });
    box(L, L.m.left, bottom, 0.18 * CM, ctaH - 0.6 * CM, { fill: C.accent });
    if (f.cta) label(L, f.cta, L.m.left + 0.8 * CM, bottom + ctaH - 1.55 * CM, { size: T.sizes.h3, bold: true, family: T.fonts.heading, color: C.heading });
    if (f.contact) label(L, f.contact, L.m.left + 0.8 * CM, bottom + 0.7 * CM, { size: T.sizes.body, color: C.muted });
    L.at = pi === L.pages.length - 1 ? null : pi;
  }
  return 0;
}

function renderCertificate(L, T, c, ctx) {
  const C = T.colors;
  const f = c.fields;
  const lb = ctx.labels;
  const pw = L.pw;
  const ph = L.ph;
  const m = 1.1 * CM;
  box(L, m, m, pw - 2 * m, ph - 2 * m, { stroke: C.primary, width: 2.4 });
  box(L, m + 6, m + 6, pw - 2 * m - 12, ph - 2 * m - 12, { stroke: C.accent, width: 0.8 });
  box(L, pw / 2 - 1.5 * CM, ph - m - 0.08 * CM, 3 * CM, 0.16 * CM, { fill: C.accent });
  const cx = 2.5 * CM;
  const w = pw - 2 * cx;
  const center = { x: cx, w, align: 'center' };
  if (c.org) label(L, c.org, cx, ph - 3 * CM, { size: T.sizes.small, bold: true, color: C.muted, upper: true, tracking: 2, align: 'center', width: w });
  label(L, c.title || lb.certificate, cx, ph - 4.6 * CM, { size: T.sizes.display, bold: true, family: T.fonts.heading, color: C.primary, upper: true, tracking: 3, align: 'center', width: w });
  if (c.subtitle) label(L, c.subtitle, cx, ph - 5.6 * CM, { size: T.sizes.h4, family: T.fonts.body, color: C.accent, upper: true, tracking: 1.5, align: 'center', width: w });
  label(L, f.presented || lb.presented, cx, ph * 0.56, { size: T.sizes.body, italic: true, color: C.muted, align: 'center', width: w });
  const nameY = ph * 0.56 - T.sizes.display * 1.5;
  label(L, f.recipient || c.author || '', cx, nameY, { size: T.sizes.display * 1.05, family: 'Times', italic: true, bold: true, color: C.heading, align: 'center', width: w });
  L.rule(pw / 2 - 6 * CM, nameY - 10, pw / 2 + 6 * CM, nameY - 10, 0.8, C.accent);
  const text = f.reason || c.blocks.filter((b) => b.type === 'paragraph').map((b) => b.text).join(' ');
  textAt(L, T, text, { ...center, x: cx + 2 * CM, w: w - 4 * CM, y: nameY - 22, size: T.sizes.body * 1.05, color: C.text, lineSpacing: 1.35 });
  const signers = (f.signatures || [{ name: c.author || '', role: lb.signature }]).slice(0, 3);
  const sw = 6 * CM;
  const gap = (w - signers.length * sw) / (signers.length + 1);
  signers.forEach((s, i) => {
    const sx = cx + gap + i * (sw + gap);
    const sy = 3.3 * CM;
    L.rule(sx, sy, sx + sw, sy, 0.7, C.text);
    label(L, s.name || '', sx, sy - T.sizes.body * 1.3, { size: T.sizes.body, bold: true, color: C.text, align: 'center', width: sw });
    label(L, s.role || '', sx, sy - T.sizes.body * 2.6, { size: T.sizes.small, color: C.muted, align: 'center', width: sw });
  });
  if (c.date || f.date) label(L, String(f.date || c.date), cx, 1.75 * CM, { size: T.sizes.small, color: C.muted, align: 'center', width: w });
  L.fresh = false;
  return 0;
}

function renderLetter(L, T, c, ctx) {
  const C = T.colors;
  const f = c.fields;
  const x = L.m.left;
  const w = L.contentWidth;
  const top = L.y;
  label(L, c.org || c.author || '', x, top - T.sizes.h2, { size: T.sizes.h2, bold: true, family: T.fonts.heading, color: C.heading });
  const contact = [f.address, f.phone, f.email, f.website].filter(Boolean).join('  ·  ');
  if (contact) label(L, contact, x, top - T.sizes.h2 - T.sizes.small * 2, { size: T.sizes.small, color: C.muted });
  L.y = top - T.sizes.h2 - T.sizes.small * 3.2;
  L.rule(x, L.y, x + w, L.y, 1.4, C.primary);
  L.rule(x, L.y - 2.5, x + w * 0.25, L.y - 2.5, 1.4, C.accent);
  L.y -= 1.2 * CM;
  L.fresh = false;
  if (c.date || f.date) { label(L, String(f.date || c.date), x, L.y - T.sizes.body, { size: T.sizes.body, color: C.text, align: 'right', width: w }); L.y -= T.sizes.body * 2.4; }
  if (f.to) { L.y = textAt(L, T, Array.isArray(f.to) ? f.to.join('\n') : String(f.to), { x, y: L.y, w: w * 0.6, size: T.sizes.body, color: C.text, lineSpacing: 1.3 }) - T.unit * 5; }
  if (f.subject || c.title) L.paragraph([{ text: `${f.subject ? '' : ''}${f.subject || c.title}`, b: true }], { size: T.sizes.body * 1.05, family: T.fonts.body, color: C.heading, after: T.unit * 4 });
  L.fresh = false;
  renderDesign(L, { ...T, sectionBefore: T.unit * 3 }, c.blocks, {});
  if (f.closing || f.signature) {
    L.space(T.unit * 2);
    if (f.closing) L.paragraph(parseInline(String(f.closing)), bodyStyle(T, {}, { after: T.unit * 10, indentFirst: 0 }));
    L.ensure(T.sizes.body * 4);
    L.rule(x, L.y, x + 5.5 * CM, L.y, 0.6, C.line);
    L.y -= T.sizes.body * 1.4;
    if (f.signature) L.paragraph([{ text: String(f.signature), b: true }], { size: T.sizes.body, color: C.text, after: 2 });
    if (f.role) L.paragraph([{ text: String(f.role) }], { size: T.sizes.small, color: C.muted, after: 0 });
  }
  return 0;
}

const RENDER = { document: renderDocument, resume: renderResume, invoice: renderInvoice, slides: renderSlides, flyer: renderFlyer, certificate: renderCertificate, letter: renderLetter };

/** The kind of a template (from its kind or category). */
export const kindOf = (tpl) => (KINDS.includes(tpl?.kind) ? tpl.kind : KIND_OF[tpl?.category] || 'document');

/**
 * Lays out content with a template.
 * @param {object} tpl a template
 * @param {string|object} [input] the content (the template's sample when missing)
 * @param {{ lang?: string, labels?: object }} [opts]
 * @returns {{ layout: import('./pdf.js').Layout, content: object, kind: string, bodyStart: number, slides?: object[] }}
 */
export function layoutTemplate(tpl, input, opts = {}) {
  const kind = kindOf(tpl);
  const sizeOf = kind === 'slides' ? { ...tpl, orientation: 'portrait', page: [841.89, 473.56] } : kind === 'certificate' ? { ...tpl, orientation: 'landscape' } : tpl;
  const T = resolveTokens(sizeOf);
  if (Array.isArray(sizeOf.page)) T.page = sizeOf.page;
  if (kind === 'slides') T.margins = { top: 1.6, right: 1.8, bottom: 1.2, left: 1.8 };
  if (kind === 'resume') T.margins = { ...T.margins, top: Math.min(T.margins.top, 1.6), bottom: Math.min(T.margins.bottom, 1.6), right: Math.min(T.margins.right, 1.6) };
  const c = normalizeInput(input ?? tpl.sample ?? '', { lang: opts.lang });
  if (opts.lang) c.lang = opts.lang;
  const labels = labelsFor(c.lang, { ...(tpl.labels || {}), ...(opts.labels || {}) });
  const ctx = { labels, toc: null };
  const meta = { title: c.title, author: c.author, org: c.org, date: c.date, page: labels.page, of: labels.of };
  T.headerOffset = Number(tpl.layout?.headerOffset) || 0;
  if (['flyer', 'certificate', 'resume', 'letter'].includes(kind) && tpl.layout?.footer === undefined) T.footer = null;
  const hasCover = kind === 'document' && T.cover && T.cover !== 'none';
  const start = hasCover ? (T.cover === 'abnt' && c.fields.nature ? 2 : 1) : kind === 'slides' ? 1 : 0;
  const build = (toc) => {
    ctx.toc = toc;
    const L = designLayout(T, {
      onPage: ['document', 'letter', 'invoice'].includes(kind) ? (lay, i) => { if (i >= start) background(T)(lay, i); } : null,
      decorate: headerFooter(T, meta, start)
    });
    L.numberOf = (i) => i - start + 1;
    RENDER[kind](L, T, c, ctx);
    return L;
  };
  const L = kind === 'document' ? layoutWithToc(c.blocks, build) : build(null);
  return { layout: L, content: c, kind, bodyStart: start, slides: ctx.slides, tokens: T };
}

/**
 * A designed PDF from a template and content.
 * @returns {{ bytes: Uint8Array, pages: number, notes: string[], layout: object, kind: string, slides?: object[] }}
 */
export function templatePdf(tpl, input, opts = {}) {
  const r = layoutTemplate(tpl, input, opts);
  const bytes = r.layout.toPdf({ title: r.content.title || tpl.name, author: r.content.author || undefined, subject: tpl.name, lang: r.content.lang });
  return { bytes, pages: r.layout.pages.length, notes: layoutNotes(r.layout), layout: r.layout, kind: r.kind, slides: r.slides };
}

/**
 * SVG previews of the first pages of a template with content (its sample by default).
 * @returns {{ pages: number, svgs: string[] }}
 */
export function templatePreview(tpl, input, opts = {}) {
  const r = layoutTemplate(tpl, input, opts);
  const n = Math.min(r.layout.pages.length, opts.pages || 1);
  return { pages: r.layout.pages.length, svgs: Array.from({ length: n }, (_, i) => pageSvg(r.layout, i, { width: opts.width })) };
}

export { heading, labelWidth, parseMarkdown };
