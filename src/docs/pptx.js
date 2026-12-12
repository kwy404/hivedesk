// PPTX (PresentationML) reader and writer for the deck model (src/docs/model.js). Keeps slide size, master
// layouts, placeholders (title, subtitle, body), text boxes with paragraphs, bullets, levels, alignment and
// run formatting, shapes (preset geometry, fill, outline, rotation), pictures, tables, charts (bar, column,
// line, pie, area, scatter), groups (flattened), slide backgrounds, transitions, entrance animations and
// speaker notes. Theme colors and fonts are read from the deck theme; the writer emits a theme, a master
// and one layout per model layout. Google Slides exports PPTX, so this reads those too. Isomorphic.
import { kids, kid, find, findAll, at, textOf } from './xml.js';
import { openPackage, writePackage, relsXml, contentTypesXml, coreXml, coreTitle, hexColor, ooColor, imageOf, toDataUrl, mimeOf, esc } from './pkg.js';
import { normDeck, mergeRuns, LAYOUTS, DECK_W, EMU_PER_PX } from './model.js';
import { themeById, mix } from './themes.js';

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml';
const EMU = EMU_PER_PX;

export const SHAPES = ['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'rightArrow', 'leftArrow', 'star5', 'line', 'hexagon', 'chevron', 'pentagon', 'parallelogram', 'cloud', 'heart', 'plus'];
export const TRANSITIONS = ['fade', 'push', 'wipe', 'split', 'cover', 'zoom', 'dissolve', 'cut'];
export const ANIMATIONS = ['appear', 'fade', 'fly', 'zoom', 'wipe'];
const ANIM_PRESET = { appear: [1, 0], fly: [2, 4], fade: [10, 0], wipe: [22, 4], zoom: [53, 16] };
const PRESET_ANIM = Object.fromEntries(Object.entries(ANIM_PRESET).map(([k, v]) => [v[0], k]));
const CHART_TAGS = { barChart: 'bar', bar3DChart: 'bar', lineChart: 'line', line3DChart: 'line', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'pie', areaChart: 'area', area3DChart: 'area', scatterChart: 'scatter' };

/* ---------------- reading ---------------- */

/**
 * Reads a PPTX file into a deck model.
 * @param {Uint8Array|ArrayBuffer} bytes
 */
export async function readPptx(bytes) {
  const pkg = await openPackage(bytes);
  const mainPart = Object.values(pkg.rels('')).find((r) => r.type === 'officeDocument')?.target || 'ppt/presentation.xml';
  const pres = pkg.xml(mainPart);
  if (!pres || !find(pres, 'sldIdLst')) throw Object.assign(new Error('this is not a PowerPoint deck (no ppt/presentation.xml)'), { code: 'bad_file' });
  const rels = pkg.rels(mainPart);
  const sz = find(pres, 'sldSz');
  const cx = Number(at(sz, 'cx')) || 12192000;
  const cy = Number(at(sz, 'cy')) || 6858000;
  const k = (DECK_W * EMU) / cx; // EMU scale onto a 960 px wide slide
  const themePart = Object.values(rels).find((r) => r.type === 'theme')?.target;
  const scheme = readScheme(themePart && pkg.xml(themePart));
  const ctx = { pkg, k, scheme, px: (v) => Math.round(((Number(v) || 0) * k) / EMU * 10) / 10 };
  const slides = [];
  for (const id of kids(find(pres, 'sldIdLst'), 'sldId')) {
    const rid = Object.entries(id.attrs).find(([k]) => k !== 'id' && k.endsWith(':id'))?.[1];
    const part = rels[rid]?.target;
    const x = part && pkg.xml(part);
    if (x) slides.push(readSlide(x, part, ctx));
  }
  return normDeck({ title: coreTitle(pkg) || slides[0]?.titleText || '', size: { w: DECK_W, h: Math.round((cy * k) / EMU) }, slides });
}

function readScheme(theme) {
  const out = {};
  const cs = find(theme, 'clrScheme');
  for (const c of kids(cs)) {
    const name = c.name.replace(/^.*:/, '');
    const v = at(kid(c, 'srgbClr'), 'val') || at(kid(c, 'sysClr'), 'lastClr');
    if (v) out[name] = `#${v.toLowerCase()}`;
  }
  const major = at(find(find(theme, 'majorFont'), 'latin'), 'typeface');
  const minor = at(find(find(theme, 'minorFont'), 'latin'), 'typeface');
  return { colors: out, major, minor };
}

/** #rrggbb of a DrawingML color holder (solidFill, a:ln, ...) with lumMod/lumOff tints. */
function colorIn(node, ctx) {
  if (!node) return undefined;
  const c = kid(node, 'srgbClr') || kid(node, 'schemeClr') || kid(node, 'sysClr') || kid(node, 'prstClr');
  if (!c) return undefined;
  let hex;
  const n = c.name.replace(/^.*:/, '');
  if (n === 'srgbClr') hex = hexColor(at(c, 'val'));
  else if (n === 'sysClr') hex = hexColor(at(c, 'lastClr')) || (at(c, 'val') === 'window' ? '#ffffff' : '#000000');
  else if (n === 'prstClr') hex = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080' }[at(c, 'val')];
  else {
    const v = at(c, 'val');
    const alias = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }[v] || v;
    hex = ctx.scheme.colors[alias];
  }
  if (!hex) return undefined;
  const mod = Number(at(kid(c, 'lumMod'), 'val'));
  const off = Number(at(kid(c, 'lumOff'), 'val'));
  if (mod && off) hex = mix(hex, '#ffffff', off / 100000);
  else if (mod && mod < 100000) hex = mix(hex, '#000000', 1 - mod / 100000);
  else if (kid(c, 'tint')) hex = mix(hex, '#ffffff', 1 - Number(at(kid(c, 'tint'), 'val')) / 100000);
  else if (kid(c, 'shade')) hex = mix(hex, '#000000', 1 - Number(at(kid(c, 'shade'), 'val')) / 100000);
  return hex;
}

/** The placeholders of a layout or master part: key "type:idx" and "type" to { xfrm, node }. */
function placeholders(pkg, part) {
  const out = {};
  const x = part && pkg.xml(part);
  for (const sp of findAll(x, 'sp')) {
    const ph = find(kid(sp, 'nvSpPr'), 'ph');
    if (!ph) continue;
    const type = at(ph, 'type') || 'body';
    const entry = { xfrm: find(kid(sp, 'spPr'), 'xfrm'), sp };
    out[`${type}:${at(ph, 'idx') || 0}`] = out[`${type}:${at(ph, 'idx') || 0}`] || entry;
    if (!out[type]) out[type] = entry;
    if (at(ph, 'idx')) out[`idx:${at(ph, 'idx')}`] = out[`idx:${at(ph, 'idx')}`] || entry;
  }
  return out;
}

function readSlide(x, part, base) {
  const { pkg } = base;
  const rels = pkg.rels(part);
  const layoutPart = Object.values(rels).find((r) => r.type === 'slideLayout')?.target;
  const layoutX = layoutPart && pkg.xml(layoutPart);
  const masterPart = layoutPart && Object.values(pkg.rels(layoutPart)).find((r) => r.type === 'slideMaster')?.target;
  const ctx = { ...base, rels, part, layoutPh: placeholders(pkg, layoutPart), masterPh: placeholders(pkg, masterPart), ids: {} };
  const elements = [];
  const tree = find(kid(x, 'cSld') || x, 'spTree');
  for (const n of kids(tree)) readNode(n, ctx, elements, null);
  const slide = { layout: layoutName(layoutX), elements, notes: '' };
  const bg = readBg(x, ctx) || (layoutX && readBg(layoutX, { ...ctx, rels: pkg.rels(layoutPart) })) || (masterPart && readBg(pkg.xml(masterPart), { ...ctx, rels: pkg.rels(masterPart) }));
  if (bg && bg !== '#ffffff') slide.bg = bg;
  const tr = find(x, 'transition');
  if (tr) {
    const type = kids(tr).map((c) => c.name.replace(/^.*:/, '')).find((n) => TRANSITIONS.includes(n) || n === 'randomBar' || n === 'cover' || n === 'pull');
    const dur = Number(at(tr, 'dur')) || { fast: 500, med: 750, slow: 1000 }[at(tr, 'spd')] || 700;
    if (type) slide.transition = { type: TRANSITIONS.includes(type) ? type : 'fade', dur };
  }
  readTiming(x, ctx, elements);
  const notesPart = Object.values(rels).find((r) => r.type === 'notesSlide')?.target;
  const nx = notesPart && pkg.xml(notesPart);
  if (nx) {
    const body = findAll(nx, 'sp').find((sp) => { const ph = find(sp, 'ph'); return ph && (at(ph, 'type') === 'body' || (!at(ph, 'type') && at(ph, 'idx') === '1')); });
    if (body) slide.notes = findAll(body, 'p').map((p) => findAll(p, 't').map(textOf).join('')).join('\n').trim();
  }
  const t = elements.find((e) => e.role === 'title');
  slide.titleText = t ? t.paras.map((p) => p.runs.map((r) => r.text).join('')).join(' ') : '';
  return slide;
}

function layoutName(lx) {
  const type = at(find(lx, 'sldLayout'), 'type') || at(kid(lx, 'sldLayout'), 'type');
  const name = String(at(find(lx, 'cSld'), 'name') || '').toLowerCase();
  const byType = { title: 'title', obj: 'title-content', tx: 'title-content', secHead: 'section', twoObj: 'two-content', twoTxTwoObj: 'two-content', titleOnly: 'title-only', blank: 'blank' }[type];
  if (byType) return byType;
  for (const k of Object.keys(LAYOUTS)) if (name === k || name === k.replace('-', ' ')) return k;
  return 'blank';
}

function readBg(x, ctx) {
  const bgPr = find(find(x, 'bg'), 'bgPr');
  if (bgPr) {
    const c = colorIn(kid(bgPr, 'solidFill'), ctx);
    if (c) return c;
    const blip = find(kid(bgPr, 'blipFill'), 'blip');
    const part = blip && ctx.rels[at(blip, 'embed')]?.target;
    if (part) return ctx.pkg.dataUrl(part) || undefined;
  }
  const ref = find(find(x, 'bg'), 'bgRef');
  return ref ? colorIn(ref, ctx) : undefined;
}

/** The box of an xfrm in deck pixels, through a group transform when given. */
function boxOf(xfrm, ctx, g) {
  if (!xfrm) return null;
  const off = kid(xfrm, 'off');
  const ext = kid(xfrm, 'ext');
  let b = { x: Number(at(off, 'x')) || 0, y: Number(at(off, 'y')) || 0, w: Number(at(ext, 'cx')) || 0, h: Number(at(ext, 'cy')) || 0 };
  if (g) {
    const sx = g.chW ? g.w / g.chW : 1;
    const sy = g.chH ? g.h / g.chH : 1;
    b = { x: g.x + (b.x - g.chX) * sx, y: g.y + (b.y - g.chY) * sy, w: b.w * sx, h: b.h * sy };
  }
  const out = { x: ctx.px(b.x), y: ctx.px(b.y), w: Math.max(1, ctx.px(b.w)), h: Math.max(1, ctx.px(b.h)) };
  const rot = Number(at(xfrm, 'rot'));
  if (rot) out.rot = Math.round(rot / 60000);
  return out;
}

function readNode(n, ctx, out, g) {
  const name = n.name.replace(/^.*:/, '');
  if (name === 'grpSp') {
    const xf = find(kid(n, 'grpSpPr'), 'xfrm');
    const num = (node, a) => Number(at(node, a)) || 0;
    let grp = xf ? { x: num(kid(xf, 'off'), 'x'), y: num(kid(xf, 'off'), 'y'), w: num(kid(xf, 'ext'), 'cx'), h: num(kid(xf, 'ext'), 'cy'), chX: num(kid(xf, 'chOff'), 'x'), chY: num(kid(xf, 'chOff'), 'y'), chW: num(kid(xf, 'chExt'), 'cx'), chH: num(kid(xf, 'chExt'), 'cy') } : null;
    if (grp && g) {
      const sx = g.chW ? g.w / g.chW : 1;
      const sy = g.chH ? g.h / g.chH : 1;
      grp = { ...grp, x: g.x + (grp.x - g.chX) * sx, y: g.y + (grp.y - g.chY) * sy, w: grp.w * sx, h: grp.h * sy };
    }
    for (const c of kids(n)) readNode(c, ctx, out, grp || g);
    return;
  }
  if (name === 'AlternateContent') { const ch = kid(n, 'Choice') || kid(n, 'Fallback'); for (const c of kids(ch)) readNode(c, ctx, out, g); return; }
  let el = null;
  if (name === 'sp' || name === 'cxnSp') el = readShape(n, ctx, g, name === 'cxnSp');
  else if (name === 'pic') el = readPic(n, ctx, g);
  else if (name === 'graphicFrame') el = readFrame(n, ctx, g);
  if (!el) return;
  const cNvPr = find(n, 'cNvPr');
  if (cNvPr && at(cNvPr, 'id')) ctx.ids[at(cNvPr, 'id')] = el;
  out.push(el);
}

function readShape(sp, ctx, g, connector) {
  const ph = find(kid(sp, 'nvSpPr'), 'ph');
  const spPr = kid(sp, 'spPr');
  let xfrm = find(spPr, 'xfrm');
  let inherited = null;
  if (ph) {
    const type = at(ph, 'type') || 'body';
    const idx = at(ph, 'idx');
    inherited = (idx && (ctx.layoutPh[`idx:${idx}`] || ctx.masterPh[`idx:${idx}`])) || ctx.layoutPh[`${type}:${idx || 0}`] || ctx.layoutPh[type] || ctx.masterPh[type] || (type === 'ctrTitle' ? ctx.layoutPh.title || ctx.masterPh.title : null) || (type === 'subTitle' || type === 'obj' ? ctx.masterPh.body : null);
    if (!xfrm) xfrm = inherited?.xfrm;
    if (['dt', 'ftr', 'sldNum', 'hdr'].includes(type)) return null;
  }
  const box = boxOf(xfrm, ctx, g);
  if (!box) return null;
  const geom = at(find(spPr, 'prstGeom'), 'prst') || (connector ? 'line' : 'rect');
  const fill = kid(spPr, 'noFill') ? undefined : colorIn(kid(spPr, 'solidFill'), ctx);
  const ln = kid(spPr, 'ln');
  const line = ln && !kid(ln, 'noFill') && colorIn(kid(ln, 'solidFill'), ctx) ? { color: colorIn(kid(ln, 'solidFill'), ctx), width: Math.round(((Number(at(ln, 'w')) || 12700) / 12700) * 10) / 10 } : undefined;
  const txBody = kid(sp, 'txBody');
  const paras = txBody ? readParas(txBody, ctx, ph ? at(ph, 'type') || 'body' : null, inherited) : null;
  const hasText = paras && paras.some((p) => p.runs.length);
  const role = ph ? ({ title: 'title', ctrTitle: 'title', subTitle: 'subtitle' }[at(ph, 'type')] || 'body') : undefined;
  const bodyPr = kid(txBody, 'bodyPr');
  const anchor = at(bodyPr, 'anchor');
  const valign = anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : anchor === 't' ? 'top' : undefined;
  const isText = !connector && (ph || at(find(kid(sp, 'nvSpPr'), 'cNvSpPr'), 'txBox') === '1' || (geom === 'rect' && !fill && !line && hasText));
  if (isText) return { type: 'text', ...box, ...(role ? { role } : {}), paras: paras || [{ runs: [] }], ...(fill ? { fill } : {}), ...(line ? { line } : {}), ...(valign ? { valign } : {}) };
  const shape = SHAPES.includes(geom) ? geom : geom === 'straightConnector1' || connector ? 'line' : geom === 'flowChartProcess' ? 'rect' : geom === 'flowChartAlternateProcess' ? 'roundRect' : 'rect';
  return { type: 'shape', shape, ...box, ...(fill ? { fill } : {}), ...(line ? { line } : {}), ...(hasText ? { paras } : {}), ...(valign ? { valign } : {}) };
}

function readParas(txBody, ctx, phType, inherited) {
  const out = [];
  const defSz = phType === 'title' || phType === 'ctrTitle' ? 40 : phType === 'subTitle' ? 20 : phType ? 22 : 18;
  const inhSz = Number(at(find(find(inherited?.sp, 'lstStyle'), 'defRPr'), 'sz')) || Number(at(find(inherited?.sp, 'endParaRPr'), 'sz')) || 0;
  const lstSz = Number(at(find(kid(txBody, 'lstStyle'), 'defRPr'), 'sz')) || 0;
  const scale = Number(at(find(kid(txBody, 'bodyPr'), 'normAutofit'), 'fontScale')) || 100000;
  for (const p of kids(txBody, 'p')) {
    const pPr = kid(p, 'pPr');
    const para = { runs: [] };
    const algn = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[at(pPr, 'algn')];
    if (algn) para.align = algn;
    const lvl = Number(at(pPr, 'lvl')) || 0;
    if (lvl) para.level = lvl;
    if (kid(pPr, 'buAutoNum')) para.bullet = 'number';
    else if (kid(pPr, 'buChar') || kid(pPr, 'buBlip')) para.bullet = true;
    else if (!kid(pPr, 'buNone') && phType === 'body') para.bullet = true;
    let size = 0;
    for (const c of kids(p)) {
      const n = c.name.replace(/^.*:/, '');
      if (n === 'r' || n === 'fld') {
        const r = runOf(kid(c, 'rPr'), ctx, scale);
        if (r.size) size = size || r.size;
        para.runs.push({ text: textOf(kid(c, 't')), ...r });
      } else if (n === 'br') para.runs.push({ text: '\n' });
    }
    const endSz = Number(at(kid(p, 'endParaRPr'), 'sz'));
    para.size = size || (endSz ? Math.round(((endSz / 100) * ctx.k * scale) / 100000 * 10) / 10 : Math.round((((lstSz || inhSz) ? (lstSz || inhSz) / 100 : defSz) * ctx.k * scale) / 100000 * 10) / 10);
    for (const r of para.runs) if (r.size === para.size) delete r.size;
    para.runs = mergeRuns(para.runs);
    out.push(para);
  }
  // A placeholder keeps its empty last paragraph only when it is the only one.
  while (out.length > 1 && !out[out.length - 1].runs.length) out.pop();
  return out;
}

function runOf(rPr, ctx, scale) {
  const r = {};
  if (!rPr) return r;
  if (at(rPr, 'b') === '1' || at(rPr, 'b') === 'true') r.b = true;
  if (at(rPr, 'i') === '1' || at(rPr, 'i') === 'true') r.i = true;
  if (at(rPr, 'u') && at(rPr, 'u') !== 'none') r.u = true;
  if (at(rPr, 'strike') && at(rPr, 'strike') !== 'noStrike') r.s = true;
  const sz = Number(at(rPr, 'sz'));
  if (sz) r.size = Math.round(((sz / 100) * ctx.k * scale) / 100000 * 10) / 10;
  const base = Number(at(rPr, 'baseline'));
  if (base > 0) r.sup = true; else if (base < 0) r.sub = true;
  const color = colorIn(kid(rPr, 'solidFill'), ctx);
  if (color) r.color = color;
  const hl = colorIn(kid(rPr, 'highlight'), ctx);
  if (hl) r.hl = hl;
  const font = at(kid(rPr, 'latin'), 'typeface');
  if (font && !font.startsWith('+')) r.font = font;
  const link = at(kid(rPr, 'hlinkClick'), 'id');
  if (link && ctx.rels[link]?.target) r.link = ctx.rels[link].target;
  return r;
}

function readPic(pic, ctx, g) {
  const box = boxOf(find(kid(pic, 'spPr'), 'xfrm'), ctx, g);
  const blip = find(kid(pic, 'blipFill'), 'blip');
  const part = blip && ctx.rels[at(blip, 'embed')]?.target;
  const bytes = part && ctx.pkg.bytes(part);
  if (!box || !bytes) return null;
  const mime = mimeOf(part, bytes);
  if (!/^image\/(png|jpeg|gif|svg\+xml|webp|bmp)$/.test(mime)) return null;
  const alt = at(find(pic, 'cNvPr'), 'descr');
  return { type: 'image', ...box, src: toDataUrl(bytes, mime), ...(alt ? { alt } : {}) };
}

function readFrame(fr, ctx, g) {
  const box = boxOf(kid(fr, 'xfrm'), ctx, g);
  if (!box) return null;
  const tbl = find(fr, 'tbl');
  if (tbl) {
    const rows = kids(tbl, 'tr').map((tr) => kids(tr, 'tc').filter((tc) => at(tc, 'hMerge') !== '1' && at(tc, 'vMerge') !== '1').map((tc) => {
      const runs = [];
      for (const p of findAll(kid(tc, 'txBody'), 'p')) {
        if (runs.length) runs.push({ text: '\n' });
        for (const r of kids(p, 'r')) { const st = runOf(kid(r, 'rPr'), ctx, 100000); delete st.size; runs.push({ text: textOf(kid(r, 't')), ...st }); }
      }
      const cell = { runs: mergeRuns(runs) };
      const fill = colorIn(kid(kid(tc, 'tcPr'), 'solidFill'), ctx);
      if (fill) cell.fill = fill;
      return cell;
    }));
    const tp = kid(tbl, 'tblPr');
    return { type: 'table', ...box, rows, ...(at(tp, 'firstRow') === '1' ? { header: true } : {}) };
  }
  const chartRef = find(fr, 'chart');
  const part = chartRef && ctx.rels[at(chartRef, 'id')]?.target;
  const cx = part && ctx.pkg.xml(part);
  if (cx) {
    const c = chartData(cx);
    if (c) return { type: 'chart', ...box, ...c };
  }
  return null;
}

/** A deck chart (type, title, categories, series with values) of a DrawingML chart part, from its caches. */
export function chartData(cx) {
  const plot = find(cx, 'plotArea');
  const node = kids(plot).find((n) => CHART_TAGS[n.name.replace(/^.*:/, '')]);
  if (!node) return null;
  let type = CHART_TAGS[node.name.replace(/^.*:/, '')];
  if (type === 'bar' && at(kid(node, 'barDir'), 'val') !== 'bar') type = 'col';
  const titleNode = kid(find(cx, 'chart'), 'title');
  const head = { type, title: titleNode ? findAll(titleNode, 't').map(textOf).join('') : '' };
  const vals = (n) => {
    const pts = findAll(n, 'pt');
    const arr = [];
    for (const p of pts) arr[Number(at(p, 'idx')) || 0] = textOf(kid(p, 'v'));
    return arr.map((v) => v ?? '');
  };
  let categories = [];
  const series = [];
  for (const ser of findAll(plot, 'ser')) {
    const cat = kid(ser, 'cat') || kid(ser, 'xVal');
    if (cat && !categories.length) categories = vals(cat);
    const tx = kid(ser, 'tx');
    const name = tx ? (find(tx, 'v') ? textOf(find(tx, 'v')) : '') : '';
    series.push({ name, values: vals(kid(ser, 'val') || kid(ser, 'yVal')).map((v) => Number(v) || 0) });
  }
  if (!series.length) return null;
  if (!categories.length) categories = series[0].values.map((_, i) => String(i + 1));
  return { chart: head.type, ...(head.title ? { title: head.title } : {}), categories, series };
}

function readTiming(x, ctx, elements) {
  const timing = find(x, 'timing');
  if (!timing) return;
  let order = 0;
  const seen = new Set();
  for (const ctn of findAll(timing, 'cTn')) {
    if (at(ctn, 'presetClass') !== 'entr') continue;
    const spid = at(find(ctn, 'spTgt'), 'spid');
    const el = spid && ctx.ids[spid];
    if (!el || seen.has(el)) continue;
    seen.add(el);
    el.anim = { type: PRESET_ANIM[Number(at(ctn, 'presetID'))] || 'fade', order: ++order };
  }
}

/* ---------------- writing ---------------- */

/**
 * Writes a deck model as PPTX.
 * @param {object} model a deck model
 * @param {{ theme?: object|string }} [opts]
 * @returns {Promise<Uint8Array>}
 */
export async function writePptx(model, opts = {}) {
  const deck = normDeck(model);
  const theme = themeById(opts.theme || deck.theme);
  const W = deck.size.w * EMU;
  const H = deck.size.h * EMU;
  const parts = [];
  const overrides = {
    'ppt/presentation.xml': `${CT}.presentation.main+xml`,
    'ppt/slideMasters/slideMaster1.xml': `${CT}.slideMaster+xml`,
    'ppt/theme/theme1.xml': 'application/vnd.openxmlformats-officedocument.theme+xml',
    'ppt/theme/theme2.xml': 'application/vnd.openxmlformats-officedocument.theme+xml',
    'ppt/notesMasters/notesMaster1.xml': `${CT}.notesMaster+xml`,
    'docProps/core.xml': 'application/vnd.openxmlformats-package.core-properties+xml'
  };
  const layoutNames = Object.keys(LAYOUTS);
  layoutNames.forEach((name, i) => {
    overrides[`ppt/slideLayouts/slideLayout${i + 1}.xml`] = `${CT}.slideLayout+xml`;
    parts.push({ name: `ppt/slideLayouts/slideLayout${i + 1}.xml`, data: layoutXml(name, deck) });
    parts.push({ name: `ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, data: relsXml([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]) });
  });
  parts.push({ name: 'ppt/slideMasters/slideMaster1.xml', data: masterXml(theme, layoutNames.length) });
  parts.push({ name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: relsXml([...layoutNames.map((_, i) => ({ id: `rId${i + 1}`, type: 'slideLayout', target: `../slideLayouts/slideLayout${i + 1}.xml` })), { id: `rId${layoutNames.length + 1}`, type: 'theme', target: '../theme/theme1.xml' }]) });
  parts.push({ name: 'ppt/theme/theme1.xml', data: themeXml(theme) });
  parts.push({ name: 'ppt/theme/theme2.xml', data: themeXml(theme) });
  parts.push({ name: 'ppt/notesMasters/notesMaster1.xml', data: notesMasterXml() });
  parts.push({ name: 'ppt/notesMasters/_rels/notesMaster1.xml.rels', data: relsXml([{ id: 'rId1', type: 'theme', target: '../theme/theme2.xml' }]) });
  let media = 0;
  let charts = 0;
  deck.slides.forEach((s, i) => {
    const n = i + 1;
    const rels = [{ id: 'rId1', type: 'slideLayout', target: `../slideLayouts/slideLayout${Math.max(0, layoutNames.indexOf(s.layout)) + 1}.xml` }];
    const w = { rels, rel: (type, target, external) => { const id = `rId${rels.length + 1}`; rels.push({ id, type, target, external }); return id; }, nextId: 2, spid: new Map() };
    w.media = (src) => {
      const im = imageOf(src);
      if (!im || im.ext === 'bin') return null;
      const name = `media/image${++media}.${im.ext}`;
      parts.push({ name: `ppt/${name}`, data: im.data });
      return w.rel('image', `../${name}`);
    };
    w.chart = (el) => {
      const cn = ++charts;
      overrides[`ppt/charts/chart${cn}.xml`] = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
      parts.push({ name: `ppt/charts/chart${cn}.xml`, data: deckChartXml(el, theme) });
      return w.rel('chart', `../charts/chart${cn}.xml`);
    };
    overrides[`ppt/slides/slide${n}.xml`] = `${CT}.slide+xml`;
    parts.push({ name: `ppt/slides/slide${n}.xml`, data: slideXml(s, w, theme) });
    if (s.notes) {
      overrides[`ppt/notesSlides/notesSlide${n}.xml`] = `${CT}.notesSlide+xml`;
      w.rel('notesSlide', `../notesSlides/notesSlide${n}.xml`);
      parts.push({ name: `ppt/notesSlides/notesSlide${n}.xml`, data: notesXml(s.notes) });
      parts.push({ name: `ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, data: relsXml([{ id: 'rId1', type: 'notesMaster', target: '../notesMasters/notesMaster1.xml' }, { id: 'rId2', type: 'slide', target: `../slides/slide${n}.xml` }]) });
    }
    parts.push({ name: `ppt/slides/_rels/slide${n}.xml.rels`, data: relsXml(rels) });
  });
  const presRels = [{ id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' }, { id: 'rId2', type: 'theme', target: 'theme/theme1.xml' }, { id: 'rId3', type: 'notesMaster', target: 'notesMasters/notesMaster1.xml' }];
  deck.slides.forEach((_, i) => presRels.push({ id: `rId${i + 4}`, type: 'slide', target: `slides/slide${i + 1}.xml` }));
  const pres = `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst><p:sldIdLst>${deck.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 4}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:defaultTextStyle></p:presentation>`;
  return writePackage([
    { name: '[Content_Types].xml', data: contentTypesXml(overrides) },
    { name: '_rels/.rels', data: relsXml([{ id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml' }, { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }]) },
    { name: 'ppt/presentation.xml', data: pres },
    { name: 'ppt/_rels/presentation.xml.rels', data: relsXml(presRels) },
    { name: 'docProps/core.xml', data: coreXml(deck.title) },
    ...parts
  ]);
}

const emu = (px) => Math.round(px * EMU);
const xfrmXml = (e, tag = 'a:xfrm') => `<${tag}${e.rot ? ` rot="${Math.round(e.rot * 60000)}"` : ''}><a:off x="${emu(e.x)}" y="${emu(e.y)}"/><a:ext cx="${emu(e.w)}" cy="${emu(e.h)}"/></${tag}>`;
const solid = (c) => `<a:solidFill><a:srgbClr val="${ooColor(c)}"/></a:solidFill>`;
const PH = { title: 'title', subtitle: 'subTitle', body: 'body' };

function runXml(r, w) {
  const attrs = [`lang="en-US"`];
  if (r.size) attrs.push(`sz="${Math.round(r.size * 100)}"`);
  if (r.b) attrs.push('b="1"');
  if (r.i) attrs.push('i="1"');
  if (r.u) attrs.push('u="sng"');
  if (r.s) attrs.push('strike="sngStrike"');
  if (r.sup) attrs.push('baseline="30000"');
  else if (r.sub) attrs.push('baseline="-25000"');
  let inner = '';
  if (r.color) inner += solid(r.color);
  if (r.hl) inner += `<a:highlight><a:srgbClr val="${ooColor(r.hl)}"/></a:highlight>`;
  if (r.font === 'mono') inner += '<a:latin typeface="Consolas"/>';
  else if (r.font) inner += `<a:latin typeface="${esc(r.font)}"/>`;
  if (r.link && w) inner += `<a:hlinkClick r:id="${w.rel('hyperlink', r.link, true)}"/>`;
  return `<a:r><a:rPr ${attrs.join(' ')} dirty="0">${inner}</a:rPr><a:t>${esc(r.text)}</a:t></a:r>`;
}

function parasXml(paras, w) {
  return (paras?.length ? paras : [{ runs: [] }]).map((p) => {
    const lvl = Math.max(0, Math.min(8, p.level || 0));
    const pAttrs = [];
    if (p.align) pAttrs.push(`algn="${{ left: 'l', center: 'ctr', right: 'r', justify: 'just' }[p.align] || 'l'}"`);
    if (lvl) pAttrs.push(`lvl="${lvl}"`);
    let bu = '';
    if (p.bullet === 'number') { pAttrs.push(`marL="${342900 + lvl * 342900}" indent="-342900"`); bu = '<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/>'; }
    else if (p.bullet) { pAttrs.push(`marL="${285750 + lvl * 342900}" indent="-285750"`); bu = `<a:buFont typeface="Arial"/><a:buChar char="${lvl ? '-' : '&#8226;'}"/>`; }
    else bu = '<a:buNone/>';
    const runs = [];
    for (const r of mergeRuns(p.runs)) {
      String(r.text).split('\n').forEach((t, i) => { if (i) runs.push('<a:br/>'); if (t) runs.push(runXml({ ...r, text: t, size: r.size || p.size }, w)); });
    }
    return `<a:p><a:pPr${pAttrs.length ? ` ${pAttrs.join(' ')}` : ''}>${bu}</a:pPr>${runs.join('')}<a:endParaRPr lang="en-US"${p.size ? ` sz="${Math.round(p.size * 100)}"` : ''} dirty="0"/></a:p>`;
  }).join('');
}

function txBodyXml(e, w) {
  const anchor = { top: 't', middle: 'ctr', bottom: 'b' }[e.valign] || 't';
  return `<p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${parasXml(e.paras, w)}</p:txBody>`;
}

function elementXml(e, w) {
  const id = w.nextId++;
  w.spid.set(e, id);
  const name = esc(`${e.type} ${id}`);
  const fill = e.fill ? solid(e.fill) : '<a:noFill/>';
  const ln = e.line?.color ? `<a:ln w="${Math.round((e.line.width || 1) * 12700)}">${solid(e.line.color)}</a:ln>` : '<a:ln><a:noFill/></a:ln>';
  switch (e.type) {
    case 'text': {
      const ph = e.role && PH[e.role] ? `<p:ph type="${PH[e.role]}"${e.role === 'body' ? ` idx="${w.bodyIdx = (w.bodyIdx || 0) + 1}"` : ''}/>` : '';
      return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr${ph ? '><a:spLocks noGrp="1"/></p:cNvSpPr>' : ' txBox="1"/>'}<p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${xfrmXml(e)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}${ln}</p:spPr>${txBodyXml(e, w)}</p:sp>`;
    }
    case 'shape': {
      const lineShape = e.shape === 'line';
      const lnX = lineShape ? `<a:ln w="${Math.round((e.line?.width || 2) * 12700)}">${solid(e.line?.color || e.fill || '#555555')}</a:ln>` : ln;
      return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml(e)}<a:prstGeom prst="${SHAPES.includes(e.shape) ? e.shape : 'rect'}"><a:avLst/></a:prstGeom>${lineShape ? '<a:noFill/>' : fill}${lnX}</p:spPr>${txBodyXml({ ...e, valign: e.valign || 'middle', paras: e.paras || [{ runs: [], align: 'center' }] }, w)}</p:sp>`;
    }
    case 'image': {
      const rid = w.media(e.src);
      if (!rid) return '';
      return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}" descr="${esc(e.alt || '')}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrmXml(e)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    }
    case 'table': {
      const cols = Math.max(1, ...e.rows.map((r) => r.length));
      const cw = Math.floor(emu(e.w) / cols);
      const rh = Math.floor(emu(e.h) / Math.max(1, e.rows.length));
      const rows = e.rows.map((r, ri) => `<a:tr h="${rh}">${Array.from({ length: cols }, (_, ci) => {
        const c = r[ci] || { runs: [] };
        const head = ri === 0 && e.header;
        const fillC = c.fill || (head ? w.theme.colors.primary : ri % 2 ? w.theme.colors.surface : null);
        const runs = head && !c.fill ? c.runs.map((x) => ({ ...x, b: true, color: x.color || '#ffffff' })) : c.runs;
        return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${parasXml([{ runs, size: e.size || 14 }])}</a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720">${['lnL', 'lnR', 'lnT', 'lnB'].map((t) => `<a:${t} w="6350"><a:solidFill><a:srgbClr val="${ooColor(w.theme.colors.line)}"/></a:solidFill></a:${t}>`).join('')}${fillC ? solid(fillC) : '<a:noFill/>'}</a:tcPr></a:tc>`;
      }).join('')}</a:tr>`).join('');
      return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrmXml(e, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr${e.header ? ' firstRow="1"' : ''} bandRow="1"/><a:tblGrid>${Array.from({ length: cols }, () => `<a:gridCol w="${cw}"/>`).join('')}</a:tblGrid>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    }
    case 'chart': {
      const rid = w.chart(e);
      return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrmXml(e, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`;
    }
    default: return '';
  }
}

function bgXml(bg, w) {
  if (!bg) return '';
  if (String(bg).startsWith('data:')) {
    const rid = w.media(bg);
    return rid ? `<p:bg><p:bgPr><a:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>` : '';
  }
  return /^#[0-9a-f]{6}$/i.test(bg) ? `<p:bg><p:bgPr>${solid(bg)}<a:effectLst/></p:bgPr></p:bg>` : '';
}

function transitionXml(t) {
  if (!t?.type || !TRANSITIONS.includes(t.type)) return '';
  const spd = t.dur <= 500 ? 'fast' : t.dur <= 800 ? 'med' : 'slow';
  const inner = { fade: '<p:fade/>', push: '<p:push dir="l"/>', wipe: '<p:wipe dir="r"/>', split: '<p:split orient="horz" dir="out"/>', cover: '<p:cover dir="l"/>', zoom: '<p:zoom/>', dissolve: '<p:dissolve/>', cut: '<p:cut/>' }[t.type];
  return `<p:transition spd="${spd}">${inner}</p:transition>`;
}

function timingXml(s, w) {
  const anims = s.elements.filter((e) => e.anim?.type && ANIM_PRESET[e.anim.type] && w.spid.has(e)).sort((a, b) => (a.anim.order || 0) - (b.anim.order || 0));
  if (!anims.length) return '';
  let id = 2;
  const pars = anims.map((e) => {
    const spid = w.spid.get(e);
    const [preset, sub] = ANIM_PRESET[e.anim.type];
    const tgt = `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`;
    const set = `<p:set><p:cBhvr><p:cTn id="${++id}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>${tgt}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`;
    let fx = '';
    if (e.anim.type === 'fade' || e.anim.type === 'zoom') fx = `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${++id}" dur="500"/>${tgt}</p:cBhvr></p:animEffect>`;
    if (e.anim.type === 'wipe') fx = `<p:animEffect transition="in" filter="wipe(down)"><p:cBhvr><p:cTn id="${++id}" dur="500"/>${tgt}</p:cBhvr></p:animEffect>`;
    if (e.anim.type === 'zoom') fx += `<p:animScale><p:cBhvr><p:cTn id="${++id}" dur="500" fill="hold"/>${tgt}</p:cBhvr><p:from x="0" y="0"/><p:to x="100000" y="100000"/></p:animScale>`;
    if (e.anim.type === 'fly') fx = `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="${++id}" dur="500" fill="hold"/>${tgt}<p:attrNameLst><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="1+#ppt_h/2"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="#ppt_y"/></p:val></p:tav></p:tavLst></p:anim>`;
    const outer = ++id;
    const mid = ++id;
    const eff = ++id;
    return `<p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${mid}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${eff}" presetID="${preset}" presetClass="entr" presetSubtype="${sub}" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${set}${fx}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
  }).join('');
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${pars}</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
}

function slideXml(s, w, theme) {
  w.theme = theme;
  const els = s.elements.map((e) => elementXml(e, w)).join('');
  return `${XML}<p:sld ${NS}><p:cSld>${bgXml(s.bg, w)}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${els}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${transitionXml(s.transition)}${timingXml(s, w)}</p:sld>`;
}

const LAYOUT_TYPE = { title: 'title', 'title-content': 'obj', section: 'secHead', 'two-content': 'twoObj', 'title-only': 'titleOnly', blank: 'blank' };

function layoutXml(name, deck) {
  const ky = deck.size.h / 540;
  let idx = 0;
  const sps = LAYOUTS[name].map((b, i) => {
    const ph = b.role === 'body' ? `<p:ph type="body" idx="${++idx}"${name === 'two-content' ? ' sz="half"' : ''}/>` : `<p:ph type="${b.role === 'title' && name === 'title' ? 'ctrTitle' : PH[b.role]}"/>`;
    const anchor = { top: 't', middle: 'ctr', bottom: 'b' }[b.valign] || 't';
    return `<p:sp><p:nvSpPr><p:cNvPr id="${i + 2}" name="${esc(b.role)} ${i + 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${xfrmXml({ x: b.x, y: b.y * ky, w: b.w, h: b.h * ky })}</p:spPr><p:txBody><a:bodyPr anchor="${anchor}"/><a:lstStyle><a:lvl1pPr${b.align ? ` algn="${b.align === 'center' ? 'ctr' : 'l'}"` : ''}><a:defRPr sz="${b.size * 100}"/></a:lvl1pPr></a:lstStyle><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
  }).join('');
  return `${XML}<p:sldLayout ${NS} type="${LAYOUT_TYPE[name]}" preserve="1"><p:cSld name="${esc(name)}"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${sps}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
}

function masterXml(theme, layouts) {
  const lvl = (n, sz) => `<a:lvl${n}pPr marL="${285750 + (n - 1) * 342900}" indent="-285750"><a:buFont typeface="Arial"/><a:buChar char="&#8226;"/><a:defRPr sz="${sz}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${n}pPr>`;
  return `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`
    + `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>${xfrmXml({ x: 60, y: 36, w: 840, h: 80 })}</p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`
    + `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>${xfrmXml({ x: 60, y: 130, w: 840, h: 370 })}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`
    + `</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>${Array.from({ length: layouts }, (_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldLayoutIdLst>`
    + `<p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3200" b="0"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${lvl(1, 2200)}${lvl(2, 2000)}${lvl(3, 1800)}</p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
}

/** A DrawingML theme part with the theme's palette and fonts. */
export function themeXml(theme) {
  const c = theme.colors;
  const clr = (n, v) => `<a:${n}><a:srgbClr val="${ooColor(v)}"/></a:${n}>`;
  const ch = theme.chart || [];
  return `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${esc(theme.name)}"><a:themeElements><a:clrScheme name="${esc(theme.name)}">${clr('dk1', c.text)}${clr('lt1', c.background)}${clr('dk2', c.primary)}${clr('lt2', c.surface)}${clr('accent1', c.primary)}${clr('accent2', c.accent)}${clr('accent3', c.secondary)}${clr('accent4', ch[3] || c.muted)}${clr('accent5', ch[4] || c.line)}${clr('accent6', ch[5] || c.accent)}${clr('hlink', c.primary)}${clr('folHlink', c.secondary)}</a:clrScheme>`
    + `<a:fontScheme name="${esc(theme.name)}"><a:majorFont><a:latin typeface="${esc(theme.fonts.heading)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${esc(theme.fonts.body)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>`
    + '<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
}

function notesMasterXml() {
  return `${XML}<p:notesMaster ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`;
}

function notesXml(text) {
  const paras = String(text).split('\n').map((l) => `<a:p>${l ? `<a:r><a:rPr lang="en-US" dirty="0"/><a:t>${esc(l)}</a:t></a:r>` : ''}</a:p>`).join('');
  return `${XML}<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

/** A chart part with literal data (no linked workbook) for a deck chart element. */
export function deckChartXml(e, theme) {
  const colors = theme.chart || [theme.colors.primary, theme.colors.accent];
  const type = e.chart;
  const strLit = (vals) => `<c:strLit><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strLit>`;
  const numLit = (vals) => `<c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${Number(v) || 0}</c:v></c:pt>`).join('')}</c:numLit>`;
  const ser = e.series.map((s, i) => {
    const color = ooColor(colors[i % colors.length]);
    const sp = type === 'line' || type === 'scatter' ? `<c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr>` : `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>`;
    const dpts = type === 'pie' ? e.categories.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${ooColor(colors[k % colors.length])}"/></a:solidFill></c:spPr></c:dPt>`).join('') : '';
    const tx = `<c:tx><c:v>${esc(s.name)}</c:v></c:tx>`;
    if (type === 'scatter') return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}${sp}<c:xVal>${strLit(e.categories)}</c:xVal><c:yVal>${numLit(s.values)}</c:yVal><c:smooth val="0"/></c:ser>`;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}${sp}${dpts}<c:cat>${strLit(e.categories)}</c:cat><c:val>${numLit(s.values)}</c:val>${type === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  }).join('');
  const axes = '<c:axId val="111"/><c:axId val="222"/>';
  let plot;
  if (type === 'pie') plot = `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>`;
  else if (type === 'line') plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${axes}</c:lineChart>`;
  else if (type === 'area') plot = `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}${axes}</c:areaChart>`;
  else if (type === 'scatter') plot = `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser}${axes}</c:scatterChart>`;
  else plot = `<c:barChart><c:barDir val="${type === 'bar' ? 'bar' : 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="80"/>${axes}</c:barChart>`;
  const catAx = type === 'scatter' ? '<c:valAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="222"/></c:valAx>' : `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${type === 'bar' ? 'l' : 'b'}"/><c:crossAx val="222"/></c:catAx>`;
  const valAx = `<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${type === 'bar' ? 'b' : 'l'}"/><c:majorGridlines/><c:crossAx val="111"/></c:valAx>`;
  const title = e.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="1400" b="1"/><a:t>${esc(e.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
  return `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart>${title}<c:plotArea><c:layout/>${plot}${type === 'pie' ? '' : catAx + valAx}</c:plotArea><c:legend><c:legendPos val="${type === 'pie' ? 'r' : 'b'}"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/></c:chart></c:chartSpace>`;
}
