// PPTX (PresentationML, ECMA-376) writer in plain JavaScript: 16:9 slides with a template's colors and
// type (src/files/templates), a title slide, content slides with bullets in up to three levels and bold
// or italic runs, paragraphs, native tables, a chart shown as bar charts drawn with shapes, slide
// numbers and speaker notes. Opens in PowerPoint, LibreOffice Impress, Keynote and Google Slides.
// No node: imports.
import { zip } from './zip.js';
import { escXml } from './util.js';
import { parseInline, plainText } from './markdown.js';
import { resolveTokens } from './design.js';
import { normalizeInput, slidesFrom } from './template.js';
import { chartData } from './charts.js';

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml';
const W = 12192000;
const H = 6858000;
const EMU = 12700; // per point
const X0 = 685800;

const hex = (c) => String(c || '#000000').replace('#', '').slice(0, 6).toUpperCase();
const clean = (s) => escXml(String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''));
const FONT = { Helvetica: 'Arial', Times: 'Times New Roman', Courier: 'Courier New' };

function rels(list) {
  return `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
}

/** Text runs of inline markdown. */
function runs(text, o) {
  const list = typeof text === 'string' ? parseInline(text) : text;
  return list.map((r) => {
    const t = r.text.replace(/\n/g, ' ');
    return `<a:r><a:rPr lang="${o.lang}" sz="${Math.round(o.size * 100)}"${r.b || o.bold ? ' b="1"' : ''}${r.i || o.italic ? ' i="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${hex(o.color)}"/></a:solidFill><a:latin typeface="${r.code ? 'Courier New' : o.font}"/></a:rPr><a:t>${clean(t)}</a:t></a:r>`;
  }).join('');
}

function shape(id, name, x, y, w, h, body, fill = null) {
  const sp = fill ? `<a:solidFill><a:srgbClr val="${hex(fill)}"/></a:solidFill><a:ln><a:noFill/></a:ln>` : '<a:noFill/>';
  const tx = body == null ? '' : `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"${body.anchor ? ` anchor="${body.anchor}"` : ''}><a:normAutofit/></a:bodyPr><a:lstStyle/>${body.paras || '<a:p><a:endParaRPr lang="en-US"/></a:p>'}</p:txBody>`;
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${clean(name)}"/><p:cNvSpPr${body ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(w)}" cy="${Math.round(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${sp}</p:spPr>${tx}</p:sp>`;
}

function para(content, o = {}) {
  const ppr = [];
  if (o.level != null) {
    const marL = 342900 + o.level * 342900;
    ppr.push(`<a:pPr marL="${marL}" indent="-285750"${o.level ? ` lvl="${o.level}"` : ''}><a:spcBef><a:spcPts val="${o.before ?? 600}"/></a:spcBef><a:buClr><a:srgbClr val="${hex(o.bullet)}"/></a:buClr>${o.number ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${o.start > 1 ? ` startAt="${o.start}"` : ''}/>` : `<a:buFont typeface="Arial"/><a:buChar char="${o.level ? '-' : '&#8226;'}"/>`}</a:pPr>`);
  } else ppr.push(`<a:pPr${o.align ? ` algn="${o.align}"` : ''}><a:spcBef><a:spcPts val="${o.before ?? 0}"/></a:spcBef><a:buNone/></a:pPr>`);
  return `<a:p>${ppr.join('')}${content}</a:p>`;
}

function table(id, x, y, w, rows, T, o) {
  const cols = Math.max(...rows.map((r) => r.length));
  const colW = Math.floor(w / cols);
  const rowH = Math.round(o.size * 2.1 * EMU);
  const cell = (text, head, zebra) => {
    const fill = head ? T.colors.primary : zebra ? T.colors.surface : '#ffffff';
    const color = head ? T.colors.onPrimary : T.colors.text;
    return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${runs(String(text ?? ''), { ...o, color, bold: head })}</a:p></a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720"><a:lnB w="6350"><a:solidFill><a:srgbClr val="${hex(T.colors.line)}"/></a:solidFill></a:lnB><a:solidFill><a:srgbClr val="${hex(fill)}"/></a:solidFill></a:tcPr></a:tc>`;
  };
  const trs = rows.map((r, ri) => `<a:tr h="${rowH}">${Array.from({ length: cols }, (_, ci) => cell(r[ci], ri === 0 && o.header, ri > 0 && ri % 2 === 0)).join('')}</a:tr>`).join('');
  return { xml: `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${colW * cols}" cy="${rowH * rows.length}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="${o.header ? 1 : 0}" bandRow="1"/><a:tblGrid>${Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join('')}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`, h: rowH * rows.length };
}

/** Bar shapes for a chart block (drawn with rectangles, so every app shows them). */
function barChart(idStart, x, y, w, h, b, T, o) {
  const d = chartData(b);
  const values = d.series.flatMap((s) => s.values);
  const max = Math.max(1e-9, ...values.map((v) => Math.abs(v)));
  const n = d.labels.length || 1;
  const k = Math.max(1, d.series.length);
  const labelH = o.size * 1.8 * EMU;
  const plotH = h - labelH * 2;
  const groupW = w / n;
  const barW = (groupW * 0.7) / k;
  const out = [];
  let id = idStart;
  if (b.title) out.push(shape(id++, 'Chart title', x, y, w, labelH, { paras: para(runs(b.title, { ...o, bold: true, color: T.colors.heading })) }));
  const base = y + labelH + plotH;
  d.labels.forEach((lab, i) => {
    d.series.forEach((s, j) => {
      const v = Math.max(0, s.values[i] || 0);
      const bh = (v / max) * plotH;
      const bx = x + i * groupW + groupW * 0.15 + j * barW;
      if (bh > 0) out.push(shape(id++, `Bar ${i + 1}.${j + 1}`, bx, base - bh, barW * 0.92, bh, null, T.colors.chart[j % T.colors.chart.length]));
    });
    out.push(shape(id++, `Label ${i + 1}`, x + i * groupW, base + 4 * EMU, groupW, labelH, { paras: para(runs(String(lab), { ...o, size: o.size * 0.8, color: T.colors.muted }), { align: 'ctr' }) }));
  });
  out.push(shape(id++, 'Axis', x, base, w, 1 * EMU, null, T.colors.line));
  if (d.series.length > 1) {
    out.push(shape(id++, 'Legend', x, base + labelH, w, labelH, { paras: para(d.series.map((s, j) => runs(`■ `, { ...o, size: o.size * 0.8, color: T.colors.chart[j % T.colors.chart.length] }) + runs(`${s.name || `${j + 1}`}    `, { ...o, size: o.size * 0.8, color: T.colors.muted })).join('')) }));
  }
  return { xml: out.join(''), next: id };
}

function slideXml(shapes, bg) {
  const bgXml = bg ? `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(bg)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` : '';
  return `${XML}<p:sld ${NS}><p:cSld>${bgXml}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

function notesXml(text, n) {
  return `${XML}<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`
    + `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image ${n}"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>`
    + `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes ${n}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${String(text).split(/\n+/).map((l) => `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${clean(l)}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`
    + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>';
}

function themeXml(T, font) {
  const c = T.colors;
  const accents = [c.primary, c.accent, c.secondary, ...c.chart.slice(3), c.muted, c.muted].slice(0, 6);
  return `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="hivedesk"><a:themeElements><a:clrScheme name="hivedesk"><a:dk1><a:srgbClr val="${hex(c.text)}"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="${hex(c.primary)}"/></a:dk2><a:lt2><a:srgbClr val="${hex(c.surface)}"/></a:lt2>${accents.map((a, i) => `<a:accent${i + 1}><a:srgbClr val="${hex(a)}"/></a:accent${i + 1}>`).join('')}<a:hlink><a:srgbClr val="${hex(c.accent)}"/></a:hlink><a:folHlink><a:srgbClr val="${hex(c.secondary)}"/></a:folHlink></a:clrScheme>`
    + `<a:fontScheme name="hivedesk"><a:majorFont><a:latin typeface="${font.heading}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${font.body}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>`
    + '<a:fmtScheme name="hivedesk"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>'
    + '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>'
    + '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
    + '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
}

const TREE = '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>';
const CLRMAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

/**
 * Slides from content: { title, subtitle, slides: [{ title, bullets?, text?, notes? }] }, markdown with one
 * slide per ## heading, or a document. Returns { title, subtitle, author, slides: [{ title, blocks, notes }] }.
 */
export function deckOf(content, fallbackTitle = '') {
  if (content && typeof content === 'object' && Array.isArray(content.slides)) {
    return {
      title: content.title || fallbackTitle, subtitle: content.subtitle || '', author: content.author || '',
      slides: content.slides.map((s) => ({
        title: s.title || '',
        blocks: s.blocks || [...(s.text ? [{ type: 'paragraph', text: String(s.text) }] : []), ...(s.bullets?.length ? [{ type: 'list', ordered: false, items: s.bullets.map((t) => ({ text: String(t) })) }] : [])],
        notes: s.notes || ''
      }))
    };
  }
  const c = normalizeInput(content);
  return { title: c.title || fallbackTitle, subtitle: c.subtitle, author: c.author, slides: slidesFrom(c) };
}

/**
 * The PPTX file of a deck.
 * @param {object|string} content see deckOf
 * @param {{ template?: object, lang?: string, title?: string }} [opts]
 * @returns {{ bytes: Uint8Array, slides: number, notes: string[] }}
 */
export function deckPptx(content, opts = {}) {
  const deck = deckOf(content, opts.title);
  const T = resolveTokens(opts.template || {});
  const font = { heading: FONT[T.fonts.heading] || 'Arial', body: FONT[T.fonts.body] || 'Arial' };
  const lang = /^[a-z]{2}(-[A-Z]{2})?$/.test(opts.lang || '') ? opts.lang : 'en-US';
  const C = T.colors;
  const notesOut = [];
  const files = [];
  const add = (name, data) => files.push({ name, data });
  const list = [{ kind: 'title' }, ...deck.slides.map((s) => ({ kind: 'content', ...s }))];
  const hasNotes = list.some((s) => s.notes);
  const types = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    `<Override PartName="/ppt/presentation.xml" ContentType="${CT}.presentation.main+xml"/>`,
    `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}.slideMaster+xml"/>`,
    `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT}.slideLayout+xml"/>`,
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
  ];
  const presRels = [['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml']];
  if (hasNotes) {
    presRels.push(['rId3', 'notesMaster', 'notesMasters/notesMaster1.xml']);
    types.push(`<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${CT}.notesMaster+xml"/>`, '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>');
  }
  const body = Math.max(14, Math.min(24, T.sizes.body * 1.75));
  const base = { lang, font: font.body, size: body, color: C.text };
  const ids = [];
  list.forEach((s, i) => {
    const n = i + 1;
    let xml;
    if (s.kind === 'title') {
      const meta = deck.subtitle || deck.author || '';
      xml = slideXml(
        shape(2, 'Accent', X0, H * 0.36, 1371600, 54864, null, C.accent)
        + shape(3, 'Title', X0, H * 0.39, W - 2 * X0, H * 0.3, { anchor: 't', paras: para(runs(deck.title || 'hivedesk', { ...base, font: font.heading, size: 44, bold: true, color: C.onPrimary })) })
        + (meta ? shape(4, 'Subtitle', X0, H * 0.72, W - 2 * X0, H * 0.12, { paras: para(runs(meta, { ...base, size: 20, color: C.onPrimary })) }) : ''),
        C.primary);
    } else {
      let id = 2;
      const parts = [shape(id++, 'Top band', 0, 0, W, 9 * EMU * 2, null, C.primary), shape(id++, 'Bottom line', 0, H - 6 * EMU, W, 6 * EMU, null, C.accent)];
      const titleH = 914400;
      if (s.title) {
        parts.push(shape(id++, 'Title', X0, 457200, W - 2 * X0, titleH, { anchor: 'b', paras: para(runs(s.title, { ...base, font: font.heading, size: 32, bold: true, color: C.heading })) }));
        parts.push(shape(id++, 'Title accent', X0, 457200 + titleH + 91440, 914400, 45720, null, C.accent));
      }
      let y = 457200 + titleH + 320040;
      const paras = [];
      const flushText = () => {
        if (!paras.length) return;
        const count = paras.length;
        const size = count > 9 ? body * 0.8 : body;
        const xmlParas = paras.map((p) => p(size)).join('');
        const h = Math.min(H - y - 457200, Math.max(1, count) * size * 1.9 * EMU);
        paras.length = 0;
        if (h < size * 1.5 * EMU) { notesOut.push('pptx_overflow'); return; }
        parts.push(shape(id++, 'Body', X0, y, W - 2 * X0, h, { paras: xmlParas }));
        y += h + 182880;
      };
      const walk = (blocks, level = 0) => {
        for (const b of blocks || []) {
          if (b.type === 'list') {
            b.items.forEach((it, k) => {
              paras.push((size) => para(runs(it.text, { ...base, size: size - level * 2 }), { level: Math.min(2, level), bullet: C.accent, number: b.ordered, start: k === 0 ? (b.start || 1) : 0 }));
              if (it.children) walk(it.children, level + 1);
            });
          } else if (b.type === 'paragraph' || b.type === 'heading') paras.push((size) => para(runs(b.text, { ...base, size: b.type === 'heading' ? size * 1.1 : size, bold: b.type === 'heading' }), { before: 600 }));
          else if (b.type === 'callout') paras.push((size) => para(runs(`${b.title ? `**${b.title}** ` : ''}${b.text || ''}`, { ...base, size, color: C.secondary }), { before: 600 }));
          else if (b.type === 'quote') walk(b.blocks, level);
          else if (b.type === 'stats') paras.push((size) => para((b.items || []).map((it) => runs(`${it.value} `, { ...base, size: size * 1.4, bold: true, color: C.primary }) + runs(`${it.label}    `, { ...base, size, color: C.muted })).join(''), { before: 600 }));
          else if (b.type === 'table') {
            flushText();
            const rows = [b.header, ...(b.rows || [])].filter(Boolean).map((r) => r.map((c) => plainText(String(c ?? ''))));
            const tsize = rows.length > 8 ? 12 : 14;
            const t = table(id++, X0, y, W - 2 * X0, rows.slice(0, 14), T, { ...base, size: tsize, header: !!b.header });
            parts.push(t.xml);
            y += t.h + 182880;
          } else if (b.type === 'chart') {
            flushText();
            const ch = barChart(id, X0, y, W - 2 * X0, Math.max(1828800, H - y - 548640), b, T, { ...base, size: 14 });
            parts.push(ch.xml);
            id = ch.next;
            y = H;
          } else if (b.type === 'code') paras.push((size) => para(runs([{ text: b.text, code: true }], { ...base, size: size * 0.75 }), { before: 300 }));
        }
      };
      walk(s.blocks);
      flushText();
      parts.push(shape(id++, 'Slide number', W - X0 - 914400, H - 411480, 914400, 228600, { paras: para(runs(String(n), { ...base, size: 11, color: C.muted }), { align: 'r' }) }));
      xml = slideXml(parts.join(''));
    }
    const rid = `rId${10 + i}`;
    presRels.push([rid, 'slide', `slides/slide${n}.xml`]);
    ids.push(`<p:sldId id="${256 + i}" r:id="${rid}"/>`);
    types.push(`<Override PartName="/ppt/slides/slide${n}.xml" ContentType="${CT}.slide+xml"/>`);
    add(`ppt/slides/slide${n}.xml`, xml);
    const r = [['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']];
    if (s.notes) {
      r.push(['rId2', 'notesSlide', `../notesSlides/notesSlide${n}.xml`]);
      types.push(`<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="${CT}.notesSlide+xml"/>`);
      add(`ppt/notesSlides/notesSlide${n}.xml`, notesXml(s.notes, n));
      add(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, rels([['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'], ['rId2', 'slide', `../slides/slide${n}.xml`]]));
    }
    add(`ppt/slides/_rels/slide${n}.xml.rels`, rels(r));
  });
  const theme = themeXml(T, font);
  add('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types.join('')}</Types>`);
  add('_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`);
  add('docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${clean(deck.title)}</dc:title><dc:creator>${clean(deck.author || 'hivedesk')}</dc:creator></cp:coreProperties>`);
  add('docProps/app.xml', `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>hivedesk</Application><Slides>${list.length}</Slides></Properties>`);
  add('ppt/presentation.xml', `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${hasNotes ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst>' : ''}<p:sldIdLst>${ids.join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  add('ppt/_rels/presentation.xml.rels', rels(presRels));
  add('ppt/slideMasters/slideMaster1.xml', `${XML}<p:sldMaster ${NS}>${TREE.replace('<p:cSld>', '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>')}${CLRMAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`);
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']]));
  add('ppt/slideLayouts/slideLayout1.xml', `${XML}<p:sldLayout ${NS} type="blank" preserve="1">${TREE.replace('<p:cSld>', '<p:cSld name="Blank">')}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]));
  add('ppt/theme/theme1.xml', theme);
  if (hasNotes) {
    add('ppt/notesMasters/notesMaster1.xml', `${XML}<p:notesMaster ${NS}>${TREE}${CLRMAP}</p:notesMaster>`);
    add('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([['rId1', 'theme', '../theme/theme2.xml']]));
    add('ppt/theme/theme2.xml', theme);
  }
  return { bytes: zip(files), slides: list.length, notes: [...new Set(notesOut)] };
}
