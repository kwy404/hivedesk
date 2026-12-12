// Design system check: every stylesheet of the app (ui/) and the Android web app reads its colors, radii and
// motion from the tokens (ui/css/tokens.css), so nothing looks out of place, turns invisible in a theme or
// feels childish. It fails on:
//   color   a literal color (#hex, rgb(), hsl(), a named color like white) outside a token file; a var()
//           fallback is fine (older WebViews), so are masks (only their alpha counts), system colors inside
//           @media (forced-colors) and custom properties defined in a token file (TOKEN_FILES).
//   radius  a literal border radius over 12 px (bubbly shapes); 50 %, pills (99 px and up) and var(--r-*) are fine.
//   bounce  a cubic-bezier() that overshoots (a y outside 0..1) or a @keyframes named like bounce, wobble,
//           wiggle, jiggle or shake.
//   icon    an icon (a rule on svg, .ic, .ico, *-ic or *icon*) drawn with a stroke over 2 (cartoon thick
//           lines): the icon set is 1.5 px lines in currentColor (ui/js/icons.js).
//   font    a literal px font size (font-size or the font shorthand) off the type scale (FONT_SIZES, the
//           --fs-* tokens): 12.5px, 17px or 34px drift from the scale; use var(--fs-*) instead.
// A rule that really needs a literal (a video stage that is black in every theme, a page preview that is
// white paper) carries a reason comment "check-style: ok (why)" inside the rule. Known problems of areas
// still being built sit in scripts/style-baseline.json (file: count); a file may only go down.
// Run: node scripts/check-style.mjs [--json] [--update-baseline]. The scan is exported for tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', 'vendor', 'vs', '.hivedesk', 'coverage', 'build', 'dist']);
export const TOPS = ['ui', 'android/web'];
/** Files that define the palette: literal colors are their job (their pairs are checked by check-contrast). */
export const TOKEN_FILES = new Set(['ui/css/tokens.css', 'ui/themes/themes.css', 'ui/chat/chat.css', 'android/web/app.css', 'ui/css/orb.css']);
export const MAX_RADIUS = 12;
export const MAX_ICON_STROKE = 2;
/** The type scale: the only literal px font sizes allowed (the values of the --fs-* tokens). */
export const FONT_SIZES = new Set([11, 12, 13, 14, 15, 16, 20, 24, 28]);
const ICON_SEL = /\bsvg\b|\.ico?\b|-ic\b|icon/i;
const BASELINE = path.join(ROOT, 'scripts', 'style-baseline.json');

const NAMED = ['white', 'black', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'gray', 'grey', 'silver', 'gold', 'navy', 'teal', 'cyan', 'magenta', 'lime', 'maroon', 'olive', 'aqua', 'fuchsia', 'crimson', 'tomato', 'coral', 'salmon', 'violet', 'indigo', 'brown', 'beige', 'ivory', 'khaki', 'hotpink', 'deeppink', 'orangered', 'skyblue', 'lightgray', 'lightgrey', 'darkgray', 'darkgrey', 'whitesmoke'];
const NAMED_RE = new RegExp(`(^|[\\s,(])(${NAMED.join('|')})(?=$|[\\s,)/])`, 'i');
const LITERAL_RE = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[-+]?[\d.]/i;

/** The value with every var(--x, fallback) reduced to var(--x), url(...) and strings removed. */
export function bareValue(value) {
  const s = String(value).replace(/url\([^)]*\)/gi, 'url()').replace(/"[^"]*"|'[^']*'/g, '""');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const m = /^var\(\s*--[\w-]+/.exec(s.slice(i));
    if (m) {
      out += `${m[0]})`;
      i += m[0].length;
      let depth = 1;
      while (i < s.length && depth) { if (s[i] === '(') depth++; else if (s[i] === ')') depth--; i++; }
      continue;
    }
    out += s[i++];
  }
  return out;
}

/** The literal colors of a value (after bareValue). */
export function literalColors(value) {
  const v = bareValue(value);
  const out = [];
  for (const m of v.matchAll(new RegExp(LITERAL_RE.source, 'gi'))) out.push(m[0].startsWith('#') ? m[0] : `${m[0].split('(')[0]}()`);
  const n = NAMED_RE.exec(v);
  if (n) out.push(n[2].toLowerCase());
  return out;
}

/** The literal px radii of a border-radius value that are bubbly (over the limit, not a 999 px pill). */
export function bigRadii(value, limit = MAX_RADIUS) {
  return [...bareValue(value).matchAll(/(?<![\w.-])(\d*\.?\d+)px/g)].map((m) => Number(m[1])).filter((n) => n > limit && n < 99);
}

/** The literal px font sizes of a font-size or font value that are off the type scale. */
export function offScaleFonts(value, prop = 'font-size') {
  const v = bareValue(value);
  const all = [...v.matchAll(/(?<![\w.-])(\d*\.?\d+)px/g)].map((m) => Number(m[1]));
  // the font shorthand: only the size (the first px value; a px line height after the slash is not a size)
  const sizes = prop === 'font' ? all.slice(0, 1) : all;
  return sizes.filter((n) => !FONT_SIZES.has(n));
}

/** True when a cubic-bezier() in the value overshoots (bouncy). */
export function bouncy(value) {
  for (const m of String(value).matchAll(/cubic-bezier\(([^)]*)\)/gi)) {
    const [, y1, , y2] = m[1].split(',').map((x) => Number(x.trim()));
    if (y1 < 0 || y1 > 1 || y2 < 0 || y2 > 1) return true;
  }
  return false;
}

/**
 * Scans one stylesheet.
 * @param {string} css
 * @param {{ file?: string }} [o]
 * @returns {Array<{ file: string, line: number, kind: 'color'|'radius'|'bounce'|'icon'|'font', selector: string, prop: string, value: string }>}
 */
export function scanStyle(css, { file = '<css>' } = {}) {
  const tokenFile = TOKEN_FILES.has(file);
  const text = String(css);
  const problems = [];
  const stack = [];
  let buf = '';
  let line = 1;
  let bufLine = 1;
  let pendingOk = false;
  let i = 0;
  const report = (rule, d, kind) => problems.push({ file, line: d.line, kind, selector: rule.prelude.replace(/\s+/g, ' ').slice(0, 80), prop: d.prop, value: d.value.trim().slice(0, 120) });
  const check = (rule) => {
    if (rule.ok) return;
    const forced = stack.some((s) => /forced-colors\s*:\s*active|-ms-high-contrast/i.test(s.prelude));
    const keyframes = stack.some((s) => /^@(-webkit-)?keyframes/i.test(s.prelude));
    for (const d of rule.decls) {
      const custom = d.prop.startsWith('--');
      if (/(^|-)mask/.test(d.prop)) continue;
      if (!forced && !(custom && tokenFile) && !(tokenFile && /^:root\b|^html\b/.test(rule.prelude))) {
        if (literalColors(d.value).length) report(rule, d, 'color');
      }
      if (/border(-[a-z]+)*-radius$/.test(d.prop) && !keyframes && bigRadii(d.value).length) report(rule, d, 'radius');
      if (/transition|animation|easing|^--ease/.test(d.prop) && bouncy(d.value)) report(rule, d, 'bounce');
      if ((d.prop === 'font-size' || d.prop === 'font') && offScaleFonts(d.value, d.prop).length) report(rule, d, 'font');
      if (d.prop === 'stroke-width' && ICON_SEL.test(rule.prelude) && Number.parseFloat(d.value) > MAX_ICON_STROKE) report(rule, d, 'icon');
    }
  };
  while (i < text.length) {
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      const body = text.slice(i + 2, end < 0 ? text.length : end);
      if (/check-style:\s*ok/i.test(body)) {
        const top = stack[stack.length - 1];
        if (top && top.kind === 'rule') top.ok = true; else pendingOk = true;
      }
      line += (body.match(/\n/g) || []).length;
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const end = text.indexOf(ch, i + 1);
      const chunk = text.slice(i, end < 0 ? text.length : end + 1);
      line += (chunk.match(/\n/g) || []).length;
      buf += chunk;
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (ch === '{') {
      const prelude = buf.trim();
      buf = '';
      if (prelude.startsWith('@')) {
        stack.push({ kind: 'at', prelude });
        const kf = /^@(-webkit-)?keyframes\s+([\w-]+)/i.exec(prelude);
        if (kf && /bounce|wobble|wiggle|jiggle|shake/i.test(kf[2])) problems.push({ file, line, kind: 'bounce', selector: prelude, prop: '@keyframes', value: kf[2] });
      } else {
        stack.push({ kind: 'rule', prelude, decls: [], ok: pendingOk });
        pendingOk = false;
      }
      i++;
      bufLine = line;
      continue;
    }
    if (ch === '}') {
      const top = stack[stack.length - 1];
      if (top && top.kind === 'rule') top.decls.push(...decls(buf, bufLine));
      buf = '';
      stack.pop();
      if (top && top.kind === 'rule') check(top);
      i++;
      bufLine = line;
      continue;
    }
    if (ch === '\n') line++;
    if (!buf.trim()) bufLine = line;
    buf += ch;
    i++;
  }
  return problems;
}

function decls(chunk, startLine) {
  const out = [];
  let line = startLine;
  let depth = 0;
  let cur = '';
  let curLine = line;
  const push = () => {
    const m = /^\s*(-?-?[a-z][\w-]*)\s*:\s*([\s\S]*?)\s*(!important)?\s*$/i.exec(cur);
    if (m) out.push({ prop: m[1].startsWith('--') ? m[1] : m[1].toLowerCase(), value: m[2], line: curLine });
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

/** The stylesheets checked. */
export function styleFiles(root = ROOT) {
  const out = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(path.join(d, e.name)); } else if (e.name.endsWith('.css') && !e.name.endsWith('.min.css')) out.push(path.join(d, e.name));
    }
  };
  for (const top of TOPS) walk(path.join(root, top));
  return out.sort();
}

/** Every problem of every stylesheet, with repository relative paths. */
export function scanAll(root = ROOT) {
  const out = [];
  for (const f of styleFiles(root)) {
    const file = path.relative(root, f).split(path.sep).join('/');
    out.push(...scanStyle(fs.readFileSync(f, 'utf8'), { file }));
  }
  return out;
}

/**
 * Problems against the baseline: a file fails when it has more problems than its baseline count.
 * @returns {{ problems: any[], failing: Array<{ file: string, count: number, allowed: number, items: any[] }>, improved: Array<{ file: string, count: number, allowed: number }> }}
 */
export function checkAll({ root = ROOT, baseline } = {}) {
  let base = baseline;
  if (!base) { try { base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')); } catch { base = {}; } }
  const problems = scanAll(root);
  const byFile = new Map();
  for (const p of problems) byFile.set(p.file, [...(byFile.get(p.file) || []), p]);
  const failing = [];
  const improved = [];
  for (const [file, items] of byFile) {
    const allowed = Number(base[file]) || 0;
    if (items.length > allowed) failing.push({ file, count: items.length, allowed, items });
  }
  for (const [file, allowed] of Object.entries(base)) {
    const count = byFile.get(file)?.length || 0;
    if (count < allowed) improved.push({ file, count, allowed });
  }
  return { problems, failing, improved };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = checkAll();
  if (process.argv.includes('--update-baseline')) {
    const counts = {};
    for (const p of r.problems) counts[p.file] = (counts[p.file] || 0) + 1;
    fs.writeFileSync(BASELINE, `${JSON.stringify(Object.fromEntries(Object.entries(counts).sort()), null, 2)}\n`);
    console.log(`check-style: baseline written with ${r.problems.length} known problems in ${Object.keys(counts).length} files`);
  } else if (process.argv.includes('--json')) {
    console.log(JSON.stringify(r, null, 2));
  } else {
    const HINT = { color: 'use a token from ui/css/tokens.css (var(--text), var(--panel), var(--media-ink)...)', radius: `use var(--r-sm|--r-ctl|--r-win|--r-lg) (at most ${MAX_RADIUS}px) or var(--r-pill)`, bounce: 'use var(--ease) or var(--ease-out), no overshoot', icon: 'icons are 1.5 px lines (at most 2)', font: `use var(--fs-11|12|13|14|15|16|20|24|28) (the type scale: ${[...FONT_SIZES].join(', ')} px)` };
    for (const f of r.failing) {
      for (const p of f.items) console.error(`${p.file}:${p.line}: ${p.kind}: ${p.selector} { ${p.prop}: ${p.value} } (${HINT[p.kind]})`);
      console.error(`${f.file}: ${f.count} design problems, ${f.allowed} allowed by scripts/style-baseline.json`);
    }
    for (const f of r.improved) console.log(`check-style: ${f.file} is down to ${f.count} (baseline ${f.allowed}); lower it with --update-baseline`);
    if (r.failing.length) { console.error(`\ncheck-style: ${r.failing.length} files have new hardcoded colors, bubbly radii, bouncy motion or off-scale font sizes`); process.exit(1); }
    console.log(`check-style: ${styleFiles().length} stylesheets read their colors, radii and motion from the tokens (${r.problems.length} known in the baseline)`);
  }
}
