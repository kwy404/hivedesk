// Lists every var(--x) used without a fallback whose --x is defined nowhere it can come from: the design tokens
// (ui/css/tokens.css), the theme layer (ui/themes/themes.css and the variables the theme engine writes for each
// theme in themes/*.json), the same stylesheet (component variables such as --cx-bg), or the app's JavaScript
// (variables set at run time with style.setProperty or a style attribute). Such a var() makes its whole
// declaration invalid, which is how a color silently turns black, transparent or the browser default.
// Scopes: a component's variables (like --cx-* on .cx in ui/chat/chat.css) reach the other stylesheets of the
// same folder and the stylesheets that component @imports, since they style markup inside the component. A
// document a module builds for a frame (ui/chat/live-results.js) defines its own variables, often from the keys
// of an object (`--${k}:` over Object.entries(colors)); those count for that file only.
// Scans the stylesheets of the desktop app and the Android web app, plus var() in inline styles of their
// JavaScript and HTML. Run: node scripts/check-css-vars.mjs [--json]. The scan is exported for tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.git', 'vendor', 'vs', 'editor', '.hivedesk', 'coverage', 'build', 'dist']);
const TOPS = ['ui', 'android/web'];

/** Every var() of a text: [{ name, fallback, index }] (nested var() in a fallback are listed too). */
export function varUses(text) {
  const out = [];
  const s = String(text);
  const re = /var\(\s*(--[\w-]+)\s*/g;
  let m;
  while ((m = re.exec(s))) {
    // Walk to the matching parenthesis to see whether a top level comma (a fallback) follows the name.
    let depth = 1;
    let i = m.index + m[0].length;
    let fallback = false;
    for (; i < s.length && depth; i++) {
      const c = s[i];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === ',' && depth === 1) fallback = true;
    }
    out.push({ name: m[1], fallback, index: m.index });
  }
  return out;
}

/** Custom properties a text declares: "--x:" in CSS, setProperty('--x') and "--x:" inside JS strings. */
export function varDefs(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/(?:^|[\s;{'"`(])(--[\w-]+)\s*:/g)) out.add(m[1]);
  for (const m of String(text).matchAll(/setProperty\(\s*['"`](--[\w-]+)['"`]/g)) out.add(m[1]);
  // Quoted names in an object or array ({ '--w': x }, ['--a', '--b']). Not a call argument such as
  // getPropertyValue('--x') or css('--x', '#fff'): that reads the variable, it does not set it.
  for (const m of String(text).matchAll(/(?<![(]\s*)['"`](--[\w-]+)['"`]\s*[,:\]]/g)) out.add(m[1]);
  return out;
}

/** Names a module writes from the keys of an object literal: `--${k}:` over Object.entries(obj). */
export function templateDefs(text) {
  const s = String(text);
  const out = new Set();
  for (const m of s.matchAll(/Object\.entries\(\s*(\w+)\s*\)\.map\(\s*\(\s*\[\s*(\w+)/g)) {
    const [, obj, key] = m;
    if (!s.includes('--${' + key + '}')) continue;
    const lit = new RegExp('(?:const|let|var)\\s+' + obj + '\\s*=\\s*\\{').exec(s);
    if (!lit) continue;
    // The top level keys of the literal (spreads and nested objects are skipped).
    let depth = 1;
    let i = lit.index + lit[0].length;
    let start = i;
    for (; i < s.length && depth; i++) {
      const c = s[i];
      if (c === '{' || c === '(' || c === '[') depth++;
      else if (c === '}' || c === ')' || c === ']') depth--;
      else if (c === "'" || c === '"' || c === '`') { const q = c; for (i++; i < s.length && s[i] !== q; i++) if (s[i] === '\\') i++; }
      if ((c === ',' && depth === 1) || depth === 0) {
        const k = /^\s*['"]?([A-Za-z_][\w-]*)['"]?\s*:/.exec(s.slice(start, i));
        if (k) out.add('--' + k[1]);
        start = i + 1;
      }
    }
  }
  return out;
}

/** The stylesheets a stylesheet @imports (resolved to files of the tree). */
function importsOf(file, text, root) {
  const out = [];
  for (const m of String(text).matchAll(/@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)/g)) {
    const u = m[1];
    if (/^[a-z]+:/i.test(u)) continue;
    const cands = u.startsWith('/') ? TOPS.map((t) => path.join(root, t, u)) : [path.resolve(path.dirname(file), u)];
    const hit = cands.find((c) => fs.existsSync(c));
    if (hit) out.push(hit);
  }
  return out;
}

const lineOf = (text, index) => String(text).slice(0, index).split('\n').length;

function walk(dir, exts, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(p, exts, out); } else if (exts.some((x) => e.name.endsWith(x)) && !e.name.endsWith('.min.css') && !e.name.endsWith('.min.js')) out.push(p);
  }
  return out;
}

/** The variables the theme engine writes for every bundled theme (and the default one). */
export async function themeVarNames(root = ROOT) {
  const names = new Set();
  try {
    const core = await import(pathToFileURL(path.join(root, 'ui', 'themes', 'core.js')).href);
    const files = walk(path.join(root, 'themes'), ['.hivedesk-theme.json']);
    const themes = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    for (const raw of themes) {
      let theme = raw;
      try { const v = core.validateTheme(raw); theme = v.theme || v; } catch { /* use as is */ }
      try { for (const k of Object.keys(core.themeVars(theme))) names.add(k); } catch { /* not a full theme */ }
    }
  } catch { /* no theme engine: tokens only */ }
  return names;
}

/**
 * @param {{ root?: string }} [o]
 * @returns {Promise<{ problems: Array<{ file: string, line: number, name: string }>, defined: Set<string> }>}
 */
export async function checkVars({ root = ROOT } = {}) {
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const read = (f) => fs.readFileSync(f, 'utf8');
  const global = new Set();
  for (const f of [path.join(root, 'ui', 'css', 'tokens.css'), path.join(root, 'ui', 'themes', 'themes.css')]) {
    if (fs.existsSync(f)) for (const n of varDefs(read(f))) global.add(n);
  }
  for (const n of await themeVarNames(root)) global.add(n);
  const css = TOPS.flatMap((t) => walk(path.join(root, t), ['.css']));
  const code = TOPS.flatMap((t) => walk(path.join(root, t), ['.js', '.mjs', '.html']));
  // Set at run time by the app's JavaScript (progress widths, positions, theme previews).
  const dynamic = new Set();
  for (const f of code) for (const n of varDefs(read(f))) dynamic.add(n);
  // Markup made by JavaScript lands inside a component, so it may read that component's variables.
  const anyCss = new Set();
  const defsOf = new Map();
  for (const f of css) { const d = varDefs(read(f)); defsOf.set(f, d); for (const n of d) anyCss.add(n); }
  // A stylesheet reads the variables of its folder and of every stylesheet that @imports it (transitively).
  const importers = new Map();
  for (const f of css) for (const g of importsOf(f, read(f), root)) { if (!importers.has(g)) importers.set(g, new Set()); importers.get(g).add(f); }
  const scopeOf = (f) => {
    const out = new Set();
    const seen = new Set();
    const todo = [f, ...css.filter((g) => path.dirname(g) === path.dirname(f))];
    while (todo.length) {
      const g = todo.pop();
      if (seen.has(g)) continue;
      seen.add(g);
      for (const n of defsOf.get(g) || []) out.add(n);
      for (const p of importers.get(g) || []) todo.push(p);
    }
    return out;
  };
  const problems = [];
  for (const f of [...css, ...code]) {
    const text = read(f);
    if (!text.includes('var(')) continue;
    const local = f.endsWith('.css') ? scopeOf(f) : new Set([...anyCss, ...templateDefs(text)]);
    for (const u of varUses(text)) {
      if (u.fallback || global.has(u.name) || local.has(u.name) || dynamic.has(u.name)) continue;
      problems.push({ file: rel(f), line: lineOf(text, u.index), name: u.name });
    }
  }
  return { problems, defined: global };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { problems } = await checkVars();
  if (process.argv.includes('--json')) console.log(JSON.stringify(problems, null, 2));
  else for (const p of problems) console.error(`${p.file}:${p.line}: var(${p.name}) has no fallback and ${p.name} is not defined in tokens.css, the themes or this file`);
  if (problems.length) { console.error(`\n${problems.length} undefined CSS variables`); process.exit(1); }
  console.log('check-css-vars: every var() without a fallback reads a defined variable');
}
