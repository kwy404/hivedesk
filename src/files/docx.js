// DOCX (WordprocessingML, ECMA-376) writer in plain JavaScript: styles, headings with outline levels
// (so Word's navigation pane and table of contents see them), bullet and numbered lists, tables with a
// repeated header row, quotes, code, images (JPEG, PNG), hyperlinks, page size and margins, line spacing,
// page breaks, section breaks, page number fields in the header or footer and a TOC field with cached
// entries (Word refreshes the page numbers with "Update field"). Renders the same document model and
// theme as src/files/pdf.js. No node: imports.
import { zip } from './zip.js';
import { escXml, blockImage } from './util.js';
import { parseInline, plainText } from './markdown.js';
import { mergeTheme, familyOf, CM, layoutWithToc, Layout, renderBlocks, tocFromMarks } from './pdf.js';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const PAGE_TWIPS = { A4: [11906, 16838], Letter: [12240, 15840] };
const twips = (cm) => Math.round(cm * 567);
const tw = (pt) => Math.round(pt * 20);

/** The font name Word should use for a theme font. */
export function docxFont(font) {
  const fam = familyOf(font);
  if (/arial|times new roman|calibri|georgia|garamond|cambria|verdana/i.test(font || '')) return font;
  return fam === 'Times' ? 'Times New Roman' : fam === 'Courier' ? 'Courier New' : 'Arial';
}

const JC = { left: 'left', center: 'center', right: 'right', justify: 'both' };

function lineSpacing(ls) {
  return `w:line="${Math.round(240 * (ls || 1))}" w:lineRule="auto"`;
}

/**
 * The DOCX file of a document.
 * @param {{ title?: string, blocks: object[] }} doc
 * @param {{
 *   theme?: object, meta?: { title?: string, author?: string, subject?: string, keywords?: string, lang?: string },
 *   firstSection?: { pageNumbers?: boolean, start?: number }, tocTitle?: string,
 *   toc?: Array<{ text: string, level: number, page: string }>
 * }} [opts]
 * @returns {{ bytes: Uint8Array, notes: string[] }}
 */
export function documentDocx(doc, opts = {}) {
  const t = mergeTheme(opts.theme);
  const font = docxFont(t.font);
  const rels = [];
  const media = [];
  const addRel = (type, target, external = false) => {
    const id = `rId${rels.length + 10}`;
    rels.push({ id, type, target, external });
    return id;
  };
  const nums = [];
  let drawingId = 1;

  // The table of contents entries: given, or measured with a PDF layout pass of the same theme.
  let toc = opts.toc || null;
  if (!toc && doc.blocks.some((b) => b.type === 'toc')) {
    const L = layoutWithToc(doc.blocks, (entries) => {
      const lay = new Layout({ page: t.page, margins: t.margins, font: t.font, size: t.size, lineSpacing: t.lineSpacing, pageNumbers: t.pageNumbers });
      renderBlocks(lay, doc.blocks, t, { toc: entries, tocTitle: opts.tocTitle });
      return lay;
    });
    toc = tocFromMarks(L);
  }

  const runXml = (r, base = {}) => {
    const props = [];
    if (r.code || base.code) props.push('<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>');
    if (r.b || base.b) props.push('<w:b/><w:bCs/>');
    if (r.i || base.i) props.push('<w:i/><w:iCs/>');
    if (r.link) props.push('<w:rStyle w:val="Hyperlink"/>');
    if (base.color) props.push(`<w:color w:val="${base.color}"/>`);
    if (base.size) props.push(`<w:sz w:val="${Math.round(base.size * 2)}"/><w:szCs w:val="${Math.round(base.size * 2)}"/>`);
    const rPr = props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
    const parts = String(r.text).split('\n');
    const body = parts.map((p, i) => `${i ? '<w:br/>' : ''}${p ? `<w:t xml:space="preserve">${escXml(p)}</w:t>` : ''}`).join('');
    return `<w:r>${rPr}${body}</w:r>`;
  };
  const runsXml = (runs, base) => {
    let out = '';
    for (const r of runs) {
      if (r.link && /^(https?:|mailto:)/i.test(r.link)) {
        const id = addRel(`${REL}/hyperlink`, r.link, true);
        out += `<w:hyperlink r:id="${id}">${runXml(r, base)}</w:hyperlink>`;
      } else out += runXml({ ...r, link: undefined }, base);
    }
    return out;
  };
  const pPr = (o = {}) => {
    const parts = [];
    if (o.style) parts.push(`<w:pStyle w:val="${o.style}"/>`);
    if (o.keepNext) parts.push('<w:keepNext/>');
    if (o.pageBreakBefore) parts.push('<w:pageBreakBefore/>');
    if (o.num) parts.push(`<w:numPr><w:ilvl w:val="${o.num.level}"/><w:numId w:val="${o.num.id}"/></w:numPr>`);
    if (o.border) parts.push('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>');
    if (o.shade) parts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${o.shade}"/>`);
    if (o.tabs) parts.push(`<w:tabs>${o.tabs}</w:tabs>`);
    if (o.spacing) parts.push(`<w:spacing ${o.spacing}/>`);
    if (o.ind) parts.push(`<w:ind ${o.ind}/>`);
    if (o.jc) parts.push(`<w:jc w:val="${JC[o.jc] || 'left'}"/>`);
    if (o.sect) parts.push(o.sect);
    return parts.length ? `<w:pPr>${parts.join('')}</w:pPr>` : '';
  };
  const para = (runs, o = {}, base) => `<w:p>${pPr(o)}${runsXml(runs, base)}</w:p>`;

  const sectXml = (s, last) => {
    const [w, h] = PAGE_TWIPS[t.page] || PAGE_TWIPS.A4;
    const m = t.margins;
    const pn = t.pageNumbers;
    const refs = [];
    if (s.pageNumbers && pn) {
      const top = (pn.position || 'bottom-center').startsWith('top');
      refs.push(`<w:${top ? 'header' : 'footer'}Reference w:type="default" r:id="${top ? 'rIdHeaderNum' : 'rIdFooterNum'}"/>`);
      refs.push(`<w:${top ? 'footer' : 'header'}Reference w:type="default" r:id="${top ? 'rIdFooterEmpty' : 'rIdHeaderEmpty'}"/>`);
    } else {
      refs.push('<w:headerReference w:type="default" r:id="rIdHeaderEmpty"/>', '<w:footerReference w:type="default" r:id="rIdFooterEmpty"/>');
    }
    const offset = twips(pn?.offset ?? 1.25);
    return `<w:sectPr>${refs.join('')}${last ? '' : '<w:type w:val="nextPage"/>'}<w:pgSz w:w="${w}" w:h="${h}"/><w:pgMar w:top="${twips(m.top)}" w:right="${twips(m.right)}" w:bottom="${twips(m.bottom)}" w:left="${twips(m.left)}" w:header="${offset}" w:footer="${offset}" w:gutter="0"/>${s.start ? `<w:pgNumType w:start="${s.start}"/>` : ''}<w:cols w:space="708"/></w:sectPr>`;
  };

  const body = [];
  let section = { pageNumbers: !!t.pageNumbers, ...(opts.firstSection || {}) };
  const notes = [];

  const render = (blocks, ctx = {}) => {
    const indent = ctx.indent || 0;
    const base = ctx.size ? { size: ctx.size } : undefined;
    const ital = ctx.italic ? { ...(base || {}), i: true } : base;
    const pSpacing = (o = {}) => `w:before="${tw(o.before ?? t.paragraph.before ?? 0)}" w:after="${tw(o.after ?? ctx.after ?? t.paragraph.after ?? 0)}" ${lineSpacing(o.ls ?? ctx.lineSpacing ?? t.lineSpacing)}`;
    const ind = (o = {}) => {
      const left = o.left ?? indent;
      const parts = [];
      if (left) parts.push(`w:left="${tw(left)}"`);
      if (o.first) parts.push(o.first > 0 ? `w:firstLine="${twips(o.first)}"` : `w:hanging="${twips(-o.first)}"`);
      return parts.join(' ') || null;
    };
    for (let k = 0; k < blocks.length; k++) {
      const b = blocks[k];
      switch (b.type) {
        case 'heading': {
          const lvl = Math.min(6, Math.max(1, b.level || 1));
          const h = t.headings[lvl] || {};
          const runs = parseInline(b.text);
          body.push(para(runs, { style: b.toc === false || b.mark === false ? 'HeadingNoToc' + lvl : `Heading${lvl}`, ind: ind(), pageBreakBefore: h.pageBreak && body.length > 0 && !/w:br w:type="page"|<w:sectPr/.test(body[body.length - 1] || '') }));
          break;
        }
        case 'paragraph': {
          const first = b.align === 'center' || b.align === 'right' ? 0 : (ctx.indentFirst ?? t.paragraph.indentFirst ?? 0);
          body.push(para(parseInline(b.text), { style: ctx.style, jc: b.align || ctx.align || t.paragraph.align, spacing: pSpacing(), ind: ind({ first }) }, ital));
          break;
        }
        case 'list': {
          const level = ctx.level || 0;
          let numId = ctx.numId;
          if (!numId || b.ordered !== ctx.ordered) {
            numId = nums.length + 1;
            nums.push({ id: numId, ordered: !!b.ordered, start: b.start || 1 });
          }
          b.items.forEach((it, n) => {
            const step = (t.list.indent || 0.63) * CM;
            body.push(para(parseInline(it.text), {
              style: 'ListParagraph', num: { id: numId, level },
              spacing: pSpacing({ after: n === b.items.length - 1 && !it.children ? (ctx.after ?? t.paragraph.after) : 2 }),
              ind: `w:left="${tw(indent + step * (level + 1))}" w:hanging="${tw(step * 0.7)}"`,
              jc: (ctx.align || t.paragraph.align) === 'justify' ? 'justify' : 'left'
            }, ital));
            if (it.children) render(it.children, { ...ctx, level: level + 1, numId, ordered: b.ordered, indentFirst: 0 });
          });
          break;
        }
        case 'table': {
          const rows = [b.header, ...(b.rows || [])].filter(Boolean);
          const cols = Math.max(...rows.map((r) => r.length));
          const [pw] = PAGE_TWIPS[t.page] || PAGE_TWIPS.A4;
          const total = pw - twips(t.margins.left) - twips(t.margins.right) - tw(indent);
          const lens = new Array(cols).fill(3);
          rows.forEach((r) => r.forEach((c, i) => { lens[i] = Math.max(lens[i], Math.min(40, plainText(String(c ?? '')).length)); }));
          const sum = lens.reduce((a, x) => a + x, 0);
          const widths = lens.map((l) => Math.floor((l / sum) * total));
          const size = t.table.size || Math.max(8, (ctx.size || t.size) - 1);
          const headFill = t.colors?.tableHead ? String(t.colors.tableHead).replace('#', '').toUpperCase() : 'EDEDED';
          const headColor = t.colors?.tableHeadText ? String(t.colors.tableHeadText).replace('#', '').toUpperCase() : undefined;
          const trs = rows.map((r, ri) => {
            const head = ri === 0 && !!b.header;
            const tcs = widths.map((w, ci) => {
              const align = head ? 'left' : (b.align || [])[ci] || 'left';
              return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? `<w:shd w:val="clear" w:color="auto" w:fill="${headFill}"/>` : ''}</w:tcPr>${para(parseInline(String(r[ci] ?? '')), { jc: align, spacing: `w:before="40" w:after="40" ${lineSpacing(1)}`, ind: null }, { size, b: head || undefined, color: head ? headColor : undefined })}</w:tc>`;
            }).join('');
            return `<w:tr>${head ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}${tcs}</w:tr>`;
          }).join('');
          body.push(`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${total}" w:type="dxa"/>${indent ? `<w:tblInd w:w="${tw(indent)}" w:type="dxa"/>` : ''}<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${trs}</w:tbl>`);
          body.push(para([], { spacing: `w:before="0" w:after="0" ${lineSpacing(1)}` }));
          break;
        }
        case 'quote': {
          const q = t.quote || {};
          render(b.blocks || [{ type: 'paragraph', text: b.text || '' }], { ...ctx, indent: indent + (q.indentLeft ?? 1) * CM, size: q.size || ctx.size, italic: q.italic, lineSpacing: q.lineSpacing || ctx.lineSpacing, align: q.align || ctx.align, indentFirst: 0, after: q.after, style: 'Quote' });
          break;
        }
        case 'code': {
          const lines = String(b.text || '').split('\n');
          lines.forEach((line, n) => body.push(para([{ text: line, code: true }], { style: 'Code', ind: ind(), spacing: `w:before="0" w:after="${n === lines.length - 1 ? 160 : 0}" ${lineSpacing(1)}` })));
          break;
        }
        case 'hr':
          body.push(para([], { border: true, spacing: `w:before="120" w:after="120" ${lineSpacing(1)}` }));
          break;
        case 'pagebreak':
          if (blocks[k + 1]?.type === 'section') break;
          body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
          break;
        case 'section':
          body.push(`<w:p>${pPr({ sect: sectXml(section, false), spacing: `w:before="0" w:after="0" ${lineSpacing(1)}` })}</w:p>`);
          section = { pageNumbers: !!b.pageNumbers, start: b.start };
          break;
        case 'toc': {
          const title = b.title ?? ctx.tocTitle ?? opts.tocTitle ?? 'Contents';
          if (title) body.push(para([{ text: title }], { style: 'TOCHeading', jc: t.tocTitleAlign || 'left' }));
          const entries = toc || [];
          const begin = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>';
          const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
          if (!entries.length) body.push(`<w:p>${begin}<w:r><w:t>Update this field to build the table of contents.</w:t></w:r>${end}</w:p>`);
          entries.forEach((e, n) => {
            const lvl = Math.min(3, e.level || 1);
            const runs = runsXml(parseInline(e.text), lvl === 1 && t.tocBoldTop !== false ? { b: true } : undefined);
            body.push(`<w:p>${pPr({ style: `TOC${lvl}` })}${n === 0 ? begin : ''}${runs}<w:r><w:tab/></w:r><w:r><w:t>${escXml(e.page)}</w:t></w:r>${n === entries.length - 1 ? end : ''}</w:p>`);
          });
          break;
        }
        case 'image': {
          const img = blockImage(b);
          if (!img) { body.push(para([{ text: `[${b.alt || 'image'}]`, i: true }], { jc: 'center' })); break; }
          const ext = img.info.type === 'png' ? 'png' : 'jpeg';
          const n = media.length + 1;
          media.push({ name: `word/media/image${n}.${ext}`, data: img.data });
          const rid = addRel(`${REL}/image`, `media/image${n}.${ext}`);
          const [pw] = PAGE_TWIPS[t.page] || PAGE_TWIPS.A4;
          const maxPt = (pw - twips(t.margins.left) - twips(t.margins.right)) / 20 - indent;
          let wPt = Math.min(b.width ? b.width * CM : img.info.width * 0.75, maxPt);
          let hPt = (wPt * img.info.height) / img.info.width;
          if (hPt > 640) { hPt = 640; wPt = (hPt * img.info.width) / img.info.height; }
          const cx = Math.round(wPt * 12700);
          const cy = Math.round(hPt * 12700);
          const id = drawingId++;
          const alt = escXml(b.alt || `image ${n}`);
          body.push(`<w:p>${pPr({ jc: 'center', ind: ind() })}<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${alt}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="image${n}.${ext}" descr="${alt}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
          break;
        }
        default:
          if (b.text) body.push(para(parseInline(String(b.text)), { spacing: pSpacing() }));
      }
    }
  };
  render(doc.blocks);
  if (!body.length || body[body.length - 1].startsWith('<w:tbl>')) body.push('<w:p/>');

  const documentXml = `${XML}<w:document ${NS}><w:body>${body.join('')}${sectXml(section, true)}</w:body></w:document>`;
  const meta = { title: doc.title, ...(opts.meta || {}) };
  const textTw = (PAGE_TWIPS[t.page] || PAGE_TWIPS.A4)[0] - twips(t.margins.left) - twips(t.margins.right);
  const files = [
    { name: '[Content_Types].xml', data: contentTypes(media) },
    { name: '_rels/.rels', data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: coreXml(meta) },
    { name: 'docProps/app.xml', data: `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>hivedesk</Application></Properties>` },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/_rels/document.xml.rels', data: documentRels(rels) },
    { name: 'word/styles.xml', data: stylesXml(t, font, meta.lang, textTw) },
    { name: 'word/numbering.xml', data: numberingXml(nums, t) },
    { name: 'word/settings.xml', data: `${XML}<w:settings ${NS}><w:defaultTabStop w:val="708"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>` },
    { name: 'word/header1.xml', data: hdrXml('hdr', t.pageNumbers, textTw) },
    { name: 'word/header2.xml', data: hdrXml('hdr', null) },
    { name: 'word/footer1.xml', data: hdrXml('ftr', t.pageNumbers, textTw) },
    { name: 'word/footer2.xml', data: hdrXml('ftr', null) },
    ...media
  ];
  return { bytes: zip(files), notes };
}

function contentTypes(media) {
  const o = (part, type) => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`;
  const exts = new Set(media.map((m) => m.name.split('.').pop()));
  return `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.has('png') ? '<Default Extension="png" ContentType="image/png"/>' : ''}${exts.has('jpeg') ? '<Default Extension="jpeg" ContentType="image/jpeg"/>' : ''}${o('word/document.xml', 'document.main')}${o('word/styles.xml', 'styles')}${o('word/numbering.xml', 'numbering')}${o('word/settings.xml', 'settings')}${o('word/header1.xml', 'header')}${o('word/header2.xml', 'header')}${o('word/footer1.xml', 'footer')}${o('word/footer2.xml', 'footer')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
}

/** docProps/core.xml (shared by docx, xlsx and pptx). */
export function coreXml(meta = {}) {
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${meta.title ? `<dc:title>${escXml(meta.title)}</dc:title>` : ''}${meta.subject ? `<dc:subject>${escXml(meta.subject)}</dc:subject>` : ''}${meta.author ? `<dc:creator>${escXml(meta.author)}</dc:creator>` : ''}${meta.keywords ? `<cp:keywords>${escXml(meta.keywords)}</cp:keywords>` : ''}${meta.lang ? `<dc:language>${escXml(meta.lang)}</dc:language>` : ''}<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
}

function documentRels(rels) {
  const fixed = [
    ['rId1', `${REL}/styles`, 'styles.xml'], ['rId2', `${REL}/numbering`, 'numbering.xml'], ['rId3', `${REL}/settings`, 'settings.xml'],
    ['rIdHeaderNum', `${REL}/header`, 'header1.xml'], ['rIdHeaderEmpty', `${REL}/header`, 'header2.xml'],
    ['rIdFooterNum', `${REL}/footer`, 'footer1.xml'], ['rIdFooterEmpty', `${REL}/footer`, 'footer2.xml']
  ].map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`);
  const more = rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${escXml(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`);
  return `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${fixed.join('')}${more.join('')}</Relationships>`;
}

function hdrXml(kind, pn, textTw = 9638) {
  let p = '<w:p/>';
  if (pn) {
    const pos = pn.position || 'bottom-center';
    const jc = pos.endsWith('right') ? 'right' : 'center';
    const size = Math.round((pn.size || 10) * 2);
    const rPr = `<w:rPr><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`;
    const field = `<w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rPr}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rPr}<w:t>1</w:t></w:r><w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`;
    const prefix = pn.prefix ? `<w:r>${rPr}<w:t xml:space="preserve">${escXml(pn.prefix)}</w:t></w:r>` : '';
    if (pn.runningHead) {
      p = `<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="${textTw}"/></w:tabs></w:pPr><w:r>${rPr}<w:t xml:space="preserve">${escXml(pn.runningHead)}</w:t></w:r><w:r>${rPr}<w:tab/></w:r>${prefix}${field}</w:p>`;
    } else p = `<w:p><w:pPr><w:jc w:val="${jc}"/></w:pPr>${prefix}${field}</w:p>`;
  }
  return `${XML}<w:${kind} ${NS}>${p}</w:${kind}>`;
}

function stylesXml(t, font, lang, textTw = 9638) {
  const sz = (pt) => Math.round(pt * 2);
  const rFonts = `<w:rFonts w:ascii="${escXml(font)}" w:hAnsi="${escXml(font)}" w:eastAsia="${escXml(font)}" w:cs="${escXml(font)}"/>`;
  const p = t.paragraph;
  const col = (c) => (c ? `<w:color w:val="${String(c).replace('#', '').toUpperCase()}"/>` : '');
  const hf = t.headingFont ? docxFont(t.headingFont) : '';
  const hFonts = hf ? `<w:rFonts w:ascii="${escXml(hf)}" w:hAnsi="${escXml(hf)}" w:cs="${escXml(hf)}"/>` : '';
  const line = t.colors?.line ? String(t.colors.line).replace('#', '').toUpperCase() : '595959';
  const headings = [1, 2, 3, 4, 5, 6].map((l) => {
    const h = t.headings[l] || {};
    const props = `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${tw(h.before || 0)}" w:after="${tw(h.after || 0)}" ${lineSpacing(h.lineSpacing || 1)}/><w:ind w:firstLine="0"/>${h.align ? `<w:jc w:val="${JC[h.align]}"/>` : ''}<w:outlineLvl w:val="${l - 1}"/></w:pPr><w:rPr>${hFonts}${h.bold ? '<w:b/><w:bCs/>' : ''}${h.italic ? '<w:i/><w:iCs/>' : ''}${col(l <= 2 ? t.colors?.heading : t.colors?.text)}<w:sz w:val="${sz(h.size || t.size)}"/><w:szCs w:val="${sz(h.size || t.size)}"/></w:rPr>`;
    const noToc = props.replace(/<w:outlineLvl w:val="\d"\/>/, '');
    return `<w:style w:type="paragraph" w:styleId="Heading${l}"><w:name w:val="heading ${l}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>${props}</w:style>`
      + `<w:style w:type="paragraph" w:customStyle="1" w:styleId="HeadingNoToc${l}"><w:name w:val="Heading ${l} (not in contents)"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>${noToc}</w:style>`;
  }).join('');
  const toc = [1, 2, 3].map((l) => `<w:style w:type="paragraph" w:styleId="TOC${l}"><w:name w:val="toc ${l}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${textTw}"/></w:tabs><w:spacing w:before="0" w:after="60"/><w:ind w:left="${t.tocIndent === false ? 0 : (l - 1) * 340}" w:firstLine="0"/><w:jc w:val="left"/></w:pPr></w:style>`).join('');
  const q = t.quote || {};
  return `${XML}<w:styles ${NS}>`
    + `<w:docDefaults><w:rPrDefault><w:rPr>${rFonts}<w:sz w:val="${sz(t.size)}"/><w:szCs w:val="${sz(t.size)}"/><w:lang w:val="${escXml(lang || 'en-US')}" w:eastAsia="${escXml(lang || 'en-US')}" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="${tw(p.before || 0)}" w:after="${tw(p.after || 0)}" ${lineSpacing(t.lineSpacing)}/>${p.indentFirst ? `<w:ind w:firstLine="${twips(p.indentFirst)}"/>` : ''}<w:jc w:val="${JC[p.align] || 'left'}"/></w:pPr></w:style>`
    + `<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>`
    + headings
    + `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz((t.headings[1] || {}).size || t.size)}"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="${twips(q.indentLeft ?? 1)}" w:firstLine="0"/></w:pPr><w:rPr>${q.italic ? '<w:i/>' : ''}${q.size ? `<w:sz w:val="${sz(q.size)}"/><w:szCs w:val="${sz(q.size)}"/>` : ''}</w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:ind w:firstLine="0"/><w:jc w:val="left"/></w:pPr><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="${sz(Math.max(7, t.size - 2))}"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:ind w:left="720" w:firstLine="0"/><w:contextualSpacing/></w:pPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="240"/><w:ind w:firstLine="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz((t.headings[1] || {}).size || t.size)}"/></w:rPr></w:style>`
    + toc
    + `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:rPr><w:color w:val="${t.colors?.accent ? String(t.colors.accent).replace('#', '').toUpperCase() : '1F5FAD'}"/><w:u w:val="single"/></w:rPr></w:style>`
    + `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>`
    + `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:uiPriority w:val="39"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="${line}"/><w:left w:val="single" w:sz="4" w:space="0" w:color="${line}"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="${line}"/><w:right w:val="single" w:sz="4" w:space="0" w:color="${line}"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="${line}"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="${line}"/></w:tblBorders></w:tblPr></w:style>`
    + '</w:styles>';
}

function numberingXml(nums, t) {
  const step = Math.round((t.list.indent || 0.63) * 567);
  const lvls = (ordered) => Array.from({ length: 9 }, (_, l) => {
    const fmt = ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][l % 3] : 'bullet';
    const text = ordered ? `%${l + 1}.` : ['•', '\u2013', '▪'][l % 3];
    const font = ordered ? '' : `<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:hint="default"/></w:rPr>`;
    return `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${step * (l + 1)}" w:hanging="${Math.round(step * 0.7)}"/></w:pPr>${font}</w:lvl>`;
  }).join('');
  const abstract = `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvls(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvls(true)}</w:abstractNum>`;
  const list = nums.map((n) => `<w:num w:numId="${n.id}"><w:abstractNumId w:val="${n.ordered ? 1 : 0}"/>${n.ordered ? `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${n.start}"/></w:lvlOverride>` : ''}</w:num>`).join('');
  return `${XML}<w:numbering ${NS}>${abstract}${list}</w:numbering>`;
}
