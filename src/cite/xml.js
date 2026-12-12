// A small XML parser for CSL styles and locale files: elements, attributes, text, CDATA and the standard
// and numeric entities. Comments, processing instructions and the doctype are skipped. Isomorphic, no
// dependencies. Not a validating parser: it reads well formed files and throws on broken nesting.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Decodes the entities of a text or attribute value. */
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

/**
 * @typedef {{ name: string, attrs: Record<string, string>, children: Array<XmlNode|string> }} XmlNode
 */

/**
 * Parses an XML document and returns its root element. Namespace prefixes stay in the names
 * (`xml:lang`); the default namespace is ignored.
 * @param {string} text
 * @returns {XmlNode}
 */
export function parseXml(text) {
  const src = String(text ?? '');
  const root = { name: '#document', attrs: {}, children: [] };
  const stack = [root];
  let i = 0;
  const n = src.length;
  const top = () => stack[stack.length - 1];
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { pushText(top(), src.slice(i)); break; }
    if (lt > i) pushText(top(), src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      if (end < 0) throw new Error('xml: unclosed comment');
      i = end + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      if (end < 0) throw new Error('xml: unclosed CDATA');
      top().children.push(src.slice(lt + 9, end));
      i = end + 3;
    } else if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      if (end < 0) throw new Error('xml: unclosed processing instruction');
      i = end + 2;
    } else if (src.startsWith('<!', lt)) {
      // A doctype, possibly with an internal subset in brackets.
      let j = lt + 2;
      let depth = 0;
      for (; j < n; j++) {
        if (src[j] === '[') depth++;
        else if (src[j] === ']') depth--;
        else if (src[j] === '>' && depth <= 0) break;
      }
      i = j + 1;
    } else if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt);
      if (end < 0) throw new Error('xml: unclosed end tag');
      const name = src.slice(lt + 2, end).trim();
      const el = stack.pop();
      if (!el || el === root || el.name !== name) throw new Error(`xml: unexpected </${name}>`);
      i = end + 1;
    } else {
      // A start tag: scan to the closing '>' outside quoted attribute values.
      let j = lt + 1;
      let q = '';
      for (; j < n; j++) {
        const c = src[j];
        if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
      }
      if (j >= n) throw new Error('xml: unclosed start tag');
      let body = src.slice(lt + 1, j);
      const selfClosing = body.endsWith('/');
      if (selfClosing) body = body.slice(0, -1);
      const m = /^([^\s/>]+)/.exec(body);
      if (!m) throw new Error('xml: bad tag');
      const el = { name: m[1], attrs: {}, children: [] };
      const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let a;
      const rest = body.slice(m[1].length);
      while ((a = re.exec(rest))) el.attrs[a[1]] = decodeEntities(a[3] ?? a[4] ?? '');
      top().children.push(el);
      if (!selfClosing) stack.push(el);
      i = j + 1;
    }
  }
  if (stack.length > 1) throw new Error(`xml: <${top().name}> is not closed`);
  const el = root.children.find((c) => typeof c !== 'string');
  if (!el) throw new Error('xml: no root element');
  return el;
}

function pushText(parent, raw) {
  if (parent.name === '#document') return;
  parent.children.push(decodeEntities(raw));
}

/** Child elements of a node, optionally only those with a name. */
export const elements = (node, name) => (node?.children || []).filter((c) => typeof c !== 'string' && (!name || c.name === name));

/** The first child element with a name. */
export const child = (node, name) => elements(node, name)[0] || null;

/** The text content of a node (all descendant text). */
export function textOf(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  return node.children.map(textOf).join('');
}
