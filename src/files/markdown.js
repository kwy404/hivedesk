// Markdown to the one document model every format renders from (src/files/model.js).
//
// Document: { title?: string, blocks: Block[] }
// Block:
//   { type: 'heading', level: 1..6, text }            text is inline markdown (see parseInline)
//   { type: 'paragraph', text, align?: 'left'|'center'|'right'|'justify' }
//   { type: 'list', ordered: boolean, start?: number, items: [{ text, children?: Block[] }] }
//   { type: 'table', header: string[], rows: string[][], align?: Array<'left'|'center'|'right'|null> }
//   { type: 'quote', blocks: Block[] }
//   { type: 'code', lang?: string, text }
//   { type: 'pagebreak' }
//   { type: 'toc', title?: string }                  a table of contents (markdown: a line with [TOC] or [[toc]])
//   { type: 'hr' }
//   { type: 'image', src?: string /* data: URL */, data?: Uint8Array, alt?: string, width?: number /* cm */ }
// Inline runs: [{ text, b?: true, i?: true, code?: true, link?: string }]; a "\n" in text is a line break.
// The parser is small and forgiving: chat answers are rarely strict CommonMark.

const INLINE = /\\([\\`*_{}[\]()#+\-.!~|>"'])|`([^`]+)`|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*\*|\*\*(?=\S)([\s\S]+?\*?)(?<=\S)\*\*(?!\*)|__(?=\S)([\s\S]+?)(?<=\S)__|\*(?=\S)([\s\S]+?)(?<=\S)\*|(?<![\p{L}\p{N}])_(?=\S)([\s\S]+?)(?<=\S)_(?![\p{L}\p{N}])|~~(?=\S)([\s\S]+?)(?<=\S)~~|<br\s*\/?>|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/gu;

/**
 * Inline markdown to styled runs.
 * @param {string} text
 * @param {{ b?: boolean, i?: boolean, code?: boolean, link?: string }} [style]
 * @returns {Array<{ text: string, b?: boolean, i?: boolean, code?: boolean, link?: string }>}
 */
export function parseInline(text, style = {}) {
  const out = [];
  const push = (t, s) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && !!last.b === !!s.b && !!last.i === !!s.i && !!last.code === !!s.code && last.link === s.link) last.text += t;
    else out.push(clean({ text: t, ...s }));
  };
  const src = String(text ?? '');
  let at = 0;
  const re = new RegExp(INLINE.source, INLINE.flags);
  for (let m; (m = re.exec(src));) {
    push(src.slice(at, m.index), style);
    at = m.index + m[0].length;
    if (m[1] !== undefined) push(m[1], style);
    else if (m[2] !== undefined) push(m[2], { ...style, code: true });
    else if (m[4] !== undefined) push(m[3] ? `[${m[3]}]` : '', style);
    else if (m[5] !== undefined) for (const r of parseInline(m[5], { ...style, link: m[6] })) push(r.text, r);
    else if (m[7] !== undefined) for (const r of parseInline(m[7], { ...style, b: true, i: true })) push(r.text, r);
    else if (m[8] !== undefined || m[9] !== undefined) for (const r of parseInline(m[8] ?? m[9], { ...style, b: true })) push(r.text, r);
    else if (m[10] !== undefined || m[11] !== undefined) for (const r of parseInline(m[10] ?? m[11], { ...style, i: true })) push(r.text, r);
    else if (m[12] !== undefined) for (const r of parseInline(m[12], style)) push(r.text, r);
    else if (m[13] !== undefined) push(m[13], { ...style, link: m[13] });
    else push('\n', style);
  }
  push(src.slice(at), style);
  return out;
}

function clean(r) {
  for (const k of ['b', 'i', 'code']) if (!r[k]) delete r[k];
  if (!r.link) delete r.link;
  return r;
}

/** The plain text of inline markdown (markers removed). */
export const plainText = (text) => parseInline(text).map((r) => r.text).join('');

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)[^\n]*$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST = /^([ \t]*)([-*+•]|\d{1,9}[.)])[ \t]+(.*)$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const BREAK = /^\s*(\\pagebreak|\\newpage|<!--\s*page-?break\s*-->|\[\[page-?break\]\]|<div[^>]*page-break-(after|before)[^>]*>\s*<\/div>)\s*$/i;
const IMAGE = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;
const DELIM = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const COMMENT = /^\s*<!--[\s\S]*?-->\s*$/;

/** Splits a pipe table row into cells (escaped pipes and pipes inside code spans stay in the cell). */
export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '`') code = !code;
    if (c === '|' && !code) { cells.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

const indentOf = (s) => s.replace(/\t/g, '    ').match(/^ */)[0].length;

/**
 * Markdown to a document.
 * @param {string} md
 * @returns {{ title?: string, blocks: object[] }}
 */
export function parseMarkdown(md) {
  const blocks = parseBlocks(String(md ?? '').replace(/\r\n?/g, '\n').split('\n'));
  const h1 = blocks.find((b) => b.type === 'heading' && b.level === 1);
  return { title: h1 ? plainText(h1.text) : undefined, blocks };
}

function parseBlocks(lines) {
  const blocks = [];
  let para = [];
  const flush = () => {
    if (!para.length) return;
    const text = para.map((l, i) => (i < para.length - 1 && (/ {2,}$/.test(l) || /\\$/.test(l)) ? l.replace(/(\s{2,}|\\)$/, '\n') : l.trim() + (i < para.length - 1 ? ' ' : ''))).join('').replace(/ \n/g, '\n').trim();
    if (text) blocks.push({ type: 'paragraph', text });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    let m;
    if ((m = FENCE.exec(line))) {
      flush();
      const fence = m[1];
      const body = [];
      const pad = indentOf(line);
      for (i++; i < lines.length && !(lines[i].trim().startsWith(fence[0].repeat(fence.length)) && /^\s*[`~]+\s*$/.test(lines[i])); i++) body.push(lines[i].slice(Math.min(pad, indentOf(lines[i]))));
      blocks.push({ type: 'code', lang: m[2] || undefined, text: body.join('\n') });
      continue;
    }
    if (BREAK.test(line)) { flush(); blocks.push({ type: 'pagebreak' }); continue; }
    if (/^\s*\[\[?toc\]\]?\s*$/i.test(line)) { flush(); blocks.push({ type: 'toc' }); continue; }
    if (COMMENT.test(line)) continue;
    if ((m = ATX.exec(line))) { flush(); blocks.push({ type: 'heading', level: m[1].length, text: (m[2] || '').trim() }); continue; }
    if (para.length && /^ {0,3}=+\s*$/.test(line)) { const text = para.join(' ').trim(); para = []; blocks.push({ type: 'heading', level: 1, text }); continue; }
    if (para.length && /^ {0,3}-+\s*$/.test(line)) { const text = para.join(' ').trim(); para = []; blocks.push({ type: 'heading', level: 2, text }); continue; }
    if (HR.test(line)) { flush(); blocks.push({ type: 'hr' }); continue; }
    if ((m = IMAGE.exec(line))) { flush(); blocks.push({ type: 'image', alt: m[1], src: m[2] }); continue; }
    if (line.includes('|') && i + 1 < lines.length && DELIM.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      flush();
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
      const rows = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes('|'); i++) {
        const cells = splitRow(lines[i]);
        rows.push(header.map((_, c) => cells[c] ?? ''));
      }
      i--;
      blocks.push({ type: 'table', header, rows, align });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const inner = [];
      for (; i < lines.length && (m = QUOTE.exec(lines[i]) || (lines[i].trim() && inner.length && !LIST.test(lines[i]) && !ATX.test(lines[i]) ? [null, lines[i]] : null)); i++) inner.push(m[1]);
      i--;
      // "> [!TIP] Title" keeps its own line, so the title and the text of an alert stay apart
      if (inner.length > 1 && /^\s*\[!\w+\][^\n]*$/.test(inner[0])) {
        const rest = parseBlocks(inner.slice(1));
        const head = inner[0].trim();
        if (rest[0]?.type === 'paragraph') rest[0] = { ...rest[0], text: `${head}\n${rest[0].text}` };
        else rest.unshift({ type: 'paragraph', text: head });
        blocks.push({ type: 'quote', blocks: rest });
        continue;
      }
      blocks.push({ type: 'quote', blocks: parseBlocks(inner) });
      continue;
    }
    if ((m = LIST.exec(line)) && (para.length === 0 || /^\d/.test(m[2]) === false || m[2].startsWith('1'))) {
      flush();
      const items = [];
      const base = indentOf(m[1]);
      for (; i < lines.length; i++) {
        const l = lines[i];
        const lm = LIST.exec(l);
        if (lm && indentOf(lm[1]) <= base + 1) {
          if (items.length && /^\d/.test(lm[2]) !== items.ordered) break;
          items.push({ lines: [lm[3]], sub: [] });
          items.ordered = /^\d/.test(lm[2]);
          if (items.length === 1) items.start = items.ordered ? parseInt(lm[2], 10) : undefined;
          continue;
        }
        if (!l.trim()) {
          const next = lines.slice(i + 1).find((x) => x.trim());
          if (next !== undefined && (indentOf(next) > base || (LIST.exec(next) && indentOf(LIST.exec(next)[1]) <= base + 1))) { items[items.length - 1].sub.push(''); continue; }
          break;
        }
        if (indentOf(l) > base) { items[items.length - 1].sub.push(l); continue; }
        if (!LIST.test(l) && !ATX.test(l) && !QUOTE.test(l) && !FENCE.test(l) && !HR.test(l) && !items[items.length - 1].sub.some((x) => !x.trim())) { items[items.length - 1].lines.push(l.trim()); continue; }
        break;
      }
      i--;
      blocks.push({
        type: 'list',
        ordered: !!items.ordered,
        ...(items.ordered && items.start !== 1 ? { start: items.start } : {}),
        items: items.map((it) => {
          const sub = it.sub;
          const pad = Math.min(...sub.filter((x) => x.trim()).map(indentOf));
          const children = sub.some((x) => x.trim()) ? parseBlocks(sub.map((x) => x.slice(Math.min(pad, indentOf(x))))) : [];
          // Text right below the item (no blank line) continues its first paragraph.
          let text = it.lines.join(' ').trim();
          if (children[0]?.type === 'paragraph' && sub[0]?.trim()) text += ' ' + children.shift().text;
          return children.length ? { text, children } : { text };
        })
      });
      continue;
    }
    para.push(line);
  }
  flush();
  return blocks;
}

/** A document from markdown text, a document object, or a { markdown } object. */
export function toDocument(content) {
  if (typeof content === 'string') return parseMarkdown(content);
  if (content && Array.isArray(content.blocks)) return { title: content.title, blocks: content.blocks };
  if (content && typeof content.markdown === 'string') { const d = parseMarkdown(content.markdown); return { ...d, title: content.title || d.title }; }
  if (content && typeof content.text === 'string') { const d = parseMarkdown(content.text); return { ...d, title: content.title || d.title }; }
  return { blocks: [] };
}

/** The plain text of a document (for txt output and previews). */
export function documentText(doc) {
  const out = [];
  const walk = (blocks, pad = '') => {
    for (const b of blocks) {
      if (b.type === 'heading') out.push(plainText(b.text), '');
      else if (b.type === 'paragraph') out.push(pad + plainText(b.text), '');
      else if (b.type === 'list') {
        b.items.forEach((it, n) => {
          out.push(`${pad}${b.ordered ? `${(b.start || 1) + n}.` : '-'} ${plainText(it.text)}`);
          if (it.children) walk(it.children, pad + '   ');
        });
        out.push('');
      } else if (b.type === 'table') {
        for (const r of [b.header, ...b.rows]) out.push(pad + r.map(plainText).join('\t'));
        out.push('');
      } else if (b.type === 'quote') walk(b.blocks, pad + '    ');
      else if (b.type === 'code') out.push(b.text, '');
      else if (b.type === 'hr') out.push('----------', '');
      else if (b.type === 'pagebreak') out.push('\f');
      else if (b.type === 'image') out.push(`[${b.alt || 'image'}]`, '');
    }
  };
  walk(doc.blocks);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
