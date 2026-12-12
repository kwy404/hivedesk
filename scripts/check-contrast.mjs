// WCAG 2.1 contrast of the color tokens, in light and dark: the desktop tokens (ui/css/tokens.css), every
// built-in theme (themes/*.json through the theme engine, ui/themes/core.js themeVars), the chat tokens
// (--cx-* in ui/chat/chat.css, with and without the app tokens under them), the Android app (android/web/app.css
// on the same tokens) and the website (--ac-* in docs/assets/arcology.css).
// Each pair is a text or icon color over its background (translucent layers are composited over the surface
// they sit on). Body text needs 4.5:1, large text, icons, focus rings and the borders of controls 3:1.
// Run: node scripts/check-contrast.mjs [--json] [--all]. The resolver and the pair lists are exported for tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BODY = 4.5;
export const LARGE = 3;
// High contrast themes ("contrast": "high", the accessibility setting uses them) must pass WCAG AAA:
// 7:1 for body text and 4.5:1 for large text, icons, focus rings and control borders.
export const AAA = { [BODY]: 7, [LARGE]: 4.5 };
const aaa = (pairs) => pairs.map((p) => ({ ...p, min: AAA[p.min] || p.min, label: `${p.label} (AAA)` }));

/* ---------- colors ---------- */

const NAMED = { transparent: [0, 0, 0, 0], white: [255, 255, 255, 1], black: [0, 0, 0, 1], canvas: [255, 255, 255, 1], canvastext: [0, 0, 0, 1] };

/** Splits a function argument list on top level commas. */
function args(s) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** The text inside the parentheses that open at `open` (index of '('), and the index after the closing one. */
function inner(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')' && --depth === 0) return { body: s.slice(open + 1, i), end: i + 1 };
  }
  return { body: s.slice(open + 1), end: s.length };
}

/** Replaces every var(--x, fallback) with the value of --x (recursively), or the fallback. */
export function substitute(value, vars, seen = new Set()) {
  let s = String(value).trim();
  for (let guard = 0; guard < 200; guard++) {
    const at = s.indexOf('var(');
    if (at < 0) break;
    const { body, end } = inner(s, at + 3);
    const [name, ...rest] = args(body);
    const fallback = rest.length ? body.slice(body.indexOf(',') + 1).trim() : null;
    let rep = null;
    if (vars[name] != null && !seen.has(name)) rep = substitute(vars[name], vars, new Set([...seen, name]));
    if (rep == null || rep === '') rep = fallback != null ? substitute(fallback, vars, seen) : 'invalid';
    s = s.slice(0, at) + rep + s.slice(end);
  }
  return s;
}

/** A resolved CSS color as [r, g, b, a] (0 to 255, alpha 0 to 1), or null when it is not a plain color. */
export function parseColor(input) {
  const s = String(input).trim().toLowerCase();
  if (NAMED[s]) return NAMED[s].slice();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
  }
  m = /^rgba?\((.*)\)$/.exec(s);
  if (m) {
    const parts = m[1].replace(/\//, ' / ').split(/[\s,]+/).filter(Boolean);
    const slash = parts.indexOf('/');
    const ch = (slash >= 0 ? parts.slice(0, slash) : parts.slice(0, 3)).map((p) => (p.endsWith('%') ? parseFloat(p) * 2.55 : parseFloat(p)));
    let a = slash >= 0 ? parts[slash + 1] : parts[3];
    a = a == null ? 1 : a.endsWith('%') ? parseFloat(a) / 100 : parseFloat(a);
    if (ch.length !== 3 || ch.some(Number.isNaN) || Number.isNaN(a)) return null;
    return [...ch, a];
  }
  m = /^color-mix\((.*)\)$/.exec(s);
  if (m) {
    const [space, a, b] = args(m[1]);
    if (!/srgb/.test(space || '') || !a || !b) return null;
    const side = (t) => {
      const pm = /\s(\d*\.?\d+)%$/.exec(t);
      return { c: parseColor(pm ? t.slice(0, pm.index) : t), p: pm ? Number(pm[1]) / 100 : null };
    };
    const x = side(a);
    const y = side(b);
    if (!x.c || !y.c) return null;
    let p = x.p;
    let q = y.p;
    if (p == null && q == null) { p = 0.5; q = 0.5; } else if (p == null) p = 1 - q; else if (q == null) q = 1 - p;
    const sum = p + q;
    const pa = p / sum;
    const qa = q / sum;
    // CSS color-mix premultiplies by alpha, then scales alpha when the percentages add to less than 100%.
    const alpha = x.c[3] * pa + y.c[3] * qa;
    const rgb = [0, 1, 2].map((i) => (alpha ? (x.c[i] * x.c[3] * pa + y.c[i] * y.c[3] * qa) / alpha : 0));
    return [...rgb, alpha * Math.min(1, sum)];
  }
  return null;
}

/** `top` painted over an opaque `bottom`. */
export function over(top, bottom) {
  const a = top[3];
  return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1);
}

export function luminance([r, g, b]) {
  const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function ratio(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/* ---------- token blocks ---------- */

/** Custom properties of the top level rules of a stylesheet: [{ selectors: string[], vars: {} }] (rules inside @media and @supports are skipped). */
export function tokenBlocks(css) {
  const text = String(css).replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let depth = 0;
  let start = 0;
  let selector = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') {
      if (depth === 0) { selector = text.slice(start, i).trim(); start = i + 1; }
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        if (!selector.startsWith('@')) {
          const body = text.slice(start, i);
          const vars = {};
          for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]*)/g)) vars[m[1]] = m[2].trim();
          const scheme = /color-scheme\s*:\s*([^;]+)/.exec(body);
          if (Object.keys(vars).length || scheme) out.push({ selectors: selector.split(',').map((x) => x.trim()), vars, scheme: scheme ? scheme[1].trim() : null });
        }
        start = i + 1;
      }
    } else if (ch === ';' && depth === 0) start = i + 1;
  }
  return out;
}

/** Does a selector apply to the root (or to `scope`) in this scheme? */
function applies(sel, scheme, scope) {
  const s = sel.replace(/\s+/g, ' ').replace(/["']/g, '');
  const roots = [':root', 'html', `:root[data-theme=${scheme}]`, `html[data-theme=${scheme}]`, ':root, html', 'html[data-theme]'];
  if (roots.includes(s)) return true;
  if (!scope) return false;
  return s === scope || s === `:root[data-theme=${scheme}] ${scope}`;
}

/** The variables a scheme sees, from a list of stylesheets in cascade order. */
export function varsFor(sheets, scheme, scope = null) {
  const vars = {};
  for (const css of sheets) {
    for (const b of tokenBlocks(css)) if (b.selectors.some((s) => applies(s, scheme, scope))) Object.assign(vars, b.vars);
  }
  return vars;
}

/* ---------- pairs ---------- */

// fg: a color expression; bg: layers bottom to top (the first one is opaque). min: 4.5 body text, 3 large text,
// icons, focus rings, control borders and states that are also shown another way.
const pair = (label, fg, bg, min = BODY) => ({ label, fg, bg: [].concat(bg), min });

/** The desktop and Android tokens (tokens.css names, also written by the theme engine). */
export const APP_PAIRS = [
  ...['--bg', '--bg-2', '--panel', '--panel-2', '--panel-3'].map((b) => pair(`text on ${b}`, 'var(--text)', `var(${b})`)),
  ...['--bg', '--panel', '--panel-2'].map((b) => pair(`text-2 on ${b}`, 'var(--text-2)', `var(${b})`)),
  ...['--bg', '--panel', '--panel-2'].map((b) => pair(`muted on ${b}`, 'var(--muted-t)', `var(${b})`)),
  pair('faint hint on panel', 'var(--faint)', 'var(--panel)', LARGE),
  pair('link on bg', 'var(--link)', 'var(--bg)'),
  pair('link on panel', 'var(--link)', 'var(--panel)'),
  pair('accent icon on panel', 'var(--honey)', 'var(--panel)', LARGE),
  pair('accent icon on bg', 'var(--honey)', 'var(--bg)', LARGE),
  pair('accent text on accent wash', 'var(--honey-2)', ['var(--panel)', 'var(--honey-a)']),
  pair('primary button text', 'var(--honey-ink)', 'var(--honey)'),
  pair('ok button text', 'var(--bg)', 'var(--ok)'),
  pair('stop and danger button text', 'var(--bg)', 'var(--bad)'),
  pair('code text on code block', 'var(--code-fg)', 'var(--panel)'),
  pair('code block text on bg-2', 'var(--text-2)', 'var(--bg-2)'),
  pair('code line numbers', 'var(--code-ln)', 'var(--panel)', LARGE),
  ...['ok', 'warn', 'bad', 'info'].flatMap((k) => [
    pair(`${k} text on panel`, `var(--${k})`, 'var(--panel)'),
    pair(`${k} text on its wash`, `var(--${k})`, ['var(--panel)', `var(--${k}-a)`])
  ]),
  pair('focus ring on panel', 'var(--ring)', 'var(--panel)', LARGE),
  pair('quiet text on hover', 'var(--text)', ['var(--panel)', 'var(--hover-2)'])
];

/** The brand amber of the Chirp world (Chirp and Favo, tokens --amber*), over the app's default surfaces. */
export const BRAND_PAIRS = [
  ...['--bg', '--panel', '--panel-2'].map((b) => pair(`amber text on ${b}`, 'var(--amber)', `var(${b})`)),
  pair('amber text on its wash', 'var(--amber)', ['var(--panel)', 'var(--amber-a)']),
  pair('amber button text', 'var(--amber-ink)', 'var(--amber)'),
  pair('amber button hover text', 'var(--amber-ink)', 'var(--amber-2)'),
  pair('text on the amber wash', 'var(--text)', ['var(--bg)', 'var(--amber-a)']),
  pair('amber focus ring', 'var(--amber)', 'var(--bg)', LARGE)
];

/** The chat (ui/chat/chat.css). */
export const CHAT_PAIRS = [
  ...['--cx-bg', '--cx-side', '--cx-panel', '--cx-panel-2'].map((b) => pair(`chat text on ${b}`, 'var(--cx-text)', `var(${b})`)),
  pair('user bubble text', 'var(--cx-text)', 'var(--cx-panel-2)'),
  pair('assistant answer text', 'var(--cx-text)', 'var(--cx-bg)'),
  ...['--cx-bg', '--cx-side', '--cx-panel'].map((b) => pair(`chat text-2 on ${b}`, 'var(--cx-text-2)', `var(${b})`)),
  ...['--cx-bg', '--cx-side', '--cx-panel', '--cx-panel-2'].map((b) => pair(`chat muted on ${b}`, 'var(--cx-muted)', `var(${b})`)),
  pair('chat link in an answer', 'var(--cx-accent)', 'var(--cx-bg)'),
  pair('chat link in a code panel', 'var(--cx-accent)', 'var(--cx-panel)'),
  pair('task chip text', 'var(--cx-accent)', ['var(--cx-panel)', 'color-mix(in srgb, var(--cx-accent) 8%, transparent)']),
  pair('send button icon', 'var(--cx-bg)', 'var(--cx-text)', LARGE),
  pair('main button text', 'var(--cx-bg)', 'var(--cx-text)'),
  pair('danger button text', 'var(--cx-bg)', 'var(--cx-bad)'),
  pair('inline code', 'var(--cx-text)', ['var(--cx-bg)', 'var(--cx-hover-2)']),
  pair('code block text', 'var(--cx-text)', 'var(--cx-panel)'),
  pair('error text in its box', 'var(--cx-text)', ['var(--cx-bg)', 'color-mix(in srgb, var(--cx-bad) 8%, transparent)']),
  pair('error icon', 'var(--cx-bad)', ['var(--cx-bg)', 'color-mix(in srgb, var(--cx-bad) 8%, transparent)'], LARGE),
  pair('recording mic', 'var(--cx-bad)', ['var(--cx-panel)', 'color-mix(in srgb, var(--cx-bad) 12%, transparent)'], LARGE),
  pair('ready dot', 'var(--cx-ok)', 'var(--cx-bg)', LARGE),
  pair('loading dot', 'var(--cx-warn)', 'var(--cx-bg)', LARGE),
  pair('focus outline', 'var(--cx-accent)', 'var(--cx-panel)', LARGE),
  pair('checkbox border', 'var(--cx-muted)', 'var(--cx-bg)', LARGE)
];

/** The website (docs/assets/arcology.css). */
export const SITE_PAIRS = [
  ...['--ac-paper', '--ac-paper-2', '--ac-pane', '--ac-pane-2', '--ac-pane-3'].map((b) => pair(`ink on ${b}`, 'var(--ac-ink)', `var(${b})`)),
  ...['--ac-paper', '--ac-pane', '--ac-pane-2'].map((b) => pair(`ink-2 on ${b}`, 'var(--ac-ink-2)', `var(${b})`)),
  ...['--ac-paper', '--ac-pane', '--ac-pane-2'].map((b) => pair(`dim on ${b}`, 'var(--ac-dim)', `var(${b})`)),
  pair('accent text on paper', 'var(--ac-honey-t)', 'var(--ac-paper)'),
  pair('accent text on pane', 'var(--ac-honey-t)', 'var(--ac-pane)'),
  pair('accent text on its wash', 'var(--ac-honey-t)', ['var(--ac-pane)', 'var(--ac-honey-soft)']),
  pair('button text', 'var(--ac-on-honey)', 'var(--ac-honey)'),
  pair('accent icon on paper', 'var(--ac-honey)', 'var(--ac-paper)', LARGE),
  pair('ok text', 'var(--ac-leaf)', 'var(--ac-pane)'),
  pair('info text', 'var(--ac-teal-t)', 'var(--ac-pane)'),
  pair('error text', 'var(--ac-bad)', 'var(--ac-pane)')
];

/** Evaluates pairs against a variable map: [{ label, fg, bg, ratio, min, ok, error }]. */
export function evaluate(pairs, vars, base = [255, 255, 255, 1]) {
  return pairs.map((p) => {
    const layers = p.bg.map((b) => parseColor(substitute(b, vars)));
    const fg = parseColor(substitute(p.fg, vars));
    if (!fg || layers.some((l) => !l)) return { ...p, ratio: 0, ok: false, error: `cannot resolve ${!fg ? p.fg : p.bg.join(' + ')}` };
    let bg = over(layers[0], base);
    for (const l of layers.slice(1)) bg = over(l, bg);
    const r = ratio(over(fg, bg), bg);
    return { ...p, ratio: Math.round(r * 100) / 100, ok: r >= p.min - 1e-9 };
  });
}

/* ---------- the real stylesheets ---------- */

const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

/** Every context checked: [{ name, scheme, vars, pairs }]. */
export async function contexts(root = ROOT) {
  const tokens = read(root, 'ui/css/tokens.css');
  const chat = read(root, 'ui/chat/chat.css');
  const android = read(root, 'android/web/app.css');
  const site = read(root, 'docs/assets/arcology.css');
  const out = [];
  for (const scheme of ['dark', 'light']) {
    const app = varsFor([tokens], scheme);
    out.push({ name: `desktop tokens (${scheme})`, scheme, vars: app, pairs: APP_PAIRS });
    out.push({ name: `Chirp and Favo brand amber (${scheme})`, scheme, vars: app, pairs: BRAND_PAIRS });
    out.push({ name: `chat on the app tokens (${scheme})`, scheme, vars: { ...app, ...varsFor([chat], scheme, '.cx') }, pairs: CHAT_PAIRS });
    out.push({ name: `chat without the app tokens (${scheme})`, scheme, vars: varsFor([chat], scheme, '.cx'), pairs: CHAT_PAIRS });
    const phone = varsFor([tokens, android], scheme);
    out.push({ name: `Android app (${scheme})`, scheme, vars: phone, pairs: APP_PAIRS });
    out.push({ name: `Android chat (${scheme})`, scheme, vars: { ...phone, ...varsFor([chat], scheme, '.cx') }, pairs: CHAT_PAIRS });
    out.push({ name: `website (${scheme})`, scheme, vars: varsFor([site], scheme), pairs: SITE_PAIRS });
  }
  // Every built-in theme, as the theme engine paints it on :root over tokens.css.
  const core = await import(pathToFileURL(path.join(root, 'ui/themes/core.js')).href);
  const dir = path.join(root, 'themes');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const { theme } = core.validateTheme(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
    if (!theme) continue;
    const vars = { ...varsFor([tokens], theme.scheme), ...core.themeVars(theme) };
    const high = theme.contrast === 'high';
    out.push({ name: `theme ${theme.id} (${theme.scheme})`, scheme: theme.scheme, vars, pairs: high ? aaa(APP_PAIRS) : APP_PAIRS });
    out.push({ name: `theme ${theme.id} chat (${theme.scheme})`, scheme: theme.scheme, vars: { ...vars, ...varsFor([chat], theme.scheme, '.cx') }, pairs: high ? aaa(CHAT_PAIRS) : CHAT_PAIRS });
  }
  return out;
}

/** Runs every context; returns { rows, failing }. */
export async function checkAll(root = ROOT) {
  const rows = [];
  for (const c of await contexts(root)) {
    for (const r of evaluate(c.pairs, c.vars)) rows.push({ context: c.name, ...r });
  }
  return { rows, failing: rows.filter((r) => !r.ok) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { rows, failing } = await checkAll();
  if (process.argv.includes('--json')) console.log(JSON.stringify(process.argv.includes('--all') ? rows : failing, null, 2));
  else {
    const show = process.argv.includes('--all') ? rows : failing;
    for (const r of show) console[r.ok ? 'log' : 'error'](`${r.ok ? 'ok  ' : 'FAIL'} ${r.context}: ${r.label} ${r.error || `${r.ratio}:1 (needs ${r.min}:1)`}`);
  }
  if (failing.length) {
    console.error(`\ncheck-contrast: ${failing.length} of ${rows.length} color pairs under their WCAG minimum`);
    process.exit(1);
  }
  console.log(`check-contrast: ${rows.length} color pairs pass WCAG AA in light and dark (AAA for the high contrast themes)`);
}
