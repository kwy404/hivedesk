// Output of the citation engine. Rendering builds a small tree:
//   leaf:  { t: 'text', v: string }
//   span:  { t: 'span', fmt: { fontStyle?, fontVariant?, fontWeight?, textDecoration?, verticalAlign?, quotes?,
//            display?, nocase?, link? }, kids: Node[] }
// flatten() turns a tree into runs with their formatting (italic inside italic flips back to roman, quotes
// alternate outer and inner), cleans the punctuation where pieces meet (no ".." or ",,", the period or
// comma goes inside the closing quote when the locale asks for it) and the serializers write HTML, plain
// text, Markdown (**bold**, *italic*, like src/study/refs.js), RTF or plain run objects for DOCX and PDF
// writers. Isomorphic.

export const text = (v) => ({ t: 'text', v: String(v) });
export const span = (fmt, kids) => ({ t: 'span', fmt: fmt || {}, kids: kids || [] });

/** True when a node list renders no visible text. */
export function isEmpty(nodes) {
  for (const n of nodes || []) {
    if (n.t === 'text') { if (n.v !== '') return false; } else if (!isEmpty(n.kids)) return false;
  }
  return true;
}

/** The plain text of nodes, quotes and formatting ignored. */
export function plain(nodes) {
  let s = '';
  for (const n of nodes || []) s += n.t === 'text' ? n.v : plain(n.kids);
  return s;
}

/* ---------- rich text inside field values ---------- */

/**
 * Field values may carry a little markup (as citeproc-js accepts): <i>, <b>, <sup>, <sub>,
 * <span style="font-variant:small-caps;"> and <span class="nocase">. Anything else stays literal text.
 * @param {string} s
 * @returns {Array} nodes
 */
export function richText(s) {
  const str = String(s ?? '');
  if (!/<(i|b|sup|sub|span)[\s>]/i.test(str)) return [text(str)];
  const root = span({}, []);
  const stack = [root];
  const re = /<(\/?)(i|b|sup|sub|span)((?:\s+[^>]*)?)>/gi;
  let last = 0;
  let m;
  while ((m = re.exec(str))) {
    if (m.index > last) stack[stack.length - 1].kids.push(text(str.slice(last, m.index)));
    last = re.lastIndex;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      if (stack.length > 1 && stack[stack.length - 1].tag === tag) stack.pop();
      continue;
    }
    const attrs = m[3] || '';
    const fmt = tag === 'i' ? { fontStyle: 'italic' } : tag === 'b' ? { fontWeight: 'bold' } : tag === 'sup' ? { verticalAlign: 'sup' } : tag === 'sub' ? { verticalAlign: 'sub' }
      : /nocase/.test(attrs) ? { nocase: true } : /small-caps/.test(attrs) ? { fontVariant: 'small-caps' } : {};
    const node = { ...span(fmt, []), tag };
    stack[stack.length - 1].kids.push(node);
    stack.push(node);
  }
  if (last < str.length) stack[stack.length - 1].kids.push(text(str.slice(last)));
  return root.kids;
}

/* ---------- text case ---------- */

const STOP = new Set('a an and as at but by down for from in into nor of on onto or over so the till to up via with yet'.split(' '));

/** Text leaves of a tree in document order, nocase spans skipped (their text still separates words). */
function leaves(nodes, out = []) {
  for (const n of nodes) {
    if (n.t === 'text') out.push(n);
    else if (n.fmt?.nocase) out.push({ t: 'text', v: n.kids.length ? plain(n.kids) : '', frozen: true });
    else leaves(n.kids, out);
  }
  return out;
}

/**
 * Applies a CSL text-case to nodes in place.
 * @param {Array} nodes
 * @param {string} mode lowercase | uppercase | capitalize-first | capitalize-all | sentence | title
 * @param {{ lang?: string, english?: boolean }} [o]
 */
export function applyTextCase(nodes, mode, o = {}) {
  if (!mode) return nodes;
  const lang = o.lang || 'en';
  const list = leaves(nodes);
  if (mode === 'lowercase' || mode === 'uppercase') {
    for (const l of list) if (!l.frozen) l.v = mode === 'lowercase' ? l.v.toLocaleLowerCase(lang) : l.v.toLocaleUpperCase(lang);
    return nodes;
  }
  if (mode === 'capitalize-first' || mode === 'sentence') {
    for (const l of list) {
      if (/\p{L}/u.test(l.v)) {
        if (!l.frozen) l.v = l.v.replace(/\p{L}/u, (c) => c.toLocaleUpperCase(lang));
        break;
      }
    }
    return nodes;
  }
  if (mode === 'capitalize-all') {
    let prev = ' ';
    for (const l of list) {
      if (!l.frozen) l.v = l.v.replace(/\p{L}+/gu, (w, at, s) => (isBoundary(at ? s[at - 1] : prev) ? w[0].toLocaleUpperCase(lang) + w.slice(1) : w));
      if (l.v) prev = l.v[l.v.length - 1];
    }
    return nodes;
  }
  if (mode === 'title') {
    // Title case is only meaningful for English (CSL specification); other languages stay as written.
    if (o.english === false) return nodes;
    const full = list.map((l) => l.v).join('');
    const words = [...full.matchAll(/[\p{L}\p{N}'’]+/gu)];
    const lastIdx = words.length ? words[words.length - 1].index : -1;
    const allCaps = full === full.toLocaleUpperCase(lang) && /\p{Lu}/u.test(full);
    let offset = 0;
    let afterColon = true;
    let wi = 0;
    for (const l of list) {
      const start = offset;
      offset += l.v.length;
      if (l.frozen) { afterColon = false; continue; }
      let out = '';
      let i = 0;
      const s = l.v;
      while (i < s.length) {
        const m = /[\p{L}\p{N}'’]+/uy;
        m.lastIndex = i;
        const r = m.exec(s);
        if (!r) {
          const c = s[i];
          if (c === ':' || c === '?' || c === '!') afterColon = true;
          else if (!/\s/.test(c) && c !== '"' && c !== '(' && c !== '“') afterColon = false;
          out += c;
          i++;
          continue;
        }
        let w = r[0];
        const abs = start + i;
        const first = wi === 0 || afterColon;
        const last = abs === lastIdx;
        const lower = allCaps ? w.toLocaleLowerCase(lang) : w;
        if (lower === lower.toLocaleLowerCase(lang)) {
          w = !first && !last && STOP.has(lower) ? lower : lower[0].toLocaleUpperCase(lang) + lower.slice(1);
        }
        out += w;
        i += r[0].length;
        wi++;
        afterColon = false;
      }
      l.v = out;
    }
    return nodes;
  }
  return nodes;
}

const isBoundary = (c) => !c || /[\s\-/("'“‘[]/.test(c);

/** Removes periods from every text leaf (CSL strip-periods). */
export function stripPeriods(nodes) {
  for (const l of leaves(nodes)) if (!l.frozen) l.v = l.v.replace(/\./g, '');
  return nodes;
}

/* ---------- flattening ---------- */

/**
 * @typedef {{ text: string, italic?: boolean, bold?: boolean, smallCaps?: boolean, underline?: boolean,
 *   sup?: boolean, sub?: boolean, link?: string, block?: number, display?: string, quote?: 'open'|'close' }} Run
 */

/**
 * Flattens a tree into runs with the punctuation cleaned.
 * @param {Array} nodes
 * @param {{ quotes?: { open: string, close: string, openInner: string, closeInner: string }, punctuationInQuote?: boolean }} [o]
 * @returns {Run[]}
 */
export function flatten(nodes, o = {}) {
  const q = o.quotes || { open: '“', close: '”', openInner: '‘', closeInner: '’' };
  const runs = [];
  let blockId = 0;
  const walk = (list, st, depth) => {
    for (const n of list) {
      if (n.t === 'text') { if (n.v) runs.push({ ...st, text: n.v }); continue; }
      const f = n.fmt || {};
      const s = { ...st };
      if (f.fontStyle === 'italic' || f.fontStyle === 'oblique') s.italic = !st.italic;
      else if (f.fontStyle === 'normal') s.italic = false;
      if (f.fontWeight === 'bold') s.bold = true; else if (f.fontWeight === 'normal' || f.fontWeight === 'light') s.bold = false;
      if (f.fontVariant === 'small-caps') s.smallCaps = true; else if (f.fontVariant === 'normal') s.smallCaps = false;
      if (f.textDecoration === 'underline') s.underline = true; else if (f.textDecoration === 'none') s.underline = false;
      if (f.verticalAlign === 'sup') { s.sup = true; s.sub = false; } else if (f.verticalAlign === 'sub') { s.sub = true; s.sup = false; } else if (f.verticalAlign === 'baseline') { s.sup = false; s.sub = false; }
      if (f.link) s.link = f.link;
      if (f.display) { s.block = ++blockId; s.display = f.display; }
      if (f.quotes) {
        const inner = depth % 2 === 1;
        runs.push({ ...st, text: inner ? q.openInner : q.open, quote: 'open' });
        walk(n.kids, s, depth + 1);
        runs.push({ ...st, text: inner ? q.closeInner : q.close, quote: 'close' });
      } else walk(n.kids, s, depth);
    }
  };
  walk(nodes, {}, 0);
  return cleanPunctuation(runs, !!o.punctuationInQuote);
}

/** Joins runs where they meet: no doubled periods or commas, quotes and punctuation in order. */
export function cleanPunctuation(runs, punctuationInQuote) {
  const out = runs.filter((r) => r.text !== '');
  // Move a period or comma that follows closing quotes to inside them (American usage, set by the locale).
  if (punctuationInQuote) {
    for (let i = 0; i < out.length - 1; i++) {
      if (out[i].quote !== 'close') continue;
      let j = i;
      while (j > 0 && out[j - 1].quote === 'close') j--;
      const next = out[i + 1];
      const m = /^[.,]/.exec(next.text);
      if (!m || next.quote) continue;
      const before = out[j - 1];
      next.text = next.text.slice(1);
      if (before && !before.quote && /[.!?,]$/.test(before.text)) continue;
      if (before && !before.quote) before.text += m[0];
      else out.splice(j, 0, { ...(before || out[j]), quote: undefined, text: m[0] });
    }
  }
  // Doubled punctuation across pieces: "ed.." -> "ed.", "?." -> "?", ",," -> ",", ". ." -> ".".
  for (let i = 1; i < out.length; i++) {
    const cur = out[i];
    if (!cur.text) continue;
    let k = i - 1;
    while (k >= 0 && (out[k].text === '' || (out[k].quote === 'close' && !punctuationInQuote))) k--;
    if (k < 0) continue;
    const p = cur.text[0];
    const prevText = out[k].text;
    const tight = !/\s$/.test(prevText);
    const last = prevText.replace(/\s+$/, '').slice(-1);
    if (p === '.' && /[.!?…]/.test(last)) {
      // "ed." + "." and "Title. " + ". Retrieved": one period.
      cur.text = tight ? cur.text.slice(1) : cur.text.slice(1).replace(/^\s+/, '');
    } else if (tight && (p === ',' || p === ';' || p === ':') && last === p) {
      cur.text = cur.text.slice(1);
    }
  }
  // Spaces: no doubled spaces across pieces, none at the very start or end.
  let prevSpace = true;
  for (const r of out) {
    if (!r.text) continue;
    if (prevSpace) r.text = r.text.replace(/^ +/, '');
    r.text = r.text.replace(/ {2,}/g, ' ');
    if (r.text) prevSpace = /[ \n]$/.test(r.text);
  }
  for (let i = out.length - 1; i >= 0; i--) {
    if (!out[i].text) continue;
    out[i].text = out[i].text.replace(/ +$/, '');
    if (out[i].text) break;
  }
  return out.filter((r) => r.text !== '');
}

/* ---------- serializers ---------- */

const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function groupBlocks(runs) {
  const groups = [];
  for (const r of runs) {
    const id = r.block || 0;
    const g = groups[groups.length - 1];
    if (g && g.id === id) g.runs.push(r); else groups.push({ id, display: r.display, runs: [r] });
  }
  return groups;
}

function htmlRuns(runs) {
  let s = '';
  for (const r of runs) {
    let t = escHtml(r.text);
    if (r.smallCaps) t = `<span style="font-variant:small-caps;">${t}</span>`;
    if (r.underline) t = `<span style="text-decoration:underline;">${t}</span>`;
    if (r.bold) t = `<b>${t}</b>`;
    if (r.italic) t = `<i>${t}</i>`;
    if (r.sup) t = `<sup>${t}</sup>`;
    if (r.sub) t = `<sub>${t}</sub>`;
    if (r.link) t = `<a href="${escHtml(r.link)}">${t}</a>`;
    s += t;
  }
  return s.replace(/<\/i><i>/g, '').replace(/<\/b><b>/g, '').replace(/<\/a><a href="([^"]*)">/g, (all, href, at, str) => {
    const open = str.lastIndexOf('<a href="', at);
    return open >= 0 && str.slice(open + 9, open + 9 + href.length) === href ? '' : all;
  });
}

/** HTML with display blocks as div.csl-<display> (citeproc-js class names). */
export function toHtml(runs) {
  return groupBlocks(runs).map((g) => (g.id ? `<div class="csl-${g.display}">${htmlRuns(g.runs)}</div>` : htmlRuns(g.runs))).join('');
}

/** Plain text; display blocks on their own line except the left-margin and right-inline pair. */
export function toText(runs) {
  const groups = groupBlocks(runs);
  let s = '';
  groups.forEach((g, i) => {
    const t = g.runs.map((r) => r.text).join('');
    if (!g.id) { s += t; return; }
    if (g.display === 'left-margin') { s += `${t} `; return; }
    if (g.display === 'right-inline') { s += t; return; }
    s += (s && !s.endsWith('\n') ? '\n' : '') + (g.display === 'indent' ? '    ' : '') + t + (i < groups.length - 1 ? '\n' : '');
  });
  return s;
}

/** Markdown: **bold**, *italic*, the markers kept off the spaces. */
export function toMarkdown(runs) {
  const merged = [];
  // the number of a numbered list ("1." or "[1]") sits apart from the reference text, like in plain text
  const blocks = groupBlocks(runs);
  const gap = new Set(blocks.filter((g, i) => g.display === 'left-margin' && blocks[i + 1]?.display === 'right-inline' && !/\s$/.test(g.runs.map((r) => r.text).join(''))).map((g) => g.runs[g.runs.length - 1]));
  for (const r0 of runs) {
    const r = gap.has(r0) ? { ...r0, text: `${r0.text} ` } : r0;
    const prev = merged[merged.length - 1];
    if (prev && !!prev.italic === !!r.italic && !!prev.bold === !!r.bold && prev.block === r.block) prev.text += r.text;
    else merged.push({ ...r });
  }
  return merged.map((r) => {
    let t = r.text;
    if (!r.italic && !r.bold) return t;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(t);
    t = m[2];
    if (!t) return r.text;
    if (r.italic) t = `*${t}*`;
    if (r.bold) t = `**${t}**`;
    return m[1] + t + m[3];
  }).join('');
}

const rtfEsc = (s) => [...String(s)].map((c) => {
  const code = c.codePointAt(0);
  if (c === '\\' || c === '{' || c === '}') return `\\${c}`;
  if (code > 127) return code > 0xffff ? [...String.fromCodePoint(code)].map((u) => `\\u${u.charCodeAt(0) - 65536}?`).join('') : `\\u${code > 32767 ? code - 65536 : code}?`;
  return c;
}).join('');

/** RTF fragments: {\i ...}, {\b ...}, {\scaps ...}, {\super ...}, {\sub ...}, {\ul ...}. */
export function toRtf(runs) {
  return runs.map((r) => {
    let t = rtfEsc(r.text);
    if (r.italic) t = `{\\i ${t}}`;
    if (r.bold) t = `{\\b ${t}}`;
    if (r.smallCaps) t = `{\\scaps ${t}}`;
    if (r.underline) t = `{\\ul ${t}}`;
    if (r.sup) t = `{\\super ${t}}`;
    if (r.sub) t = `{\\sub ${t}}`;
    return t;
  }).join('');
}

/** Runs as plain objects for document writers (adjacent runs with the same look merged). */
export function toRuns(runs) {
  const out = [];
  for (const r of runs) {
    const o = { text: r.text };
    for (const k of ['italic', 'bold', 'smallCaps', 'underline', 'sup', 'sub', 'link']) if (r[k]) o[k] = r[k];
    const prev = out[out.length - 1];
    const same = prev && ['italic', 'bold', 'smallCaps', 'underline', 'sup', 'sub', 'link'].every((k) => prev[k] === o[k]);
    if (same) prev.text += o.text; else out.push(o);
  }
  return out;
}

export const FORMATS = ['html', 'text', 'markdown', 'rtf', 'runs'];

/** Serializes runs in a format. */
export function serialize(runs, format = 'html') {
  if (format === 'text') return toText(runs);
  if (format === 'markdown') return toMarkdown(runs);
  if (format === 'rtf') return toRtf(runs);
  if (format === 'runs') return toRuns(runs);
  return toHtml(runs);
}
