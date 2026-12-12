// The three editor models (document, workbook, deck), shared by the importers, the exporters and the
// editors in ui/docs. Import free so the browser loads the same file (served at /api/docs/lib/model.js).
//
// Run:   { text, b?, i?, u?, s? (strike), color?: '#rrggbb', hl?: '#rrggbb', size?: pt, font?, link?, sup?, sub? }
// Doc:   { kind: 'doc', title, theme, page: { size: 'A4'|'Letter', landscape?, margins: { t, r, b, l } (cm), numbers?: 'top-right'|'bottom-center' },
//          header?: Run[], footer?: Run[], blocks: Block[] }
//   Block: { t: 'p', style?: 'normal'|'title'|'subtitle'|'h1'..'h6'|'quote'|'code', align?, list?: { type: 'bullet'|'number', level }, runs,
//            line?: line spacing multiple (1.5 for ABNT), indent?: first line indent in cm }
//          { t: 'table', rows: Array<Array<{ runs, fill?, align?, colspan?, rowspan? }>>, header?: boolean, widths?: number[] }
//          { t: 'image', src: 'data:...', w?, h? (pt), alt?, align? }
//          { t: 'pagebreak' } | { t: 'hr' } | { t: 'toc' }
// Book:  { kind: 'sheet', title, theme, sheets: [{ name, cells: { A1: { v, f?, s? } }, cols: { 0: widthChars },
//          rows: { 0: heightPt }, merges: ['A1:B2'], freeze?: { rows, cols }, charts: Chart[],
//          cond?: [{ range: 'B2:B20', rule, a?, b?, fill?, color?, bold?, from?, to? }] }] }
//          (rule: gt, lt, between, eq, ne, contains, dup, empty, notEmpty, scale (from, to colors) or bar (fill))
//   Cell style s: { b, i, u, color, fill, align: 'left'|'center'|'right', fmt: numFmt, size, font, wrap, border: true }
//   Chart: { id, type: 'bar'|'col'|'line'|'pie'|'area'|'scatter', title, range: 'A1:C6', at: { c, r, w, h } (px) }
// Deck:  { kind: 'deck', title, theme, size: { w: 960, h: 540 }, slides: Slide[] }
//   Slide: { id, layout, bg?, elements: El[], notes, transition?: { type, dur } }
//   El:    { id, type: 'text'|'shape'|'image'|'table'|'chart', x, y, w, h, rot?, role?: 'title'|'subtitle'|'body',
//            anim?: { type: 'appear'|'fade'|'fly'|'zoom'|'wipe', order }, ... }
//     text:  { paras: Para[], fill?, line?, valign?: 'top'|'middle'|'bottom', size? (default pt) }
//     shape: { shape: 'rect'|'roundRect'|'ellipse'|'triangle'|'diamond'|'rightArrow'|'star5'|'line'|'hexagon'|'chevron', fill?, line?: { color, width }, paras? }
//     image: { src, alt? }    table: { rows: Array<Array<{ runs, fill? }>>, header? }
//     chart: { chart: 'bar'|'col'|'line'|'pie'|'area', title?, categories: string[], series: [{ name, values: number[] }] }
//   Para:  { runs, align?, level?, bullet?: boolean|'number', size? }
//   Units: deck coordinates are CSS pixels of a 960 px wide slide, 540 high for 16:9 (720 for 4:3);
//   1 px = 9525 EMU = 0.75 pt. bg: '#rrggbb' or an image data URL.

export const DECK_W = 960;
export const DECK_H = 540;
export const EMU_PER_PX = 12700 * 0.75;

let seq = 0;
/** A short unique id. */
export const uid = (p = 'e') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Runs of plain text. */
export const runsOf = (text, style = {}) => [{ text: String(text ?? ''), ...style }];

/** The plain text of runs. */
export const runsText = (runs) => (runs || []).map((r) => r.text).join('');

const STYLE_KEYS = ['b', 'i', 'u', 's', 'color', 'hl', 'size', 'font', 'link', 'sup', 'sub'];

/** Joins neighbour runs with the same style and drops empty ones. */
export function mergeRuns(runs) {
  const out = [];
  for (const r of runs || []) {
    if (!r || !r.text) continue;
    const last = out[out.length - 1];
    if (last && STYLE_KEYS.every((k) => (last[k] ?? null) === (r[k] ?? null))) last.text += r.text;
    else {
      const c = { text: r.text };
      for (const k of STYLE_KEYS) if (r[k] != null && r[k] !== false && r[k] !== '') c[k] = r[k];
      out.push(c);
    }
  }
  return out;
}

/** Inline markdown of runs (bold, italic, strike, code-free links). */
export function runsToMarkdown(runs) {
  return mergeRuns(runs).map((r) => {
    let t = r.text.replace(/([\\`*_[\]])/g, '\\$1').replace(/\n/g, '  \n');
    if (!t.trim()) return t;
    const lead = t.match(/^\s*/)[0];
    const trail = t.match(/\s*$/)[0];
    t = t.trim();
    if (r.b && r.i) t = `***${t}***`; else if (r.b) t = `**${t}**`; else if (r.i) t = `*${t}*`;
    if (r.s) t = `~~${t}~~`;
    if (r.link) t = `[${t}](${r.link})`;
    return lead + t + trail;
  }).join('');
}

/** Runs of inline markdown (bold, italic, strike, code, links). */
export function markdownToRuns(md) {
  const out = [];
  const re = /\\([\\`*_[\]~])|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|(?<![\p{L}\p{N}])_(.+?)_(?![\p{L}\p{N}])|~~(.+?)~~|( {2,}\n|<br\s*\/?>)/gsu;
  const walk = (src, st) => {
    let at = 0;
    const r = new RegExp(re.source, re.flags);
    for (let m; (m = r.exec(src));) {
      if (m.index > at) out.push({ text: src.slice(at, m.index), ...st });
      at = m.index + m[0].length;
      if (m[1] !== undefined) out.push({ text: m[1], ...st });
      else if (m[2] !== undefined) out.push({ text: m[2], ...st, font: 'mono' });
      else if (m[3] !== undefined) walk(m[3], { ...st, link: m[4] });
      else if (m[5] !== undefined) walk(m[5], { ...st, b: true, i: true });
      else if (m[6] !== undefined || m[7] !== undefined) walk(m[6] ?? m[7], { ...st, b: true });
      else if (m[8] !== undefined || m[9] !== undefined) walk(m[8] ?? m[9], { ...st, i: true });
      else if (m[10] !== undefined) walk(m[10], { ...st, s: true });
      else out.push({ text: '\n', ...st });
    }
    if (at < src.length) out.push({ text: src.slice(at), ...st });
  };
  walk(String(md ?? ''), {});
  return mergeRuns(out);
}

/** A blank document. */
export function newDoc(o = {}) {
  return normDoc({ title: o.title || '', theme: o.theme, blocks: o.blocks || [{ t: 'p', style: 'title', runs: runsOf(o.title || '') }, { t: 'p', runs: [] }] });
}

/** A blank workbook. */
export function newBook(o = {}) {
  return normBook({ title: o.title || '', theme: o.theme, sheets: o.sheets || [{ name: o.sheetName || 'Sheet1', cells: {} }] });
}

/** A blank deck with a title slide. */
export function newDeck(o = {}) {
  return normDeck({ title: o.title || '', theme: o.theme, slides: o.slides || [titleSlide(o.title || '', o.subtitle || '')] });
}

/**
 * Master layouts: placeholder boxes per layout (deck pixels). The PPTX writer turns them into slide layouts
 * and the slide editor's "new slide" and "layout" menus use them.
 */
export const LAYOUTS = {
  title: [
    { role: 'title', x: 80, y: 170, w: 800, h: 110, valign: 'bottom', align: 'center', size: 40 },
    { role: 'subtitle', x: 80, y: 295, w: 800, h: 60, valign: 'top', align: 'center', size: 20 }
  ],
  'title-content': [
    { role: 'title', x: 60, y: 36, w: 840, h: 80, valign: 'middle', size: 32 },
    { role: 'body', x: 60, y: 130, w: 840, h: 370, valign: 'top', size: 22, bullet: true }
  ],
  section: [
    { role: 'title', x: 80, y: 200, w: 800, h: 90, valign: 'bottom', size: 36 },
    { role: 'subtitle', x: 80, y: 300, w: 800, h: 50, valign: 'top', size: 18 }
  ],
  'two-content': [
    { role: 'title', x: 60, y: 36, w: 840, h: 80, valign: 'middle', size: 32 },
    { role: 'body', x: 60, y: 130, w: 410, h: 370, valign: 'top', size: 20, bullet: true },
    { role: 'body', x: 490, y: 130, w: 410, h: 370, valign: 'top', size: 20, bullet: true }
  ],
  'title-only': [{ role: 'title', x: 60, y: 36, w: 840, h: 80, valign: 'middle', size: 32 }],
  blank: []
};

/** A slide from a master layout, with optional texts per placeholder (in order). */
export function slideFromLayout(layout, texts = [], notes = '') {
  const boxes = LAYOUTS[layout] || LAYOUTS.blank;
  return {
    id: uid('s'), layout: LAYOUTS[layout] ? layout : 'blank', notes,
    elements: boxes.map((b, i) => {
      const t = texts[i];
      const list = Array.isArray(t) ? t : [t ?? ''];
      return {
        id: uid(), type: 'text', role: b.role, x: b.x, y: b.y, w: b.w, h: b.h, valign: b.valign,
        paras: list.map((x) => ({ runs: typeof x === 'string' ? markdownToRuns(x) : x, size: b.size, ...(b.align ? { align: b.align } : {}), ...(b.bullet && list.length > 1 ? { bullet: true } : b.bullet && x ? { bullet: true } : {}) }))
      };
    })
  };
}

/** A title slide (title and subtitle placeholders). */
export function titleSlide(title, subtitle = '') {
  return slideFromLayout('title', [title, subtitle]);
}

/** A title and bullets slide. */
export function contentSlide(title, bullets = [], notes = '') {
  const s = slideFromLayout('title-content', [title, bullets.length ? bullets : ['']], notes);
  for (const p of s.elements[1].paras) p.bullet = true;
  return s;
}

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

function normRuns(runs) {
  if (typeof runs === 'string') return markdownToRuns(runs);
  return Array.isArray(runs) ? runs.filter((r) => r && typeof r.text === 'string').map((r) => ({ ...r })) : [];
}

function normBlock(b) {
  if (!b || typeof b !== 'object') return null;
  switch (b.t) {
    case 'p': return { ...b, runs: normRuns(b.runs ?? b.text ?? '') };
    case 'table': return { ...b, rows: (b.rows || []).map((r) => (r || []).map((c) => ({ ...c, runs: normRuns(c?.runs ?? c?.text ?? '') }))) };
    case 'image': return b.src ? { ...b } : null;
    case 'pagebreak': case 'hr': case 'toc': return { t: b.t };
    default: return null;
  }
}

/** Where page numbers go: the top right corner (ABNT) or the bottom center. */
export const PAGE_NUMBERS = ['top-right', 'bottom-center'];

/** A document with every field present and valid. */
export function normDoc(d = {}) {
  const m = d.page?.margins || {};
  return {
    kind: 'doc',
    title: String(d.title || ''),
    theme: d.theme || 'classic',
    page: { size: d.page?.size === 'Letter' ? 'Letter' : 'A4', landscape: !!d.page?.landscape, margins: { t: num(m.t, 2.5), r: num(m.r, 2.5), b: num(m.b, 2.5), l: num(m.l, 2.5) }, ...(PAGE_NUMBERS.includes(d.page?.numbers) ? { numbers: d.page.numbers } : {}) },
    ...(d.header ? { header: normRuns(d.header) } : {}),
    ...(d.footer ? { footer: normRuns(d.footer) } : {}),
    blocks: (d.blocks || []).map(normBlock).filter(Boolean)
  };
}

const COND = new Set(['gt', 'lt', 'between', 'eq', 'ne', 'contains', 'dup', 'empty', 'notEmpty', 'scale', 'bar']);
const COLOR = /^#[0-9A-Fa-f]{6}$/;
/** One conditional formatting rule, or null. */
function normCond(c) {
  if (!c || !COND.has(c.rule) || !/^[A-Z]{1,3}\d{1,7}(:[A-Z]{1,3}\d{1,7})?$/.test(String(c.range || ''))) return null;
  const out = { range: c.range, rule: c.rule };
  for (const k of ['a', 'b']) if (c[k] != null && c[k] !== '') out[k] = typeof c[k] === 'number' ? c[k] : String(c[k]).slice(0, 200);
  for (const k of ['fill', 'color', 'from', 'to']) if (COLOR.test(String(c[k] || ''))) out[k] = c[k];
  if (c.bold) out.bold = true;
  return out;
}

/** A workbook with every field present and valid. */
export function normBook(b = {}) {
  const used = new Set();
  const sheets = (b.sheets?.length ? b.sheets : [{ name: 'Sheet1' }]).map((s, i) => {
    let name = String(s.name || `Sheet${i + 1}`).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || `Sheet${i + 1}`;
    while (used.has(name.toLowerCase())) name = `${name.slice(0, 28)} ${i + 1}`;
    used.add(name.toLowerCase());
    const cells = {};
    for (const [k, c] of Object.entries(s.cells || {})) {
      if (!/^[A-Z]{1,3}\d{1,7}$/.test(k) || !c) continue;
      const cell = {};
      if (c.f != null && c.f !== '') cell.f = String(c.f).replace(/^=/, '');
      if (c.v !== undefined) cell.v = c.v;
      if (c.s && Object.keys(c.s).length) cell.s = { ...c.s };
      if (Object.keys(cell).length) cells[k] = cell;
    }
    return {
      name, cells,
      cols: { ...(s.cols || {}) }, rows: { ...(s.rows || {}) },
      merges: Array.isArray(s.merges) ? s.merges.filter((m) => /^[A-Z]+\d+:[A-Z]+\d+$/.test(m)) : [],
      ...(s.freeze && (s.freeze.rows || s.freeze.cols) ? { freeze: { rows: num(s.freeze.rows, 0), cols: num(s.freeze.cols, 0) } } : {}),
      ...(Array.isArray(s.cond) && s.cond.length ? { cond: s.cond.map(normCond).filter(Boolean).slice(0, 100) } : {}),
      charts: Array.isArray(s.charts) ? s.charts.map((c) => ({ id: c.id || uid('c'), type: c.type || 'col', title: c.title || '', range: c.range, at: { c: num(c.at?.c, 0), r: num(c.at?.r, 0), w: num(c.at?.w, 480), h: num(c.at?.h, 288) } })).filter((c) => c.range) : []
    };
  });
  return { kind: 'sheet', title: String(b.title || ''), theme: b.theme || 'classic', sheets };
}

function normEl(e) {
  if (!e || typeof e !== 'object') return null;
  const base = { ...e, id: e.id || uid(), x: num(e.x, 0), y: num(e.y, 0), w: Math.max(1, num(e.w, 100)), h: Math.max(1, num(e.h, 40)) };
  if (e.paras) base.paras = e.paras.map((p) => ({ ...p, runs: normRuns(p.runs ?? p.text ?? '') }));
  switch (e.type) {
    case 'text': return { ...base, paras: base.paras || [{ runs: [] }] };
    case 'shape': return { ...base, shape: e.shape || 'rect' };
    case 'image': return e.src ? base : null;
    case 'table': return { ...base, rows: (e.rows || []).map((r) => (r || []).map((c) => ({ ...c, runs: normRuns(c?.runs ?? c?.text ?? '') }))) };
    case 'chart': return { ...base, chart: e.chart || 'col', categories: (e.categories || []).map(String), series: (e.series || []).map((s) => ({ name: String(s.name ?? ''), values: (s.values || []).map((v) => num(v, 0)) })) };
    default: return null;
  }
}

/** A deck with every field present and valid. */
export function normDeck(d = {}) {
  return {
    kind: 'deck',
    title: String(d.title || ''),
    theme: d.theme || 'classic',
    size: { w: DECK_W, h: Math.round(Math.min(1400, Math.max(300, num(d.size?.h, DECK_H)))) },
    slides: (d.slides?.length ? d.slides : [titleSlide(d.title || '')]).map((s) => ({
      id: s.id || uid('s'),
      layout: s.layout || 'blank',
      ...(s.bg ? { bg: s.bg } : {}),
      ...(s.transition && s.transition.type && s.transition.type !== 'none' ? { transition: { type: s.transition.type, dur: num(s.transition.dur, 500) } } : {}),
      notes: String(s.notes || ''),
      elements: (s.elements || []).map(normEl).filter(Boolean)
    }))
  };
}

/** Normalizes any model by its kind. */
export function normalize(m) {
  if (m?.kind === 'doc') return normDoc(m);
  if (m?.kind === 'sheet') return normBook(m);
  if (m?.kind === 'deck') return normDeck(m);
  throw Object.assign(new Error('unknown document kind'), { code: 'bad_request' });
}

/** The plain text of paragraphs. */
export const parasText = (paras) => (paras || []).map((p) => runsText(p.runs)).join('\n');

/** The title of a deck slide (its title placeholder text, or the first text). */
export function slideTitle(s) {
  const t = s.elements.find((e) => e.role === 'title') || s.elements.find((e) => e.type === 'text');
  return t ? parasText(t.paras).trim() : '';
}

/**
 * A comparable outline of a model (what a round trip must keep): kinds, text, styles that matter.
 * Used by the round trip tests: import(export(model)) must have the same structure.
 */
export function structureOf(m) {
  if (m.kind === 'doc') {
    return m.blocks.map((b) => {
      if (b.t === 'p') return `${b.list ? `${b.list.type}${b.list.level || 0}:` : ''}${b.style && b.style !== 'normal' ? b.style : 'p'}:${runsText(b.runs).trim()}`;
      if (b.t === 'table') return `table:${b.rows.length}x${b.rows[0]?.length || 0}:${b.rows.map((r) => r.map((c) => runsText(c.runs).trim()).join('|')).join('/')}`;
      return b.t;
    });
  }
  if (m.kind === 'sheet') {
    return m.sheets.map((s) => ({
      name: s.name,
      cells: Object.keys(s.cells).sort().map((k) => { const c = s.cells[k]; return `${k}=${c.f ? `=${c.f}` : typeof c.v === 'number' ? Number(c.v.toPrecision(12)) : c.v ?? ''}`; }),
      merges: [...(s.merges || [])].sort()
    }));
  }
  return m.slides.map((s) => ({
    title: slideTitle(s),
    kinds: s.elements.map((e) => e.type).sort(),
    text: s.elements.filter((e) => e.paras).map((e) => parasText(e.paras).trim()).filter(Boolean).sort(),
    notes: s.notes.trim()
  }));
}
