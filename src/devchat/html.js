// In-place visual editing, source side: a small HTML reader that keeps the offsets of every element, so a change
// made on the preview (new text, a color, a size, move up or down, remove) lands in the real file with the rest
// of the file untouched. The page tells which element by its path from <body> (element child indexes), its tag
// and its text; the path is checked against the tag, and the text is the fallback when they differ (a browser
// adds elements the file does not have, like <tbody>).

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
// an open <p> or <li> ends when one of these starts (the common implied end tags)
const CLOSES = { p: /^(address|article|aside|blockquote|div|dl|fieldset|footer|form|h[1-6]|header|hr|main|nav|ol|p|pre|section|table|ul)$/, li: /^li$/, dt: /^(dt|dd)$/, dd: /^(dt|dd)$/, option: /^option$/, tr: /^tr$/, td: /^(td|th|tr)$/, th: /^(td|th|tr)$/ };

/**
 * Parses HTML into element nodes with offsets.
 * @returns {{ tag: '#root', children: Node[] }} Node: { tag, start, openEnd, closeStart, end, children, parent }
 */
export function parseHtml(src) {
  const s = String(src);
  const root = { tag: '#root', start: 0, openEnd: 0, closeStart: s.length, end: s.length, children: [], parent: null };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const close = (node, at, end) => { node.closeStart = at; node.end = end; };
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? s.length : e + 3; continue; }
    if (s[lt + 1] === '!' || s[lt + 1] === '?') { const e = s.indexOf('>', lt); i = e < 0 ? s.length : e + 1; continue; }
    const m = /^<(\/?)([a-zA-Z][\w:-]*)/.exec(s.slice(lt, lt + 64));
    if (!m) { i = lt + 1; continue; }
    // the end of the tag, past quoted attribute values
    let j = lt + m[0].length;
    let q = null;
    for (; j < s.length; j++) {
      const c = s[j];
      if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
    }
    const tagEnd = Math.min(s.length, j + 1);
    const name = m[2].toLowerCase();
    if (m[1]) {
      // an end tag: close up to the matching open element, ignore a stray one
      const k = stack.map((n) => n.tag).lastIndexOf(name);
      if (k > 0) { while (stack.length > k + 1) { const n = stack.pop(); close(n, lt, lt); } close(stack.pop(), lt, tagEnd); }
      i = tagEnd;
      continue;
    }
    const cur = top();
    if (CLOSES[cur.tag]?.test(name)) { stack.pop(); close(cur, lt, lt); }
    const parent = top();
    const node = { tag: name, start: lt, openEnd: tagEnd, closeStart: tagEnd, end: tagEnd, children: [], parent };
    parent.children.push(node);
    const selfClose = s[j - 1] === '/';
    if (VOID.has(name) || selfClose) { i = tagEnd; continue; }
    if (RAW.has(name)) {
      const e = s.toLowerCase().indexOf(`</${name}`, tagEnd);
      const ce = e < 0 ? s.length : s.indexOf('>', e) + 1 || s.length;
      close(node, e < 0 ? s.length : e, ce);
      i = ce;
      continue;
    }
    stack.push(node);
    i = tagEnd;
  }
  while (stack.length > 1) { const n = stack.pop(); close(n, s.length, s.length); }
  return root;
}

const find = (node, tag) => {
  for (const c of node.children) {
    if (c.tag === tag) return c;
    const d = find(c, tag);
    if (d) return d;
  }
  return null;
};

/** The <body> node, or a stand in holding the top level elements of a file without one. */
export function bodyOf(tree) {
  const b = find(tree, 'body');
  if (b) return b;
  const kids = (find(tree, 'html') || tree).children.filter((c) => !['head', 'meta', 'link', 'title', 'style', 'script'].includes(c.tag));
  return { tag: 'body', children: kids };
}

/** Text of a node, tags removed and spaces folded. */
export function textOf(src, node) {
  return decode(String(src).slice(node.openEnd, node.closeStart).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (t) => String(t).replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m));
export const escapeText = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (t) => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * Finds the element the page named.
 * @param {string} src
 * @param {{ path?: number[], tag?: string, text?: string }} at
 * @returns {object|null} the node
 */
export function locate(src, at = {}) {
  const tree = parseHtml(src);
  let node = bodyOf(tree);
  let ok = Array.isArray(at.path) && at.path.length > 0;
  if (ok) {
    for (const i of at.path) {
      const c = node.children?.[Number(i)];
      if (!c) { ok = false; break; }
      node = c;
    }
  }
  const tag = String(at.tag || '').toLowerCase();
  const want = String(at.text || '').replace(/\s+/g, ' ').trim();
  if (ok && (!tag || node.tag === tag) && (!want || textOf(src, node).startsWith(want.slice(0, 40)))) return node;
  if (!tag && !want) return ok ? node : null;
  // fallback: the one element with this tag whose text matches
  const hits = [];
  const walk = (n) => { for (const c of n.children || []) { if ((!tag || c.tag === tag) && want && textOf(src, c) === want) hits.push(c); walk(c); } };
  walk(bodyOf(tree));
  return hits.length === 1 ? hits[0] : null;
}

/** A style attribute as an ordered map, and back. */
export function parseStyle(text) {
  const out = new Map();
  for (const part of String(text || '').split(';')) {
    const k = part.indexOf(':');
    if (k > 0) out.set(part.slice(0, k).trim().toLowerCase(), part.slice(k + 1).trim());
  }
  return out;
}
const styleText = (m) => [...m].map(([k, v]) => `${k}: ${v}`).join('; ');

/** Sets (value) or removes (null) one attribute in an open tag. */
export function setAttr(openTag, name, value) {
  const re = new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  const has = re.test(openTag);
  if (value === null || value === undefined) return has ? openTag.replace(re, '') : openTag;
  const attr = ` ${name}="${escapeAttr(value)}"`;
  if (has) return openTag.replace(re, attr);
  return openTag.replace(/\s*(\/?)>$/, (m, sl) => `${attr}${sl ? ' /' : ''}>`);
}

export const getAttr = (openTag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(openTag);
  return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : null;
};

const SAFE_STYLE = /^(color|background|background-color|font-size|font-weight|font-style|text-align|text-decoration|padding|margin|border-radius|width|max-width|height|letter-spacing|line-height|display|gap|opacity)$/;

/**
 * Applies one change to the element and returns the new file text.
 * @param {string} src
 * @param {{ path?: number[], tag?: string, text?: string }} at
 * @param {{ text?: string, style?: Record<string, string|null>, attr?: Record<string, string|null>, move?: 'up'|'down'|{ to: object, where?: 'before'|'after'|'inside' }, size?: { width?: number|string, height?: number|string }, remove?: boolean }} change
 *   move.to names another element like `at` does (a drag on the preview); size is a resize handle's new box.
 * @returns {{ html: string, tag: string, did: string }}
 */
export function applyEdit(src, at, change = {}) {
  const s = String(src);
  const node = locate(s, at);
  if (!node || node.start === undefined) throw Object.assign(new Error('that part of the page was not found in the file'), { code: 'not_found' });
  const open = s.slice(node.start, node.openEnd);
  if (typeof change.text === 'string') {
    if (node.children.some((c) => c.tag !== 'br')) throw Object.assign(new Error('this part holds other parts; edit the text inside them'), { code: 'bad_request' });
    const inner = escapeText(change.text).replace(/\n/g, '<br>');
    return { html: s.slice(0, node.openEnd) + inner + s.slice(node.closeStart), tag: node.tag, did: 'text' };
  }
  if (change.style && typeof change.style === 'object') {
    const st = parseStyle(getAttr(open, 'style'));
    for (const [k, v] of Object.entries(change.style)) {
      const key = k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      if (!SAFE_STYLE.test(key)) continue;
      if (v === null || v === '') st.delete(key);
      else if (/^[#\w\s.,%()+-]{1,80}$/.test(String(v))) st.set(key, String(v));
    }
    const next = setAttr(open, 'style', st.size ? styleText(st) : null);
    return { html: s.slice(0, node.start) + next + s.slice(node.openEnd), tag: node.tag, did: 'style' };
  }
  if (change.attr && typeof change.attr === 'object') {
    let next = open;
    for (const [k, v] of Object.entries(change.attr)) {
      if (!/^(src|href|alt|title|placeholder|aria-label)$/.test(k)) continue;
      if (v !== null && /^\s*javascript:/i.test(String(v))) continue;
      next = setAttr(next, k, v);
    }
    return { html: s.slice(0, node.start) + next + s.slice(node.openEnd), tag: node.tag, did: 'attr' };
  }
  if (change.size && typeof change.size === 'object') {
    const st = parseStyle(getAttr(open, 'style'));
    const val = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? `${Math.round(v)}px` : /^\d+(\.\d+)?(px|%|rem|em|vw|vh)$/.test(String(v ?? '').trim()) ? String(v).trim() : null);
    let did = false;
    for (const k of ['width', 'height']) { const v = val(change.size[k]); if (v) { st.set(k, v); did = true; } }
    if (!did) throw Object.assign(new Error('the new size is not a size'), { code: 'bad_request' });
    if (st.has('width')) st.set('max-width', '100%');
    const next = setAttr(open, 'style', styleText(st));
    return { html: s.slice(0, node.start) + next + s.slice(node.openEnd), tag: node.tag, did: 'resize' };
  }
  if (change.move && typeof change.move === 'object') return moveTo(s, node, change.move);
  if (change.remove) {
    let a = node.start;
    while (a > 0 && /[ \t]/.test(s[a - 1])) a--;
    let b = node.end;
    if (s[b] === '\r') b++;
    if (s[b] === '\n') b++;
    return { html: s.slice(0, a) + s.slice(b), tag: node.tag, did: 'remove' };
  }
  if (change.move === 'up' || change.move === 'down') {
    const sib = node.parent?.children || [];
    const k = sib.indexOf(node);
    const other = sib[change.move === 'up' ? k - 1 : k + 1];
    if (!other) return { html: s, tag: node.tag, did: 'none' };
    const [first, second] = change.move === 'up' ? [other, node] : [node, other];
    const between = s.slice(first.end, second.start);
    return { html: s.slice(0, first.start) + s.slice(second.start, second.end) + between + s.slice(first.start, first.end) + s.slice(second.end), tag: node.tag, did: `move ${change.move}` };
  }
  throw Object.assign(new Error('nothing to change'), { code: 'bad_request' });
}

/** The indentation of the line where an offset is. */
function indentAt(s, at) {
  const ls = s.lastIndexOf('\n', at - 1) + 1;
  return /^[ \t]*/.exec(s.slice(ls, at))[0];
}

/**
 * Drag and drop on the preview: the element moves before, after or inside another one anywhere in the page, the
 * rest of the file untouched.
 */
function moveTo(s, node, move) {
  const where = ['before', 'after', 'inside'].includes(move.where) ? move.where : 'before';
  const target = locate(s, move.to || {});
  if (!target || target.start === undefined) throw Object.assign(new Error('the place to move it to was not found in the file'), { code: 'not_found' });
  if (target === node) return { html: s, tag: node.tag, did: 'none' };
  if (target.start >= node.start && target.end <= node.end) throw Object.assign(new Error('a part cannot move inside itself'), { code: 'bad_request' });
  if (where === 'inside' && (VOID.has(target.tag) || RAW.has(target.tag))) throw Object.assign(new Error('nothing can go inside that part'), { code: 'bad_request' });
  // the element with its own line: the indentation before it and the line break after it go with it
  let a = node.start;
  while (a > 0 && /[ \t]/.test(s[a - 1])) a--;
  let b = node.end;
  if (s[b] === '\r') b++;
  if (s[b] === '\n') b++;
  const piece = s.slice(node.start, node.end);
  const without = s.slice(0, a) + s.slice(b);
  const shift = (pos) => (pos >= b ? pos - (b - a) : pos);
  const ind = indentAt(s, target.start);
  let pos;
  let insert;
  if (where === 'before') { pos = shift(target.start); insert = `${piece}\n${ind}`; }
  else if (where === 'after') { pos = shift(target.end); insert = `\n${ind}${piece}`; }
  else {
    pos = shift(target.closeStart);
    const inner = s.slice(target.openEnd, target.closeStart);
    insert = /\n[ \t]*$/.test(inner) ? `  ${piece}\n${ind}` : piece;
  }
  return { html: without.slice(0, pos) + insert + without.slice(pos), tag: node.tag, did: `move ${where}` };
}
