// Markdown and HTML for the three editor models. Documents keep headings, title and subtitle, lists with
// levels, tables, images, quotes, code, rules, page breaks and run formatting; workbooks become tables (one
// per sheet) and decks become one section per slide (Markdown slides split by "---", speaker notes after
// "Note:"). The HTML reader also takes the HTML that Google Docs exports (class rules in its <style>,
// font-weight spans, google.com/url link wrappers). Isomorphic (no node: imports).
import { normDoc, normBook, normDeck, markdownToRuns, runsToMarkdown, runsText, mergeRuns, contentSlide, titleSlide, slideFromLayout, parasText, uid } from './model.js';
import { parseMarkdown } from '../files/markdown.js';
import { esc, unescape } from './xml.js';
import { themeById, cssFont, inkOn } from './themes.js';
import { addr, parseAddr, createCalc, formatNumber } from './formula.js';
import { usedSize, csvNumber } from './csv.js';

/* ---------------- HTML parsing ---------------- */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
// Opening one of these closes an open element of the listed names (HTML's implied end tags, simplified).
const CLOSES = { p: ['p'], li: ['li', 'p'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'], option: ['option'], dt: ['dt', 'dd'], dd: ['dt', 'dd'] };
const SCOPE = new Set(['ul', 'ol', 'table', 'tbody', 'thead', 'tfoot', 'div', 'body', 'blockquote', 'section', 'td', 'th']);
const ENT = { nbsp: '\u00a0', copy: '\u00a9', reg: '\u00ae', hellip: '\u2026', laquo: '\u00ab', raquo: '\u00bb', ldquo: '\u201c', rdquo: '\u201d', lsquo: '\u2018', rsquo: '\u2019', middot: '\u00b7', bull: '\u2022', deg: '\u00b0', euro: '\u20ac', times: '\u00d7' };
const decode = (s) => unescape(String(s).replace(/&(\w+);/g, (m, n) => ENT[n] ?? m));

/**
 * A forgiving HTML tree: { name (lower case), attrs, children: Array<Node|string> } under a '#root' node.
 * @param {string} html
 */
export function parseHtml(html) {
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const src = String(html || '');
  const top = () => stack[stack.length - 1];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    const end = lt < 0 ? src.length : lt;
    if (end > i) top().children.push(decode(src.slice(i, end)));
    if (lt < 0) break;
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt); i = e < 0 ? src.length : e + 3; continue; }
    if (src[lt + 1] === '!' || src[lt + 1] === '?') { const e = src.indexOf('>', lt); i = e < 0 ? src.length : e + 1; continue; }
    const m = /^<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/.exec(src.slice(lt, lt + 20000));
    if (!m) { top().children.push('<'); i = lt + 1; continue; }
    i = lt + m[0].length;
    const name = m[2].toLowerCase();
    if (m[1]) {
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].name === name) { stack.length = k; break; }
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
    const closes = CLOSES[name];
    if (closes) {
      for (let k = stack.length - 1; k > 0; k--) {
        if (closes.includes(stack[k].name)) { stack.length = k; break; }
        if (SCOPE.has(stack[k].name)) break;
      }
    }
    const node = { name, attrs, children: [] };
    top().children.push(node);
    if (RAW.has(name)) {
      const close = src.toLowerCase().indexOf(`</${name}`, i);
      const stop = close < 0 ? src.length : close;
      node.children.push(name === 'title' || name === 'textarea' ? decode(src.slice(i, stop)) : src.slice(i, stop));
      const gt = close < 0 ? src.length : src.indexOf('>', close);
      i = gt < 0 ? src.length : gt + 1;
      continue;
    }
    if (!VOID.has(name) && !m[4]) stack.push(node);
  }
  return root;
}

const kidsOf = (n) => (n?.children || []).filter((c) => typeof c !== 'string');
function findTag(n, name) {
  for (const c of kidsOf(n)) { if (c.name === name) return c; const f = findTag(c, name); if (f) return f; }
  return null;
}
function findTags(n, name, out = []) {
  for (const c of kidsOf(n)) { if (c.name === name) out.push(c); else findTags(c, name, out); }
  return out;
}
const textIn = (n) => (typeof n === 'string' ? n : (n.children || []).map(textIn).join(''));

/** Declarations of a CSS style string as an object (lower case names). */
export function cssDecls(s) {
  const out = {};
  for (const d of String(s || '').split(';')) {
    const k = d.indexOf(':');
    if (k > 0) out[d.slice(0, k).trim().toLowerCase()] = d.slice(k + 1).trim();
  }
  return out;
}

/** Simple ".class { ... }" and "tag.class" rules of <style> elements (what Google Docs exports). */
function classRules(root) {
  const rules = {};
  for (const st of findTags(root, 'style')) {
    for (const m of textIn(st).matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      for (const sel of m[1].split(',')) {
        const c = /^\s*(?:[a-z0-9]*)\.([\w-]+)\s*$/i.exec(sel);
        if (c) rules[c[1]] = { ...(rules[c[1]] || {}), ...cssDecls(m[2]) };
      }
    }
  }
  return rules;
}

const cssColor = (v) => {
  if (!v) return undefined;
  const s = v.trim().toLowerCase();
  let m = /^#([0-9a-f]{6})$/.exec(s);
  if (m) return `#${m[1]}`;
  m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`;
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(s);
  if (m) return '#' + [m[1], m[2], m[3]].map((x) => Math.min(255, Number(x)).toString(16).padStart(2, '0')).join('');
  return undefined;
};
const cssPt = (v) => {
  const m = /^([\d.]+)(pt|px)?$/.exec(String(v || '').trim());
  if (!m) return undefined;
  const n = Number(m[1]) * (m[2] === 'px' ? 0.75 : 1);
  return n > 0 ? Math.round(n * 2) / 2 : undefined;
};
const unwrapLink = (href) => {
  if (!href) return undefined;
  const m = /^https?:\/\/(?:www\.)?google\.[a-z.]+\/url\?(.*)$/.exec(href);
  if (m) { const q = new URLSearchParams(m[1]).get('q'); if (q) return q; }
  return href;
};

/* ---------------- HTML to models ---------------- */

const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'table', 'blockquote', 'pre', 'hr', 'section', 'article', 'header', 'footer', 'main', 'figure', 'aside', 'nav', 'dl', 'dt', 'dd', 'address', 'center', 'figcaption']);

function styleOf(node, rules) {
  let d = {};
  for (const c of String(node.attrs?.class || '').split(/\s+/)) if (rules[c]) d = { ...d, ...rules[c] };
  return { ...d, ...cssDecls(node.attrs?.style) };
}

function inlineRuns(node, ctx, st, out) {
  for (const c of node.children || []) {
    if (typeof c === 'string') {
      const t = ctx.pre ? c : c.replace(/[ \t\r\n]+/g, ' ');
      if (t) out.push({ text: t, ...st });
      continue;
    }
    if (c.name === 'br') { out.push({ text: '\n', ...st }); continue; }
    if (c.name === 'img' || RAW.has(c.name) || BLOCK.has(c.name)) continue;
    const s = { ...st };
    const d = styleOf(c, ctx.rules);
    if (c.name === 'b' || c.name === 'strong' || /^(bold|[6-9]00)$/.test(d['font-weight'] || '')) s.b = true;
    if (d['font-weight'] && /^(normal|[1-4]00)$/.test(d['font-weight'])) delete s.b;
    if (c.name === 'i' || c.name === 'em' || d['font-style'] === 'italic') s.i = true;
    if (c.name === 'u' || c.name === 'ins' || /underline/.test(d['text-decoration'] || '')) s.u = true;
    if (c.name === 's' || c.name === 'strike' || c.name === 'del' || /line-through/.test(d['text-decoration'] || '')) s.s = true;
    if (c.name === 'sup' || d['vertical-align'] === 'super') s.sup = true;
    if (c.name === 'sub' || d['vertical-align'] === 'sub') s.sub = true;
    if (c.name === 'code' || c.name === 'kbd' || c.name === 'tt' || /mono|courier|consol/i.test(d['font-family'] || '')) s.font = 'mono';
    else if (d['font-family']) s.font = d['font-family'].split(',')[0].replace(/["']/g, '').trim();
    if (c.name === 'mark') s.hl = '#ffff00';
    const col = cssColor(d.color);
    if (col && col !== '#000000') s.color = col;
    const bg = cssColor(d['background-color']);
    if (bg && bg !== '#ffffff') s.hl = bg;
    const size = cssPt(d['font-size']);
    if (size && size !== 11 && size !== 12) s.size = size;
    if (c.name === 'a' && c.attrs.href && !c.attrs.href.startsWith('#')) s.link = unwrapLink(c.attrs.href);
    inlineRuns(c, ctx, s, out);
  }
  return out;
}

const cleanRuns = (runs, pre) => {
  const m = mergeRuns(runs);
  if (pre || !m.length) return m;
  m[0].text = m[0].text.replace(/^[ \u00a0]+/, '');
  const last = m[m.length - 1];
  last.text = last.text.replace(/[ \u00a0]+$/, '');
  return m.filter((r) => r.text).map((r) => ({ ...r, text: r.text.replace(/ ?\n ?/g, '\n') }));
};

const ALIGN = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', justify: 'justify' };

function imageBlock(img) {
  const src = img.attrs.src;
  if (!src) return null;
  const w = cssPt(cssDecls(img.attrs.style).width) || (Number(img.attrs.width) ? Number(img.attrs.width) * 0.75 : undefined);
  const h = cssPt(cssDecls(img.attrs.style).height) || (Number(img.attrs.height) ? Number(img.attrs.height) * 0.75 : undefined);
  return { t: 'image', src, ...(img.attrs.alt ? { alt: img.attrs.alt } : {}), ...(w ? { w } : {}), ...(h ? { h } : {}) };
}

function tableBlock(node, ctx) {
  const rows = [];
  let header = false;
  const walkRows = (n) => {
    for (const c of kidsOf(n)) {
      if (c.name === 'tr') {
        const cells = kidsOf(c).filter((x) => x.name === 'td' || x.name === 'th');
        if (!rows.length && cells.length && cells.every((x) => x.name === 'th')) header = true;
        if (!rows.length && n.name === 'thead') header = true;
        rows.push(cells.map((x) => {
          const d = styleOf(x, ctx.rules);
          const cell = { runs: cleanRuns(inlineRuns(x, ctx, {}, [])) };
          // Paragraphs inside a cell become lines of the cell.
          const ps = kidsOf(x).filter((k) => BLOCK.has(k.name));
          if (ps.length > 1) cell.runs = mergeRuns(ps.flatMap((p, i) => [...(i ? [{ text: '\n' }] : []), ...cleanRuns(inlineRuns(p, ctx, {}, []))]));
          else if (ps.length === 1) cell.runs = cleanRuns(inlineRuns(ps[0], ctx, {}, []));
          const fill = cssColor(d['background-color'] || x.attrs.bgcolor);
          if (fill && fill !== '#ffffff') cell.fill = fill;
          const al = ALIGN[d['text-align'] || x.attrs.align];
          if (al && al !== 'left') cell.align = al;
          if (Number(x.attrs.colspan) > 1) cell.colspan = Number(x.attrs.colspan);
          if (Number(x.attrs.rowspan) > 1) cell.rowspan = Number(x.attrs.rowspan);
          return cell;
        }));
      } else if (c.name !== 'table') walkRows(c);
    }
  };
  walkRows(node);
  const cols = Math.max(0, ...rows.map((r) => r.reduce((n, c) => n + (c.colspan || 1), 0)));
  for (const r of rows) while (r.reduce((n, c) => n + (c.colspan || 1), 0) < cols) r.push({ runs: [] });
  return rows.length ? { t: 'table', rows, ...(header ? { header: true } : {}) } : null;
}

function htmlBlocks(node, ctx, out, list = null) {
  let inline = [];
  const flushInline = () => {
    if (!inline.length) return;
    const runs = cleanRuns(inlineRuns({ children: inline }, ctx, {}, []));
    if (runsText(runs).trim()) out.push({ t: 'p', runs, ...(ctx.quote ? { style: 'quote' } : {}) });
    for (const n of inline) if (typeof n !== 'string') for (const img of n.name === 'img' ? [n] : findTags(n, 'img')) { const b = imageBlock(img); if (b) out.push(b); }
    inline = [];
  };
  for (const c of node.children || []) {
    if (typeof c !== 'string' && RAW.has(c.name)) continue;
    if (typeof c === 'string' || !(BLOCK.has(c.name) || c.name === 'img')) { inline.push(c); continue; }
    flushInline();
    const d = styleOf(c, ctx.rules);
    const align = ALIGN[d['text-align'] || c.attrs.align];
    const cls = String(c.attrs.class || '').split(/\s+/);
    if (/page-break-(before|after)\s*:\s*always/.test(c.attrs.style || '') && !textIn(c).trim()) { out.push({ t: 'pagebreak' }); continue; }
    switch (c.name) {
      case 'img': { const b = imageBlock(c); if (b) out.push(b); break; }
      case 'hr': out.push(/page-break/.test(c.attrs.style || '') ? { t: 'pagebreak' } : { t: 'hr' }); break;
      case 'table': { const b = tableBlock(c, ctx); if (b) out.push(b); break; }
      case 'ul': case 'ol': {
        const type = c.name === 'ol' ? 'number' : 'bullet';
        // Google Docs writes nested levels as sibling lists with a class like "lst-kix_x-1".
        const kix = cls.map((x) => /^lst-kix_\w+-(\d+)$/.exec(x)).find(Boolean);
        const level = kix ? Number(kix[1]) : list ? list.level + 1 : 0;
        htmlBlocks(c, { ...ctx }, out, { type, level });
        break;
      }
      case 'li': {
        const l = list || { type: 'bullet', level: 0 };
        const start = out.length;
        const nested = kidsOf(c).filter((k) => k.name === 'ul' || k.name === 'ol');
        const own = { ...c, children: c.children.filter((k) => !nested.includes(k)) };
        const blocksBefore = [];
        htmlBlocks(own, { ...ctx }, blocksBefore, null);
        const firstP = blocksBefore.findIndex((b) => b.t === 'p');
        if (firstP < 0) blocksBefore.unshift({ t: 'p', runs: [] });
        const p = blocksBefore[firstP < 0 ? 0 : firstP];
        p.list = { type: l.type, level: Math.min(8, l.level) };
        delete p.style;
        out.push(...blocksBefore);
        for (const n of nested) htmlBlocks({ children: [n] }, ctx, out, l);
        if (out.length === start) out.push({ t: 'p', runs: [], list: { type: l.type, level: l.level } });
        break;
      }
      case 'pre': {
        const runs = mergeRuns(inlineRuns(c, { ...ctx, pre: true }, {}, [])).map((r) => { const x = { ...r }; delete x.font; return x; });
        out.push({ t: 'p', style: 'code', runs: mergeRuns(runs.map((r) => ({ ...r, text: r.text.replace(/\n$/, '') }))) });
        break;
      }
      case 'blockquote': htmlBlocks(c, { ...ctx, quote: true }, out); break;
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': case 'p': case 'dt': case 'dd': case 'address': case 'figcaption': {
        const hasBlocks = kidsOf(c).some((k) => BLOCK.has(k.name) && k.name !== 'p');
        if (hasBlocks) { htmlBlocks(c, ctx, out, list); break; }
        const runs = cleanRuns(inlineRuns(c, ctx, {}, []));
        let style = /^h\d$/.test(c.name) ? c.name : ctx.quote ? 'quote' : undefined;
        if (cls.includes('title')) style = 'title';
        else if (cls.includes('subtitle')) style = 'subtitle';
        if (style && /^h\d$/.test(style)) for (const r of runs) delete r.b;
        if (runsText(runs).trim() || (!findTags(c, 'img').length && c.name === 'p' && ctx.keepEmpty)) {
          out.push({ t: 'p', ...(style ? { style } : {}), ...(align && align !== 'left' ? { align } : {}), runs });
        }
        for (const img of findTags(c, 'img')) { const b = imageBlock(img); if (b) out.push(b); }
        break;
      }
      default: htmlBlocks(c, ctx, out, list);
    }
  }
  flushInline();
  return out;
}

/**
 * A document from HTML (a full page or a fragment; Google Docs "Web page" export works).
 * @param {string|Uint8Array} input
 */
export function readHtml(input) {
  const html = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  const root = parseHtml(html);
  const rules = classRules(root);
  const body = findTag(root, 'body') || root;
  const blocks = htmlBlocks(body, { rules }, []);
  const title = textIn(findTag(root, 'title') || { children: [] }).trim();
  const t = blocks.find((b) => b.t === 'p' && (b.style === 'title' || b.style === 'h1'));
  return normDoc({ title: title || (t ? runsText(t.runs).trim() : ''), blocks });
}

/**
 * A workbook from the tables of an HTML page (one sheet per table; numbers read as numbers).
 * @param {string|Uint8Array} input
 */
export function readHtmlTables(input) {
  const html = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  const root = parseHtml(html);
  const rules = classRules(root);
  const tables = findTags(root, 'table').map((t) => tableBlock(t, { rules })).filter(Boolean);
  const title = textIn(findTag(root, 'title') || { children: [] }).trim();
  return tablesToBook(tables.map((t) => t.rows.map((r) => r.map((c) => ({ text: runsText(c.runs), b: c.runs.length > 0 && c.runs.every((x) => x.b), fill: c.fill })))), title, findTags(root, 'caption').map(textIn));
}

function tablesToBook(tables, title, names = []) {
  const sheets = tables.map((rows, ti) => {
    const cells = {};
    rows.forEach((r, ri) => r.forEach((c, ci) => {
      const raw = typeof c === 'string' ? c : c.text;
      if (raw == null || raw === '') return;
      const s = {};
      if (c.b) s.b = true;
      if (c.fill) s.fill = c.fill;
      const k = addr(ci, ri);
      if (/^=[A-Za-z(]/.test(raw)) cells[k] = { f: raw.slice(1) };
      else { const n = csvNumber(raw); cells[k] = { v: n != null ? n : raw }; }
      if (Object.keys(s).length) cells[k].s = s;
    }));
    return { name: (names[ti] || `Sheet${ti + 1}`).trim().slice(0, 31) || `Sheet${ti + 1}`, cells };
  });
  return normBook({ title, sheets: sheets.length ? sheets : [{ name: 'Sheet1', cells: {} }] });
}

/* ---------------- models to HTML ---------------- */

/** HTML of runs. */
export function runsHtml(runs) {
  return mergeRuns(runs).map((r) => {
    let h = esc(r.text).replace(/\n/g, '<br>');
    const css = [];
    if (r.color) css.push(`color:${r.color}`);
    if (r.hl) css.push(`background-color:${r.hl}`);
    if (r.size) css.push(`font-size:${r.size}pt`);
    if (r.font && r.font !== 'mono') css.push(`font-family:${esc(cssFont(r.font)).replace(/&quot;/g, "'")}`);
    if (r.font === 'mono') h = `<code>${h}</code>`;
    if (r.b) h = `<strong>${h}</strong>`;
    if (r.i) h = `<em>${h}</em>`;
    if (r.u) h = `<u>${h}</u>`;
    if (r.s) h = `<s>${h}</s>`;
    if (r.sup) h = `<sup>${h}</sup>`;
    if (r.sub) h = `<sub>${h}</sub>`;
    if (css.length) h = `<span style="${css.join(';')}">${h}</span>`;
    if (r.link) h = `<a href="${esc(r.link)}">${h}</a>`;
    return h;
  }).join('');
}

function docCss(theme) {
  const t = themeById(theme);
  const c = t.colors;
  return `body{margin:0;background:${c.background};color:${c.text};font:11pt/1.55 ${cssFont(t.fonts.body)}}`
    + 'main{max-width:46rem;margin:0 auto;padding:2.5rem 1.25rem}'
    + `h1,h2,h3,h4,h5,h6,.title{font-family:${cssFont(t.fonts.heading)};color:${c.primary};line-height:1.25;margin:1.4em 0 .5em}`
    + '.title{font-size:2.2em;margin-top:0}.subtitle{font-size:1.2em;color:' + c.muted + ';margin-top:-.3em}'
    + `blockquote{margin:1em 0;padding:.2em 1em;border-left:3px solid ${c.accent};color:${c.muted}}`
    + `pre{background:${c.surface};padding:.8em 1em;border-radius:4px;overflow:auto;font:10pt/1.45 ui-monospace,Consolas,monospace}`
    + `code{font-family:ui-monospace,Consolas,monospace;background:${c.surface};padding:0 .2em;border-radius:3px}`
    + `table{border-collapse:collapse;margin:1em 0;width:100%}td,th{border:1px solid ${c.line};padding:.35em .6em;vertical-align:top;text-align:left}`
    + `th{background:${c.primary};color:${inkOn(c.primary)}}img{max-width:100%;height:auto}hr{border:0;border-top:1px solid ${c.line};margin:1.5em 0}`
    + `a{color:${c.secondary}}header,footer{color:${c.muted};font-size:9pt}.pb{page-break-after:always}`
    + '@media print{main{max-width:none;padding:0}}';
}

const TAG = { title: 'h1 class="title"', subtitle: 'p class="subtitle"', h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6', quote: 'blockquote', normal: 'p' };

function docBodyHtml(d) {
  const out = [];
  const stack = [];
  const closeLists = (level) => { while (stack.length > level) out.push(`</li></${stack.pop()}>`); };
  for (const b of d.blocks) {
    if (b.t === 'p' && b.list) {
      const tag = b.list.type === 'number' ? 'ol' : 'ul';
      const lvl = (b.list.level || 0) + 1;
      if (stack.length > lvl) closeLists(lvl);
      if (stack.length === lvl && stack[lvl - 1] !== tag) { closeLists(lvl - 1); }
      if (stack.length === lvl) out.push('</li>');
      while (stack.length < lvl) { stack.push(tag); out.push(`<${tag}>`); }
      out.push(`<li>${runsHtml(b.runs)}`);
      continue;
    }
    closeLists(0);
    const al = b.align && b.align !== 'left' ? ` style="text-align:${b.align}"` : '';
    if (b.t === 'p') {
      if (b.style === 'code') { out.push(`<pre><code>${esc(runsText(b.runs))}</code></pre>`); continue; }
      const open = TAG[b.style || 'normal'] || 'p';
      const name = open.split(' ')[0];
      out.push(b.style === 'quote' ? `<blockquote><p${al}>${runsHtml(b.runs)}</p></blockquote>` : `<${open}${al}>${runsHtml(b.runs)}</${name}>`);
    } else if (b.t === 'table') {
      const rows = b.rows.map((r, ri) => `<tr>${r.map((c) => {
        const tag = b.header && ri === 0 ? 'th' : 'td';
        const css = [c.fill ? `background-color:${c.fill}` : '', c.align ? `text-align:${c.align}` : ''].filter(Boolean).join(';');
        return `<${tag}${c.colspan > 1 ? ` colspan="${c.colspan}"` : ''}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ''}${css ? ` style="${css}"` : ''}>${runsHtml(c.runs)}</${tag}>`;
      }).join('')}</tr>`);
      out.push(`<table>${b.header ? `<thead>${rows[0]}</thead><tbody>${rows.slice(1).join('')}</tbody>` : `<tbody>${rows.join('')}</tbody>`}</table>`);
    } else if (b.t === 'image') {
      out.push(`<p${b.align ? ` style="text-align:${b.align}"` : ''}><img src="${esc(b.src)}" alt="${esc(b.alt || '')}"${b.w ? ` style="width:${Math.round(b.w / 0.75)}px"` : ''}></p>`);
    } else if (b.t === 'hr') out.push('<hr>');
    else if (b.t === 'pagebreak') out.push('<div class="pb" style="page-break-after:always"></div>');
    else if (b.t === 'toc') out.push('<nav class="toc"></nav>');
  }
  closeLists(0);
  return out.join('\n');
}

function sheetHtml(book, sh, calc) {
  const { rows, cols } = usedSize(sh);
  const covered = new Set();
  const spans = {};
  for (const m of sh.merges || []) {
    const [a, b] = m.split(':').map(parseAddr);
    spans[addr(a.c, a.r)] = { cs: b.c - a.c + 1, rs: b.r - a.r + 1 };
    for (let r = a.r; r <= b.r; r++) for (let c = a.c; c <= b.c; c++) if (r !== a.r || c !== a.c) covered.add(addr(c, r));
  }
  const out = [`<table data-sheet="${esc(sh.name)}"><caption>${esc(sh.name)}</caption><tbody>`];
  for (let r = 0; r < rows; r++) {
    out.push('<tr>');
    for (let c = 0; c < cols; c++) {
      const k = addr(c, r);
      if (covered.has(k)) continue;
      const cell = sh.cells[k];
      const s = cell?.s || {};
      let v = cell ? (cell.f ? calc.value(sh.name, k) : cell.v) : '';
      if (v && typeof v === 'object') v = v.err || '';
      const shown = typeof v === 'number' ? formatNumber(v, s.fmt || 'General') : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v ?? '');
      const css = [s.b ? 'font-weight:700' : '', s.i ? 'font-style:italic' : '', s.u ? 'text-decoration:underline' : '', s.color ? `color:${s.color}` : '', s.fill ? `background-color:${s.fill}` : '', s.align ? `text-align:${s.align}` : typeof v === 'number' ? 'text-align:right' : ''].filter(Boolean).join(';');
      const sp = spans[k];
      out.push(`<td${sp && sp.cs > 1 ? ` colspan="${sp.cs}"` : ''}${sp && sp.rs > 1 ? ` rowspan="${sp.rs}"` : ''}${css ? ` style="${css}"` : ''}${cell?.f ? ` data-f="${esc(`=${cell.f}`)}"` : ''}>${esc(shown)}</td>`);
    }
    out.push('</tr>');
  }
  out.push('</tbody></table>');
  return out.join('');
}

function elHtml(e, theme) {
  const box = `left:${(e.x / 9.6).toFixed(3)}%;top:${e.y}px;width:${(e.w / 9.6).toFixed(3)}%;height:${e.h}px`;
  const c = themeById(theme).colors;
  if (e.type === 'image') return `<img class="el" style="position:absolute;${box};object-fit:contain" src="${esc(e.src)}" alt="${esc(e.alt || '')}">`;
  if (e.type === 'table') return `<div class="el" style="position:absolute;${box}"><table>${e.rows.map((r, ri) => `<tr>${r.map((x) => `<${e.header && !ri ? 'th' : 'td'}>${runsHtml(x.runs)}</${e.header && !ri ? 'th' : 'td'}>`).join('')}</tr>`).join('')}</table></div>`;
  if (e.type === 'chart') {
    const rows = [['', ...e.series.map((s) => s.name)], ...e.categories.map((cat, i) => [cat, ...e.series.map((s) => s.values[i] ?? '')])];
    return `<figure class="el chart" data-chart="${esc(e.chart)}" style="position:absolute;${box}">${e.title ? `<figcaption>${esc(e.title)}</figcaption>` : ''}<table>${rows.map((r, ri) => `<tr>${r.map((x) => (ri ? `<td>${esc(x)}</td>` : `<th>${esc(x)}</th>`)).join('')}</tr>`).join('')}</table></figure>`;
  }
  const fill = e.fill ? `background:${e.fill};` : e.type === 'shape' ? `background:${c.primary};color:${inkOn(c.primary)};` : '';
  const radius = e.shape === 'ellipse' ? 'border-radius:50%;' : e.shape === 'roundRect' ? 'border-radius:12px;' : '';
  const paras = (e.paras || []).map((p) => {
    const tag = e.role === 'title' ? 'h2' : 'p';
    return `<${tag} style="margin:0 0 .3em;${p.align ? `text-align:${p.align};` : ''}${p.size ? `font-size:${p.size}pt` : ''}">${p.bullet ? '\u2022 ' : ''}${runsHtml(p.runs)}</${tag}>`;
  }).join('');
  return `<div class="el ${e.type}"${e.role ? ` data-role="${e.role}"` : ''}${e.shape ? ` data-shape="${e.shape}"` : ''} style="position:absolute;${box};${fill}${radius}overflow:hidden">${paras}</div>`;
}

/**
 * HTML of any model: a document page, a workbook (one table per sheet) or a deck (one section per slide).
 * @param {object} model
 * @param {{ fragment?: boolean }} [o] fragment gives the body only
 */
export function writeHtml(model, o = {}) {
  let body;
  let css;
  const theme = model.theme;
  if (model.kind === 'sheet') {
    const b = normBook(model);
    const calc = createCalc(b);
    body = b.sheets.map((s) => sheetHtml(b, s, calc)).join('\n');
    css = docCss(theme) + 'main{max-width:none}caption{text-align:left;font-weight:700;padding:.4em 0}td{white-space:nowrap}';
  } else if (model.kind === 'deck') {
    const d = normDeck(model);
    const c = themeById(theme).colors;
    body = d.slides.map((s, i) => `<section class="slide" id="slide-${i + 1}" data-layout="${esc(s.layout)}"${s.transition ? ` data-transition="${esc(s.transition.type)}"` : ''} style="position:relative;aspect-ratio:${d.size.w}/${d.size.h};height:${d.size.h}px;background:${s.bg && s.bg.startsWith('#') ? s.bg : c.background}">`
      + s.elements.map((e) => elHtml(e, theme)).join('')
      + `${s.notes ? `<aside class="notes">${esc(s.notes).replace(/\n/g, '<br>')}</aside>` : ''}</section>`).join('\n');
    css = docCss(theme) + `main{max-width:${d.size.w}px}.slide{margin:0 0 2rem;border:1px solid ${c.line};overflow:hidden}.slide .el{box-sizing:border-box;padding:6px}.notes{display:none}`
      + '.slide h2{margin:0;font-size:28pt}.slide table{font-size:11pt}';
  } else {
    const d = normDoc(model);
    body = (d.header ? `<header>${runsHtml(d.header)}</header>\n` : '') + docBodyHtml(d) + (d.footer ? `\n<footer>${runsHtml(d.footer)}</footer>` : '');
    css = docCss(theme);
  }
  if (o.fragment) return body;
  return `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="generator" content="hivedesk"><title>${esc(model.title || '')}</title><style>${css}</style></head>\n<body><main>\n${body}\n</main></body></html>\n`;
}

/**
 * A deck from HTML written by writeHtml (sections with class "slide"), or from any page: each h1/h2 starts a slide.
 * @param {string|Uint8Array} input
 */
export function readHtmlDeck(input) {
  const html = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  const root = parseHtml(html);
  const sections = findTags(root, 'section').filter((s) => /\bslide\b/.test(s.attrs.class || ''));
  const title = textIn(findTag(root, 'title') || { children: [] }).trim();
  if (!sections.length) return deckFromDoc(readHtml(html));
  const rules = classRules(root);
  const slides = sections.map((sec) => {
    const notesNode = kidsOf(sec).find((k) => k.name === 'aside');
    const elements = [];
    for (const el of kidsOf(sec)) {
      if (el === notesNode) continue;
      const d = cssDecls(el.attrs.style);
      const pct = (v) => (Number.parseFloat(v) || 0) * 9.6;
      const geo = { x: pct(d.left), y: Number.parseFloat(d.top) || 0, w: pct(d.width) || 200, h: Number.parseFloat(d.height) || 60 };
      if (el.name === 'img') { elements.push({ type: 'image', src: el.attrs.src, alt: el.attrs.alt, ...geo }); continue; }
      if (/\bchart\b/.test(el.attrs.class || '')) {
        const trs = findTags(el, 'tr').map((tr) => kidsOf(tr).map(textIn));
        elements.push({ type: 'chart', chart: el.attrs['data-chart'] || 'col', title: textIn(findTag(el, 'figcaption') || { children: [] }), categories: trs.slice(1).map((r) => r[0]), series: (trs[0] || []).slice(1).map((n, i) => ({ name: n, values: trs.slice(1).map((r) => Number(r[i + 1]) || 0) })), ...geo });
        continue;
      }
      const tbl = findTag(el, 'table');
      if (tbl) { const t = tableBlock(tbl, { rules }); elements.push({ type: 'table', rows: t?.rows || [], header: !!t?.header, ...geo }); continue; }
      const paras = kidsOf(el).map((p) => {
        const runs = cleanRuns(inlineRuns(p, { rules }, {}, []));
        let bullet = false;
        if (runs[0]?.text.startsWith('\u2022 ')) { bullet = true; runs[0].text = runs[0].text.slice(2); }
        const pd = cssDecls(p.attrs.style);
        return { runs: mergeRuns(runs), ...(bullet ? { bullet } : {}), ...(pd['text-align'] ? { align: pd['text-align'] } : {}), ...(cssPt(pd['font-size']) ? { size: cssPt(pd['font-size']) } : {}) };
      });
      const fill = cssColor(d.background);
      elements.push({ type: el.attrs['data-shape'] ? 'shape' : 'text', ...(el.attrs['data-shape'] ? { shape: el.attrs['data-shape'] } : {}), ...(el.attrs['data-role'] ? { role: el.attrs['data-role'] } : {}), ...(fill && el.attrs['data-shape'] ? { fill } : {}), paras, ...geo });
    }
    const bg = cssColor(cssDecls(sec.attrs.style).background);
    return { layout: sec.attrs['data-layout'] || 'blank', elements, notes: notesNode ? textIn({ children: notesNode.children.map((x) => (typeof x !== 'string' && x.name === 'br' ? '\n' : x)) }) : '', ...(sec.attrs['data-transition'] ? { transition: { type: sec.attrs['data-transition'] } } : {}), ...(bg && bg !== '#ffffff' ? { bg } : {}) };
  });
  return normDeck({ title, slides });
}

/* ---------------- Markdown ---------------- */

const mdCell = (runs) => runsToMarkdown(runs).replace(/\|/g, '\\|').replace(/ {2}\n|\n/g, '<br>');

function docMarkdown(d) {
  const out = [];
  const first = d.blocks[0];
  let blocks = d.blocks;
  // Title and subtitle go to front matter, so "#" stays the first heading level both ways.
  if (first?.t === 'p' && first.style === 'title') {
    const fm = [`title: ${JSON.stringify(runsText(first.runs))}`];
    blocks = blocks.slice(1);
    if (blocks[0]?.t === 'p' && blocks[0].style === 'subtitle') { fm.push(`subtitle: ${JSON.stringify(runsText(blocks[0].runs))}`); blocks = blocks.slice(1); }
    out.push(['---', ...fm, '---'].join('\n'));
  }
  const counters = [];
  let prev = null;
  for (const b of blocks) {
    let s;
    if (b.t === 'p' && b.list) {
      const lvl = b.list.level || 0;
      counters.length = lvl + 1;
      counters[lvl] = b.list.type === 'number' ? (counters[lvl] || 0) + 1 : 0;
      s = `${'  '.repeat(lvl * (b.list.type === 'number' ? 1.5 : 1))}${b.list.type === 'number' ? `${counters[lvl]}.` : '-'} ${runsToMarkdown(b.runs)}`;
      if (prev?.list) { out[out.length - 1] += `\n${s}`; prev = b; continue; }
    } else if (b.t === 'p') {
      counters.length = 0;
      const md = runsToMarkdown(b.runs);
      if (b.style === 'code') s = '```\n' + runsText(b.runs) + '\n```';
      else if (/^h[1-6]$/.test(b.style || '')) s = `${'#'.repeat(Number(b.style[1]))} ${md.replace(/ {2}\n/g, ' ')}`;
      else if (b.style === 'quote') s = md.split('\n').map((l) => `> ${l}`).join('\n');
      else if (b.style === 'title' || b.style === 'subtitle') s = `**${runsText(b.runs)}**`;
      else s = md || '\u00a0';
      if (b.align && b.align !== 'left' && b.style !== 'code') s = `<p align="${b.align}">${runsHtml(b.runs)}</p>`;
    } else if (b.t === 'table') {
      const cols = Math.max(...b.rows.map((r) => r.length));
      const rows = b.rows.map((r) => `| ${Array.from({ length: cols }, (_, i) => (r[i] ? mdCell(r[i].runs) : '')).join(' | ')} |`);
      const rule = `|${' --- |'.repeat(cols)}`;
      s = [b.header ? rows[0] : `|${' |'.repeat(cols)}`, rule, ...(b.header ? rows.slice(1) : rows)].join('\n');
    } else if (b.t === 'image') s = `![${(b.alt || '').replace(/[[\]]/g, '')}](${b.src})`;
    else if (b.t === 'hr') s = '***';
    else if (b.t === 'pagebreak') s = '<div style="page-break-after: always"></div>';
    else if (b.t === 'toc') s = '[TOC]';
    if (s == null) continue;
    out.push(s);
    prev = b.t === 'p' && b.list ? b : null;
  }
  return out.join('\n\n') + '\n';
}

function frontMatter(md) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(md);
  if (!m) return { meta: {}, body: md };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const k = /^(\w+):\s*(.*)$/.exec(line);
    if (!k) continue;
    let v = k[2].trim();
    if (/^".*"$/.test(v)) { try { v = JSON.parse(v); } catch { v = v.slice(1, -1); } } else if (/^'.*'$/.test(v)) v = v.slice(1, -1);
    meta[k[1].toLowerCase()] = v;
  }
  return { meta, body: md.slice(m[0].length) };
}

function mdBlocks(blocks, out, level = -1, quote = false) {
  for (const b of blocks) {
    switch (b.type) {
      case 'heading': out.push({ t: 'p', style: `h${b.level}`, runs: markdownToRuns(b.text) }); break;
      case 'paragraph': {
        const raw = /^<p align="(\w+)">([\s\S]*)<\/p>$/.exec(b.text);
        if (raw) { const h = readHtml(raw[2]).blocks[0]; out.push({ t: 'p', align: raw[1], runs: h?.runs || [] }); break; }
        if (b.text === '\u00a0' || b.text === '&nbsp;') { out.push({ t: 'p', runs: [] }); break; }
        out.push({ t: 'p', runs: markdownToRuns(b.text), ...(quote ? { style: 'quote' } : {}), ...(b.align ? { align: b.align } : {}) });
        break;
      }
      case 'list':
        for (const it of b.items) {
          out.push({ t: 'p', list: { type: b.ordered ? 'number' : 'bullet', level: level + 1 }, runs: markdownToRuns(it.text) });
          if (it.children) mdBlocks(it.children, out, level + 1, quote);
        }
        break;
      case 'table': {
        const cell = (t) => ({ runs: markdownToRuns(String(t).replace(/<br\s*\/?>/g, '  \n')) });
        const empty = b.header.every((h) => !h.trim());
        out.push({ t: 'table', ...(empty ? {} : { header: true }), rows: [...(empty ? [] : [b.header.map(cell)]), ...b.rows.map((r) => r.map(cell))] });
        break;
      }
      case 'quote': mdBlocks(b.blocks, out, level, true); break;
      case 'code': out.push({ t: 'p', style: 'code', runs: b.text ? [{ text: b.text }] : [] }); break;
      case 'image': out.push({ t: 'image', src: b.src, ...(b.alt ? { alt: b.alt } : {}) }); break;
      case 'hr': case 'pagebreak': case 'toc': out.push({ t: b.type }); break;
      default:
    }
  }
  return out;
}

/**
 * A document from Markdown (front matter title and subtitle become the title and subtitle paragraphs).
 * @param {string|Uint8Array} input
 */
export function readMarkdown(input) {
  const md = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  const { meta, body } = frontMatter(md.replace(/^\uFEFF/, ''));
  const blocks = [];
  if (meta.title) blocks.push({ t: 'p', style: 'title', runs: markdownToRuns(meta.title) });
  if (meta.subtitle) blocks.push({ t: 'p', style: 'subtitle', runs: markdownToRuns(meta.subtitle) });
  const parsed = parseMarkdown(body);
  mdBlocks(parsed.blocks, blocks);
  return normDoc({ title: meta.title || parsed.title || '', blocks });
}

function sheetMarkdown(book) {
  return book.sheets.map((sh) => {
    const { rows, cols } = usedSize(sh);
    if (!rows) return `## ${sh.name}\n`;
    const line = (r) => `| ${Array.from({ length: cols }, (_, c) => {
      const cell = sh.cells[addr(c, r)];
      if (!cell) return '';
      if (cell.f) return `=${cell.f}`.replace(/\|/g, '\\|');
      return String(cell.v ?? '').replace(/\|/g, '\\|').replace(/\n/g, '<br>');
    }).join(' | ')} |`;
    return [`## ${sh.name}`, '', line(0), `|${' --- |'.repeat(cols)}`, ...Array.from({ length: rows - 1 }, (_, r) => line(r + 1))].join('\n') + '\n';
  }).join('\n');
}

/**
 * A workbook from Markdown tables (a "## name" heading above a table names its sheet). Formulas stay formulas.
 * @param {string|Uint8Array} input
 */
export function readMarkdownTables(input) {
  const md = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  const blocks = parseMarkdown(md).blocks;
  const tables = [];
  const names = [];
  let heading = '';
  for (const b of blocks) {
    if (b.type === 'heading') heading = b.text;
    if (b.type === 'table') {
      tables.push([b.header, ...b.rows].map((r) => r.map((x) => ({ text: String(x).replace(/<br\s*\/?>/g, '\n') }))));
      names.push(heading || `Sheet${tables.length}`);
      heading = '';
    }
  }
  return tablesToBook(tables, '', names);
}

function deckMarkdown(d) {
  const parts = [];
  if (d.title) parts.push(`---\ntitle: ${JSON.stringify(d.title)}\n---`);
  const slides = d.slides.map((s) => {
    const lines = [];
    const title = s.elements.find((e) => e.role === 'title');
    if (title) lines.push(`${s.layout === 'title' || s.layout === 'section' ? '#' : '##'} ${parasText(title.paras).replace(/\n/g, ' ')}`);
    for (const e of s.elements) {
      if (e === title) continue;
      if (e.type === 'text' || e.type === 'shape') {
        for (const p of e.paras || []) {
          const md = runsToMarkdown(p.runs);
          if (!md.trim()) continue;
          lines.push(e.role === 'subtitle' ? `*${runsText(p.runs)}*` : p.bullet ? `${'  '.repeat(p.level || 0)}${p.bullet === 'number' ? '1.' : '-'} ${md}` : md);
        }
      } else if (e.type === 'image') lines.push(`![${e.alt || ''}](${e.src})`);
      else if (e.type === 'table') {
        const cols = Math.max(...e.rows.map((r) => r.length), 1);
        lines.push(e.rows.map((r, i) => `| ${r.map((c) => mdCell(c.runs)).join(' | ')} |${i === 0 ? `\n|${' --- |'.repeat(cols)}` : ''}`).join('\n'));
      } else if (e.type === 'chart') {
        lines.push(`| ${[e.title || ' ', ...e.series.map((x) => x.name)].join(' | ')} |\n|${' --- |'.repeat(e.series.length + 1)}\n` + e.categories.map((c, i) => `| ${[c, ...e.series.map((x) => x.values[i] ?? '')].join(' | ')} |`).join('\n'));
      }
    }
    if (s.notes.trim()) lines.push(`Note:\n${s.notes.trim()}`);
    return lines.join('\n\n');
  });
  parts.push(slides.join('\n\n---\n\n'));
  return parts.join('\n\n') + '\n';
}

/** A deck from a document: each title, h1 or h2 starts a slide; lists become bullets. */
export function deckFromDoc(doc, notesOf = () => '') {
  const slides = [];
  let cur = null;
  const flush = () => { if (cur) slides.push(cur); cur = null; };
  for (const b of doc.blocks) {
    if (b.t === 'p' && ['title', 'h1', 'h2'].includes(b.style || '')) {
      flush();
      cur = { title: runsText(b.runs), style: b.style, body: [], extra: [] };
      continue;
    }
    if (!cur) cur = { title: '', style: 'h2', body: [], extra: [] };
    if (b.t === 'p' && b.style === 'subtitle') cur.subtitle = runsText(b.runs);
    else if (b.t === 'p' && runsText(b.runs).trim()) cur.body.push(b.list ? { runs: b.runs, bullet: b.list.type === 'number' ? 'number' : true, level: b.list.level || 0 } : { runs: b.runs });
    else if (b.t === 'image' || b.t === 'table') cur.extra.push(b);
  }
  flush();
  return normDeck({
    title: doc.title,
    theme: doc.theme,
    slides: slides.map((s, i) => {
      if ((s.style === 'title' || s.style === 'h1') && !s.body.length && !s.extra.length) return titleSlide(s.title, s.subtitle || '');
      const sl = s.extra.length && !s.body.length ? slideFromLayout('title-only', [s.title]) : contentSlide(s.title, []);
      if (s.body.length) sl.elements[1].paras = s.body.map((p) => ({ ...p, size: 22 }));
      let y = 130;
      const room = s.body.length ? 0 : 1;
      for (const x of s.extra) {
        const w = room ? 840 : 400;
        const left = room ? 60 : 500;
        if (s.body.length) sl.elements[1].w = 420;
        if (x.t === 'image') sl.elements.push({ id: uid(), type: 'image', src: x.src, alt: x.alt, x: left, y, w, h: 370 / s.extra.length - 10 });
        else sl.elements.push({ id: uid(), type: 'table', rows: x.rows, header: x.header, x: left, y, w, h: Math.min(370, 32 * x.rows.length) });
        y += 370 / s.extra.length;
      }
      sl.notes = notesOf(i) || '';
      return sl;
    })
  });
}

/**
 * A deck from Markdown: slides split by lines with only "---", "#"/"##" give the slide title, "Note:" starts
 * the speaker notes.
 * @param {string|Uint8Array} input
 */
export function readMarkdownDeck(input) {
  const md = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  const { meta, body } = frontMatter(md.replace(/^\uFEFF/, ''));
  const chunks = body.split(/\r?\n[ \t]*---[ \t]*\r?\n/);
  const slides = [];
  for (const chunk of chunks) {
    if (!chunk.trim()) continue;
    const nm = /\n?^Notes?:[ \t]*\n?([\s\S]*)$/m.exec(chunk);
    const notes = nm ? nm[1].trim() : '';
    const doc = readMarkdown(nm ? chunk.slice(0, nm.index) : chunk);
    const first = doc.blocks[0];
    const isTitle = first?.t === 'p' && first.style === 'h1';
    const rest = doc.blocks.slice(first?.t === 'p' && /^h[12]$/.test(first.style || '') ? 1 : 0);
    const title = first?.t === 'p' && /^h[12]$/.test(first.style || '') ? runsText(first.runs) : '';
    if (isTitle && rest.every((b) => b.t === 'p' && !b.list && (b.runs.every((r) => r.i) || !runsText(b.runs).trim()))) {
      const s = titleSlide(title, rest.map((b) => runsText(b.runs)).join(' ').trim());
      s.notes = notes;
      slides.push(s);
      continue;
    }
    const d = deckFromDoc({ ...doc, blocks: [{ t: 'p', style: 'h2', runs: [{ text: title }] }, ...rest] });
    const s = d.slides[0];
    if (!title) s.elements = s.elements.filter((e) => e.role !== 'title' || parasText(e.paras).trim());
    s.notes = notes;
    slides.push(s);
  }
  return normDeck({ title: meta.title || '', slides });
}

/**
 * Markdown of any model (documents in full; workbooks as one table per sheet; decks as slides split by "---").
 * @param {object} model
 */
export function writeMarkdown(model) {
  if (model.kind === 'sheet') return sheetMarkdown(normBook(model));
  if (model.kind === 'deck') return deckMarkdown(normDeck(model));
  return docMarkdown(normDoc(model));
}
