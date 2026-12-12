// @vitest-environment happy-dom
// Icons and colors of the desktop, in light and dark:
//   the desktop icon set draws inline in the text color (no sprite request that can fail, no empty box for a
//   name the sprite lacks) and stays in step with assets/icons/sprite.svg;
//   scripts/check-contrast.mjs passes on the real tokens and catches a pair under its WCAG minimum;
//   the real views (the chat of ui/chat/app.js with an answer, buttons, menus and the dock built with the app's
//   icon helper, the settings and models windows when they open without an engine) are rendered by the app code
//   and measured with the desktop stylesheets: every icon has a readable color with at least 3:1 against the
//   background under it, and no text has the color of its own background.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Window } from 'happy-dom';
import { iconPaints, parseColor, backgroundOf, contrast } from '../android/layout-model.js';
import { checkAll, evaluate, parseColor as cssColor, substitute, varsFor } from '../../scripts/check-contrast.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const UI = path.join(ROOT, 'ui');
const STYLES = ['css/tokens.css', 'css/hive.css', 'css/polish.css', 'chat/chat.css', 'chat/shell.css', 'themes/themes.css', 'models/models.css'];
const PAGE = { dark: parseColor('#0B0C0E'), light: parseColor('#F6F6F7') };

function css(file, seen = new Set()) {
  if (seen.has(file) || !fs.existsSync(file)) return '';
  seen.add(file);
  return fs.readFileSync(file, 'utf8').replace(/@import\s+url\(\s*["']([^"']+)["']\s*\)\s*;/g, (_, p) => css(p.startsWith('/') ? path.join(UI, p) : path.resolve(path.dirname(file), p), seen));
}

/** A copy of ui/ where root imports ('/js/dom.js') become relative, so the test runner can load the modules. */
function copyUi() {
  const cache = path.join(ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const www = fs.mkdtempSync(path.join(cache, 'hd-icons-'));
  const skip = new Set(['vendor', 'screenshots', 'vs']);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (skip.has(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
  const files = [...walk(UI).filter((f) => f.endsWith('.js')).map((f) => [f, path.join(www, path.relative(UI, f))]),
    ...fs.readdirSync(path.join(ROOT, 'i18n')).filter((f) => f.endsWith('.js')).map((f) => [path.join(ROOT, 'i18n', f), path.join(www, 'i18n', f)])];
  for (const [from, to] of files) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, fs.readFileSync(from, 'utf8').replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])\/(?!\/)([^'"]+)\2/g, (_, pre, q, rest) => {
      let rel = path.relative(path.dirname(to), path.join(www, rest)).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}${q}${rel}${q}`;
    }));
  }
  return www;
}

const pathOf = (el) => {
  const parts = [];
  for (let n = el; n && n.nodeType === 1 && parts.length < 5; n = n.parentElement) parts.unshift(n.tagName.toLowerCase() + (n.getAttribute('class') ? `.${String(n.getAttribute('class')).trim().split(/\s+/).join('.')}` : ''));
  return parts.join(' > ');
};

/** Text whose color equals (or nearly equals) its background: [{ path, ratio }]. */
function invisibleText(doc, win, page) {
  const out = [];
  for (const el of doc.body.querySelectorAll('*')) {
    if (el.closest('[hidden], svg, script, style, template, noscript')) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || (cs.opacity !== '' && Number(cs.opacity) === 0)) continue;
    const fg = parseColor(cs.color);
    if (!fg || fg[3] === 0) { out.push({ path: pathOf(el), ratio: 0, color: cs.color }); continue; }
    const bg = backgroundOf(el, win, page);
    const solid = [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1);
    const ratio = contrast(solid, bg);
    if (ratio < 1.5) out.push({ path: pathOf(el), ratio: Math.round(ratio * 100) / 100, color: cs.color });
  }
  return out;
}

let www = '';
let snapshot = '';
const opened = [];
let icons;
afterAll(() => { if (www) fs.rmSync(www, { recursive: true, force: true }); });

beforeAll(async () => {
  www = copyUi();
  const load = (rel) => import(pathToFileURL(path.join(www, rel)).href);
  new Function(fs.readFileSync(path.join(UI, 'vendor', 'voodoo-1.1.1.full.min.js'), 'utf8')).call(window);
  globalThis.fetch = async (url) => {
    const m = /\/i18n\/([\w-]+)\.json/.exec(String(url));
    const f = m && path.join(ROOT, 'i18n', `${m[1]}.json`);
    return f && fs.existsSync(f) ? new Response(fs.readFileSync(f, 'utf8'), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('{}', { status: 404 });
  };
  document.documentElement.setAttribute('data-theme', 'dark');
  document.body.innerHTML = '<div class="app" data-mode="chat"><main class="desk"></main><section class="gallery"></section><main class="chat-layer"></main></div>';
  const i18n = await load('js/i18n.js');
  await i18n.init('en');
  icons = await load('js/icons.js');
  const { icon, h } = await load('js/dom.js');

  // The desktop's controls with the app's own icon helper: every glyph, in every button style, a menu and the dock.
  const gallery = document.querySelector('.gallery');
  const names = Object.keys(icons.GLYPHS);
  gallery.append(
    h('div', { class: 'pane' }, ...names.map((n) => h('span', { class: 'row' }, icon(n), h('span', { text: n })))),
    h('div', { class: 'row' }, ...['btn', 'btn btn-primary', 'btn btn-quiet', 'btn btn-bad', 'btn btn-ok', 'ibtn'].map((c) => h('button', { type: 'button', class: c }, icon('check', 'ico-sm'), h('span', { text: c })))),
    h('div', { class: 'cmenu', role: 'menu' }, h('button', { type: 'button', role: 'menuitem' }, icon('copy'), h('span', { text: 'Copy' })), h('button', { type: 'button', role: 'menuitem', class: 'danger' }, icon('x'), h('span', { text: 'Delete' }))),
    h('nav', { class: 'dock-shelf' }, ...['plan', 'chat', 'folder', 'eye', 'link'].map((n) => h('button', { type: 'button', class: 'dk' }, h('span', { class: 'dk-hex' }, icon(n))))),
    h('div', { class: 'ntoast' }, h('div', { class: 'ntoast-i bad' }, icon('x', 'ico-sm')), h('span', { text: 'Something failed' }))
  );

  // The chat with a question and an answer that has a link, code, a table and an error.
  const store = await load('chat/store.js');
  const { mountChat } = await load('chat/app.js');
  const now = Date.now();
  await store.put({ id: 'c1', title: 'Colors', titled: true, task: 'chat', created: now, updated: now,
    messages: [{ id: 'm1', role: 'user', content: 'Why is the sky blue?', ts: now },
      { id: 'm2', role: 'assistant', content: 'Because of **Rayleigh scattering**. See [the article](https://example.com).\n\n```js\nconst sky = "blue";\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nInline `code` too.', ts: now }] });
  const chat = mountChat({ root: document.querySelector('.chat-layer'), backend: { kind: 'engine', status: async () => ({ ready: true }), chat: async () => ({ text: '' }) }, mode: 'desktop' });
  await new Promise((r) => setTimeout(r, 20));
  await chat.openConv('c1');
  chat.refreshStatus();

  // The settings and models windows, when they open without an engine (what rendered is measured).
  try {
    const wm = await load('js/wm.js');
    wm.init(document.querySelector('.desk'));
    for (const [type, mod] of [['settings', 'js/widgets/settings.js'], ['models', 'models/window.js']]) {
      try {
        await load(mod);
        wm.open(type);
        await new Promise((r) => setTimeout(r, 20));
        if (document.querySelector('.desk .win')) opened.push(type);
      } catch (err) { console.warn(`[icons-contrast] ${type}:`, err.message); }
    }
  } catch (err) { console.warn('[icons-contrast] windows:', err.message); }
  await new Promise((r) => setTimeout(r, 50));
  snapshot = document.documentElement.outerHTML;
}, 60000);

function measure(theme, extra = '') {
  const win = new Window({ width: 1280, height: 900, url: 'http://localhost/', settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  const html = snapshot.replace(/<html([^>]*)data-theme="[a-z]+"/, `<html$1data-theme="${theme}"`).replace('</head>', `<style>${STYLES.map((s) => css(path.join(UI, s))).join('\n')}</style></head>`);
  win.document.write(`<!doctype html>${extra ? html.replace('<section class="gallery">', `<section class="gallery">${extra}`) : html}`);
  // Artwork with fixed colors of its own (brand marks) is not an icon in the text color.
  for (const svg of win.document.querySelectorAll('svg')) if (svg.querySelector('[fill]:not([fill=none]):not([fill=currentColor])')) svg.classList.add('hd-art');
  const all = iconPaints(win.document, win, PAGE[theme]);
  const result = { count: all.length, texts: win.document.body.querySelectorAll('*').length, icons: all.filter((i) => i.problem && !i.path.includes('hd-art')), text: invisibleText(win.document, win, PAGE[theme]) };
  win.happyDOM.close();
  return result;
}

describe('the desktop icon set', () => {
  it('draws inline with its own size and paint, and an unknown name never leaves an empty box', () => {
    const svg = icons.glyph('copy', 'ico-sm');
    expect(svg.querySelector('use')).toBeNull();
    for (const [k, v] of [['fill', 'none'], ['stroke', 'currentColor'], ['width', '16'], ['height', '16'], ['viewBox', '0 0 24 24']]) expect(svg.getAttribute(k)).toBe(v);
    expect(svg.getAttribute('class')).toBe('ico ico-sm');
    expect(svg.innerHTML).toContain('<rect');
    const unknown = icons.glyph('no-such-icon');
    expect(unknown.getAttribute('data-icon')).toBe('hive');
    expect(unknown.querySelectorAll('path').length).toBe((icons.GLYPHS.hive.match(/<path/g) || []).length);
  });
  it('holds every symbol of assets/icons/sprite.svg, unchanged', () => {
    const sprite = fs.readFileSync(path.join(ROOT, 'assets', 'icons', 'sprite.svg'), 'utf8');
    const symbols = [...sprite.matchAll(/<symbol id="i-([a-z0-9-]+)" viewBox="0 0 24 24">([\s\S]*?)<\/symbol>/g)];
    expect(symbols.length).toBeGreaterThan(40);
    for (const [, id, body] of symbols) expect(icons.GLYPHS[id], id).toBe(body.trim());
  });
  it('draws every name the desktop passes to icon() as a literal', () => {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (['vendor', 'editor', 'screenshots'].includes(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
    const used = new Set();
    for (const f of walk(UI).filter((x) => x.endsWith('.js'))) {
      const src = fs.readFileSync(f, 'utf8');
      if (!/import\s*\{[^}]*\bicon\b[^}]*\}\s*from\s*['"][^'"]*dom\.js['"]/.test(src)) continue;
      for (const m of src.matchAll(/\bicon\(\s*['"]([a-z0-9-]+)['"]/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((n) => !icons.hasGlyph(n))).toEqual([]);
  });
});

describe('scripts/check-contrast.mjs', () => {
  it('resolves var() fallbacks, color-mix() and translucent layers', () => {
    const vars = { '--a': '#000000', '--b': 'var(--a)', '--c': 'var(--nope, #ffffff)' };
    expect(substitute('var(--b)', vars)).toBe('#000000');
    expect(substitute('var(--c)', vars)).toBe('#ffffff');
    expect(cssColor('color-mix(in srgb, #ffffff 50%, transparent)')).toEqual([255, 255, 255, 0.5]);
    expect(cssColor('rgb(10 20 30 / .5)')).toEqual([10, 20, 30, 0.5]);
    // Black on 50 % black over white is black on mid gray: about 5.3:1, not the 21:1 of black on white.
    const [row] = evaluate([{ label: 'x', fg: 'var(--a)', bg: ['#ffffff', 'rgb(0 0 0 / .5)'], min: 7 }], vars);
    expect(row.ratio).toBeGreaterThan(4.5);
    expect(row.ratio).toBeLessThan(6);
    expect(row.ok).toBe(false);
  });
  it('catches a pair under its minimum (white text on the dark theme red, the old chat danger button)', () => {
    const dark = varsFor([fs.readFileSync(path.join(UI, 'css', 'tokens.css'), 'utf8')], 'dark');
    const [row] = evaluate([{ label: 'white on bad', fg: '#ffffff', bg: ['var(--bad)'], min: 4.5 }], dark);
    expect(row.ok).toBe(false);
    expect(row.ratio).toBeLessThan(4.5);
  });
  it('every token pair of the app, the themes, the chat, Android and the site passes in light and dark', async () => {
    const { rows, failing } = await checkAll();
    expect(rows.length).toBeGreaterThan(500);
    expect(failing.map((r) => `${r.context}: ${r.label} ${r.ratio}`)).toEqual([]);
  });
});

describe('rendered views', () => {
  it('rendered the chat, the controls and at least one window', () => {
    expect(snapshot).toContain('cx-composer');
    expect(snapshot).toContain('cx-bubble');
    expect(snapshot).toContain('cx-code');
    expect(snapshot).toContain('class="cmenu"');
    expect(snapshot).not.toContain('<use');
    expect(opened).toEqual(['settings', 'models']);
  });
  it('the measure catches text in its background color and a dim or black icon (the check itself works)', () => {
    const r = measure('dark', '<p class="ghost" style="color:#0B0C0E">hidden words</p><span style="color:#16181D"><svg class="ico dim" viewBox="0 0 24 24"><path d="M4 4h16"/></svg></span><svg class="blob" viewBox="0 0 24 24"><path d="M4 4h16v16z"/></svg>');
    expect(r.text.map((x) => x.path).join()).toContain('p.ghost');
    const bad = r.icons.map((i) => i.path).join();
    expect(bad).toContain('svg.ico.dim');
    expect(bad).toContain('svg.blob');
  });
  for (const theme of ['dark', 'light']) {
    it(`${theme}: every icon is readable (3:1) and no text has the color of its background`, () => {
      const r = measure(theme);
      expect(r.count).toBeGreaterThan(60);
      expect(r.icons.map((i) => `${i.path}: ${i.problem}`)).toEqual([]);
      expect(r.text.map((x) => `${x.path}: ${x.ratio} (${x.color})`)).toEqual([]);
    });
  }
});
