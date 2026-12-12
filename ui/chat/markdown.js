// Markdown for the chat answers: headings, paragraphs, nested lists, task lists, tables, quotes, rules,
// fenced code (highlighted by the function the caller passes), inline code, bold, italics, strike, links
// (http and https only) and math ($...$, $$...$$, \(...\), \[...\]) as MathML. Everything is escaped first;
// no raw HTML and no remote images (an image shows as a link). No DOM: tested in node.
import { texToMathml } from './math.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function safeUrl(u) {
  const s = String(u || '').trim();
  if (!/^https?:\/\/[^\s<>"']+$/i.test(s)) return null;
  try { const url = new URL(s); return url.protocol === 'http:' || url.protocol === 'https:' ? s : null; } catch { return null; }
}

/** Inline marks. Math and code are cut out first so their content stays literal. */
export function inline(text) {
  const keep = [];
  const put = (html) => { keep.push(html); return `\u0000${keep.length - 1}\u0000`; };
  let s = String(text).replace(/\u0000/g, '');
  s = s.replace(/`([^`\n]+)`/g, (m, c) => put(`<code class="ic">${esc(c)}</code>`));
  s = s.replace(/\\\((.+?)\\\)/g, (m, tex) => put(texToMathml(tex)));
  // $$...$$ inside a sentence: display math where it stands (the line start case is a block, below).
  s = s.replace(/\$\$([^$\n]+?)\$\$|\\\[(.+?)\\\]/g, (m, a, b) => put(texToMathml((a ?? b).trim(), { display: true })));
  s = s.replace(/(^|[^\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\w$])/g, (m, pre, tex) => (/^\d+([.,]\d+)?$/.test(tex.trim()) ? m : `${pre}${put(texToMathml(tex))}`));
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => {
    const u = safeUrl(url.replace(/&amp;/g, '&'));
    return u ? put(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${alt || u}</a>`) : alt;
  });
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    const u = safeUrl(url.replace(/&amp;/g, '&'));
    return u ? put(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${label}</a>`) : label;
  });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g, (m, pre, url) => {
    const u = safeUrl(url.replace(/&amp;/g, '&'));
    return u ? `${pre}${put(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${url}</a>`)}` : m;
  });
  s = s.replace(/\*\*\*(?=\S)([^*\n]*?\S)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '<strong>$1</strong>').replace(/(^|[^\w])__(?=\S)([^_\n]*?\S)__(?!\w)/g, '$1<strong>$2</strong>');
  s = s.replace(/(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?!\*)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_(?=\S)([^_\n]*?\S)_(?![_\w])/g, '$1<em>$2</em>');
  s = s.replace(/~~(?=\S)([^~\n]*?\S)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => keep[Number(i)]);
}

const isTableSep = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const cells = (line) => {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const out = [];
  let cur = '';
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '`') code = !code;
    if (c === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '|' && !code) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
};

const LIST = /^(\s*)([-*+]|\d{1,6}[.)])\s+(.*)$/;

/**
 * @param {string} md
 * @param {{ highlight?: (code: string, lang: string) => string, copyLabel?: string, streaming?: boolean }} [o]
 *   highlight returns safe HTML for a code block (escaped by default).
 */
export function renderMarkdown(md, o = {}) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const hl = o.highlight || ((code) => esc(code));
  const copy = esc(o.copyLabel || 'Copy');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // fenced code
    const fence = /^\s*(```+|~~~+)\s*([\w+#.-]*)[^\n]*$/.exec(line);
    if (fence) {
      flushPara();
      const body = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith(fence[1])) body.push(lines[j++]);
      const open = j >= lines.length;
      i = j;
      const lang = (fence[2] || '').toLowerCase();
      const code = body.join('\n');
      out.push(`<div class="cx-code${open && o.streaming ? ' open' : ''}"><div class="cx-code-h"><span class="cx-code-lang">${esc(lang || 'text')}</span><button type="button" class="cx-copy" data-copy-code="" aria-label="${copy}">${copy}</button></div><pre data-lang="${esc(lang)}"><code>${hl(code, lang)}</code></pre></div>`);
      continue;
    }
    // display math
    const dm = /^\s*(\$\$|\\\[)(.*)$/.exec(line);
    if (dm) {
      const closeTok = dm[1] === '$$' ? '$$' : '\\]';
      let rest = dm[2];
      const buf = [];
      let j = i;
      let closed = false;
      while (true) {
        const at = rest.indexOf(closeTok);
        if (at !== -1) { buf.push(rest.slice(0, at)); closed = true; break; }
        buf.push(rest);
        j++;
        if (j >= lines.length) break;
        rest = lines[j];
      }
      if (closed || !o.streaming) {
        flushPara();
        out.push(`<div class="cx-math">${texToMathml(buf.join('\n').trim(), { display: true })}</div>`);
        // Text after the closing $$ on the same line is the start of the next paragraph, never dropped.
        const after = closed ? rest.slice(rest.indexOf(closeTok) + closeTok.length).trim() : '';
        if (after) para.push(after);
        i = j;
        continue;
      }
    }
    // heading
    const hd = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (hd) { flushPara(); const lvl = Math.min(hd[1].length + 1, 6); out.push(`<h${lvl}>${inline(hd[2])}</h${lvl}>`); continue; }
    // table
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flushPara();
      const head = cells(line);
      const aligns = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-+:$/.test(c) ? 'right' : /^:-+$/.test(c) ? 'left' : ''));
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) rows.push(cells(lines[j++]));
      i = j - 1;
      const al = (k) => (aligns[k] ? ` style="text-align:${aligns[k]}"` : '');
      out.push(`<div class="cx-table"><table><thead><tr>${head.map((c, k) => `<th${al(k)}>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, k) => `<td${al(k)}>${inline(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    // list (nested by indentation)
    if (LIST.test(line)) {
      flushPara();
      const items = [];
      let j = i;
      while (j < lines.length) {
        const m = LIST.exec(lines[j]);
        if (m) { items.push({ indent: m[1].replace(/\t/g, '    ').length, ordered: /\d/.test(m[2]), start: parseInt(m[2], 10), text: m[3] }); j++; continue; }
        if (lines[j].trim() && /^\s{2,}\S/.test(lines[j]) && items.length) { items[items.length - 1].text += `\n${lines[j].trim()}`; j++; continue; }
        if (!lines[j].trim() && j + 1 < lines.length && LIST.test(lines[j + 1])) { j++; continue; }
        break;
      }
      i = j - 1;
      out.push(renderList(items));
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); out.push('<hr>'); continue; }
    if (/^\s*>/.test(line)) {
      flushPara();
      const buf = [];
      let j = i;
      while (j < lines.length && /^\s*>/.test(lines[j])) buf.push(lines[j++].replace(/^\s*>\s?/, ''));
      i = j - 1;
      out.push(`<blockquote>${renderMarkdown(buf.join('\n'), o)}</blockquote>`);
      continue;
    }
    if (!line.trim()) { flushPara(); continue; }
    para.push(line.trim());
  }
  flushPara();
  return out.join('');
}

function renderList(items) {
  let html = '';
  const stack = [];
  const open = (it) => {
    const tag = it.ordered ? 'ol' : 'ul';
    stack.push({ tag, indent: it.indent });
    html += `<${tag}${it.ordered && it.start !== 1 ? ` start="${it.start}"` : ''}>`;
  };
  for (const it of items) {
    while (stack.length && it.indent < stack[stack.length - 1].indent) html += `</li></${stack.pop().tag}>`;
    let top = stack[stack.length - 1];
    if (top && it.indent === top.indent && top.tag !== (it.ordered ? 'ol' : 'ul')) { html += `</li></${stack.pop().tag}>`; top = stack[stack.length - 1]; }
    if (!top || it.indent > top.indent) open(it);
    else html += '</li>';
    const task = /^\[([ xX])\]\s+(.*)$/s.exec(it.text);
    const body = (task ? task[2] : it.text).split('\n').map(inline).join('<br>');
    html += task ? `<li class="task"><span class="cx-check${task[1] !== ' ' ? ' on' : ''}" aria-hidden="true"></span>${body}` : `<li>${body}`;
  }
  while (stack.length) html += `</li></${stack.pop().tag}>`;
  return html;
}

/** Plain text of a markdown answer (copy as text, speech, titles). */
export function plainText(md) {
  return String(md || '')
    .replace(/```[\w+#.-]*\n?/g, '')
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/(\*\*|__|~~)/g, '')
    .replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}
