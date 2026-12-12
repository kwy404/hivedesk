// OpenDocument (ODT, ODS, ODP) for the three editor models, read and write. Text documents keep title,
// subtitle and heading styles, run formatting, lists with levels, tables with spans and fills, images, page
// breaks, rules, page size and margins, header and footer. Spreadsheets keep values, formulas (OpenFormula
// <-> A1 syntax), styles, number formats, merges, column widths, row heights, frozen panes and charts.
// Presentations keep slide layouts, text boxes, shapes, images, tables, charts, backgrounds, transitions,
// entrance animations and speaker notes. The theme id travels in meta.xml. Isomorphic (no node: imports).
import { openPackage, writePackage, imageOf, extOf, mimeOf, toDataUrl, esc } from './pkg.js';
import { kids, kid, find, findAll, at, textOf } from './xml.js';
import { normDoc, normBook, normDeck, mergeRuns, runsText, uid, DECK_W } from './model.js';
import { themeById, inkOn } from './themes.js';
import { addr, parseAddr, tokenize, createCalc, colName } from './formula.js';
import { usedSize } from './csv.js';
import { chartSeries } from './xlsx.js';

const MIME = { doc: 'application/vnd.oasis.opendocument.text', sheet: 'application/vnd.oasis.opendocument.spreadsheet', deck: 'application/vnd.oasis.opendocument.presentation' };
const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:chart="urn:oasis:names:tc:opendocument:xmlns:chart:1.0" xmlns:anim="urn:oasis:names:tc:opendocument:xmlns:animation:1.0" xmlns:smil="urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" office:version="1.3"';
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const PX_CM = 2.54 / 96;
const cm = (px) => `${(px * PX_CM).toFixed(3)}cm`;
const pt = (v) => `${Math.round(v * 10) / 10}pt`;

/** A length attribute ("2.5cm", "12pt", "1in", "96px") in points. */
export function lengthPt(v) {
  const m = /^(-?[\d.]+)\s*(cm|mm|in|pt|px|pc)?$/.exec(String(v || '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  return n * ({ cm: 72 / 2.54, mm: 72 / 25.4, in: 72, pt: 1, px: 0.75, pc: 12 }[m[2] || 'pt']);
}
const ptCm = (p) => Math.round((p / (72 / 2.54)) * 100) / 100;
const ptPx = (p) => Math.round((p / 0.75) * 10) / 10;

/* ---------------- formulas ---------------- */

/** An OpenFormula ("of:=SUM([.A1:.A3])") of an A1 formula ("SUM(A1:A3)"). */
export function toOpenFormula(f) {
  const s = String(f).replace(/^=/, '');
  let toks;
  try { toks = tokenize(s); } catch { return `of:=${s}`; }
  let out = '';
  let pos = 0;
  const part = (p) => {
    const bang = p.lastIndexOf('!');
    if (bang < 0) return `.${p}`;
    let sh = p.slice(0, bang);
    if (sh.startsWith("'")) sh = sh.slice(1, -1).replace(/''/g, "'");
    return `$${/^[\w.]+$/.test(sh) ? sh : `'${sh.replace(/'/g, "''")}'`}.${p.slice(bang + 1)}`;
  };
  for (const t of toks) {
    if (t.t === 'ref') {
      out += s.slice(pos, t.at);
      const [a, b] = splitRange(t.v);
      out += `[${part(a)}${b ? `:${b.includes('!') ? part(b) : `.${b}`}` : ''}]`;
      pos = t.at + t.v.length;
    } else if (t.t === 'op' && t.v === ',' && (s[t.at] === ',' || s[t.at] === ';')) {
      out += `${s.slice(pos, t.at)};`;
      pos = t.at + 1;
    }
  }
  return `of:=${out}${s.slice(pos)}`;
}

function splitRange(ref) {
  // "Sheet 1'!A1:B2" style: the colon outside quotes splits the range.
  let q = false;
  for (let i = 0; i < ref.length; i++) {
    if (ref[i] === "'") q = !q;
    else if (ref[i] === ':' && !q) return [ref.slice(0, i), ref.slice(i + 1)];
  }
  return [ref, null];
}

/** An A1 formula ("SUM(A1:A3)") of an OpenFormula. */
export function fromOpenFormula(f) {
  let s = String(f || '').replace(/^(of|oooc|msoxl):/, '').replace(/^=/, '');
  const cellRef = (p) => {
    const m = /^\$?('(?:[^']|'')*'|[^.]*)?\.(\$?[A-Z]+\$?\d+|\$?[A-Z]+|\$?\d+)$/.exec(p.trim());
    if (!m) return p;
    let sh = m[1] || '';
    if (sh.startsWith("'")) sh = sh.slice(1, -1).replace(/''/g, "'");
    return sh ? `${/^[A-Za-z_][\w.]*$/.test(sh) ? sh : `'${sh.replace(/'/g, "''")}'`}!${m[2]}` : m[2];
  };
  let out = '';
  let str = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { str = !str; out += c; continue; }
    if (str) { out += c; continue; }
    if (c === '[') {
      const e = s.indexOf(']', i);
      if (e > 0) {
        const inner = s.slice(i + 1, e);
        const [a, b] = splitRange(inner);
        const ra = cellRef(a);
        let rb = b ? cellRef(b) : '';
        if (rb.includes('!') && ra.includes('!') && rb.slice(0, rb.lastIndexOf('!')) === ra.slice(0, ra.lastIndexOf('!'))) rb = rb.slice(rb.lastIndexOf('!') + 1);
        out += ra + (rb ? `:${rb}` : '');
        i = e;
        continue;
      }
    }
    out += c === ';' ? ',' : c;
  }
  return out;
}

/* ---------------- shared text styles ---------------- */

function autoStyles() {
  const text = new Map();
  const para = new Map();
  const extra = [];
  return {
    text,
    para,
    extra,
    /** The automatic text style name of a run (null when plain). */
    textStyle(r) {
      const p = [];
      if (r.b) p.push('fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"');
      if (r.i) p.push('fo:font-style="italic" style:font-style-asian="italic" style:font-style-complex="italic"');
      if (r.u) p.push('style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"');
      if (r.s) p.push('style:text-line-through-style="solid"');
      if (r.color) p.push(`fo:color="${esc(r.color)}"`);
      if (r.hl) p.push(`fo:background-color="${esc(r.hl)}"`);
      if (r.size) p.push(`fo:font-size="${pt(r.size)}"`);
      if (r.font === 'mono') p.push('style:font-name="Liberation Mono" fo:font-family="\'Liberation Mono\'"');
      else if (r.font) p.push(`style:font-name="${esc(r.font)}" fo:font-family="${esc(r.font)}"`);
      if (r.sup) p.push('style:text-position="super 58%"');
      else if (r.sub) p.push('style:text-position="sub 58%"');
      if (!p.length) return null;
      const k = p.join(' ');
      if (!text.has(k)) text.set(k, `T${text.size + 1}`);
      return text.get(k);
    },
    /** The automatic paragraph style for a parent style and paragraph properties (null when not needed). */
    paraStyle(parent, props = '', textProps = '') {
      if (!props && !textProps) return parent;
      const k = `${parent}|${props}|${textProps}`;
      if (!para.has(k)) para.set(k, `P${para.size + 1}`);
      return para.get(k);
    },
    xml(family = 'paragraph') {
      let s = '';
      for (const [k, n] of text) s += `<style:style style:name="${n}" style:family="text"><style:text-properties ${k}/></style:style>`;
      for (const [k, n] of para) {
        const [parent, props, tp] = k.split('|');
        s += `<style:style style:name="${n}" style:family="${family}"${parent ? ` style:parent-style-name="${parent}"` : ''}>${props ? `<style:paragraph-properties ${props}/>` : ''}${tp ? `<style:text-properties ${tp}/>` : ''}</style:style>`;
      }
      return s + extra.join('');
    }
  };
}

/** text:span markup of runs (spaces, tabs and line breaks as ODF elements). */
function spansXml(runs, st) {
  return mergeRuns(runs).map((r) => {
    const body = esc(r.text).replace(/\t/g, '<text:tab/>').replace(/\n/g, '<text:line-break/>').replace(/ {2,}/g, (m) => ` <text:s text:c="${m.length - 1}"/>`).replace(/^ /, '<text:s/>');
    const name = st.textStyle(r);
    let x = name ? `<text:span text:style-name="${name}">${body}</text:span>` : body;
    if (r.link) x = `<text:a xlink:type="simple" xlink:href="${esc(r.link)}">${x}</text:a>`;
    return x;
  }).join('');
}

/** Style properties of every named and automatic style of a package. */
function readStyleMap(pkg) {
  const map = {};
  for (const part of ['styles.xml', 'content.xml']) {
    const root = pkg.xml(part);
    if (!root) continue;
    for (const s of findAll(root, 'style')) {
      if (!at(s, 'name') || s.name.startsWith('text:') || s.name.startsWith('table:')) continue;
      if (!/^style:style$|^style$/.test(s.name) && s.name !== 'style:style') continue;
      map[at(s, 'name')] = { name: at(s, 'name'), display: at(s, 'display-name'), parent: at(s, 'parent-style-name'), family: at(s, 'family'), text: kid(s, 'text-properties')?.attrs || {}, para: kid(s, 'paragraph-properties')?.attrs || {}, cell: kid(s, 'table-cell-properties')?.attrs || {}, col: kid(s, 'table-column-properties')?.attrs || {}, row: kid(s, 'table-row-properties')?.attrs || {}, graphic: kid(s, 'graphic-properties')?.attrs || {}, page: kid(s, 'drawing-page-properties')?.attrs || {}, auto: part === 'content.xml', dataStyle: at(s, 'data-style-name'), listStyle: at(s, 'list-style-name'), node: s };
    }
    for (const s of findAll(root, 'list-style')) map[`list:${at(s, 'name')}`] = { list: kids(s).map((l) => ({ level: Number(at(l, 'level')) || 1, number: /number/.test(l.name) })) };
  }
  return map;
}

const prop = (map, name, key, sub = 'text') => {
  for (let s = map[name], n = 0; s && n < 20; s = map[s.parent], n++) {
    const v = s[sub][key] ?? s[sub][`fo:${key}`] ?? s[sub][`style:${key}`];
    if (v != null) return v;
  }
  return undefined;
};
const odfColor = (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : undefined);

function runStyle(map, name) {
  if (!name) return {};
  const g = (k) => prop(map, name, k);
  const s = {};
  if (/bold|[6-9]00/.test(g('fo:font-weight') || '')) s.b = true;
  if (g('fo:font-style') === 'italic') s.i = true;
  const ul = g('style:text-underline-style');
  if (ul && ul !== 'none') s.u = true;
  const lt = g('style:text-line-through-style');
  if (lt && lt !== 'none') s.s = true;
  const color = odfColor(g('fo:color'));
  if (color && color !== '#000000') s.color = color;
  const bg = odfColor(g('fo:background-color'));
  if (bg && bg !== '#ffffff') s.hl = bg;
  const size = lengthPt(g('fo:font-size'));
  if (size) s.size = Math.round(size * 2) / 2;
  const font = g('style:font-name') || g('fo:font-family');
  if (font) s.font = /mono|courier|consol/i.test(font) ? 'mono' : font.replace(/'/g, '');
  const pos = g('style:text-position') || '';
  if (/^super|^\d+%/.test(pos) && !/^0%/.test(pos)) s.sup = true;
  else if (/^sub|^-\d+%/.test(pos)) s.sub = true;
  return s;
}

/** Runs of an ODF paragraph node. */
function readRuns(node, map, inherited = {}, out = []) {
  for (const c of node.children || []) {
    if (typeof c === 'string') { if (c) out.push({ text: c, ...inherited }); continue; }
    const n = c.name.replace(/^\w+:/, '');
    if (n === 's') out.push({ text: ' '.repeat(Number(at(c, 'c')) || 1), ...inherited });
    else if (n === 'tab') out.push({ text: '\t', ...inherited });
    else if (n === 'line-break') out.push({ text: '\n', ...inherited });
    else if (n === 'span') readRuns(c, map, { ...inherited, ...runStyle(map, at(c, 'style-name')) }, out);
    else if (n === 'a') readRuns(c, map, { ...inherited, link: at(c, 'href') }, out);
    else if (['note', 'annotation', 'bookmark', 'bookmark-start', 'bookmark-end', 'frame', 'soft-page-break', 'sequence-decls', 'tracked-changes'].includes(n)) continue;
    else readRuns(c, map, inherited, out);
  }
  return out;
}

const cleanRuns = (runs) => mergeRuns(runs.map((r) => {
  const x = { ...r };
  if (x.size === 11 || x.size === 12) delete x.size;
  return x;
}));

function metaXml(model) {
  return `${HEAD}<office:document-meta ${NS}><office:meta><meta:generator>hivedesk</meta:generator><dc:title>${esc(model.title || '')}</dc:title>`
    + `<meta:user-defined meta:name="hivedesk-theme">${esc(typeof model.theme === 'string' ? model.theme : model.theme?.id || 'classic')}</meta:user-defined></office:meta></office:document-meta>`;
}

function readMeta(pkg) {
  const root = pkg.xml('meta.xml');
  const title = textOf(find(root, 'title') || { children: [] }).trim();
  const ud = findAll(root, 'user-defined').find((n) => at(n, 'name') === 'hivedesk-theme');
  return { title, theme: ud ? textOf(ud).trim() : undefined };
}

function manifestXml(kind, files) {
  return `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${MIME[kind]}"/>`
    + ['content.xml', 'styles.xml', 'meta.xml', 'settings.xml'].map((f) => `<manifest:file-entry manifest:full-path="${f}" manifest:media-type="text/xml"/>`).join('')
    + files.map((f) => `<manifest:file-entry manifest:full-path="${esc(f.path)}" manifest:media-type="${esc(f.mime)}"${f.version ? ' manifest:version="1.3"' : ''}/>`).join('')
    + '</manifest:manifest>';
}

async function pack(kind, model, content, styles, settings, files) {
  return writePackage([
    { name: 'mimetype', data: MIME[kind] },
    { name: 'content.xml', data: content },
    { name: 'styles.xml', data: styles },
    { name: 'meta.xml', data: metaXml(model) },
    { name: 'settings.xml', data: settings || `${HEAD}<office:document-settings ${NS}/>` },
    ...files.filter((f) => !f.dirOnly).map((f) => ({ name: f.path, data: f.data })),
    { name: 'META-INF/manifest.xml', data: manifestXml(kind, files) }
  ]);
}

function imagesStore() {
  const files = [];
  const seen = new Map();
  return {
    files,
    add(src) {
      if (seen.has(src)) return seen.get(src);
      const im = imageOf(src);
      if (!im) return null;
      const path = `Pictures/image${files.length + 1}.${extOf(im.mime)}`;
      files.push({ path, data: im.data, mime: im.mime });
      const r = { path, width: im.width, height: im.height };
      seen.set(src, r);
      return r;
    }
  };
}

/* ---------------- charts (embedded objects) ---------------- */

const CHART_CLASS = { bar: 'chart:bar', col: 'chart:bar', line: 'chart:line', pie: 'chart:circle', area: 'chart:area', scatter: 'chart:scatter' };

function chartObject(c, theme, rangeAddress) {
  const th = themeById(theme);
  const n = c.series.length;
  const rows = c.categories.length;
  const styles = `<style:style style:name="ch1" style:family="chart"><style:graphic-properties draw:stroke="none"/></style:style><style:style style:name="pa1" style:family="chart"><style:chart-properties chart:vertical="${c.chart === 'bar'}"/></style:style>`
    + c.series.map((s, i) => `<style:style style:name="se${i}" style:family="chart"><style:graphic-properties draw:fill="solid" draw:fill-color="${th.chart[i % th.chart.length]}" svg:stroke-color="${th.chart[i % th.chart.length]}"/></style:style>`).join('');
  const range = rangeAddress ? ` table:cell-range-address="${esc(rangeAddress)}"` : '';
  const body = `<chart:chart chart:class="${CHART_CLASS[c.chart] || 'chart:bar'}" svg:width="16cm" svg:height="9cm" chart:style-name="ch1">`
    + (c.title ? `<chart:title><text:p>${esc(c.title)}</text:p></chart:title>` : '')
    + `<chart:legend chart:legend-position="${c.chart === 'pie' ? 'end' : 'bottom'}"/>`
    + `<chart:plot-area chart:style-name="pa1"${range} chart:data-source-has-labels="both">`
    + `<chart:axis chart:dimension="x" chart:name="primary-x"><chart:categories table:cell-range-address="local-table.$A$2:.$A$${rows + 1}"/></chart:axis><chart:axis chart:dimension="y" chart:name="primary-y"/>`
    + c.series.map((s, i) => `<chart:series chart:style-name="se${i}" chart:values-cell-range-address="local-table.$${colName(i + 1)}$2:.$${colName(i + 1)}$${rows + 1}" chart:label-cell-address="local-table.$${colName(i + 1)}$1"/>`).join('')
    + '</chart:plot-area>'
    + `<table:table table:name="local-table"><table:table-header-columns><table:table-column/></table:table-header-columns><table:table-columns><table:table-column table:number-columns-repeated="${Math.max(1, n)}"/></table:table-columns>`
    + `<table:table-header-rows><table:table-row><table:table-cell><text:p/></table:table-cell>${c.series.map((s) => `<table:table-cell office:value-type="string"><text:p>${esc(s.name)}</text:p></table:table-cell>`).join('')}</table:table-row></table:table-header-rows>`
    + `<table:table-rows>${c.categories.map((cat, r) => `<table:table-row><table:table-cell office:value-type="string"><text:p>${esc(cat)}</text:p></table:table-cell>${c.series.map((s) => `<table:table-cell office:value-type="float" office:value="${Number(s.values[r]) || 0}"><text:p>${Number(s.values[r]) || 0}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('')}</table:table-rows></table:table>`
    + '</chart:chart>';
  return `${HEAD}<office:document-content ${NS}><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:chart>${body}</office:chart></office:body></office:document-content>`;
}

function chartFiles(files, xml) {
  const dir = `Object ${files.filter((f) => /^Object \d+\/content\.xml$/.test(f.path)).length + 1}`;
  files.push({ path: `${dir}/content.xml`, data: xml, mime: 'text/xml' });
  files.push({ path: `${dir}/styles.xml`, data: `${HEAD}<office:document-styles ${NS}/>`, mime: 'text/xml' });
  files.push({ path: `${dir}/`, mime: 'application/vnd.oasis.opendocument.chart', version: true, dirOnly: true });
  return dir;
}

/** A chart model ({ chart, title, categories, series, range? }) of an embedded chart object. */
function readChartObject(pkg, href) {
  const dir = String(href || '').replace(/^\.\//, '').replace(/\/$/, '');
  const root = pkg.xml(`${dir}/content.xml`);
  const ch = findAll(root, 'chart').find((n) => n.name === 'chart:chart');
  if (!ch) return null;
  const cls = (at(ch, 'class') || 'chart:bar').replace('chart:', '');
  const plot = find(ch, 'plot-area');
  const vertical = findAll(root, 'chart-properties').some((p) => at(p, 'vertical') === 'true');
  const chart = cls === 'circle' || cls === 'ring' ? 'pie' : cls === 'bar' ? (vertical ? 'bar' : 'col') : ['line', 'area', 'scatter'].includes(cls) ? cls : 'col';
  const title = textOf(find(ch, 'title') || { children: [] }).trim();
  const tbl = find(ch, 'table');
  const rows = findAll(tbl, 'table-row').map((r) => kids(r).filter((c) => /table-cell$/.test(c.name)).map((c) => (at(c, 'value-type') === 'float' ? Number(at(c, 'value')) : textOf(c).trim())));
  const head = rows[0] || [];
  const body = rows.slice(1);
  return {
    chart, title,
    categories: body.map((r) => String(r[0] ?? '')),
    series: head.slice(1).map((name, i) => ({ name: String(name), values: body.map((r) => Number(r[i + 1]) || 0) })),
    range: at(plot, 'cell-range-address') || undefined
  };
}

/* ---------------- ODT ---------------- */

const PARA = { normal: 'Standard', title: 'Title', subtitle: 'Subtitle', quote: 'Quotations', code: 'Preformatted_20_Text', h1: 'Heading_20_1', h2: 'Heading_20_2', h3: 'Heading_20_3', h4: 'Heading_20_4', h5: 'Heading_20_5', h6: 'Heading_20_6' };
const ALIGN_OUT = { left: 'start', center: 'center', right: 'end', justify: 'justify' };
const ALIGN_IN = { start: 'left', left: 'left', center: 'center', end: 'right', right: 'right', justify: 'justify' };

function odtStyles(d) {
  const t = themeById(d.theme);
  const c = t.colors;
  const [w, h] = d.page.size === 'Letter' ? [21.59, 27.94] : [21, 29.7];
  const [pw, ph] = d.page.landscape ? [h, w] : [w, h];
  const m = d.page.margins;
  const st = autoStyles();
  const hf = (runs, tag) => (runs ? `<style:${tag}><text:p text:style-name="${tag === 'header' ? 'Header' : 'Footer'}">${spansXml(runs, st)}</text:p></style:${tag}>` : '');
  const header = hf(d.header, 'header');
  const footer = hf(d.footer, 'footer');
  const heading = (n, size) => `<style:style style:name="Heading_20_${n}" style:display-name="Heading ${n}" style:family="paragraph" style:parent-style-name="Heading" style:next-style-name="Text_20_body" style:default-outline-level="${n}" style:class="text"><style:text-properties fo:font-size="${size}pt" fo:font-weight="bold" fo:color="${c.primary}"/></style:style>`;
  return `${HEAD}<office:document-styles ${NS}><office:font-face-decls><style:font-face style:name="${esc(t.fonts.body)}" svg:font-family="'${esc(t.fonts.body)}'"/><style:font-face style:name="${esc(t.fonts.heading)}" svg:font-family="'${esc(t.fonts.heading)}'"/><style:font-face style:name="Liberation Mono" svg:font-family="'Liberation Mono'" style:font-pitch="fixed"/></office:font-face-decls>`
    + '<office:styles>'
    + `<style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.21cm"/><style:text-properties style:font-name="${esc(t.fonts.body)}" fo:font-size="11pt" fo:color="${c.text}"/></style:default-style>`
    + '<style:style style:name="Standard" style:family="paragraph" style:class="text"/>'
    + '<style:style style:name="Text_20_body" style:display-name="Text body" style:family="paragraph" style:parent-style-name="Standard"/>'
    + `<style:style style:name="Heading" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Text_20_body"><style:paragraph-properties fo:margin-top="0.42cm" fo:margin-bottom="0.21cm" fo:keep-with-next="always"/><style:text-properties style:font-name="${esc(t.fonts.heading)}"/></style:style>`
    + `<style:style style:name="Title" style:family="paragraph" style:parent-style-name="Heading" style:class="chapter"><style:text-properties fo:font-size="28pt" fo:color="${c.primary}"/></style:style>`
    + `<style:style style:name="Subtitle" style:family="paragraph" style:parent-style-name="Heading" style:class="chapter"><style:text-properties fo:font-size="15pt" fo:color="${c.muted}"/></style:style>`
    + [26, 18, 14, 12, 11, 11].map((s, i) => heading(i + 1, s)).join('')
    + `<style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-left="1cm" fo:padding-left="0.3cm" fo:border-left="0.06cm solid ${c.accent}"/><style:text-properties fo:font-style="italic" fo:color="${c.muted}"/></style:style>`
    + `<style:style style:name="Preformatted_20_Text" style:display-name="Preformatted Text" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:background-color="${c.surface}" fo:margin-bottom="0cm"/><style:text-properties style:font-name="Liberation Mono" fo:font-size="9.5pt"/></style:style>`
    + `<style:style style:name="Horizontal_20_Line" style:display-name="Horizontal Line" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:padding="0cm" fo:border-bottom="0.02cm solid ${c.line}"/><style:text-properties fo:font-size="6pt"/></style:style>`
    + '<style:style style:name="Header" style:family="paragraph" style:parent-style-name="Standard"/><style:style style:name="Footer" style:family="paragraph" style:parent-style-name="Standard"/>'
    + '<style:style style:name="Table_20_Contents" style:display-name="Table Contents" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:margin-bottom="0cm"/></style:style>'
    + '<style:style style:name="Table_20_Heading" style:display-name="Table Heading" style:family="paragraph" style:parent-style-name="Table_20_Contents"><style:text-properties fo:font-weight="bold"/></style:style>'
    + '</office:styles>'
    + `<office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="${pw}cm" fo:page-height="${ph}cm" style:print-orientation="${d.page.landscape ? 'landscape' : 'portrait'}" fo:margin-top="${m.t}cm" fo:margin-bottom="${m.b}cm" fo:margin-left="${m.l}cm" fo:margin-right="${m.r}cm"/></style:page-layout>${st.xml()}</office:automatic-styles>`
    + `<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1">${header}${footer}</style:master-page></office:master-styles></office:document-styles>`;
}

/** Paragraph properties of a block: alignment, line spacing (a multiple, as a percent) and first line indent (cm). */
function paraProps(b) {
  const p = [];
  if (b.align && b.align !== 'left') p.push(`fo:text-align="${ALIGN_OUT[b.align]}"`);
  if (b.line > 0) p.push(`fo:line-height="${Math.round(Math.min(5, b.line) * 100)}%"`);
  if (b.indent > 0) p.push(`fo:text-indent="${Math.round(Math.min(10, b.indent) * 1000) / 1000}cm"`);
  return p.join(' ');
}

function odtBody(d, st, imgs) {
  const out = [];
  const stack = [];
  let tables = 0;
  const closeTo = (n) => { while (stack.length > n) { out.push('</text:list-item></text:list>'); stack.pop(); } };
  const paraXml = (b) => {
    if (b.style === 'code') {
      const name = PARA.code;
      return runsText(b.runs).split('\n').map((l) => `<text:p text:style-name="${name}">${spansXml([{ text: l }], st)}</text:p>`).join('');
    }
    const base = PARA[b.style || 'normal'] || 'Standard';
    const name = st.paraStyle(base, paraProps(b));
    if (/^h\d$/.test(b.style || '')) return `<text:h text:style-name="${name}" text:outline-level="${b.style[1]}">${spansXml(b.runs, st)}</text:h>`;
    return `<text:p text:style-name="${name}">${spansXml(b.runs, st)}</text:p>`;
  };
  for (const b of d.blocks) {
    if (b.t === 'p' && b.list) {
      const lvl = (b.list.level || 0) + 1;
      const ls = b.list.type === 'number' ? 'LN' : 'LB';
      if (stack.length >= lvl && stack[lvl - 1] !== ls) closeTo(lvl - 1);
      if (stack.length > lvl) closeTo(lvl);
      if (stack.length === lvl) out.push('</text:list-item><text:list-item>');
      while (stack.length < lvl) { out.push(`<text:list${stack.length ? '' : ` text:style-name="${ls}"`}><text:list-item>`); stack.push(ls); }
      out.push(paraXml({ ...b, style: 'normal' }));
      continue;
    }
    closeTo(0);
    if (b.t === 'p') out.push(paraXml(b));
    else if (b.t === 'table') {
      tables++;
      const cols = Math.max(...b.rows.map((r) => r.reduce((n, c) => n + (c.colspan || 1), 0)), 1);
      const covered = new Set();
      const rowXml = (r, ri) => {
        let ci = 0;
        let s = '<table:table-row>';
        for (const c of r) {
          while (covered.has(`${ri}:${ci}`)) { s += '<table:covered-table-cell/>'; ci++; }
          const cs = c.colspan || 1;
          const rs = c.rowspan || 1;
          for (let y = 0; y < rs; y++) for (let x = 0; x < cs; x++) if (x || y) covered.add(`${ri + y}:${ci + x}`);
          const props = [c.fill ? `fo:background-color="${c.fill}"` : '', 'fo:border="0.5pt solid #999999" fo:padding="0.1cm"'].filter(Boolean).join(' ');
          const cellStyle = st.paraStyle('', props);
          const pst = st.paraStyle(b.header && ri === 0 ? 'Table_20_Heading' : 'Table_20_Contents', c.align ? `fo:text-align="${ALIGN_OUT[c.align]}"` : '');
          s += `<table:table-cell table:style-name="${cellStyle}" office:value-type="string"${cs > 1 ? ` table:number-columns-spanned="${cs}"` : ''}${rs > 1 ? ` table:number-rows-spanned="${rs}"` : ''}><text:p text:style-name="${pst}">${spansXml(c.runs, st)}</text:p></table:table-cell>`;
          for (let x = 1; x < cs; x++) s += '<table:covered-table-cell/>';
          ci += cs;
        }
        while (ci < cols) { s += covered.has(`${ri}:${ci}`) ? '<table:covered-table-cell/>' : '<table:table-cell><text:p/></table:table-cell>'; ci++; }
        return `${s}</table:table-row>`;
      };
      const rows = b.rows.map(rowXml);
      out.push(`<table:table table:name="Table${tables}"><table:table-column table:number-columns-repeated="${cols}"/>${b.header ? `<table:table-header-rows>${rows[0]}</table:table-header-rows>${rows.slice(1).join('')}` : rows.join('')}</table:table>`);
    } else if (b.t === 'image') {
      const im = imgs.add(b.src);
      if (!im) continue;
      let w = b.w || im.width * 0.75 || 200;
      let h = b.h || (im.width ? (w * im.height) / im.width : 150);
      if (w > 450) { h = (h * 450) / w; w = 450; }
      const name = st.paraStyle('Standard', b.align && b.align !== 'left' ? `fo:text-align="${ALIGN_OUT[b.align]}"` : '');
      out.push(`<text:p text:style-name="${name}"><draw:frame draw:name="Image${imgs.files.length}" text:anchor-type="as-char" svg:width="${pt(w)}" svg:height="${pt(h)}"><draw:image xlink:href="${im.path}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>${b.alt ? `<svg:desc>${esc(b.alt)}</svg:desc>` : ''}</draw:frame></text:p>`);
    } else if (b.t === 'hr') out.push('<text:p text:style-name="Horizontal_20_Line"/>');
    else if (b.t === 'pagebreak') out.push(`<text:p text:style-name="${st.paraStyle('Standard', 'fo:break-after="page"')}"/>`);
    else if (b.t === 'toc') out.push('<text:table-of-content text:name="Table of Contents"><text:table-of-content-source text:outline-level="3"/><text:index-body/></text:table-of-content>');
  }
  closeTo(0);
  return out.join('');
}

const LIST_STYLES = '<text:list-style style:name="LB">' + Array.from({ length: 9 }, (_, i) => `<text:list-level-style-bullet text:level="${i + 1}" text:bullet-char="${['•', '◦', '▪'][i % 3]}"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" fo:text-indent="-0.635cm" fo:margin-left="${(0.635 * (i + 1) + 0.635).toFixed(3)}cm"/></style:list-level-properties></text:list-level-style-bullet>`).join('') + '</text:list-style>'
  + '<text:list-style style:name="LN">' + Array.from({ length: 9 }, (_, i) => `<text:list-level-style-number text:level="${i + 1}" style:num-suffix="." style:num-format="${['1', 'a', 'i'][i % 3]}"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" fo:text-indent="-0.635cm" fo:margin-left="${(0.635 * (i + 1) + 0.635).toFixed(3)}cm"/></style:list-level-properties></text:list-level-style-number>`).join('') + '</text:list-style>';

/**
 * An ODT file of a document model.
 * @param {object} model
 * @returns {Promise<Uint8Array>}
 */
export async function writeOdt(model) {
  const d = normDoc(model);
  const st = autoStyles();
  const imgs = imagesStore();
  const body = odtBody(d, st, imgs);
  const content = `${HEAD}<office:document-content ${NS}><office:automatic-styles>${st.xml()}${LIST_STYLES}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`;
  return pack('doc', d, content, odtStyles(d), null, imgs.files);
}

function styleChain(map, name) {
  const out = [];
  for (let s = map[name], n = 0; s && n < 20; s = map[s.parent], n++) out.push(s);
  return out;
}

function paraModelStyle(map, name, outline) {
  for (const s of styleChain(map, name)) {
    const n = (s.display || s.name || '').replace(/_20_/g, ' ').toLowerCase();
    if (n === 'title') return 'title';
    if (n === 'subtitle') return 'subtitle';
    const h = /^heading (\d)$/.exec(n);
    if (h) return `h${Math.min(6, Number(h[1]))}`;
    if (/quotation|^quote/.test(n)) return 'quote';
    if (/preformatted|source text|code/.test(n)) return 'code';
  }
  return outline ? `h${Math.min(6, outline)}` : 'normal';
}

/**
 * Reads an ODT file into a document model.
 * @param {Uint8Array|ArrayBuffer} bytes
 */
export async function readOdt(bytes) {
  const pkg = await openPackage(bytes);
  const root = pkg.xml('content.xml');
  const textEl = find(root, 'text');
  if (!textEl || !find(root, 'body')) throw Object.assign(new Error('this is not an OpenDocument text file'), { code: 'bad_file' });
  const map = readStyleMap(pkg);
  const blocks = [];
  const para = (n, extra = {}) => {
    const sname = at(n, 'style-name');
    let style = paraModelStyle(map, sname, n.name === 'text:h' ? Number(at(n, 'outline-level')) || 1 : 0);
    if (extra.list) style = 'normal';
    const brk = prop(map, sname, 'fo:break-before', 'para') === 'page' || prop(map, sname, 'fo:break-after', 'para') === 'page';
    const runs = cleanRuns(readRuns(n, map));
    const frames = findAll(n, 'frame');
    const hrLine = styleChain(map, sname).some((s) => /horizontal.line/i.test(s.display || s.name));
    if (brk && prop(map, sname, 'fo:break-before', 'para') === 'page' && blocks.length) blocks.push({ t: 'pagebreak' });
    if (hrLine && !runsText(runs).trim()) { blocks.push({ t: 'hr' }); return; }
    const align = ALIGN_IN[prop(map, sname, 'fo:text-align', 'para')];
    // line spacing as a percent (150% is 1.5 lines) and the first line indent, kept when set
    const lh = /^([\d.]+)%$/.exec(String(prop(map, sname, 'fo:line-height', 'para') || ''));
    const line = lh && Number(lh[1]) !== 100 ? Math.round(Number(lh[1])) / 100 : 0;
    const ti = lengthPt(prop(map, sname, 'fo:text-indent', 'para'));
    const indent = ti > 0 ? Math.round((ti / 28.3465) * 100) / 100 : 0;
    if (runsText(runs) || !frames.length) {
      if (!(brk && !runsText(runs) && !frames.length)) {
        const prev = blocks[blocks.length - 1];
        if (style === 'code' && prev?.t === 'p' && prev.style === 'code' && !extra.list) prev.runs = mergeRuns([...prev.runs, { text: '\n' }, ...runs]);
        else blocks.push({ t: 'p', ...(style !== 'normal' ? { style } : {}), ...(align && align !== 'left' ? { align } : {}), ...(line ? { line } : {}), ...(indent ? { indent } : {}), ...extra, runs });
      }
    }
    for (const f of frames) {
      const img = kid(f, 'image');
      if (!img) continue;
      const src = pkg.dataUrl(at(img, 'href'));
      if (!src) continue;
      const w = lengthPt(at(f, 'width'));
      const h = lengthPt(at(f, 'height'));
      const alt = textOf(kid(f, 'desc') || { children: [] }).trim() || at(f, 'name');
      blocks.push({ t: 'image', src, ...(alt && !/^Image\d+$/.test(alt) ? { alt } : {}), ...(w ? { w: Math.round(w * 10) / 10 } : {}), ...(h ? { h: Math.round(h * 10) / 10 } : {}), ...(align && align !== 'left' ? { align } : {}) });
    }
    if (brk && prop(map, sname, 'fo:break-after', 'para') === 'page') blocks.push({ t: 'pagebreak' });
  };
  const listType = (name, level) => {
    const ls = map[`list:${name}`];
    const l = ls?.list.find((x) => x.level === level + 1) || ls?.list[0];
    return l?.number ? 'number' : 'bullet';
  };
  const walk = (node, ctx) => {
    for (const n of kids(node)) {
      switch (n.name) {
        case 'text:p': case 'text:h': para(n, ctx.list ? { list: { type: listType(ctx.list, ctx.level), level: Math.min(8, ctx.level) } } : {}); break;
        case 'text:list': {
          const name = at(n, 'style-name') || ctx.list || 'LB';
          const level = ctx.list ? ctx.level + 1 : 0;
          for (const it of kids(n)) if (/list-item|list-header/.test(it.name)) walk(it, { list: name, level });
          break;
        }
        case 'table:table': {
          const rows = [];
          let header = false;
          const takeRows = (x, inHeader) => {
            for (const r of kids(x)) {
              if (r.name === 'table:table-header-rows') { if (!rows.length) header = true; takeRows(r, true); continue; }
              if (/table-rows$|table-row-group$/.test(r.name)) { takeRows(r, inHeader); continue; }
              if (r.name !== 'table:table-row') continue;
              const cells = [];
              for (const c of kids(r)) {
                if (c.name === 'table:covered-table-cell') continue;
                if (c.name !== 'table:table-cell') continue;
                const ps = kids(c).filter((p) => p.name === 'text:p' || p.name === 'text:h');
                const runs = mergeRuns(ps.flatMap((p, i) => [...(i ? [{ text: '\n' }] : []), ...cleanRuns(readRuns(p, map))]));
                const cell = { runs };
                const fill = odfColor(prop(map, at(c, 'style-name'), 'fo:background-color', 'cell')) || odfColor(prop(map, at(c, 'style-name'), 'fo:background-color', 'para'));
                if (fill && fill !== '#ffffff') cell.fill = fill;
                const al = ps[0] && ALIGN_IN[prop(map, at(ps[0], 'style-name'), 'fo:text-align', 'para')];
                if (al && al !== 'left') cell.align = al;
                const cs = Number(at(c, 'number-columns-spanned')) || 1;
                const rs = Number(at(c, 'number-rows-spanned')) || 1;
                if (cs > 1) cell.colspan = cs;
                if (rs > 1) cell.rowspan = rs;
                const rep = Math.min(64, Number(at(c, 'number-columns-repeated')) || 1);
                for (let k = 0; k < rep; k++) cells.push(k ? { runs: [] } : cell);
              }
              const rep = Math.min(1000, Number(at(r, 'number-rows-repeated')) || 1);
              for (let k = 0; k < rep; k++) rows.push(k ? cells.map((c) => ({ ...c })) : cells);
            }
          };
          takeRows(n, false);
          if (rows.length) blocks.push({ t: 'table', rows, ...(header ? { header: true } : {}) });
          break;
        }
        case 'text:table-of-content': blocks.push({ t: 'toc' }); break;
        case 'text:section': case 'text:list-item': case 'text:list-header': walk(n, ctx); break;
        default:
      }
    }
  };
  walk(textEl, {});
  const meta = readMeta(pkg);
  const doc = { title: meta.title, theme: meta.theme, blocks };
  const stylesRoot = pkg.xml('styles.xml');
  const master = find(stylesRoot, 'master-page');
  if (master) {
    const pl = findAll(stylesRoot, 'page-layout').find((p) => at(p, 'name') === at(master, 'page-layout-name'));
    const pp = kid(pl, 'page-layout-properties');
    if (pp) {
      const w = lengthPt(at(pp, 'page-width')) || 595;
      const h = lengthPt(at(pp, 'page-height')) || 842;
      const short = Math.min(w, h);
      const mg = (k) => { const v = lengthPt(at(pp, `margin-${k}`)); return v == null ? 2.5 : ptCm(v); };
      doc.page = { size: Math.abs(short - 612) < 4 ? 'Letter' : 'A4', landscape: w > h, margins: { t: mg('top'), r: mg('right'), b: mg('bottom'), l: mg('left') } };
    }
    for (const k of ['header', 'footer']) {
      const hn = kid(master, k);
      if (hn) { const runs = cleanRuns(kids(hn).flatMap((p, i) => [...(i ? [{ text: '\n' }] : []), ...readRuns(p, map)])); if (runsText(runs).trim()) doc[k] = runs; }
    }
  }
  if (!doc.title) { const t = blocks.find((b) => b.t === 'p' && (b.style === 'title' || b.style === 'h1')); doc.title = t ? runsText(t.runs).trim() : ''; }
  return normDoc(doc);
}

/* ---------------- ODS ---------------- */

/** A number:*-style element for a number format code; returns { name, xml } or null for General. */
function numberStyle(fmt, name) {
  const f = String(fmt || 'General');
  if (/^general$/i.test(f) || f === '@') return null;
  const clean = f.split(';')[0].replace(/"[^"]*"/g, '');
  if (/[dmy]/i.test(clean) && !/0/.test(clean)) {
    const parts = clean.split(/([^a-zA-Z]+)/).filter(Boolean).map((p) => {
      if (/^y{3,}$/i.test(p)) return '<number:year number:style="long"/>';
      if (/^y+$/i.test(p)) return '<number:year/>';
      if (/^m{2}$/i.test(p)) return '<number:month number:style="long"/>';
      if (/^m$/i.test(p)) return '<number:month/>';
      if (/^d{2}$/i.test(p)) return '<number:day number:style="long"/>';
      if (/^d$/i.test(p)) return '<number:day/>';
      if (/^h+$/i.test(p)) return '<number:hours number:style="long"/>';
      if (/^[a-z]+$/i.test(p)) return '';
      return `<number:text>${esc(p)}</number:text>`;
    });
    return { name, xml: `<number:date-style style:name="${name}" hivedesk:fmt="${esc(f)}" xmlns:hivedesk="urn:hivedesk">${parts.join('')}</number:date-style>` };
  }
  const m = /[#0][#0,]*(\.([0#]+))?/.exec(clean);
  const dec = m?.[2] ? m[2].length : 0;
  const group = /#,##|0,0/.test(clean);
  const pct = clean.includes('%');
  const prefix = m ? clean.slice(0, m.index).replace(/[\\_].?/g, '') : '';
  const suffix = m ? clean.slice(m.index + m[0].length).replace(/[%\\_].?/g, '') : '';
  const num = `<number:number number:decimal-places="${dec}" number:min-decimal-places="${dec}" number:min-integer-digits="1"${group ? ' number:grouping="true"' : ''}/>`;
  const body = `${prefix ? `<number:text>${esc(prefix)}</number:text>` : ''}${num}${suffix ? `<number:text>${esc(suffix)}</number:text>` : ''}`;
  return { name, xml: pct ? `<number:percentage-style style:name="${name}">${body}<number:text>%</number:text></number:percentage-style>` : `<number:number-style style:name="${name}">${body}</number:number-style>` };
}

/** A number format code of a number:*-style element. */
function fmtOfNumberStyle(n) {
  if (!n) return null;
  const own = Object.entries(n.attrs).find(([k]) => k.endsWith(':fmt'));
  if (own) return own[1];
  if (/date-style/.test(n.name)) {
    return kids(n).map((p) => {
      const long = at(p, 'style') === 'long';
      if (/year$/.test(p.name)) return long ? 'yyyy' : 'yy';
      if (/month$/.test(p.name)) return long ? 'mm' : 'm';
      if (/day$/.test(p.name)) return long ? 'dd' : 'd';
      if (/hours$/.test(p.name)) return 'hh';
      if (/minutes$/.test(p.name)) return 'mm';
      if (/text$/.test(p.name)) return textOf(p);
      return '';
    }).join('') || 'yyyy-mm-dd';
  }
  const num = kid(n, 'number');
  if (!num) return null;
  const dec = Number(at(num, 'decimal-places')) || 0;
  const group = at(num, 'grouping') === 'true';
  let core = `${group ? '#,##0' : '0'}${dec ? `.${'0'.repeat(dec)}` : ''}`;
  const texts = kids(n);
  const i = texts.indexOf(num);
  const pre = texts.slice(0, i).filter((t) => /text$/.test(t.name)).map(textOf).join('');
  const post = texts.slice(i + 1).filter((t) => /text$/.test(t.name)).map(textOf).join('').replace('%', '');
  if (/percentage/.test(n.name)) core += '%';
  const q = (s) => (s ? (/^[$\s€£R]+$/.test(s) ? s : `"${s}"`) : '');
  return `${q(pre)}${core}${q(post)}`;
}

const colCm = (chars) => (chars * 7 + 5) * PX_CM;

/**
 * An ODS file of a workbook model.
 * @param {object} model
 * @returns {Promise<Uint8Array>}
 */
export async function writeOds(model) {
  const book = normBook(model);
  const calc = createCalc(book);
  const theme = themeById(book.theme);
  const cellStyles = new Map();
  const numStyles = new Map();
  const colStyles = new Map();
  const rowStyles = new Map();
  const files = [];
  const cellStyle = (s) => {
    if (!s || !Object.keys(s).length) return null;
    const k = JSON.stringify(s);
    if (cellStyles.has(k)) return cellStyles.get(k).name;
    const name = `ce${cellStyles.size + 1}`;
    let dataStyle = '';
    if (s.fmt) {
      if (!numStyles.has(s.fmt)) { const ns = numberStyle(s.fmt, `N${numStyles.size + 1}`); numStyles.set(s.fmt, ns); }
      const ns = numStyles.get(s.fmt);
      if (ns) dataStyle = ` style:data-style-name="${ns.name}"`;
    }
    const cellP = [s.fill ? `fo:background-color="${s.fill}"` : '', s.wrap ? 'fo:wrap-option="wrap"' : '', s.border ? 'fo:border="0.06pt solid #000000"' : ''].filter(Boolean).join(' ');
    const text = [s.b ? 'fo:font-weight="bold"' : '', s.i ? 'fo:font-style="italic"' : '', s.u ? 'style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : '', s.color ? `fo:color="${s.color}"` : '', s.size ? `fo:font-size="${pt(s.size)}"` : '', s.font ? `style:font-name="${esc(s.font)}"` : ''].filter(Boolean).join(' ');
    const xml = `<style:style style:name="${name}" style:family="table-cell" style:parent-style-name="Default"${dataStyle}>${cellP ? `<style:table-cell-properties ${cellP}/>` : ''}${s.align ? `<style:paragraph-properties fo:text-align="${ALIGN_OUT[s.align]}"/>` : ''}${text ? `<style:text-properties ${text}/>` : ''}</style:style>`;
    cellStyles.set(k, { name, xml });
    return name;
  };
  const sized = (map, prefix, v, xml) => { if (!map.has(v)) map.set(v, { name: `${prefix}${map.size + 1}`, xml: xml(`${prefix}${map.size + 1}`) }); return map.get(v).name; };
  const tables = book.sheets.map((sh) => {
    const { rows, cols } = usedSize(sh);
    const nCols = Math.max(cols, ...Object.keys(sh.cols).map((c) => Number(c) + 1), ...sh.merges.map((m) => parseAddr(m.split(':')[1]).c + 1), 1);
    const spans = {};
    const covered = new Set();
    for (const m of sh.merges) {
      const [a, b] = m.split(':').map(parseAddr);
      spans[addr(a.c, a.r)] = [b.c - a.c + 1, b.r - a.r + 1];
      for (let r = a.r; r <= b.r; r++) for (let c = a.c; c <= b.c; c++) if (r !== a.r || c !== a.c) covered.add(addr(c, r));
    }
    const nRows = Math.max(rows, ...[...sh.merges].map((m) => parseAddr(m.split(':')[1]).r + 1), ...Object.keys(sh.rows).map((r) => Number(r) + 1), 1);
    let x = `<table:table table:name="${esc(sh.name)}">`;
    for (let c = 0; c < nCols; c++) {
      const w = sh.cols[c];
      const name = w ? sized(colStyles, 'co', w, (n) => `<style:style style:name="${n}" style:family="table-column"><style:table-column-properties style:column-width="${colCm(w).toFixed(3)}cm"/></style:style>`) : sized(colStyles, 'co', 'd', (n) => `<style:style style:name="${n}" style:family="table-column"><style:table-column-properties style:column-width="2.258cm"/></style:style>`);
      x += `<table:table-column table:style-name="${name}" table:default-cell-style-name="Default"/>`;
    }
    for (let r = 0; r < nRows; r++) {
      const h = sh.rows[r];
      x += `<table:table-row${h ? ` table:style-name="${sized(rowStyles, 'ro', h, (n) => `<style:style style:name="${n}" style:family="table-row"><style:table-row-properties style:row-height="${pt(h)}" style:use-optimal-row-height="false"/></style:style>`)}"` : ''}>`;
      for (let c = 0; c < nCols; c++) {
        const k = addr(c, r);
        if (covered.has(k)) { x += '<table:covered-table-cell/>'; continue; }
        const cell = sh.cells[k];
        const sp = spans[k];
        const span = sp ? `${sp[0] > 1 ? ` table:number-columns-spanned="${sp[0]}"` : ''}${sp[1] > 1 ? ` table:number-rows-spanned="${sp[1]}"` : ''}` : '';
        if (!cell) { x += `<table:table-cell${span}/>`; continue; }
        const stName = cellStyle(cell.s);
        const sa = stName ? ` table:style-name="${stName}"` : '';
        let v = cell.f ? calc.value(sh.name, k) : cell.v;
        if (v && typeof v === 'object') v = null;
        const f = cell.f ? ` table:formula="${esc(toOpenFormula(cell.f))}"` : '';
        if (typeof v === 'number') {
          const isPct = /%/.test(cell.s?.fmt || '');
          const isDate = cell.s?.fmt && /[dmy]/i.test(cell.s.fmt.replace(/"[^"]*"/g, '')) && !/0/.test(cell.s.fmt);
          if (isDate) {
            const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86400000));
            x += `<table:table-cell${sa}${f}${span} office:value-type="date" office:date-value="${dt.toISOString().replace(/\.000Z$/, '').replace(/T00:00:00$/, '')}"><text:p>${esc(dt.toISOString().slice(0, 10))}</text:p></table:table-cell>`;
          } else x += `<table:table-cell${sa}${f}${span} office:value-type="${isPct ? 'percentage' : 'float'}" office:value="${v}"><text:p>${v}</text:p></table:table-cell>`;
        } else if (typeof v === 'boolean') x += `<table:table-cell${sa}${f}${span} office:value-type="boolean" office:boolean-value="${v}"><text:p>${v ? 'TRUE' : 'FALSE'}</text:p></table:table-cell>`;
        else if (v == null || v === '') x += `<table:table-cell${sa}${f}${span}${f ? ' office:value-type="string" office:string-value=""' : ''}/>`;
        else x += `<table:table-cell${sa}${f}${span} office:value-type="string"><text:p>${String(v).split('\n').map((l) => esc(l)).join('</text:p><text:p>')}</text:p></table:table-cell>`;
      }
      x += '</table:table-row>';
    }
    if (sh.charts.length) {
      let shapes = '';
      for (const c of sh.charts) {
        const series = chartSeries(c, sh, book, calc);
        const range = c.range.split(':').map((p) => `${quoteSheet(sh.name)}.${p}`).join(':');
        const dir = chartFiles(files, chartObject({ chart: c.type, title: c.title, categories: series.categories.values, series: series.series }, theme, range));
        const anchor = addr(c.at.c, c.at.r);
        shapes += `<draw:frame draw:z-index="0" draw:name="${esc(c.id)}" table:end-cell-address="${esc(`${quoteSheet(sh.name)}.${anchor}`)}" svg:width="${cm(c.at.w)}" svg:height="${cm(c.at.h)}" svg:x="0cm" svg:y="0cm" hivedesk:anchor="${anchor}" xmlns:hivedesk="urn:hivedesk"><draw:object draw:notify-on-update-of-ranges="${esc(range)}" xlink:href="./${dir}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>`;
      }
      x = x.replace(`<table:table table:name="${esc(sh.name)}">`, `<table:table table:name="${esc(sh.name)}"><table:shapes>${shapes}</table:shapes>`);
    }
    return `${x}</table:table>`;
  });
  const autos = [...colStyles.values(), ...rowStyles.values(), ...[...numStyles.values()].filter(Boolean), ...cellStyles.values()].map((s) => s.xml).join('');
  const content = `${HEAD}<office:document-content ${NS}><office:automatic-styles><style:style style:name="ta1" style:family="table" style:master-page-name="Default"><style:table-properties table:display="true"/></style:style>${autos}</office:automatic-styles><office:body><office:spreadsheet>${tables.join('').replace(/<table:table table:name=/g, '<table:table table:style-name="ta1" table:name=')}</office:spreadsheet></office:body></office:document-content>`;
  const styles = `${HEAD}<office:document-styles ${NS}><office:styles><style:default-style style:family="table-cell"><style:text-properties style:font-name="${esc(theme.fonts.body)}" fo:font-size="10pt"/></style:default-style><style:style style:name="Default" style:family="table-cell"/></office:styles><office:automatic-styles><style:page-layout style:name="pm1"/></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>`;
  const frozen = book.sheets.filter((s) => s.freeze);
  const settings = `${HEAD}<office:document-settings ${NS}><office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry><config:config-item config:name="ViewId" config:type="string">view1</config:config-item><config:config-item-map-named config:name="Tables">`
    + frozen.map((s) => {
      const fc = s.freeze.cols || 0;
      const fr = s.freeze.rows || 0;
      const item = (n, t, v) => `<config:config-item config:name="${n}" config:type="${t}">${v}</config:config-item>`;
      return `<config:config-item-map-entry config:name="${esc(s.name)}">${item('HorizontalSplitMode', 'short', fc ? 2 : 0)}${item('VerticalSplitMode', 'short', fr ? 2 : 0)}${item('HorizontalSplitPosition', 'int', fc)}${item('VerticalSplitPosition', 'int', fr)}${item('ActiveSplitRange', 'short', 2)}${item('PositionLeft', 'int', 0)}${item('PositionRight', 'int', fc)}${item('PositionTop', 'int', 0)}${item('PositionBottom', 'int', fr)}</config:config-item-map-entry>`;
    }).join('')
    + '</config:config-item-map-named></config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>';
  return pack('sheet', book, content, styles, settings, files);
}

const quoteSheet = (n) => (/^[A-Za-z_][\w]*$/.test(n) ? `$${n}` : `$'${n.replace(/'/g, "''")}'`);

/**
 * Reads an ODS file into a workbook model.
 * @param {Uint8Array|ArrayBuffer} bytes
 */
export async function readOds(bytes) {
  const pkg = await openPackage(bytes);
  const root = pkg.xml('content.xml');
  const ss = find(root, 'spreadsheet');
  if (!ss) throw Object.assign(new Error('this is not an OpenDocument spreadsheet'), { code: 'bad_file' });
  const map = readStyleMap(pkg);
  const numStyles = {};
  for (const part of ['styles.xml', 'content.xml']) {
    for (const n of findAll(pkg.xml(part), 'number-style').concat(findAll(pkg.xml(part), 'percentage-style'), findAll(pkg.xml(part), 'date-style'), findAll(pkg.xml(part), 'currency-style'))) numStyles[at(n, 'name')] = n;
  }
  const styleCache = {};
  const cellStyleOf = (name) => {
    if (!name) return null;
    if (name in styleCache) return styleCache[name];
    const s = {};
    const tp = runStyle(map, name);
    if (tp.b) s.b = true;
    if (tp.i) s.i = true;
    if (tp.u) s.u = true;
    if (tp.color) s.color = tp.color;
    if (tp.size && tp.size !== 10) s.size = tp.size;
    const fill = odfColor(prop(map, name, 'fo:background-color', 'cell'));
    if (fill && fill !== '#ffffff') s.fill = fill;
    const al = ALIGN_IN[prop(map, name, 'fo:text-align', 'para')];
    if (al && al !== 'left') s.align = al;
    if (prop(map, name, 'fo:wrap-option', 'cell') === 'wrap') s.wrap = true;
    const border = prop(map, name, 'fo:border', 'cell');
    if (border && border !== 'none') s.border = true;
    const ds = styleChain(map, name).map((x) => x.dataStyle).find(Boolean);
    const fmt = ds && fmtOfNumberStyle(numStyles[ds]);
    if (fmt) s.fmt = fmt;
    styleCache[name] = Object.keys(s).length ? s : null;
    return styleCache[name];
  };
  const settings = pkg.xml('settings.xml');
  const freezes = {};
  for (const e of findAll(settings, 'config-item-map-entry')) {
    const name = at(e, 'name');
    if (!name) continue;
    const item = (n) => { const x = kids(e).find((k) => at(k, 'name') === n); return x ? Number(textOf(x)) : 0; };
    const rows = item('VerticalSplitMode') === 2 ? item('VerticalSplitPosition') : 0;
    const cols = item('HorizontalSplitMode') === 2 ? item('HorizontalSplitPosition') : 0;
    if (rows || cols) freezes[name] = { rows, cols };
  }
  const sheets = kids(ss, 'table').map((t) => {
    const name = at(t, 'name');
    const cells = {};
    const merges = [];
    const cols = {};
    const rowsH = {};
    let c0 = 0;
    for (const col of findAll(t, 'table-column')) {
      const rep = Math.min(1024, Number(at(col, 'number-columns-repeated')) || 1);
      const w = lengthPt(prop(map, at(col, 'style-name'), 'style:column-width', 'col'));
      for (let k = 0; k < rep && c0 < 1024; k++, c0++) {
        if (w && Math.abs(w - 64) > 1) { const chars = Math.round(((w / 0.75 - 5) / 7) * 10) / 10; if (rep < 50) cols[c0] = chars; }
      }
    }
    let r = 0;
    const rowsOf = (node) => {
      for (const row of kids(node)) {
        if (/table-header-rows$|table-rows$|table-row-group$/.test(row.name)) { rowsOf(row); continue; }
        if (row.name !== 'table:table-row') continue;
        const rep = Number(at(row, 'number-rows-repeated')) || 1;
        const h = lengthPt(prop(map, at(row, 'style-name'), 'style:row-height', 'row'));
        const custom = prop(map, at(row, 'style-name'), 'style:use-optimal-row-height', 'row') === 'false';
        const hasContent = kids(row).some((c) => kids(c).length || at(c, 'value-type') || at(c, 'formula'));
        const times = hasContent ? Math.min(rep, 2000) : 1;
        for (let k = 0; k < times; k++, r++) {
          if (h && custom && rep < 50) rowsH[r] = Math.round(h * 10) / 10;
          let c = 0;
          for (const cell of kids(row)) {
            const crep = Number(at(cell, 'number-columns-repeated')) || 1;
            if (cell.name === 'table:covered-table-cell') { c += crep; continue; }
            if (cell.name !== 'table:table-cell') continue;
            const vt = at(cell, 'value-type');
            const formula = at(cell, 'formula');
            const has = vt || formula || kids(cell, 'p').length;
            const cnt = has ? Math.min(crep, 256) : crep;
            const cs = Number(at(cell, 'number-columns-spanned')) || 1;
            const rs = Number(at(cell, 'number-rows-spanned')) || 1;
            if (cs > 1 || rs > 1) merges.push(`${addr(c, r)}:${addr(c + cs - 1, r + rs - 1)}`);
            for (let j = 0; j < cnt; j++, c++) {
              if (!has || c >= 16384) continue;
              const k2 = addr(c, r);
              const out = {};
              if (formula) out.f = fromOpenFormula(formula);
              if (vt === 'float' || vt === 'percentage' || vt === 'currency') out.v = Number(at(cell, 'value'));
              else if (vt === 'boolean') out.v = at(cell, 'boolean-value') === 'true';
              else if (vt === 'date') { const dv = at(cell, 'date-value'); const ms = Date.parse(`${dv}${dv.length <= 10 ? 'T00:00:00Z' : 'Z'}`); out.v = Math.round(((ms - Date.UTC(1899, 11, 30)) / 86400000) * 1e6) / 1e6; } else if (vt === 'time') {
                const m = /PT(\d+)H(\d+)M([\d.]+)S/.exec(at(cell, 'time-value') || '');
                out.v = m ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) / 86400 : 0;
              } else {
                const txt = kids(cell, 'p').map((p) => runsText(readRuns(p, map))).join('\n');
                if (txt !== '' || formula) out.v = at(cell, 'string-value') ?? txt;
              }
              const s = cellStyleOf(at(cell, 'style-name'));
              if (s) out.s = { ...s };
              if (vt === 'date' && !out.s?.fmt) out.s = { ...(out.s || {}), fmt: 'yyyy-mm-dd' };
              if (out.v !== undefined || out.f) cells[k2] = out;
            }
          }
        }
        if (!hasContent) r += rep - 1;
      }
    };
    rowsOf(t);
    const charts = [];
    for (const f of findAll(t, 'frame')) {
      const obj = kid(f, 'object');
      if (!obj) continue;
      const ch = readChartObject(pkg, at(obj, 'href'));
      if (!ch) continue;
      const rng = ch.range || at(obj, 'notify-on-update-of-ranges') || '';
      const range = rng.split(' ')[0].split(':').map((p) => p.replace(/^.*\./, '').replace(/\$/g, '')).join(':');
      const anchorAttr = Object.entries(f.attrs).find(([k]) => k.endsWith(':anchor'))?.[1];
      const end = (at(f, 'end-cell-address') || '').replace(/^.*\./, '').replace(/\$/g, '');
      const a = parseAddr(anchorAttr || end || 'A1') || { c: 0, r: 0 };
      if (range && /^[A-Z]+\d+:[A-Z]+\d+$/.test(range)) charts.push({ id: at(f, 'name') || uid('c'), type: ch.chart, title: ch.title, range, at: { c: a.c, r: a.r, w: Math.round(ptPx(lengthPt(at(f, 'width')) || 360)), h: Math.round(ptPx(lengthPt(at(f, 'height')) || 216)) } });
    }
    return { name, cells, merges, cols, rows: rowsH, charts, ...(freezes[name] ? { freeze: freezes[name] } : {}) };
  });
  const meta = readMeta(pkg);
  return normBook({ title: meta.title, theme: meta.theme, sheets });
}

/* ---------------- ODP ---------------- */

const GEO = { rect: 'rectangle', roundRect: 'round-rectangle', ellipse: 'ellipse', triangle: 'isosceles-triangle', diamond: 'diamond', rightArrow: 'right-arrow', leftArrow: 'left-arrow', star5: 'star5', hexagon: 'hexagon', chevron: 'chevron', pentagon: 'pentagon', parallelogram: 'parallelogram', cloud: 'cloud', heart: 'heart', plus: 'cross' };
const GEO_IN = Object.fromEntries(Object.entries(GEO).map(([k, v]) => [v, k]));
const TRANS = { fade: ['fade', 'crossfade'], push: ['pushWipe', 'fromRight'], wipe: ['barWipe', 'leftToRight'], split: ['barnDoorWipe', 'vertical'], cover: ['slideWipe', 'fromRight'], zoom: ['irisWipe', 'rectangle'], dissolve: ['dissolve', 'defaultSubtype'], cut: ['barWipe', 'fadeOverColor'] };
const ANIM = { appear: 'ooo-entrance-appear', fade: 'ooo-entrance-fade-in', fly: 'ooo-entrance-fly-in', zoom: 'ooo-entrance-zoom', wipe: 'ooo-entrance-wipe' };
const ANIM_IN = Object.fromEntries(Object.entries(ANIM).map(([k, v]) => [v, k]));
const PRES_CLASS = { title: 'title', subtitle: 'subtitle', body: 'outline' };

function transform(e) {
  if (!e.rot) return `svg:x="${cm(e.x)}" svg:y="${cm(e.y)}"`;
  const th = (e.rot * Math.PI) / 180;
  const cx = e.x + e.w / 2;
  const cy = e.y + e.h / 2;
  const tx = cx + (-e.w / 2) * Math.cos(th) - (-e.h / 2) * Math.sin(th);
  const ty = cy + (-e.w / 2) * Math.sin(th) + (-e.h / 2) * Math.cos(th);
  return `draw:transform="rotate (${(-th).toFixed(6)}) translate (${cm(tx)} ${cm(ty)})"`;
}

function readGeometry(n) {
  const w = ptPx(lengthPt(at(n, 'width')) || 0);
  const h = ptPx(lengthPt(at(n, 'height')) || 0);
  const tf = at(n, 'transform');
  if (tf) {
    const rot = /rotate\s*\(\s*(-?[\d.e-]+)\s*\)/.exec(tf);
    const tr = /translate\s*\(\s*(-?[\d.]+\w*)[\s,]+(-?[\d.]+\w*)\s*\)/.exec(tf);
    const th = rot ? -Number(rot[1]) : 0;
    const tx = tr ? ptPx(lengthPt(tr[1])) : 0;
    const ty = tr ? ptPx(lengthPt(tr[2])) : 0;
    const cx = tx - ((-w / 2) * Math.cos(th) - (-h / 2) * Math.sin(th));
    const cy = ty - ((-w / 2) * Math.sin(th) + (-h / 2) * Math.cos(th));
    let deg = Math.round(((th * 180) / Math.PI) * 100) / 100;
    deg = ((deg % 360) + 360) % 360;
    return { x: Math.round((cx - w / 2) * 10) / 10, y: Math.round((cy - h / 2) * 10) / 10, w, h, ...(deg ? { rot: deg } : {}) };
  }
  return { x: ptPx(lengthPt(at(n, 'x')) || 0), y: ptPx(lengthPt(at(n, 'y')) || 0), w, h };
}

function parasXml(paras, st, base) {
  const out = [];
  let i = 0;
  while (i < paras.length) {
    const p = paras[i];
    const tp = p.size ? `fo:font-size="${pt(p.size)}"` : '';
    const pp = p.align && p.align !== 'left' ? `fo:text-align="${ALIGN_OUT[p.align]}"` : '';
    const name = st.paraStyle(base, pp, tp);
    if (p.bullet) {
      const ls = p.bullet === 'number' ? 'LN' : 'LB';
      let s = `<text:list text:style-name="${ls}">`;
      while (i < paras.length && paras[i].bullet && (paras[i].bullet === 'number' ? 'LN' : 'LB') === ls) {
        const q = paras[i];
        const qn = st.paraStyle(base, q.align && q.align !== 'left' ? `fo:text-align="${ALIGN_OUT[q.align]}"` : '', q.size ? `fo:font-size="${pt(q.size)}"` : '');
        const lvl = q.level || 0;
        s += `${'<text:list-item><text:list>'.repeat(lvl)}<text:list-item><text:p text:style-name="${qn}">${spansXml(q.runs, st)}</text:p></text:list-item>${'</text:list></text:list-item>'.repeat(lvl)}`;
        i++;
      }
      out.push(`${s}</text:list>`);
      continue;
    }
    out.push(`<text:p text:style-name="${name}">${spansXml(p.runs, st)}</text:p>`);
    i++;
  }
  return out.join('');
}

/**
 * An ODP file of a deck model.
 * @param {object} model
 * @returns {Promise<Uint8Array>}
 */
export async function writeOdp(model) {
  const d = normDeck(model);
  const th = themeById(d.theme);
  const c = th.colors;
  const st = autoStyles();
  const imgs = imagesStore();
  const files = imgs.files;
  const graphic = new Map();
  const pages = new Map();
  const gStyle = (props, color = '') => { const k = `${props}|${color}`; if (!graphic.has(k)) graphic.set(k, `gr${graphic.size + 1}`); return graphic.get(k); };
  const pStyle = (props) => { if (!pages.has(props)) pages.set(props, `dp${pages.size + 1}`); return pages.get(props); };
  const slides = d.slides.map((s, si) => {
    const pageProps = [s.bg && s.bg.startsWith('#') ? `draw:fill="solid" draw:fill-color="${s.bg}"` : `draw:fill="solid" draw:fill-color="${c.background}"`];
    if (s.transition) {
      const [type, sub] = TRANS[s.transition.type] || TRANS.fade;
      pageProps.push(`presentation:transition-type="automatic" smil:type="${type}" smil:subtype="${sub}" smil:dur="${(s.transition.dur || 500) / 1000}s" presentation:transition-speed="medium" hivedesk:transition="${s.transition.type}" xmlns:hivedesk="urn:hivedesk"`);
    }
    const anims = [];
    const els = s.elements.map((e) => {
      const id = `id${si}_${e.id}`.replace(/[^\w-]/g, '_');
      if (e.anim) anims.push({ id, ...e.anim });
      const geo = `${transform(e)} svg:width="${cm(e.w)}" svg:height="${cm(e.h)}" draw:id="${id}" xml:id="${id}"`;
      const valign = e.valign ? ` draw:textarea-vertical-align="${e.valign}"` : '';
      if (e.type === 'text') {
        const cls = PRES_CLASS[e.role];
        const gs = gStyle(`draw:stroke="${e.line ? 'solid' : 'none'}"${e.line ? ` svg:stroke-color="${e.line.color || c.line}" svg:stroke-width="${pt((e.line.width || 1) * 0.75)}"` : ''} draw:fill="${e.fill ? 'solid' : 'none'}"${e.fill ? ` draw:fill-color="${e.fill}"` : ''}${valign} fo:padding="0.1cm"`);
        const base = e.role === 'title' ? 'Title_Text' : 'Body_Text';
        return `<draw:frame draw:style-name="${gs}"${cls ? ` presentation:class="${cls}" presentation:user-transformed="true"` : ''} draw:layer="layout" ${geo}><draw:text-box>${parasXml(e.paras, st, base)}</draw:text-box></draw:frame>`;
      }
      if (e.type === 'shape') {
        const fill = e.fill || c.primary;
        const gs = gStyle(`draw:fill="solid" draw:fill-color="${fill}" draw:stroke="${e.line ? 'solid' : 'none'}"${e.line ? ` svg:stroke-color="${e.line.color || c.line}" svg:stroke-width="${pt((e.line.width || 1) * 0.75)}"` : ''}${valign || ' draw:textarea-vertical-align="middle"'}`, inkOn(fill));
        if (e.shape === 'line') {
          const gl = gStyle(`draw:stroke="solid" svg:stroke-color="${e.line?.color || fill}" svg:stroke-width="${pt((e.line?.width || 2) * 0.75)}"`);
          return `<draw:line draw:style-name="${gl}" draw:layer="layout" svg:x1="${cm(e.x)}" svg:y1="${cm(e.y)}" svg:x2="${cm(e.x + e.w)}" svg:y2="${cm(e.y + e.h)}" draw:id="${id}" xml:id="${id}"><text:p/></draw:line>`;
        }
        return `<draw:custom-shape draw:style-name="${gs}" draw:layer="layout" ${geo}>${parasXml(e.paras || [], st, 'Body_Text')}<draw:enhanced-geometry draw:type="${GEO[e.shape] || 'rectangle'}" hivedesk:shape="${esc(e.shape)}" xmlns:hivedesk="urn:hivedesk"/></draw:custom-shape>`;
      }
      if (e.type === 'image') {
        const im = imgs.add(e.src);
        if (!im) return '';
        return `<draw:frame draw:layer="layout" ${geo}><draw:image xlink:href="${im.path}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"><text:p/></draw:image>${e.alt ? `<svg:desc>${esc(e.alt)}</svg:desc>` : ''}</draw:frame>`;
      }
      if (e.type === 'table') {
        const cols = Math.max(...e.rows.map((r) => r.length), 1);
        const head = st.paraStyle('', `fo:background-color="${c.primary}" fo:border="0.5pt solid ${c.line}" fo:padding="0.1cm"`);
        const body = st.paraStyle('', `fo:border="0.5pt solid ${c.line}" fo:padding="0.1cm"`);
        const rowsX = e.rows.map((r, ri) => `<table:table-row>${r.map((x) => `<table:table-cell table:style-name="${x.fill ? st.paraStyle('', `fo:background-color="${x.fill}" fo:border="0.5pt solid ${c.line}"`) : e.header && !ri ? head : body}" office:value-type="string"><text:p>${spansXml(e.header && !ri ? x.runs.map((q) => ({ color: inkOn(c.primary), ...q })) : x.runs, st)}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('');
        return `<draw:frame draw:layer="layout" ${geo}><table:table${e.header ? ' table:use-first-row-styles="true"' : ''}><table:table-column table:number-columns-repeated="${cols}"/>${rowsX}</table:table></draw:frame>`;
      }
      if (e.type === 'chart') {
        const dir = chartFiles(files, chartObject(e, th));
        return `<draw:frame draw:layer="layout" ${geo}><draw:object xlink:href="./${dir}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>`;
      }
      return '';
    }).join('');
    const notes = s.notes ? `<presentation:notes><draw:page-thumbnail draw:layer="layout" svg:width="14cm" svg:height="7.875cm" svg:x="3.5cm" svg:y="2cm" draw:page-number="${si + 1}" presentation:class="page"/><draw:frame presentation:class="notes" draw:layer="layout" svg:width="17cm" svg:height="12cm" svg:x="2cm" svg:y="11cm"><draw:text-box>${s.notes.split('\n').map((l) => `<text:p>${spansXml([{ text: l }], st)}</text:p>`).join('')}</draw:text-box></draw:frame></presentation:notes>` : '';
    const timing = anims.length ? `<anim:par presentation:node-type="timing-root"><anim:seq presentation:node-type="main-sequence">${anims.sort((a, b) => (a.order || 0) - (b.order || 0)).map((a) => `<anim:par smil:begin="next"><anim:par smil:begin="0s"><anim:par smil:begin="0s" smil:fill="hold" presentation:node-type="on-click" presentation:preset-class="entrance" presentation:preset-id="${ANIM[a.type] || ANIM.appear}"><anim:set smil:begin="0s" smil:dur="0.001s" smil:fill="hold" smil:targetElement="${a.id}" smil:attributeName="visibility" smil:to="visible"/>${a.type === 'fade' ? `<anim:transitionFilter smil:dur="0.5s" smil:targetElement="${a.id}" smil:type="fade" smil:subtype="crossfade"/>` : ''}</anim:par></anim:par></anim:par>`).join('')}</anim:seq></anim:par>` : '';
    return `<draw:page draw:name="page${si + 1}" draw:style-name="${pStyle(pageProps.join(' '))}" draw:master-page-name="Default" hivedesk:layout="${esc(s.layout)}" xmlns:hivedesk="urn:hivedesk">${els}${timing}${notes}</draw:page>`;
  });
  const autos = [...graphic].map(([k, n]) => { const [p, color] = k.split('|'); return `<style:style style:name="${n}" style:family="graphic"><style:graphic-properties ${p}/>${color ? `<style:text-properties fo:color="${color}"/>` : ''}</style:style>`; }).join('')
    + [...pages].map(([p, n]) => `<style:style style:name="${n}" style:family="drawing-page"><style:drawing-page-properties ${p}/></style:style>`).join('');
  const content = `${HEAD}<office:document-content ${NS}><office:automatic-styles>${autos}${st.xml()}${LIST_STYLES}</office:automatic-styles><office:body><office:presentation>${slides.join('')}</office:presentation></office:body></office:document-content>`;
  const [w, h] = [d.size.w * PX_CM, d.size.h * PX_CM];
  const styles = `${HEAD}<office:document-styles ${NS}><office:styles>`
    + `<style:default-style style:family="graphic"><style:text-properties style:font-name="${esc(th.fonts.body)}" fo:font-size="18pt" fo:color="${c.text}"/></style:default-style>`
    + `<style:style style:name="Title_Text" style:family="paragraph"><style:text-properties style:font-name="${esc(th.fonts.heading)}" fo:font-size="32pt" fo:color="${c.primary}" fo:font-weight="bold"/></style:style>`
    + `<style:style style:name="Body_Text" style:family="paragraph"><style:text-properties style:font-name="${esc(th.fonts.body)}" fo:font-size="18pt"/></style:style>`
    + `</office:styles><office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm" fo:page-width="${w.toFixed(3)}cm" fo:page-height="${h.toFixed(3)}cm" style:print-orientation="landscape"/></style:page-layout><style:style style:name="Mdp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="${c.background}"/></style:style></office:automatic-styles>`
    + '<office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM1" draw:style-name="Mdp1"/></office:master-styles></office:document-styles>';
  return pack('deck', d, content, styles, null, files);
}

function readParas(box, map) {
  const paras = [];
  const walk = (n, list, level) => {
    for (const c of kids(n)) {
      if (c.name === 'text:p' || c.name === 'text:h') {
        const sname = at(c, 'style-name');
        const p = { runs: cleanRuns(readRuns(c, map)) };
        const al = ALIGN_IN[prop(map, sname, 'fo:text-align', 'para')];
        if (al && al !== 'left') p.align = al;
        const own = map[sname];
        const size = own?.auto && (lengthPt(own.text['fo:font-size']) || null);
        if (size) p.size = Math.round(size * 2) / 2;
        if (list) { p.bullet = list === 'number' ? 'number' : true; if (level) p.level = level; }
        paras.push(p);
      } else if (c.name === 'text:list') {
        const ls = map[`list:${at(c, 'style-name')}`];
        const type = list || (ls?.list[0]?.number ? 'number' : 'bullet');
        walk(c, type, list ? level + 1 : 0);
      } else if (c.name === 'text:list-item' || c.name === 'text:list-header') walk(c, list, level);
    }
  };
  walk(box, null, 0);
  return paras;
}

/**
 * Reads an ODP file into a deck model.
 * @param {Uint8Array|ArrayBuffer} bytes
 */
export async function readOdp(bytes) {
  const pkg = await openPackage(bytes);
  const root = pkg.xml('content.xml');
  const pres = find(root, 'presentation');
  if (!pres) throw Object.assign(new Error('this is not an OpenDocument presentation'), { code: 'bad_file' });
  const map = readStyleMap(pkg);
  const stylesRoot = pkg.xml('styles.xml');
  const pl = kid(find(stylesRoot, 'page-layout'), 'page-layout-properties');
  const pw = lengthPt(at(pl, 'page-width')) || 720;
  const ph = lengthPt(at(pl, 'page-height')) || 405;
  const scale = DECK_W / ptPx(pw);
  const sc = (g) => ({ ...g, x: Math.round(g.x * scale * 10) / 10, y: Math.round(g.y * scale * 10) / 10, w: Math.round(g.w * scale * 10) / 10, h: Math.round(g.h * scale * 10) / 10 });
  const slides = kids(pres, 'page').map((page) => {
    const elements = [];
    const ids = {};
    const ps = map[at(page, 'style-name')]?.page || {};
    const slide = { layout: Object.entries(page.attrs).find(([k]) => k.endsWith(':layout') && k !== 'presentation:presentation-page-layout-name')?.[1] || 'blank', elements, notes: '' };
    if (ps['draw:fill'] === 'solid' && odfColor(ps['draw:fill-color'])) slide.bg = odfColor(ps['draw:fill-color']);
    const own = Object.entries(ps).find(([k]) => k.endsWith(':transition'))?.[1];
    if (own || ps['smil:type']) {
      const type = own || Object.entries(TRANS).find(([, v]) => v[0] === ps['smil:type'] && v[1] === ps['smil:subtype'])?.[0] || Object.entries(TRANS).find(([, v]) => v[0] === ps['smil:type'])?.[0] || 'fade';
      const dur = Number.parseFloat(ps['smil:dur']);
      slide.transition = { type, dur: Number.isFinite(dur) ? Math.round(dur * 1000) : 500 };
    }
    for (const n of kids(page)) {
      const id = at(n, 'id');
      const gname = at(n, 'style-name');
      const gp = (k) => prop(map, gname, k, 'graphic');
      const valign = gp('draw:textarea-vertical-align');
      const line = gp('draw:stroke') === 'solid' ? { color: odfColor(gp('svg:stroke-color')) || '#000000', width: Math.round(ptPx(lengthPt(gp('svg:stroke-width')) || 0.75) * 10) / 10 } : null;
      const fill = gp('draw:fill') === 'solid' ? odfColor(gp('draw:fill-color')) : undefined;
      let el = null;
      if (n.name === 'draw:frame') {
        const cls = at(n, 'class');
        const g = sc(readGeometry(n));
        const img = kid(n, 'image');
        const obj = kid(n, 'object');
        const tbl = kid(n, 'table');
        const box = kid(n, 'text-box');
        if (img) { const src = pkg.dataUrl(at(img, 'href')); if (src) el = { type: 'image', src, ...g, ...(kid(n, 'desc') ? { alt: textOf(kid(n, 'desc')).trim() } : {}) }; } else if (obj) {
          const ch = readChartObject(pkg, at(obj, 'href'));
          if (ch) el = { type: 'chart', chart: ch.chart, ...(ch.title ? { title: ch.title } : {}), categories: ch.categories, series: ch.series, ...g };
        } else if (tbl) {
          const rows = findAll(tbl, 'table-row').map((r) => kids(r).filter((c) => c.name === 'table:table-cell').map((c) => {
            const runs = cleanRuns(kids(c, 'p').flatMap((p, i) => [...(i ? [{ text: '\n' }] : []), ...readRuns(p, map)]));
            const f = odfColor(prop(map, at(c, 'style-name'), 'fo:background-color', 'cell'));
            return { runs, ...(f && f !== '#ffffff' ? { fill: f } : {}) };
          }));
          const header = at(tbl, 'use-first-row-styles') === 'true';
          if (header && rows[0]) { const hf = rows[0][0]?.fill; for (const cell of rows[0]) { if (cell.fill === hf) delete cell.fill; cell.runs = cell.runs.map((r) => { const x = { ...r }; delete x.color; return x; }); } }
          el = { type: 'table', rows, ...(header ? { header: true } : {}), ...g };
        } else if (box) {
          el = { type: 'text', ...(cls && Object.entries(PRES_CLASS).find(([, v]) => v === cls) ? { role: Object.entries(PRES_CLASS).find(([, v]) => v === cls)[0] } : {}), paras: readParas(box, map), ...g, ...(fill ? { fill } : {}), ...(line ? { line } : {}), ...(valign ? { valign } : {}) };
        }
      } else if (n.name === 'draw:custom-shape') {
        const geo = kid(n, 'enhanced-geometry');
        const ownShape = geo && Object.entries(geo.attrs).find(([k]) => k.endsWith(':shape') && k !== 'draw:shape')?.[1];
        const shape = ownShape || GEO_IN[at(geo, 'type')] || 'rect';
        const paras = readParas(n, map).filter((p) => runsText(p.runs));
        el = { type: 'shape', shape, ...sc(readGeometry(n)), ...(fill ? { fill } : {}), ...(line ? { line } : {}), ...(paras.length ? { paras } : {}), ...(valign && valign !== 'middle' ? { valign } : {}) };
      } else if (/^draw:(rect|ellipse)$/.test(n.name)) {
        el = { type: 'shape', shape: n.name === 'draw:ellipse' ? 'ellipse' : 'rect', ...sc(readGeometry(n)), ...(fill ? { fill } : {}) };
      } else if (n.name === 'draw:line') {
        const x1 = ptPx(lengthPt(at(n, 'x1'))); const y1 = ptPx(lengthPt(at(n, 'y1')));
        const x2 = ptPx(lengthPt(at(n, 'x2'))); const y2 = ptPx(lengthPt(at(n, 'y2')));
        el = { type: 'shape', shape: 'line', ...sc({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 1, h: Math.abs(y2 - y1) || 1 }), ...(line ? { line } : {}) };
      } else if (n.name === 'presentation:notes') {
        const nf = findAll(n, 'frame').find((f) => at(f, 'class') === 'notes');
        if (nf) slide.notes = readParas(kid(nf, 'text-box') || nf, map).map((p) => runsText(p.runs)).join('\n').trim();
      }
      if (el) { el.id = uid(); if (id) ids[id] = el; elements.push(el); }
    }
    let order = 0;
    for (const p of findAll(page, 'par')) {
      const preset = at(p, 'preset-id');
      if (!preset || at(p, 'preset-class') !== 'entrance') continue;
      const target = at(find(p, 'set') || findAll(p, 'transitionFilter')[0] || find(p, 'animate'), 'targetElement');
      if (ids[target]) ids[target].anim = { type: ANIM_IN[preset] || 'appear', order: ++order };
    }
    return slide;
  });
  const meta = readMeta(pkg);
  return normDeck({ title: meta.title, theme: meta.theme, size: { h: Math.round((DECK_W * ph) / pw) }, slides });
}

/** The mime type of an image part, re-exported for callers. */
export { mimeOf, toDataUrl };
