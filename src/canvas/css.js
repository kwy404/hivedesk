// Where a change to a stylesheet or a script lands on the page: the selectors of the CSS rules that
// changed, and the elements a script looks up. Pure, no imports.

const GLOBAL = new Set(['html', 'body', ':root', '*', '*::before', '*::after', '']);

/**
 * The style rules of a stylesheet, flattened out of @media, @supports, @container and @layer.
 * @returns {Array<{ selector: string, body: string }>}
 */
export function cssRules(css) {
  const src = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const walk = (text) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      const prelude = text.slice(i, open).replace(/^[\s;}]+/, '').trim();
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth > 0) {
        const c = text[j];
        if (c === '{') depth++;
        else if (c === '}') depth--;
        else if (c === '"' || c === "'") { const e = text.indexOf(c, j + 1); j = e < 0 ? text.length : e; }
        j++;
      }
      const body = text.slice(open + 1, j - 1);
      if (/^@(media|supports|container|layer|document)\b/i.test(prelude)) walk(body);
      else if (!prelude.startsWith('@')) {
        const norm = body.replace(/\s+/g, ' ').trim();
        for (const sel of splitSelectors(prelude)) out.push({ selector: sel, body: norm });
      }
      i = j;
    }
  };
  walk(src);
  return out;
}

function splitSelectors(prelude) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const c of prelude) {
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((s) => s.replace(/\s+/g, ' '));
}

/** A selector the page can be asked for: pseudo classes and elements removed; null for the whole page. */
export function pageSelector(sel) {
  const s = String(sel || '').replace(/::?[a-zA-Z-]+(\((?:[^()]|\([^()]*\))*\))?/g, '').replace(/\s*([>+~])\s*$/, '').trim();
  if (GLOBAL.has(s) || /^(html|body|:root)\b/.test(s) && !/\s/.test(s)) return null;
  if (/^\d|%$|^(from|to)$/.test(s)) return null; // keyframe steps
  return s || null;
}

/**
 * The rules that are new or different in `after`.
 * @returns {{ selectors: string[], global: boolean, count: number }}
 */
export function changedSelectors(before, after, max = 8) {
  const old = new Map();
  for (const r of cssRules(before)) old.set(r.selector, (old.get(r.selector) || '') + r.body);
  const now = new Map();
  for (const r of cssRules(after)) now.set(r.selector, (now.get(r.selector) || '') + r.body);
  const sels = [];
  let global = false;
  let count = 0;
  for (const [sel, body] of now) {
    if (old.get(sel) === body) continue;
    count++;
    const ps = pageSelector(sel);
    if (!ps) { global = true; continue; }
    if (!sels.includes(ps) && sels.length < max) sels.push(ps);
  }
  // A rule that is gone changes the page too.
  for (const sel of old.keys()) {
    if (now.has(sel)) continue;
    count++;
    const ps = pageSelector(sel);
    if (!ps) global = true;
    else if (!sels.includes(ps) && sels.length < max) sels.push(ps);
  }
  return { selectors: sels, global, count };
}

/** The lines of `after` that were not in `before`. */
export function addedLines(before, after) {
  const have = new Map();
  for (const l of String(before || '').split('\n')) have.set(l, (have.get(l) || 0) + 1);
  const out = [];
  for (const l of String(after || '').split('\n')) {
    const n = have.get(l) || 0;
    if (n > 0) have.set(l, n - 1);
    else out.push(l);
  }
  return out;
}

/** The elements a script or a component looks up or names: getElementById, querySelector, id=, className=. */
export function scriptSelectors(code, max = 6) {
  const src = String(code || '');
  const out = [];
  const add = (s) => { const v = String(s || '').trim(); if (v && v.length < 120 && !out.includes(v) && out.length < max) out.push(v); };
  let m;
  const byId = /getElementById\(\s*(['"`])([^'"`]+)\1/g;
  while ((m = byId.exec(src))) add(`#${m[2]}`);
  const qs = /querySelector(?:All)?\(\s*(['"`])([^'"`$]+)\1/g;
  while ((m = qs.exec(src))) add(m[2]);
  const ids = /\bid=\{?(['"])([\w-]+)\1/g;
  while ((m = ids.exec(src))) add(`#${m[2]}`);
  const cls = /\bclass(?:Name)?=\{?(['"])([^'"]+)\1/g;
  while ((m = cls.exec(src))) {
    const first = m[2].split(/\s+/).find((c) => /^[A-Za-z_][\w-]*$/.test(c) && !/^(flex|grid|p[xytblr]?-|m[xytblr]?-|text-|bg-|w-|h-)/.test(c));
    if (first) add(`.${first}`);
  }
  return out;
}
