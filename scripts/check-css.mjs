// Fails on CSS that cannot fit a small screen: a fixed width (width, min-width, flex-basis, inline-size,
// the basis of a flex shorthand, a fixed grid track) larger than the smallest supported viewport (320 px),
// unless the same rule caps it with a max-width, a media query guarantees a wide enough viewport, or the
// rule carries a reason comment "check-css: ok (why)" (a table inside a scroll box, a decoration that is
// clipped by its parent). Run: node scripts/check-css.mjs [--limit 320]. The pure scan is exported for tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VIEWPORT_MIN = 320;
const SIZE_PROPS = new Set(['width', 'min-width', 'flex-basis', 'inline-size', 'min-inline-size']);
const TRACK_PROPS = new Set(['grid-template-columns', 'grid-auto-columns']);

/** Px numbers of a value that are not inside min(), clamp() or a minmax() max slot, so they hold for real. */
export function hardPx(value) {
  const out = [];
  let depth = 0;
  const stack = [];
  let i = 0;
  const v = String(value);
  while (i < v.length) {
    const fn = /^([a-z-]+)\(/i.exec(v.slice(i));
    if (fn) { stack.push({ name: fn[1].toLowerCase(), arg: 0 }); depth++; i += fn[0].length; continue; }
    const ch = v[i];
    if (ch === '(') { stack.push({ name: '', arg: 0 }); depth++; i++; continue; }
    if (ch === ')') { stack.pop(); depth--; i++; continue; }
    if (ch === ',' && stack.length) { stack[stack.length - 1].arg++; i++; continue; }
    const num = /^(-?\d*\.?\d+)px\b/.exec(v.slice(i));
    if (num && !/[\w.-]/.test(v[i - 1] || ' ')) {
      // Soft when any enclosing function can shrink it: min() and clamp() pick the smaller or the middle,
      // the second slot of minmax() is only a ceiling, calc() with a viewport unit around it is relative.
      const soft = stack.some((f) => f.name === 'min' || f.name === 'clamp' || (f.name === 'minmax' && f.arg === 1) || (f.name === 'calc' && /v[wh]|%|dv[wh]|sv[wh]/.test(v)));
      if (!soft) out.push(Number(num[1]));
      i += num[0].length;
      continue;
    }
    i++;
  }
  return out;
}

/** The smallest viewport width a media query text guarantees (0 when it does not). */
export function mediaMinWidth(query) {
  let best = 0;
  for (const m of String(query).matchAll(/min-width\s*:\s*(\d+(?:\.\d+)?)px/g)) best = Math.max(best, Number(m[1]));
  for (const m of String(query).matchAll(/width\s*>=?\s*(\d+(?:\.\d+)?)px/g)) best = Math.max(best, Number(m[1]));
  return best;
}

/**
 * Scans one stylesheet.
 * @param {string} css
 * @param {{ file?: string, limit?: number }} [o]
 * @returns {Array<{ file: string, line: number, selector: string, prop: string, value: string, px: number }>}
 */
export function scanCss(css, { file = '<css>', limit = VIEWPORT_MIN } = {}) {
  const problems = [];
  const text = String(css);
  // Blocks: each '{' opens either an at-rule (with its prelude) or a style rule.
  const stack = []; // { kind: 'media'|'rule'|'other', prelude, minWidth, ok }
  let buf = '';
  let line = 1;
  let bufLine = 1;
  let i = 0;
  let pendingOk = false;
  const flushDecls = (chunk, at) => {
    const rule = stack[stack.length - 1];
    if (!rule || rule.kind !== 'rule') return;
    rule.decls.push(...splitDecls(chunk, at));
  };
  while (i < text.length) {
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      const body = text.slice(i + 2, end < 0 ? text.length : end);
      if (/check-css:\s*ok/i.test(body)) {
        const rule = stack[stack.length - 1];
        if (rule && rule.kind === 'rule') rule.ok = true; else pendingOk = true;
      }
      line += (body.match(/\n/g) || []).length;
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const end = text.indexOf(ch, i + 1);
      buf += text.slice(i, end < 0 ? text.length : end + 1);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (ch === '\n') line++;
    if (ch === '{') {
      const prelude = buf.trim();
      buf = '';
      if (prelude.startsWith('@')) {
        const isMedia = /^@(media|container)\b/i.test(prelude);
        stack.push({ kind: isMedia ? 'media' : (/^@(supports|layer)\b/i.test(prelude) ? 'group' : 'other'), prelude, minWidth: isMedia ? mediaMinWidth(prelude) : 0 });
      } else {
        stack.push({ kind: 'rule', prelude, decls: [], ok: pendingOk, line: bufLine });
        pendingOk = false;
      }
      i++;
      bufLine = line;
      continue;
    }
    if (ch === '}') {
      flushDecls(buf, bufLine);
      buf = '';
      const top = stack.pop();
      if (top && top.kind === 'rule') check(top);
      i++;
      bufLine = line;
      continue;
    }
    if (!buf.trim()) bufLine = line;
    buf += ch;
    i++;
  }

  function check(rule) {
    if (rule.ok) return;
    const guaranteed = Math.max(0, ...stack.filter((s) => s.kind === 'media').map((s) => s.minWidth));
    if (stack.some((s) => s.kind === 'other')) return; // @keyframes, @font-face, @page: not layout boxes
    const decl = Object.fromEntries(rule.decls.map((d) => [d.prop, d.value]));
    const capped = 'max-width' in decl && hardPx(decl['max-width']).every((n) => n <= limit);
    const cappedInline = 'max-inline-size' in decl && hardPx(decl['max-inline-size']).every((n) => n <= limit);
    for (const d of rule.decls) {
      let px = [];
      if (SIZE_PROPS.has(d.prop)) {
        if ((d.prop === 'width' && capped) || (d.prop === 'inline-size' && cappedInline)) continue;
        px = hardPx(d.value);
      } else if (d.prop === 'flex') {
        const parts = d.value.trim().split(/\s+/);
        if (parts.length === 3) px = hardPx(parts[2]);
      } else if (TRACK_PROPS.has(d.prop)) {
        px = hardPx(d.value);
      } else continue;
      const worst = px.filter((n) => n > limit && n > guaranteed);
      if (TRACK_PROPS.has(d.prop)) {
        // Grid tracks add up: their sum must fit too.
        const sum = px.reduce((a, b) => a + b, 0);
        if (sum > limit && sum > guaranteed) worst.push(sum);
      }
      if (worst.length) problems.push({ file, line: d.line, selector: rule.prelude.replace(/\s+/g, ' ').slice(0, 80), prop: d.prop, value: d.value.trim(), px: Math.max(...worst) });
    }
  }
  return problems;
}

function splitDecls(chunk, startLine) {
  const out = [];
  let line = startLine;
  let depth = 0;
  let cur = '';
  let curLine = line;
  const push = () => {
    const m = /^\s*([-a-z]+)\s*:\s*([\s\S]*?)\s*(!important)?\s*$/i.exec(cur);
    if (m && !m[1].startsWith('--')) out.push({ prop: m[1].toLowerCase(), value: m[2], line: curLine });
    cur = '';
  };
  for (const ch of chunk) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ';' && depth === 0) { push(); continue; }
    if (!cur.trim() && ch !== '\n') curLine = line;
    if (ch === '\n') line++;
    cur += ch;
  }
  if (cur.trim()) push();
  return out;
}

// Properties that older WebViews (Android System WebView before 120, Safari and WKWebView before 18) only
// know with the -webkit- prefix. A rule that sets one must also set the prefixed twin, or the effect is
// silently lost there (a mask that never applies paints the whole box, often a black or empty icon).
export const NEEDS_PREFIX = ['mask', 'mask-image', 'mask-size', 'mask-position', 'mask-repeat', 'mask-origin', 'mask-clip', 'backdrop-filter'];

/**
 * Scans one stylesheet for unprefixed properties of NEEDS_PREFIX without their -webkit- twin in the same rule.
 * @returns {Array<{ file: string, line: number, selector: string, prop: string }>}
 */
export function scanPrefixes(css, { file = '<css>' } = {}) {
  const text = String(css).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const out = [];
  for (const m of text.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const props = new Set([...m[2].matchAll(/(?:^|;)\s*(-?[a-z-]+)\s*:/gi)].map((d) => d[1].toLowerCase()));
    for (const prop of NEEDS_PREFIX) {
      if (props.has(prop) && !props.has(`-webkit-${prop}`)) {
        const line = text.slice(0, m.index + m[1].length).split('\n').length;
        out.push({ file, line, selector: m[1].trim().split('\n').pop().trim(), prop });
      }
    }
  }
  return out;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', 'vendor', 'vs', '.hivedesk', 'coverage', 'build', 'dist']);

/** The stylesheets checked: every .css file of the app, the Android web app and the site. */
export function cssFiles(root = ROOT) {
  const out = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(path.join(d, e.name)); } else if (e.name.endsWith('.css') && !e.name.endsWith('.min.css')) out.push(path.join(d, e.name));
    }
  };
  for (const top of ['ui', 'docs', 'android/web']) walk(path.join(root, top));
  return out.sort();
}

/** Scans every stylesheet; returns the problems with paths relative to the repository. */
export function checkAll({ root = ROOT, limit = VIEWPORT_MIN } = {}) {
  const problems = [];
  for (const f of cssFiles(root)) {
    const file = path.relative(root, f).split(path.sep).join('/');
    problems.push(...scanCss(fs.readFileSync(f, 'utf8'), { file, limit }));
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const li = process.argv.indexOf('--limit');
  const limit = li > 0 ? Number(process.argv[li + 1]) || VIEWPORT_MIN : VIEWPORT_MIN;
  const problems = checkAll({ limit });
  // Vendored builds are fixed upstream (monsooncss), not edited here.
  const VENDORED = new Set(['docs/assets/monsoon.css']);
  const prefixes = cssFiles().filter((f) => !VENDORED.has(path.relative(ROOT, f).split(path.sep).join('/'))).flatMap((f) => scanPrefixes(fs.readFileSync(f, 'utf8'), { file: path.relative(ROOT, f).split(path.sep).join('/') }));
  for (const p of prefixes) console.error(`${p.file}:${p.line}: ${p.selector} sets ${p.prop} without -webkit-${p.prop} (older WebViews only know the prefixed one)`);
  if (prefixes.length) { console.error(`\n${prefixes.length} CSS prefix problems`); process.exitCode = 1; }
  if (problems.length) {
    for (const p of problems) console.error(`${p.file}:${p.line}: ${p.selector} { ${p.prop}: ${p.value} } is ${p.px}px, wider than a ${limit}px screen (cap it with max-width or min(), or add a "check-css: ok (why)" comment)`);
    console.error(`\n${problems.length} CSS width problems`);
    process.exit(1);
  }
  if (!prefixes.length) console.log(`check-css: ${cssFiles().length} stylesheets fit ${limit}px screens, prefixes ok`);
}
