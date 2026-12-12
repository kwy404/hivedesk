// DOCX (WordprocessingML) reader and writer for the document model (src/docs/model.js). Keeps headings,
// title and subtitle, quotes, code, bullet and numbered lists with levels, alignment, run formatting
// (bold, italic, underline, strike, color, highlight, size, font, links, super and subscript), tables
// with fills, header rows and merged cells, images, page breaks, rules, a table of contents field,
// page size, orientation, margins, header and footer. Google Docs exports DOCX, so this reads those too.
// Isomorphic (no node: imports).
import { kids, kid, find, findAll, at, textOf } from './xml.js';
import { openPackage, writePackage, relsXml, contentTypesXml, coreXml, coreTitle, hexColor, ooColor, imageOf, toDataUrl, mimeOf, esc, EMU_PT, TWIP_CM } from './pkg.js';
import { normDoc, mergeRuns, runsText } from './model.js';
import { themeById } from './themes.js';

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const MAIN = 'application/vnd.openxmlformats-officedocument.wordprocessingml';

/** Word highlight names and their colors. */
const HIGHLIGHT = { yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000', white: '#ffffff' };
const HL_BY_HEX = Object.fromEntries(Object.entries(HIGHLIGHT).map(([k, v]) => [v, k]));

const PAGE = { A4: [11906, 16838], Letter: [12240, 15840] };

/* ---------------- reading ---------------- */

/**
 * Reads a DOCX file into a document model.
 * @param {Uint8Array|ArrayBuffer} bytes
 */
export async function readDocx(bytes) {
  const pkg = await openPackage(bytes);
  const rootRels = pkg.rels('');
  const mainPart = Object.values(rootRels).find((r) => r.type === 'officeDocument')?.target || 'word/document.xml';
  const xml = pkg.xml(mainPart);
  if (!xml) throw Object.assign(new Error('this is not a Word document (no word/document.xml)'), { code: 'bad_file' });
  const rels = pkg.rels(mainPart);
  const relOf = (type) => Object.values(rels).find((r) => r.type === type)?.target;
  const styles = readStyles(pkg.xml(relOf('styles') || 'word/styles.xml'));
  const numbering = readNumbering(pkg.xml(relOf('numbering') || 'word/numbering.xml'));
  const ctx = { pkg, rels, styles, numbering };
  const body = find(xml, 'body');
  const blocks = [];
  for (const n of kids(body)) readBodyNode(n, ctx, blocks);
  // Word needs a paragraph after a table that ends the document; it is not content.
  const last = blocks[blocks.length - 1];
  if (last?.t === 'p' && !last.runs.length && blocks[blocks.length - 2]?.t === 'table') blocks.pop();
  const doc = { title: coreTitle(pkg), blocks };
  const sect = kid(body, 'sectPr') || findAll(body, 'sectPr').pop();
  if (sect) {
    const sz = kid(sect, 'pgSz');
    const mar = kid(sect, 'pgMar');
    const w = Number(at(sz, 'w')) || 11906;
    const h = Number(at(sz, 'h')) || 16838;
    const landscape = at(sz, 'orient') === 'landscape' || w > h;
    const short = Math.min(w, h);
    const cm = (v, d) => (v != null && Number.isFinite(Number(v)) ? Math.round((Number(v) / TWIP_CM) * 100) / 100 : d);
    doc.page = { size: Math.abs(short - 12240) < 120 ? 'Letter' : 'A4', landscape, margins: { t: cm(at(mar, 'top'), 2.5), r: cm(at(mar, 'right'), 2.5), b: cm(at(mar, 'bottom'), 2.5), l: cm(at(mar, 'left'), 2.5) } };
    for (const [tag, key] of [['headerReference', 'header'], ['footerReference', 'footer']]) {
      const refs = kids(sect, tag);
      const ref = refs.find((r) => at(r, 'type') === 'default') || refs[0];
      const part = ref && rels[at(ref, 'id')]?.target;
      const hx = part && pkg.xml(part);
      if (hx) {
        const hctx = { ...ctx, rels: pkg.rels(part) };
        const runs = [];
        for (const p of findAll(hx, 'p')) {
          const instr = findAll(p, 'instrText').map(textOf).join('') + findAll(p, 'fldSimple').map((f) => at(f, 'instr') || '').join('');
          if (/^\s*PAGE\b/.test(instr) && !readRuns(p, hctx).some((r) => /[^\d\s]/.test(r.text || ''))) { doc.page.numbers = key === 'header' ? 'top-right' : 'bottom-center'; continue; }
          if (runs.length) runs.push({ text: '\n' });
          runs.push(...readRuns(p, hctx));
        }
        const merged = mergeRuns(runs.filter((r) => !r.image));
        if (runsText(merged).trim()) doc[key] = merged;
      }
    }
  }
  if (!doc.title) {
    const t = blocks.find((b) => b.t === 'p' && b.style === 'title') || blocks.find((b) => b.t === 'p' && b.style === 'h1');
    doc.title = t ? runsText(t.runs).trim() : '';
  }
  return normDoc(doc);
}

function readStyles(root) {
  const out = {};
  for (const s of findAll(root, 'style')) {
    const id = at(s, 'styleId');
    if (!id) continue;
    const name = String(at(kid(s, 'name'), 'val') || id).toLowerCase();
    const based = at(kid(s, 'basedOn'), 'val');
    const outline = at(find(s, 'outlineLvl'), 'val');
    out[id] = { name, based, outline: outline != null ? Number(outline) : null };
  }
  return out;
}

/** A model paragraph style of a Word style id (follows basedOn, knows localized ids by their names). */
function styleOf(id, styles, depth = 0) {
  if (!id) return 'normal';
  const s = styles[id];
  const name = s?.name || String(id).toLowerCase();
  if (name === 'title') return 'title';
  if (name === 'subtitle') return 'subtitle';
  let m = /^heading\s*(\d)$/.exec(name) || /^heading(\d)$/i.exec(id);
  if (m) return `h${Math.min(6, Number(m[1]))}`;
  if (/quote/.test(name)) return 'quote';
  if (/code|preformatted|source/.test(name)) return 'code';
  if (s?.outline != null && s.outline < 6) return `h${s.outline + 1}`;
  if (s?.based && depth < 5) return styleOf(s.based, styles, depth + 1);
  m = /^(?:titre|titulo|título|überschrift|titolo|заголовок)\s*(\d)$/i.exec(name);
  if (m) return `h${Math.min(6, Number(m[1]))}`;
  return 'normal';
}

function readNumbering(root) {
  const abstract = {};
  for (const a of findAll(root, 'abstractNum')) {
    const levels = {};
    for (const l of kids(a, 'lvl')) levels[Number(at(l, 'ilvl')) || 0] = at(kid(l, 'numFmt'), 'val') || 'bullet';
    abstract[at(a, 'abstractNumId')] = levels;
  }
  const nums = {};
  for (const n of kids(kids(root)[0], 'num')) nums[at(n, 'numId')] = abstract[at(kid(n, 'abstractNumId'), 'val')] || {};
  return nums;
}

function readBodyNode(n, ctx, blocks) {
  switch (n.name.replace(/^.*:/, '')) {
    case 'p': readParagraph(n, ctx, blocks); break;
    case 'tbl': blocks.push(readTable(n, ctx)); break;
    case 'sdt': {
      const content = kid(n, 'sdtContent');
      const gallery = at(find(kid(n, 'sdtPr'), 'docPartGallery'), 'val');
      if (gallery && /table of contents/i.test(gallery)) { blocks.push({ t: 'toc' }); break; }
      for (const c of kids(content)) readBodyNode(c, ctx, blocks);
      break;
    }
    case 'customXml': case 'smartTag': for (const c of kids(n)) readBodyNode(c, ctx, blocks); break;
    default: break;
  }
}

function readParagraph(p, ctx, blocks) {
  const pPr = kid(p, 'pPr');
  // A TOC field paragraph run (Word writes a field, not a content control, sometimes).
  const instr = findAll(p, 'instrText').map(textOf).join('') + findAll(p, 'fldSimple').map((f) => at(f, 'instr') || '').join('');
  if (/^\s*TOC\b/.test(instr)) { if (blocks[blocks.length - 1]?.t !== 'toc') blocks.push({ t: 'toc' }); return; }
  const runs = readRuns(p, ctx);
  const style = styleOf(at(kid(pPr, 'pStyle'), 'val'), ctx.styles);
  const block = { t: 'p', runs: [] };
  if (style !== 'normal') block.style = style;
  const jc = at(kid(pPr, 'jc'), 'val');
  const align = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' }[jc];
  if (align) block.align = align;
  // Line spacing (auto rule: 240 is single) and the first line indent (twips; 567 per cm), kept when set.
  const sp = kid(pPr, 'spacing');
  const line = Number(at(sp, 'line'));
  if (sp && line > 0 && (at(sp, 'lineRule') || 'auto') === 'auto' && Math.abs(line - 240) > 6 && Math.abs(line - 276) > 6) block.line = Math.round((line / 240) * 100) / 100;
  const first = Number(at(kid(pPr, 'ind'), 'firstLine'));
  if (first > 0) block.indent = Math.round((first / 567) * 100) / 100;
  const numPr = kid(pPr, 'numPr');
  const numId = at(kid(numPr, 'numId'), 'val');
  if (numPr && numId && numId !== '0') {
    const level = Number(at(kid(numPr, 'ilvl'), 'val')) || 0;
    const fmt = ctx.numbering[numId]?.[level] || 'bullet';
    block.list = { type: fmt === 'bullet' || fmt === 'none' ? 'bullet' : 'number', level };
  } else if (/list\s*bullet/.test(ctx.styles[at(kid(pPr, 'pStyle'), 'val')]?.name || '')) block.list = { type: 'bullet', level: 0 };
  else if (/list\s*number/.test(ctx.styles[at(kid(pPr, 'pStyle'), 'val')]?.name || '')) block.list = { type: 'number', level: 0 };
  const bottom = kid(kid(pPr, 'pBdr'), 'bottom');
  // Split on page breaks and images (they become blocks of their own).
  let cur = [];
  const flush = (force) => {
    const merged = mergeRuns(cur);
    if (merged.length || force) blocks.push({ ...block, runs: merged });
    cur = [];
  };
  let pushed = false;
  for (const r of runs) {
    if (r.pagebreak) { if (cur.length) { flush(); pushed = true; } blocks.push({ t: 'pagebreak' }); continue; }
    if (r.image) { if (cur.length) { flush(); pushed = true; } blocks.push({ t: 'image', ...r.image, ...(align ? { align } : {}) }); pushed = true; continue; }
    cur.push(r);
  }
  if (cur.length) flush();
  else if (!pushed && !runs.some((r) => r.pagebreak)) {
    if (bottom && !runs.length) blocks.push({ t: 'hr' });
    else flush(true);
  }
}

function runProps(rPr, base = {}) {
  const r = { ...base };
  if (!rPr) return r;
  const on = (tag) => { const n = kid(rPr, tag); if (!n) return null; const v = at(n, 'val'); return !(v === '0' || v === 'false' || v === 'none'); };
  const b = on('b'); if (b != null) r.b = b;
  const i = on('i'); if (i != null) r.i = i;
  const u = kid(rPr, 'u'); if (u) r.u = at(u, 'val') !== 'none';
  const s = on('strike') ?? on('dstrike'); if (s != null) r.s = s;
  const color = hexColor(at(kid(rPr, 'color'), 'val')); if (color) r.color = color;
  const hl = at(kid(rPr, 'highlight'), 'val');
  if (hl && HIGHLIGHT[hl]) r.hl = HIGHLIGHT[hl];
  else { const shd = hexColor(at(kid(rPr, 'shd'), 'fill')); if (shd && shd !== '#ffffff') r.hl = shd; }
  const sz = Number(at(kid(rPr, 'sz'), 'val')); if (sz) r.size = sz / 2;
  const font = at(kid(rPr, 'rFonts'), 'ascii') || at(kid(rPr, 'rFonts'), 'hAnsi'); if (font) r.font = font;
  const va = at(kid(rPr, 'vertAlign'), 'val'); if (va === 'superscript') r.sup = true; if (va === 'subscript') r.sub = true;
  return r;
}

function readRuns(node, ctx, base = {}, out = []) {
  for (const c of kids(node)) {
    const name = c.name.replace(/^.*:/, '');
    if (name === 'r') {
      const st = runProps(kid(c, 'rPr'), base);
      for (const x of kids(c)) {
        const xn = x.name.replace(/^.*:/, '');
        if (xn === 't') out.push({ text: textOf(x), ...st, ...(st.link && st.color === '#0563c1' ? { color: undefined, u: undefined } : {}) });
        else if (xn === 'tab') out.push({ text: '\t', ...st });
        else if (xn === 'br' || xn === 'cr') { if (at(x, 'type') === 'page') out.push({ pagebreak: true, text: '' }); else out.push({ text: '\n', ...st }); }
        else if (xn === 'noBreakHyphen') out.push({ text: '-', ...st });
        else if (xn === 'sym') { const ch = parseInt(at(x, 'char') || '', 16); if (ch) out.push({ text: String.fromCodePoint(ch > 0xf000 ? ch - 0xf000 : ch), ...st }); }
        else if (xn === 'drawing' || xn === 'pict' || xn === 'object') { const im = readImage(x, ctx); if (im) out.push({ image: im, text: '' }); }
      }
      if (kid(c, 'lastRenderedPageBreak')) { /* layout hint only */ }
    } else if (name === 'hyperlink') {
      const id = at(c, 'id');
      const link = id && ctx.rels[id]?.target ? ctx.rels[id].target : at(c, 'anchor') ? `#${at(c, 'anchor')}` : undefined;
      readRuns(c, ctx, link ? { ...base, link } : base, out);
    } else if (['ins', 'smartTag', 'fldSimple', 'customXml', 'sdt', 'sdtContent', 'moveTo', 'dir', 'bdo'].includes(name)) {
      readRuns(c, ctx, base, out);
    }
  }
  return out;
}

function readImage(node, ctx) {
  const blip = find(node, 'blip');
  const id = blip ? at(blip, 'embed') || at(blip, 'link') : at(find(node, 'imagedata'), 'id');
  const part = id && ctx.rels[id]?.target;
  const bytes = part && ctx.pkg.bytes(part);
  if (!bytes) return null;
  const mime = mimeOf(part, bytes);
  if (!/^image\/(png|jpeg|gif|svg\+xml|webp|bmp)$/.test(mime)) return null;
  const ext = find(node, 'extent');
  const im = { src: toDataUrl(bytes, mime) };
  const cx = Number(at(ext, 'cx'));
  const cy = Number(at(ext, 'cy'));
  if (cx && cy) { im.w = Math.round((cx / EMU_PT) * 10) / 10; im.h = Math.round((cy / EMU_PT) * 10) / 10; }
  const alt = at(find(node, 'docPr'), 'descr') || at(find(node, 'docPr'), 'title');
  if (alt) im.alt = alt;
  return im;
}

function readTable(tbl, ctx) {
  const rows = [];
  const grid = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => Number(at(g, 'w')) || 0);
  const origin = []; // origin cell for each grid column still open by a vertical merge
  let header = false;
  kids(tbl, 'tr').forEach((tr, ri) => {
    if (ri === 0 && kid(kid(tr, 'trPr'), 'tblHeader')) header = true;
    const row = [];
    let col = 0;
    for (const tc of kids(tr, 'tc')) {
      const pr = kid(tc, 'tcPr');
      const span = Number(at(kid(pr, 'gridSpan'), 'val')) || 1;
      const vm = kid(pr, 'vMerge');
      const vmVal = vm ? at(vm, 'val') || 'continue' : null;
      if (vmVal === 'continue' && origin[col]) {
        origin[col].rowspan = (origin[col].rowspan || 1) + 1;
        col += span;
        continue;
      }
      const runs = [];
      let align;
      for (const p of kids(tc, 'p')) {
        if (runs.length) runs.push({ text: '\n' });
        runs.push(...readRuns(p, ctx).filter((r) => !r.image && !r.pagebreak));
        const jc = at(kid(kid(p, 'pPr'), 'jc'), 'val');
        if (jc && !align) align = { center: 'center', right: 'right', end: 'right', both: 'justify' }[jc];
      }
      const cell = { runs: mergeRuns(runs) };
      const fill = hexColor(at(kid(pr, 'shd'), 'fill'));
      if (fill) cell.fill = fill;
      if (align) cell.align = align;
      if (span > 1) cell.colspan = span;
      row.push(cell);
      for (let k = 0; k < span; k++) origin[col + k] = vmVal === 'restart' ? cell : null;
      col += span;
    }
    rows.push(row);
  });
  const out = { t: 'table', rows };
  if (header) out.header = true;
  const total = grid.reduce((a, b) => a + b, 0);
  if (total > 0 && grid.length > 1) out.widths = grid.map((g) => Math.round((g / total) * 1000) / 10);
  return out;
}

/* ---------------- writing ---------------- */

const STYLE_IDS = { title: 'Title', subtitle: 'Subtitle', h1: 'Heading1', h2: 'Heading2', h3: 'Heading3', h4: 'Heading4', h5: 'Heading5', h6: 'Heading6', quote: 'Quote', code: 'Code' };

/**
 * Writes a document model as DOCX.
 * @param {object} model a document model
 * @param {{ theme?: object|string }} [opts]
 * @returns {Promise<Uint8Array>}
 */
export async function writeDocx(model, opts = {}) {
  const doc = normDoc(model);
  const theme = themeById(opts.theme || doc.theme);
  const rels = [{ id: 'rId1', type: 'styles', target: 'styles.xml' }, { id: 'rId2', type: 'numbering', target: 'numbering.xml' }, { id: 'rId3', type: 'settings', target: 'settings.xml' }];
  const media = [];
  const w = { rels, media, nums: [], imgN: 0, relN: 3 };
  w.rel = (type, target, external) => { const id = `rId${++w.relN}`; rels.push({ id, type, target, external }); return id; };
  const page = PAGE[doc.page.size] || PAGE.A4;
  const [pw, ph] = doc.page.landscape ? [page[1], page[0]] : page;
  const tw = (cm) => Math.round(cm * TWIP_CM);
  w.textWidthPt = (pw - tw(doc.page.margins.l) - tw(doc.page.margins.r)) / 20;
  let body = '';
  let prevList = null;
  doc.blocks.forEach((b, i) => {
    if (b.t === 'p' && b.list?.type === 'number' && prevList?.type !== 'number') w.nums.push(w.nums.length + 3);
    body += blockXml(b, w);
    if (b.t === 'table' && i === doc.blocks.length - 1) body += '<w:p/>';
    prevList = b.t === 'p' ? b.list || null : null;
  });
  const parts = [];
  let sectRefs = '';
  // Page numbers: a PAGE field in its own paragraph of the header (top right) or the footer (bottom center).
  const pageField = (align) => `<w:p><w:pPr><w:jc w:val="${align}"/></w:pPr><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>`;
  for (const key of ['header', 'footer']) {
    const num = doc.page.numbers === (key === 'header' ? 'top-right' : 'bottom-center') ? pageField(key === 'header' ? 'right' : 'center') : '';
    if (!doc[key]?.length && !num) continue;
    const name = `${key}1.xml`;
    const id = w.rel(key, name);
    const tag = key === 'header' ? 'hdr' : 'ftr';
    parts.push({ name: `word/${name}`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:${tag} ${W_NS}>${doc[key]?.length ? paraXml({ t: 'p', runs: doc[key], align: 'center' }, w) : ''}${num}</w:${tag}>` });
    sectRefs += `<w:${key}Reference w:type="default" r:id="${id}"/>`;
  }
  const m = doc.page.margins;
  const sect = `<w:sectPr>${sectRefs}<w:pgSz w:w="${pw}" w:h="${ph}"${doc.page.landscape ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${tw(m.t)}" w:right="${tw(m.r)}" w:bottom="${tw(m.b)}" w:left="${tw(m.l)}" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W_NS}><w:body>${body}${sect}</w:body></w:document>`;
  const overrides = {
    'word/document.xml': `${MAIN}.document.main+xml`,
    'word/styles.xml': `${MAIN}.styles+xml`,
    'word/numbering.xml': `${MAIN}.numbering+xml`,
    'word/settings.xml': `${MAIN}.settings+xml`,
    'docProps/core.xml': 'application/vnd.openxmlformats-package.core-properties+xml'
  };
  if (doc.header?.length) overrides['word/header1.xml'] = `${MAIN}.header+xml`;
  if (doc.footer?.length) overrides['word/footer1.xml'] = `${MAIN}.footer+xml`;
  return writePackage([
    { name: '[Content_Types].xml', data: contentTypesXml(overrides) },
    { name: '_rels/.rels', data: relsXml([{ id: 'rId1', type: 'officeDocument', target: 'word/document.xml' }, { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }]) },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/_rels/document.xml.rels', data: relsXml(rels) },
    { name: 'word/styles.xml', data: stylesXml(theme) },
    { name: 'word/numbering.xml', data: numberingXml(w.nums) },
    { name: 'word/settings.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings ${W_NS}><w:updateFields w:val="${doc.blocks.some((b) => b.t === 'toc') ? 'true' : 'false'}"/><w:defaultTabStop w:val="709"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>` },
    { name: 'docProps/core.xml', data: coreXml(doc.title) },
    ...parts,
    ...media
  ]);
}

function rPrXml(r) {
  let x = '';
  if (r.font === 'mono') x += '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>';
  else if (r.font) x += `<w:rFonts w:ascii="${esc(r.font)}" w:hAnsi="${esc(r.font)}" w:cs="${esc(r.font)}"/>`;
  if (r.b) x += '<w:b/>';
  if (r.i) x += '<w:i/>';
  if (r.s) x += '<w:strike/>';
  if (r.color) x += `<w:color w:val="${ooColor(r.color)}"/>`;
  else if (r.link) x += '<w:color w:val="0563C1"/>';
  if (r.size) x += `<w:sz w:val="${Math.round(r.size * 2)}"/><w:szCs w:val="${Math.round(r.size * 2)}"/>`;
  if (r.hl) x += HL_BY_HEX[String(r.hl).toLowerCase()] ? `<w:highlight w:val="${HL_BY_HEX[String(r.hl).toLowerCase()]}"/>` : `<w:shd w:val="clear" w:color="auto" w:fill="${ooColor(r.hl)}"/>`;
  if (r.u || r.link) x += '<w:u w:val="single"/>';
  if (r.sup) x += '<w:vertAlign w:val="superscript"/>';
  else if (r.sub) x += '<w:vertAlign w:val="subscript"/>';
  return x ? `<w:rPr>${x}</w:rPr>` : '';
}

function runXml(r) {
  const pr = rPrXml(r);
  const parts = String(r.text).split(/(\n|\t)/);
  let x = '';
  for (const p of parts) {
    if (p === '\n') x += '<w:br/>';
    else if (p === '\t') x += '<w:tab/>';
    else if (p) x += `<w:t xml:space="preserve">${esc(p)}</w:t>`;
  }
  return x ? `<w:r>${pr}${x}</w:r>` : '';
}

function runsXml(runs, w) {
  let x = '';
  const list = mergeRuns(runs);
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (r.link) {
      let inner = '';
      let j = i;
      while (j < list.length && list[j].link === r.link) inner += runXml(list[j++]);
      i = j - 1;
      x += r.link.startsWith('#') ? `<w:hyperlink w:anchor="${esc(r.link.slice(1))}">${inner}</w:hyperlink>` : `<w:hyperlink r:id="${w.rel('hyperlink', r.link, true)}" w:history="1">${inner}</w:hyperlink>`;
    } else x += runXml(r);
  }
  return x;
}

function paraXml(b, w, extraPPr = '') {
  let pPr = '';
  if (b.style && STYLE_IDS[b.style]) pPr += `<w:pStyle w:val="${STYLE_IDS[b.style]}"/>`;
  else if (b.list) pPr += '<w:pStyle w:val="ListParagraph"/>';
  if (b.list) pPr += `<w:numPr><w:ilvl w:val="${Math.max(0, Math.min(8, b.list.level || 0))}"/><w:numId w:val="${b.list.type === 'number' ? w.nums[w.nums.length - 1] || 2 : 1}"/></w:numPr>`;
  pPr += extraPPr;
  if (b.line > 0) pPr += `<w:spacing w:line="${Math.round(Math.min(5, b.line) * 240)}" w:lineRule="auto"/>`;
  if (b.indent > 0) pPr += `<w:ind w:firstLine="${Math.round(Math.min(10, b.indent) * 567)}"/>`;
  if (b.align) pPr += `<w:jc w:val="${{ left: 'left', center: 'center', right: 'right', justify: 'both' }[b.align] || 'left'}"/>`;
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${runsXml(b.runs, w)}</w:p>`;
}

function blockXml(b, w) {
  switch (b.t) {
    case 'p': return paraXml(b, w);
    case 'pagebreak': return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    case 'hr': return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="A0A7B0"/></w:pBdr></w:pPr></w:p>';
    case 'toc': return '<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent><w:p><w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Table of contents</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:sdtContent></w:sdt>';
    case 'image': return imageXml(b, w);
    case 'table': return tableXml(b, w);
    default: return '';
  }
}

function imageXml(b, w) {
  const im = imageOf(b.src);
  if (!im || im.ext === 'bin') return '';
  const n = ++w.imgN;
  const name = `media/image${n}.${im.ext}`;
  w.media.push({ name: `word/${name}`, data: im.data });
  const id = w.rel('image', name);
  let wpt = b.w || (im.width ? im.width * 0.75 : 300);
  let hpt = b.h || (im.width && im.height ? wpt * (im.height / im.width) : 200);
  if (wpt > w.textWidthPt) { hpt *= w.textWidthPt / wpt; wpt = w.textWidthPt; }
  const cx = Math.round(wpt * EMU_PT);
  const cy = Math.round(hpt * EMU_PT);
  const alt = esc(b.alt || '');
  const drawing = `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}" descr="${alt}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.${im.ext}" descr="${alt}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const jc = b.align ? `<w:pPr><w:jc w:val="${{ center: 'center', right: 'right' }[b.align] || 'left'}"/></w:pPr>` : '';
  return `<w:p>${jc}<w:r>${drawing}</w:r></w:p>`;
}

/** The grid of a model table: each slot holds { cell, origin: boolean, first column, first row }. */
export function tableGrid(rows) {
  const grid = [];
  rows.forEach((row, r) => {
    grid[r] = grid[r] || [];
    let c = 0;
    for (const cell of row) {
      while (grid[r][c]) c++;
      const cs = Math.max(1, cell.colspan || 1);
      const rs = Math.max(1, cell.rowspan || 1);
      for (let dr = 0; dr < rs; dr++) {
        grid[r + dr] = grid[r + dr] || [];
        for (let dc = 0; dc < cs; dc++) grid[r + dr][c + dc] = { cell, origin: dr === 0 && dc === 0, top: dr === 0, left: dc === 0, r, c };
      }
      c += cs;
    }
  });
  return grid.slice(0, rows.length);
}

function tableXml(b, w) {
  const grid = tableGrid(b.rows);
  const cols = Math.max(1, ...grid.map((r) => r.length));
  const total = Math.round(w.textWidthPt * 20);
  const widths = (b.widths?.length === cols ? b.widths : Array(cols).fill(100 / cols)).map((p) => Math.round((p / 100) * total));
  let x = `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${total}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BFC5CC"/>`).join('')}</w:tblBorders><w:tblLook w:val="04A0" w:firstRow="${b.header ? 1 : 0}" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${widths.map((v) => `<w:gridCol w:w="${v}"/>`).join('')}</w:tblGrid>`;
  grid.forEach((row, r) => {
    x += `<w:tr>${r === 0 && b.header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}`;
    for (let c = 0; c < cols; c++) {
      const slot = row[c];
      if (!slot) { x += `<w:tc><w:tcPr><w:tcW w:w="${widths[c]}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`; continue; }
      if (!slot.left) continue;
      const cell = slot.cell;
      const cs = Math.max(1, cell.colspan || 1);
      const width = widths.slice(c, c + cs).reduce((a, v) => a + v, 0);
      let pr = `<w:tcW w:w="${width}" w:type="dxa"/>`;
      if (cs > 1) pr += `<w:gridSpan w:val="${cs}"/>`;
      if ((cell.rowspan || 1) > 1) pr += slot.top ? '<w:vMerge w:val="restart"/>' : '<w:vMerge/>';
      if (cell.fill) pr += `<w:shd w:val="clear" w:color="auto" w:fill="${ooColor(cell.fill)}"/>`;
      const header = r === 0 && b.header;
      const content = slot.top ? String(runsText(cell.runs)).split('\n').length > 1
        ? splitLines(cell.runs).map((runs) => paraXml({ t: 'p', runs: header ? runs.map((x2) => ({ ...x2, b: true })) : runs, align: cell.align }, w)).join('')
        : paraXml({ t: 'p', runs: header ? cell.runs.map((x2) => ({ ...x2, b: true })) : cell.runs, align: cell.align }, w)
        : '<w:p/>';
      x += `<w:tc><w:tcPr>${pr}</w:tcPr>${content}</w:tc>`;
    }
    x += '</w:tr>';
  });
  return `${x}</w:tbl>`;
}

/** Runs split at newlines into lines of runs. */
export function splitLines(runs) {
  const lines = [[]];
  for (const r of runs || []) {
    const parts = String(r.text).split('\n');
    parts.forEach((p, i) => { if (i) lines.push([]); if (p) lines[lines.length - 1].push({ ...r, text: p }); });
  }
  return lines;
}

function stylesXml(theme) {
  const c = theme.colors;
  const hf = esc(theme.fonts.heading);
  const bf = esc(theme.fonts.body);
  const heading = (n, size, color) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${n < 3 ? 360 : 240}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:rFonts w:ascii="${hf}" w:hAnsi="${hf}" w:cs="${hf}"/><w:b/><w:color w:val="${ooColor(color)}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles ${W_NS}>`
    + `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${bf}" w:hAnsi="${bf}" w:eastAsia="${bf}" w:cs="${bf}"/><w:color w:val="${ooColor(c.text)}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="160"/></w:pPr><w:rPr><w:rFonts w:ascii="${hf}" w:hAnsi="${hf}" w:cs="${hf}"/><w:color w:val="${ooColor(c.primary)}"/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:color w:val="${ooColor(c.muted)}"/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>`
    + heading(1, 36, c.primary) + heading(2, 30, c.primary) + heading(3, 26, c.secondary) + heading(4, 24, c.secondary) + heading(5, 22, c.secondary) + heading(6, 22, c.muted)
    + `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="${ooColor(c.accent)}"/></w:pBdr><w:ind w:left="567"/></w:pPr><w:rPr><w:i/><w:color w:val="${ooColor(c.muted)}"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="${ooColor(c.surface)}"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>`
    + '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:contextualSpacing/></w:pPr></w:style>'
    + '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
    + '</w:styles>';
}

function numberingXml(numbered) {
  const bullets = ['•', '◦', '▪'];
  const lvl = (i, fmt) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${fmt === 'bullet' ? bullets[i % 3] : `%${i + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 + i * 360}" w:hanging="360"/></w:pPr>${fmt === 'bullet' ? '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr>' : ''}</w:lvl>`;
  const numFmts = ['decimal', 'lowerLetter', 'lowerRoman'];
  let x = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering ${W_NS}>`;
  x += `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => lvl(i, 'bullet')).join('')}</w:abstractNum>`;
  x += `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => lvl(i, numFmts[i % 3])).join('')}</w:abstractNum>`;
  x += '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>';
  for (const id of numbered) x += `<w:num w:numId="${id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`;
  return `${x}</w:numbering>`;
}
