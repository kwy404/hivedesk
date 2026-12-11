// A small XML tree parser and writer for the office formats (OOXML and OpenDocument). Isomorphic (no
// node: imports). Forgiving: unknown entities stay as text, a missing close tag closes at the parent.
//
// Node: { name: 'w:p', attrs: { 'w:val': '1' }, children: Array<Node|string> }

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Decodes XML character and entity references. */
export function unescape(s) {
  if (!s || s.indexOf('&') < 0) return s || '';
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, b) => {
    if (b[0] === '#') {
      const n = b[1] === 'x' ? parseInt(b.slice(2), 16) : parseInt(b.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return ENT[b] ?? m;
  });
}

// Characters XML 1.0 does not allow (C0 controls except tab, LF, CR).
const BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Escapes text for XML content and attributes. */
export function esc(s) {
  return String(s ?? '').replace(BAD, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

function parseAttrs(s) {
  const out = {};
  for (let m; (m = ATTR.exec(s));) out[m[1]] = unescape(m[3] ?? m[4] ?? '');
  ATTR.lastIndex = 0;
  return out;
}

/**
 * Parses XML text into a tree; returns a synthetic root ({ name: '#root' }).
 * @param {string} xml
 * @param {{ keepSpace?: boolean }} [o] keepSpace keeps whitespace-only text nodes
 */
export function parseXml(xml, o = {}) {
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const src = String(xml || '');
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    const textEnd = lt < 0 ? src.length : lt;
    if (textEnd > i) {
      const raw = src.slice(i, textEnd);
      if (o.keepSpace || /\S/.test(raw)) stack[stack.length - 1].children.push(unescape(raw));
    }
    if (lt < 0) break;
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt + 4); i = e < 0 ? src.length : e + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt + 9);
      stack[stack.length - 1].children.push(src.slice(lt + 9, e < 0 ? src.length : e));
      i = e < 0 ? src.length : e + 3;
      continue;
    }
    if (src[lt + 1] === '?' || src[lt + 1] === '!') { const e = src.indexOf('>', lt); i = e < 0 ? src.length : e + 1; continue; }
    // Find the end of the tag, skipping ">" inside quoted attribute values.
    let j = lt + 1;
    let q = '';
    for (; j < src.length; j++) {
      const c = src[j];
      if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
    }
    const body = src.slice(lt + 1, j);
    i = j + 1;
    if (body[0] === '/') {
      const name = body.slice(1).trim();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) { stack.length = k; break; }
      }
      continue;
    }
    const self = body.endsWith('/');
    const inner = self ? body.slice(0, -1) : body;
    const sp = inner.search(/\s/);
    const name = sp < 0 ? inner : inner.slice(0, sp);
    const node = { name, attrs: sp < 0 ? {} : parseAttrs(inner.slice(sp)), children: [] };
    stack[stack.length - 1].children.push(node);
    if (!self) stack.push(node);
  }
  return root;
}

/** The local part of a qualified name ("w:p" gives "p"). */
export const local = (name) => { const i = name.indexOf(':'); return i < 0 ? name : name.slice(i + 1); };

/** Element children of a node, optionally only those with a (qualified or local) name. */
export function kids(node, name) {
  const out = [];
  for (const c of node?.children || []) {
    if (typeof c === 'string') continue;
    if (!name || c.name === name || local(c.name) === name) out.push(c);
  }
  return out;
}

/** The first element child with a name. */
export const kid = (node, name) => kids(node, name)[0] || null;

/** The first descendant with a name (depth first). */
export function find(node, name) {
  for (const c of node?.children || []) {
    if (typeof c === 'string') continue;
    if (c.name === name || local(c.name) === name) return c;
    const f = find(c, name);
    if (f) return f;
  }
  return null;
}

/** Every descendant with a name (depth first, document order). */
export function findAll(node, name, out = []) {
  for (const c of node?.children || []) {
    if (typeof c === 'string') continue;
    if (c.name === name || local(c.name) === name) out.push(c);
    findAll(c, name, out);
  }
  return out;
}

/** An attribute by qualified or local name. */
export function at(node, name) {
  if (!node) return undefined;
  if (name in node.attrs) return node.attrs[name];
  for (const k of Object.keys(node.attrs)) if (local(k) === name) return node.attrs[k];
  return undefined;
}

/** All text below a node. */
export function textOf(node) {
  if (typeof node === 'string') return node;
  let s = '';
  for (const c of node?.children || []) s += textOf(c);
  return s;
}

/** A path of child names ("p:cSld/p:spTree"), first match at each step. */
export function path(node, p) {
  let n = node;
  for (const part of p.split('/')) { n = kid(n, part); if (!n) return null; }
  return n;
}
