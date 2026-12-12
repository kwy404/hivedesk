// @vitest-environment happy-dom
// The desktop in Chat mode, rendered by the real app code (the top bar of ui/js/topbar.js and the chat of
// ui/chat/app.js with a long conversation), then measured with the desktop stylesheets at the common laptop
// and monitor sizes, at 125 % and 150 % display scaling (fewer CSS pixels) and at phone widths, in light and
// dark: no element may be wider than the window (test/android/layout-model.js estimates min-content widths)
// and every icon draws in a readable color.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Window } from 'happy-dom';
import { overflowing, iconPaints, parseColor, minWidth } from '../android/layout-model.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const UI = path.join(ROOT, 'ui');
const SIZES = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1280x720 at 125%', width: 1024, height: 576 },
  { name: '1366x768 at 150%', width: 910, height: 512 },
  { name: 'phone 480', width: 480, height: 800 },
  { name: 'phone 412', width: 412, height: 800 },
  { name: 'phone 360', width: 360, height: 740 },
  { name: 'phone 320', width: 320, height: 640 },
];
const PAGE = { dark: parseColor('#0B0C0E'), light: parseColor('#FFFFFF') };
// The vendored Monsoon build (1.3 MB of utility classes) is left out: happy-dom cannot cascade it in the memory
// this test has, and the chat and the bar are laid out by the app's own sheets below.
const STYLES = ['css/tokens.css', 'css/hive.css', 'css/polish.css', 'chat/chat.css', 'chat/shell.css'];

const URL_LONG = `https://example.com/${'um/caminho/muito/longo/'.repeat(12)}index.html?consulta=${'0123456789'.repeat(8)}`;
const LONG = [
  '## Uma resposta com tudo o que já empurrou a página para o lado',
  '',
  `Link: ${URL_LONG}`,
  '',
  'Palavra: Pneumoultramicroscopicossilicovulcanoconiótico_e_mais_um_identificador_sem_espacos_nenhum_aqui',
  '',
  '```js',
  `const resultado = umaFuncaoComUmNomeMuitoLongo(${'argumentoNumero, '.repeat(12)}fim);`,
  '```',
  '',
  '| Coluna um | Coluna dois | Coluna três | Coluna quatro | Coluna cinco | Coluna seis | Coluna sete | Coluna oito |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  `| um valor longo | ${URL_LONG} | terceiro | quarto | quinto | sexto | sétimo | oitavo |`,
  '',
  `Inline \`${'codigoSemEspaco'.repeat(10)}\` e math $${'x_1 + '.repeat(30)}x_n$ e emoji \u{1F600}\u{1F44D}\u{1F3FD}.`,
  '',
  '$$',
  `${'\\frac{a}{b} + '.repeat(25)}1`,
  '$$',
].join('\n');
const QUESTION = `Uma pergunta muito longa sem espaços: ${'abcdefghij'.repeat(30)} e um link ${URL_LONG}`;

// Portuguese (most users) and German (the longest labels).
const LOCALES = ['pt-BR', 'de'];
const snapshots = new Map();

/** The stylesheets with their @import chain inlined (the measuring windows load no files). */
function css(file, seen = new Set()) {
  if (seen.has(file)) return '';
  seen.add(file);
  return fs.readFileSync(file, 'utf8').replace(/@import\s+url\(\s*["']([^"']+)["']\s*\)\s*;/g, (_, p) => css(p.startsWith('/') ? path.join(UI, p) : path.resolve(path.dirname(file), p), seen));
}

/**
 * A copy of the desktop's modules where root imports ('/profile/ui.js', '/i18n/index.js', served from ui/ and
 * the repository by the engine) become relative ones, so the test runner can load them from disk.
 */
function copyUi() {
  const cache = path.join(ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const www = fs.mkdtempSync(path.join(cache, 'hd-desk-'));
  const skip = new Set(['editor', 'vendor', 'screenshots']);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (skip.has(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
  const files = [...walk(UI).filter((f) => f.endsWith('.js')).map((f) => [f, path.join(www, path.relative(UI, f))]),
    ...fs.readdirSync(path.join(ROOT, 'i18n')).filter((f) => f.endsWith('.js')).map((f) => [path.join(ROOT, 'i18n', f), path.join(www, 'i18n', f)])];
  for (const [from, to] of files) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const src = fs.readFileSync(from, 'utf8').replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])\/(?!\/)([^'"]+)\2/g, (_, pre, q, rest) => {
      let rel = path.relative(path.dirname(to), path.join(www, rest)).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}${q}${rel}${q}`;
    });
    fs.writeFileSync(to, src);
  }
  return www;
}

let www = '';
afterAll(() => { if (www) fs.rmSync(www, { recursive: true, force: true }); });

beforeAll(async () => {
  www = copyUi();
  const load = (rel) => import(pathToFileURL(path.join(www, rel)).href);
  // The vendored Voodoo.js (window.V) that the desktop modules read when they load.
  new Function(fs.readFileSync(path.join(UI, 'vendor', 'voodoo-1.0.0.full.min.js'), 'utf8')).call(window);
  // Strings come from the merged i18n files, like the engine serves them.
  globalThis.fetch = async (url) => {
    const m = /\/i18n\/([\w-]+)\.json/.exec(String(url));
    const f = m && path.join(ROOT, 'i18n', `${m[1]}.json`);
    return f && fs.existsSync(f) ? new Response(fs.readFileSync(f, 'utf8'), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('{}', { status: 404 });
  };
  document.documentElement.setAttribute('data-theme', 'dark');
  document.body.innerHTML = '<div class="app" data-mode="chat"><header class="topbar" aria-label="hivedesk"></header><main class="desk"></main><footer class="hdock"></footer></div>';
  const app = document.querySelector('.app');
  try {
    const topbar = await load('js/topbar.js');
    topbar.init(app.querySelector('.topbar'));
  } catch (err) {
    // The bar needs the engine for some parts; what rendered is still measured.
    console.warn('[desktop-layout] top bar:', err.message);
  }
  const store = await load('chat/store.js');
  const { mountChat } = await load('chat/app.js');
  const { highlight } = await load('js/highlight.js');
  const now = Date.now();
  await store.put({ id: 'c-long', title: `Uma conversa com um título muito longo que deve terminar em reticências ${'x'.repeat(80)}`, titled: true, task: 'chat', created: now, updated: now,
    messages: [{ id: 'm1', role: 'user', content: QUESTION, ts: now }, { id: 'm2', role: 'assistant', content: LONG, ts: now }] });
  // The real desktop shell: the Chat | Dev switch in the bar and the chat layer (the first run choice was made).
  localStorage.setItem('hivedesk.profile', 'all');
  localStorage.setItem('hivedesk.mode', 'chat');
  let chat;
  try {
    const shell = await load('chat/shell.js');
    chat = shell.install({ app, bar: app.querySelector('.topbar') });
  } catch (err) {
    console.warn('[desktop-layout] shell:', err.message);
    const layer = document.createElement('main');
    layer.className = 'chat-layer';
    app.querySelector('.desk').after(layer);
    chat = mountChat({ root: layer, backend: { kind: 'engine', status: async () => ({ ready: true }), chat: async () => ({ text: '' }) }, mode: 'desktop', highlight: (c, l) => highlight(c, `x.${l || 'txt'}`) });
  }
  await new Promise((r) => setTimeout(r, 20));
  await chat.openConv('c-long');
  chat.refreshStatus();
  await new Promise((r) => setTimeout(r, 20));
  const i18n = await load('js/i18n.js');
  await i18n.init('en');
  for (const code of LOCALES) {
    await i18n.setLocale(code, { save: false });
    await new Promise((r) => setTimeout(r, 20));
    chat.refreshStatus();
    snapshots.set(code, document.documentElement.outerHTML);
  }
}, 60000);

function measure(theme, { width, height }, extra = '', locale = LOCALES[0]) {
  const snapshot = snapshots.get(locale);
  const win = new Window({ width, height, url: 'http://localhost/', settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true, disableJavaScriptFileLoading: true } });
  // The page, the chat layer and the thread clip or scroll what is too wide, so a too wide answer would only
  // show as a sideways scrollbar or cut text: for the measure they let it through, so it is caught.
  const unclip = 'html, body, .app, .chat-layer, .cx, .cx-main, .cx-scroll, .cx-thread, .cx-foot { overflow: visible !important; }';
  const html = snapshot.replace(/<html([^>]*)data-theme="[a-z]+"/, `<html$1data-theme="${theme}"`).replace('</head>', `<style>${STYLES.map((s) => css(path.join(UI, s))).join('\n')}\n${unclip}</style></head>`);
  win.document.write(`<!doctype html>${extra ? html.replace('<div class="cx-thread"', `${extra}<div class="cx-thread"`) : html}`);
  // Artwork paints its own shapes with fixed colors (the brand mark): not an icon in the text color.
  for (const svg of win.document.querySelectorAll('svg')) if (svg.querySelector('[fill]:not([fill=none]):not([fill=currentColor])')) svg.classList.add('hd-art');
  if (process.env.LAYOUT_DEBUG) for (const sel of ['.topbar', '.topbar > .row', '.cx-head', '.cx-foot', '.cx-thread']) { const e = win.document.querySelector(sel); if (e) console.log('MIN', width, sel, Math.round(minWidth(e, win)), win.getComputedStyle(e).display, win.getComputedStyle(e).gridTemplateColumns); }
  const result = { over: overflowing(win.document, win, width), icons: iconPaints(win.document, win, PAGE[theme]).filter((i) => i.problem && !i.path.includes('.hd-art')) };
  win.happyDOM.close();
  return result;
}

describe('desktop chat layout', () => {
  it('renders the bar, the conversation and the composer', () => {
    const snapshot = snapshots.get('de');
    expect(snapshot).toContain('lang="de"');
    expect(snapshot).toContain('cx-composer');
    expect(snapshot).toContain('cx-table');
    expect(snapshot).toContain('class="topbar"');
    expect(snapshot).toContain('mode-switch');
  });
  it('the measure catches an element wider than the window (the check itself works)', () => {
    expect(measure('dark', SIZES[2], '<div class="too-wide" style="min-width:1500px">x</div>').over.map((o) => o.path).join()).toContain('too-wide');
    expect(measure('dark', SIZES[8], '<span style="white-space:nowrap">a very long line of text that cannot wrap at all on a phone screen</span>').over.length).toBeGreaterThan(0);
  });
  it('the top bar rendered', () => {
    expect(snapshots.get('pt-BR')).toMatch(/class="topbar"[^>]*>\s*<[a-z]/);
  });
  for (const [locale, theme] of [['pt-BR', 'dark'], ['pt-BR', 'light'], ['de', 'light']]) {
    for (const size of SIZES) {
      it(`${locale} ${theme} ${size.name}: nothing wider than the window, icons readable`, () => {
        const r = measure(theme, size, '', locale);
        if (process.env.LAYOUT_DEBUG) console.log("OVER", locale, theme, size.name, JSON.stringify(r.over), JSON.stringify(r.icons.map((i) => [i.path, i.problem])));
        expect(r.over, "too wide").toEqual([]);
        expect(r.icons, 'icons').toEqual([]);
      });
    }
  }
});
