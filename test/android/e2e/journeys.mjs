// The owner's phone journeys in the real app on the emulator (network off), driven through the WebView like a
// person would tap: run by drive.mjs after the engine checks (chat, voice, picture).
//   first run       the welcome sheet offers this phone or the computer
//   chat            without the model the status says plainly what to download; with the model pushed by the test
//                   picked in Settings, a question typed in the chat gets an answer from the phone
//   theme           Settings > Look switches light and dark
//   everyday        the header menu opens light Chirp offline (posts, a post of our own, a like, a reply from the
//                   cast, a DM and its answer), Routines and Markets show the "connect to your computer" page, the
//                   pair page and "look at this screen"
//   layout          every screen at 320, 360, 390, 412 and 480 px, light and dark: no sideways scroll, no text cut
//                   at the screen edge, no column box that scrolls sideways, every line icon readable (never the SVG
//                   default black); a screenshot of each at the emulator's own width
//   pseudo-locale   the accented, longer test locale (scripts/pseudo-i18n.mjs) on every screen at 320 and 412 px:
//                   no raw keys, no plain English, no sideways scroll
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const WIDTHS = [320, 360, 390, 412, 480];
const HEIGHT = 780;
const PAGE_BG = { dark: '#0B0C0E', light: '#F6F6F7' };
// what the person typed and what the model wrote are not app text
const USER_CONTENT = ['.cx-body', '.cx-msg', '.cx-item-t', '.cx-item-b', '.cx-item', 'textarea', 'input', 'select', 'option', 'pre', 'code',
  '[contenteditable]', '.md', '.ev-msg.me', '.ad-model-pick b', '.cx-chip-model', '[data-user-content]', 'svg text'].join(', ');
const MY_POST = 'Olá Chirp, teste 42 no celular';
const MY_DM = 'Oi, tudo bem?';

/* ------------------------------------------------------------------ code that runs in the page */

/** Small helpers in the page (window.__e2e), defined once per document. */
export function pageHelpers() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 10000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try { const v = fn(); if (v) return v; } catch { /* not yet */ }
      await wait(100);
    }
    return null;
  };
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const sheets = () => $$('.ad-scrim .ad-sheet').filter((s) => s.closest('.ad-scrim').classList.contains('in'));
  const topSheet = () => sheets().pop() || null;
  const sheetNamed = (label) => sheets().find((s) => s.getAttribute('aria-label') === label) || null;
  async function closeSheets() {
    for (let i = 0; i < 8; i++) {
      const s = topSheet();
      if (!s) break;
      s.querySelector('.ad-sheet-h .cx-ib')?.click();
      await wait(320);
    }
    for (const b of $$('.mxs-h .ibtn').reverse()) b.click();
    await until(() => !$('.ad-scrim'), 3000);
    return $$('.ad-scrim').length;
  }
  const choiceTitled = (root, title) => $$('.ad-choice', root).find((b) => b.querySelector('b')?.textContent.trim() === title) || null;
  return { wait, until, $, $$, sheets, topSheet, sheetNamed, closeSheets, choiceTitled };
}

/**
 * Measures the screen as it is now (real layout of the WebView): sideways scroll, text cut at the screen edge,
 * column boxes that scroll sideways, and line icons drawn in an unreadable color.
 * With `pseudo` it also lists raw keys and plain English on screen.
 */
function scanPage(opts) {
  const W = innerWidth;
  const theme = document.documentElement.dataset.theme;
  const out = { width: W, theme, sideways: false, cut: [], wideBoxes: [], icons: [], iconCount: 0, rawKeys: [], english: [], pseudoTexts: 0, texts: 0 };
  const visible = (el) => {
    if (!el || !el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity || 1) > 0.05;
  };
  const where = (el) => {
    const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 3).join('.')}` : '';
    const parent = el.parentElement && typeof el.parentElement.className === 'string' ? el.parentElement.className.trim().split(/\s+/)[0] : '';
    return `${parent ? `${parent} > ` : ''}${el.tagName.toLowerCase()}${cls}`;
  };
  const scrolls = (cs) => cs.overflowX === 'auto' || cs.overflowX === 'scroll';
  const clips = (cs) => scrolls(cs) || cs.overflowX === 'hidden' || cs.overflowX === 'clip';
  // a row meant to scroll sideways (chips, tabs), a table or code
  const sidewaysRow = (el, cs) => /^(PRE|TABLE|CODE)$/.test(el.tagName) || el.closest('pre, table, .cx-msg, .md')
    || ((cs.display === 'flex' || cs.display === 'inline-flex') && !cs.flexDirection.startsWith('column') && cs.flexWrap === 'nowrap')
    || (cs.display === 'grid' && cs.gridAutoFlow.startsWith('column'));

  out.sideways = document.documentElement.scrollWidth > W + 1 || document.body.scrollWidth > W + 1;
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('script, style, template, svg') || !visible(el)) continue;
    const cs = getComputedStyle(el);
    if (scrolls(cs) && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && !sidewaysRow(el, cs)) out.wideBoxes.push(`${where(el)} ${el.scrollWidth}>${el.clientWidth}`);
  }

  const parse = (c) => {
    const s = String(c || '').trim();
    let m = /^rgba?\(([^)]+)\)$/.exec(s);
    if (m) {
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? Number(x.slice(0, -1)) / 100 : Number(x)));
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    m = /^color\(srgb\s+([^)]+)\)$/.exec(s);
    if (m) {
      const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number);
      return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 };
    }
    if (/^#[0-9a-f]{6}$/i.test(s)) return { r: parseInt(s.slice(1, 3), 16), g: parseInt(s.slice(3, 5), 16), b: parseInt(s.slice(5, 7), 16), a: 1 };
    return null;
  };
  const blend = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const lum = (c) => {
    const f = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const contrast = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const backgroundOf = (el) => {
    const layers = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null; // a gradient or picture: not judged here
      const c = parse(cs.backgroundColor);
      if (c === null && cs.backgroundColor && !/transparent|rgba\(0, 0, 0, 0\)/.test(cs.backgroundColor)) return null;
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; }
    }
    let bg = parse(opts.pageBg[theme] || '#ffffff');
    for (const c of layers.reverse()) bg = blend(c, bg);
    return bg;
  };
  for (const svg of document.body.querySelectorAll('svg')) {
    if (!visible(svg) || svg.closest('[hidden]')) continue;
    if (svg.querySelector('linearGradient, radialGradient, image, text')) continue; // artwork with its own paint
    const shapes = [...svg.querySelectorAll('path, polygon, circle, rect, ellipse, line, polyline')];
    if (!shapes.length) continue;
    if (shapes.every((s) => (s.getAttribute('fill') || 'none') !== 'none' && !/currentcolor/i.test(s.getAttribute('fill')))) continue; // avatars and logos
    out.iconCount++;
    const problems = [];
    const bg = backgroundOf(svg);
    for (const s of shapes.slice(0, 4)) {
      const cs = getComputedStyle(s);
      const stroke = cs.stroke && cs.stroke !== 'none' ? parse(cs.stroke) : null;
      const fill = cs.fill && cs.fill !== 'none' ? parse(cs.fill) : null;
      const strokeW = parseFloat(cs.strokeWidth) || 0;
      if (fill && fill.r === 0 && fill.g === 0 && fill.b === 0 && fill.a > 0 && (!stroke || strokeW > 0) && !s.getAttribute('fill')) problems.push('default black fill');
      const paint = stroke && strokeW > 0 ? stroke : fill;
      if (!paint) continue;
      if (bg && paint.a > 0.2) {
        const c = contrast(blend(paint, bg), bg);
        if (c < 2) problems.push(`contrast ${c.toFixed(2)}`);
      }
    }
    if (problems.length) out.icons.push(`${where(svg.parentElement || svg)}: ${[...new Set(problems)].join(', ')}`);
  }

  const pseudoLetters = /[À-ſƀ-ɏḀ-ỿ⟦⟧]/;
  const data = opts.pseudo ? window.__e2ePseudo : null;
  const keySet = data ? new Set(data.keys) : null;
  const vocab = data ? new Set(data.vocab) : null;
  const enSet = data ? new Set(data.enValues) : null;
  const english = (s) => {
    const text = s.replace(/\s+/g, ' ').trim();
    if (!text || pseudoLetters.test(text)) return false;
    if (text.length >= 3 && enSet.has(text)) return true;
    const words = text.match(/[A-Za-z]{2,}/g) || [];
    const hits = words.filter((w) => w.length >= 4 && vocab.has(w.toLowerCase()));
    return hits.length >= 3 && hits.length / words.length >= 0.6;
  };
  const look = (text, el, kind) => {
    const s = String(text || '').trim();
    if (!s || !data) return;
    out.texts++;
    if (pseudoLetters.test(s)) out.pseudoTexts++;
    if (keySet.has(s)) out.rawKeys.push(`${where(el)} ${kind}: ${s}`);
    else if (english(s)) out.english.push(`${where(el)} ${kind}: ${s.slice(0, 100)}`);
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || el.closest('script, style, noscript, template') || !visible(el) || !n.nodeValue.trim()) continue;
    if (!el.closest(opts.userSel)) look(n.nodeValue, el, 'text');
    if (seen.has(el)) continue;
    seen.add(el);
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.right <= 0 || r.left >= W) continue;
    if (r.right <= W + 2 && r.left >= -2) continue;
    let inside = false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const pcs = getComputedStyle(p);
      if (clips(pcs)) { const pr = p.getBoundingClientRect(); if (pr.right <= W + 2 && pr.left >= -2) { inside = true; break; } }
    }
    if (!inside) out.cut.push(`${where(el)} ${Math.round(r.left)}..${Math.round(r.right)}: ${n.nodeValue.trim().slice(0, 50)}`);
  }
  if (data) {
    for (const el of document.body.querySelectorAll('[title], [aria-label], [placeholder], img[alt]')) {
      if (!visible(el) || el.closest(opts.userSel)) continue;
      for (const a of ['title', 'aria-label', 'placeholder', 'alt']) if (el.hasAttribute(a)) look(el.getAttribute(a), el, a);
    }
  }
  for (const k of ['cut', 'wideBoxes', 'icons', 'rawKeys', 'english']) out[k] = [...new Set(out[k])].slice(0, 12);
  return out;
}

/* ------------------------------------------------------------------ the screens and how to open them */

// Each opener runs in the page with the helpers and `t` (the app's own i18n) in scope, starting from the chat.
export const OPEN = {
  chat: 'return !!$(".cx-input");',
  settings: `$('.cx-head .ad-x[aria-label="' + t('android.settings.title') + '"]').click();
    return !!(await until(() => sheetNamed(t('android.settings.title'))?.querySelector('.ad-models'), 15000));`,
  hub: `$('.cx-head .ev-btn').click(); return !!(await until(() => $('.ev-hub [data-area=chirp]')));`,
  'light chirp': `$('.cx-head .ev-btn').click(); (await until(() => $('.ev-hub [data-area=chirp]'))).click();
    return !!(await until(() => $('.ev-light .ev-post')));`,
  'light message': `$('.cx-head .ev-btn').click(); (await until(() => $('.ev-hub [data-area=chirp]'))).click();
    (await until(() => $('.ev-light .ev-person'))).click(); return !!(await until(() => $('.ev-dm')));`,
  routines: `$('.cx-head .ev-btn').click(); (await until(() => $('.ev-hub [data-area=routines]'))).click();
    return !!(await until(() => sheetNamed(t('android.ev.connect.title'))));`,
  markets: `$('.cx-head .ev-btn').click(); (await until(() => $('.ev-hub [data-area=markets]'))).click();
    return !!(await until(() => sheetNamed(t('android.ev.connect.title'))));`,
  pair: `$('.cx-head .ev-btn').click(); (await until(() => $('.ev-hub [data-area=routines]'))).click();
    const s = await until(() => sheetNamed(t('android.ev.connect.title')));
    [...s.querySelectorAll('.cx-btn')].find((b) => b.textContent.trim() === t('android.ev.connect.pair'))?.click();
    return !!(await until(() => sheetNamed(t('android.pair.title'))?.querySelector('.ad-how')));`,
  look: `$('.cx-head .ev-btn').click(); (await until(() => $('.ev-hub [data-area=look]'))).click();
    return !!(await until(() => $('.ad-sheet [data-tx="android.ev.look.pick"]')));`
};

/* ------------------------------------------------------------------ the journeys */

/**
 * @param {{ page: (body: string, ms?: number) => Promise<any>, send: Function, record: Function, step: Function,
 *   sleep: (ms: number) => Promise<void>, out: string, apk: string, adbTry: Function, chatModelName: string }} ctx
 */
export async function runJourneys(ctx) {
  const { send, record, step, sleep, out, apk, adbTry } = ctx;
  const PRE = `window.__e2e ||= (${pageHelpers.toString()})();
    window.__e2eScan ||= ${scanPage.toString()};
    const { wait, until, $, $$, sheets, topSheet, sheetNamed, closeSheets, choiceTitled } = window.__e2e;
    const i18n = await import('/js/i18n.js'); const t = i18n.t;`;
  const page = (body, ms) => ctx.page(`${PRE}\n${body}`, ms);
  const shots = path.join(out, 'screens');
  fs.mkdirSync(shots, { recursive: true });

  /* ---------- screen size: DevTools device metrics, or the emulator's own display size */
  let sizeVia = 'devtools';
  const density = Number((adbTry('shell', 'wm', 'density').match(/(\d+)\s*$/) || [])[1]) || 420;
  async function setWidth(w) {
    if (sizeVia === 'devtools') {
      const r = await send('Emulation.setDeviceMetricsOverride', { width: w, height: HEIGHT, deviceScaleFactor: 2, mobile: true }, 15000).catch((e) => ({ error: { message: e.message } }));
      await sleep(250);
      const got = await page('return innerWidth;').catch(() => 0);
      if (!r.error && Math.abs(got - w) <= 1) return got;
      console.log(`device metrics through DevTools gave ${got} px for ${w} (${r.error?.message || 'no error'}); using wm size`);
      await send('Emulation.clearDeviceMetricsOverride', {}, 15000).catch(() => null);
      sizeVia = 'wm';
    }
    const k = density / 160;
    adbTry('shell', 'wm', 'size', `${Math.round(w * k)}x${Math.round(HEIGHT * k)}`);
    await sleep(1500);
    return page('return innerWidth;').catch(() => 0);
  }
  async function resetWidth() {
    if (sizeVia === 'devtools') await send('Emulation.clearDeviceMetricsOverride', {}, 15000).catch(() => null);
    else adbTry('shell', 'wm', 'size', 'reset');
    await sleep(500);
  }
  // the emulator's own screen (DevTools screenshots under device metrics come out tiled in a WebView)
  async function screenshot(name) {
    try { fs.writeFileSync(path.join(shots, `${name.replace(/[^a-z0-9-]+/gi, '-')}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 })); } catch { /* no screen */ }
  }
  const setTheme = (theme) => page(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}; await wait(200); return document.documentElement.dataset.theme;`);
  const scan = (pseudo = false) => page(`return window.__e2eScan(${JSON.stringify({ pageBg: PAGE_BG, userSel: USER_CONTENT, pseudo })});`);
  const open = async (name) => {
    await page('await closeSheets(); return true;');
    return page(OPEN[name] || 'return false;', 60000);
  };

  /** One screen at every width, light and dark. */
  const sweep = (name, o) => step(`layout: ${name}`, () => sweepScreen(name, o));
  async function sweepScreen(name, { opener = true } = {}) {
    const t0 = Date.now();
    const opened = opener ? await open(name) : true;
    if (!opened) { record(`layout: ${name}`, false, { error: 'the screen did not open', ms: Date.now() - t0 }); return; }
    const problems = [];
    let icons = 0;
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      for (const w of WIDTHS) {
        const got = await setWidth(w);
        const r = await scan();
        icons = Math.max(icons, r.iconCount);
        const at = `${theme} ${w}${got !== w ? `(${got})` : ''}`;
        if (r.sideways) problems.push(`${at}: the page scrolls sideways`);
        for (const k of ['cut', 'wideBoxes', 'icons']) for (const s of r[k]) problems.push(`${at} ${k}: ${s}`);
      }
      await resetWidth();
      await screenshot(`${name}-${theme}`);
    }
    await setTheme(await page('return localStorage.getItem("e2e.theme") || "light";'));
    const unique = [...new Set(problems)];
    record(`layout: ${name}`, unique.length === 0, { icons, problems: unique.slice(0, 20), count: unique.length, sizeVia, ms: Date.now() - t0 });
  }

  /* ---------- first run */
  await step('first run asks: this phone or the computer', async () => {
    const r = await page(`const s = await until(() => sheetNamed(t('android.welcome.title')), 30000);
      return { shown: !!s, choices: s ? $$('.ad-choice b', s).map((b) => b.textContent.trim()) : [] };`);
    record('first run asks: this phone or the computer', r.shown && r.choices.length === 2, r);
  });
  await sweep('first run', { opener: false });
  await step('this phone is chosen', async () => {
    const r = await page(`const s = sheetNamed(t('android.welcome.title'));
      if (!s) return { error: 'no welcome sheet' };
      choiceTitled(s, t('android.mode.local')).click();
      await until(() => !sheetNamed(t('android.welcome.title')), 8000);
      await wait(1500);
      const left = sheets().map((x) => x.getAttribute('aria-label'));
      await closeSheets();
      return { left };`);
    record('this phone is chosen', !r.error, r);
  });

  /* ---------- chat: a plain download state without the model, an answer with it */
  await step('chat says which model to download', async () => {
    const r = await page(`await until(() => $('.cx-status-t'), 15000);
      await wait(1000);
      const st = $('.cx-status');
      return { ready: st?.dataset.ready, label: $('.cx-status-t')?.textContent || '', action: st?.querySelector('.cx-btn')?.textContent || '' };`);
    const downloadState = r.ready === '0' && r.label.length > 10 && /\d/.test(r.label) && r.action.length > 0;
    record('chat says which model to download', downloadState || r.ready === '1', { ...r, note: r.ready === '1' ? 'the model the phone picked is already on it' : undefined });
  });
  // Without the model a message does not fail silently: plain words, Try again, and a way out (download or connect).
  await step('a message without the model says what to do (download or connect)', async () => {
    const name = 'a message without the model says what to do (download or connect)';
    const r = await page(`if ($('.cx-status')?.dataset.ready === '1') return { skipped: 'the model the phone picked is already on it' };
      const errs = $$('.cx-errbox').length;
      const input = $('.cx-input');
      input.focus(); input.value = 'hello';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(200); $('.cx-send').click();
      await until(() => $$('.cx-errbox').length > errs, 20000);
      const box = $$('.cx-errbox').pop();
      if (!box) return { error: 'no error box' };
      const buttons = $$('.cx-errrow button', box);
      let sheet = null;
      if (buttons[1]) {
        buttons[1].click();
        const s = await until(() => sheetNamed(t('android.ready.title')), 5000);
        sheet = s ? $$('button', s).map((b) => b.textContent.trim()).filter(Boolean) : null;
      }
      await closeSheets();
      return { text: box.querySelector('p')?.textContent || '', want: t('android.err.needModel'), buttons: buttons.map((b) => b.textContent.trim()), sheet };`);
    if (r.skipped) { record(name, true, { note: r.skipped }); return; }
    record(name, !r.error && r.text === r.want && r.buttons.length >= 2 && (r.sheet || []).length >= 2, r);
  });
  await step('the model pushed by the test is picked in Settings', async () => {
    const r = await page(`$('.cx-head .ad-x[aria-label="' + t('android.settings.title') + '"]').click();
      const s = await until(() => sheetNamed(t('android.settings.title'))?.querySelector('.ad-models'), 15000);
      if (!s) return { error: 'no model list in Settings' };
      const pick = $$('.ad-model-pick', s).find((b) => b.querySelector('b')?.textContent.trim() === ${JSON.stringify(ctx.chatModelName)});
      if (!pick) return { error: 'the model is not in the list', models: $$('.ad-model-pick b', s).map((b) => b.textContent) };
      pick.click();
      await wait(1200);
      await closeSheets();
      const ok = await until(() => $('.cx-status')?.dataset.ready === '1', 30000);
      return { ready: !!ok, label: $('.cx-status-t')?.textContent || '' };`);
    record('the model pushed by the test is picked in Settings', !!r.ready, r);
  });
  await step('a question typed in the chat is answered on the phone', async () => {
    const t0 = Date.now();
    await page(`const input = $('.cx-input');
      input.focus(); input.value = 'What is the capital of France? Answer with one word.';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(200); $('.cx-send').click(); return true;`);
    let last = '';
    let same = 0;
    let r = null;
    for (let i = 0; i < 480 && same < 5; i++) {
      await sleep(1000);
      r = await page(`const a = $$('.cx-msg.cx-a').pop();
        return { text: a?.querySelector('.cx-body')?.innerText || a?.innerText || '', error: !!a?.classList.contains('cx-err'), busy: !!$('.cx-send')?.classList.contains('busy') };`).catch(() => null);
      if (!r) continue;
      if (r.text && r.text === last && !r.busy) same++; else same = 0;
      last = r.text;
    }
    const text = (r?.text || '').trim();
    record('a question typed in the chat is answered on the phone', text.length > 0 && !r?.error, { answer: text.slice(0, 300), paris: /paris/i.test(text), ms: Date.now() - t0 });
    record('the answer in the chat is right (Paris)', /paris/i.test(text), { answer: text.slice(0, 120), note: 'the small model answered something else' }, { soft: true });
  });
  await sweep('chat');

  // A picture asked in the chat goes to the paired computer (a stand-in one here, window.__hdTest) and shows in the chat.
  await step('a picture asked in the chat is made by the paired computer and shown', async () => {
    const r = await page(`await closeSheets();
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const g = c.getContext('2d'); g.fillStyle = '#c0392b'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#27ae60'; g.fillRect(16, 16, 32, 32);
      const png = c.toDataURL('image/png');
      let asked = null;
      if (!window.__hdTest) return { error: 'no test hook' };
      window.__hdTest.computer({
        status: async () => ({ ready: true, model: 'stand-in computer', canImage: true, canSee: true }),
        chat: async () => ({ text: 'ok' }),
        image: async ({ prompt }) => { asked = prompt; await wait(400); return { mime: 'image/png', data: png.split(',')[1], url: png }; },
        stop() {}
      });
      const imgs = $$('.cx-msg.cx-a img').length;
      const input = $('.cx-input');
      input.focus(); input.value = 'a red apple on a wooden table';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      $('.cx-tool-btn').click();
      const item = await until(() => $$('.cx-tool').find((b) => b.querySelector('.cx-tool-t')?.textContent === t('cx.tool.image')), 5000);
      if (!item) { window.__hdTest.computer(null); return { error: 'no image tool in the menu' }; }
      item.click();
      const img = await until(() => $$('.cx-msg.cx-a img').length > imgs && $$('.cx-msg.cx-a img').pop(), 30000);
      if (img && !img.complete) await img.decode().catch(() => {});
      const out = { asked, shown: !!img, src: img ? img.src.slice(0, 22) : '', w: img?.naturalWidth || 0, box: img ? Math.round(img.getBoundingClientRect().width) : 0 };
      window.__hdTest.computer(null);
      return out;`, 60000);
    record('a picture asked in the chat is made by the paired computer and shown', !r.error && r.asked === 'a red apple on a wooden table' && r.shown && r.src.startsWith('data:image/png') && r.w === 64 && r.box > 0, r);
  });

  /* ---------- theme */
  await step('Settings > Look switches dark and light', async () => {
    const r = await page(`await closeSheets();
      $('.cx-head .ad-x[aria-label="' + t('android.settings.title') + '"]').click();
      const s = await until(() => sheetNamed(t('android.settings.title'))?.querySelector('.ad-models'), 15000);
      const look = $$('.ad-sec', s).find((x) => x.querySelector('h3')?.textContent.trim() === t('android.settings.look'));
      choiceTitled(look, t('android.theme.dark')).click(); await wait(400);
      const dark = document.documentElement.dataset.theme;
      const darkBg = getComputedStyle(document.body).backgroundColor;
      choiceTitled(look, t('android.theme.light')).click(); await wait(400);
      const light = document.documentElement.dataset.theme;
      const lightBg = getComputedStyle(document.body).backgroundColor;
      localStorage.setItem('e2e.theme', 'light');
      await closeSheets();
      return { dark, light, darkBg, lightBg };`);
    record('Settings > Look switches dark and light', r.dark === 'dark' && r.light === 'light' && r.darkBg !== r.lightBg, r);
  });

  /* ---------- the header menu: light Chirp, Routines, Markets, look at this screen */
  await step('the header menu lists Chirp, Routines, Markets and look at this screen', async () => {
    const r = await page(`await closeSheets(); await (async () => { ${OPEN.hub} })();
      return { areas: $$('.ev-hub [data-area]').map((b) => b.dataset.area), states: $$('.ev-hub [data-area]').map((b) => b.className) };`);
    const want = ['chirp', 'routines', 'markets', 'look'];
    record('the header menu lists Chirp, Routines, Markets and look at this screen', want.every((a) => r.areas.includes(a)), r);
  });
  await step('light Chirp offline: posts, our post, a like and a reply', async () => {
    const r = await page(`await closeSheets(); await (async () => { ${OPEN['light chirp']} })();
      const root = $('.ev-light');
      const first = $$('.ev-post', root).map((p) => p.querySelector('.ev-text')?.textContent || '');
      const raw = first.filter((x) => /^android\\./.test(x));
      const area = $('textarea', root);
      area.value = ${JSON.stringify(MY_POST)}; area.dispatchEvent(new Event('input', { bubbles: true }));
      $('.ev-compose .cx-btn', root).click(); await wait(300);
      const mine = () => $$('.ev-post', $('.ev-light')).find((p) => p.textContent.includes(${JSON.stringify(MY_POST)}));
      const posted = !!mine();
      const like = $('.ev-like', $('.ev-light')); const before = like?.getAttribute('aria-pressed');
      like?.click(); await wait(200);
      const after = $('.ev-like', $('.ev-light'))?.getAttribute('aria-pressed');
      // the cast answers a few minutes later: the page clock is moved 6 minutes ahead (only in this page)
      window.__e2eRealNow ||= Date.now;
      const real = window.__e2eRealNow;
      Date.now = () => real.call(Date) + 6 * 60000;
      await closeSheets();
      await (async () => { ${OPEN['light chirp']} })();
      const replies = mine() ? $$('.ev-reply', mine()).map((x) => x.textContent.trim()) : [];
      return { posts: first.length, sample: first.slice(0, 2), raw, posted, likedBefore: before, likedAfter: after, replies,
        banner: $('.ev-light .ev-banner')?.textContent.trim().slice(0, 80) || '' };`);
    record('light Chirp offline: posts, our post, a like and a reply',
      r.posts >= 4 && !r.raw.length && r.posted && r.likedBefore !== r.likedAfter && r.replies.length >= 1 && !r.replies.some((x) => /android\.ev/.test(x)) && !!r.banner, r);
  });
  await step('light Chirp offline: a direct message gets an answer', async () => {
    const r = await page(`await closeSheets(); await (async () => { ${OPEN['light message']} })();
      const s = await until(() => $('.ev-dm')?.closest('.ad-sheet'));
      const input = $('.ad-row input', s);
      input.value = ${JSON.stringify(MY_DM)};
      [...s.querySelectorAll('.ad-row .cx-btn')].pop().click(); await wait(300);
      const mine = $$('.ev-msg.me', s).length;
      const real = window.__e2eRealNow || Date.now;
      Date.now = () => real.call(Date) + 9 * 60000;
      s.querySelector('.ad-sheet-h .cx-ib').click(); await wait(500);
      (await until(() => $('.ev-light .ev-person'))).click();
      await until(() => $('.ev-dm'));
      const thread = $$('.ev-dm .ev-msg').map((m) => ({ me: m.classList.contains('me'), text: m.textContent.trim() }));
      return { mine, thread };`);
    const answer = (r.thread || []).find((m) => !m.me);
    record('light Chirp offline: a direct message gets an answer', r.mine >= 1 && !!answer && !/android\.ev/.test(answer.text), r);
  });
  await sweep('light chirp');
  await sweep('light message');
  await page('if (window.__e2eRealNow) Date.now = window.__e2eRealNow; await closeSheets(); return true;');
  for (const area of ['routines', 'markets']) {
    await step(`${area} offline shows the connect page`, async () => {
      const r = await page(`await closeSheets(); await (async () => { ${OPEN[area]} })();
        const s = await until(() => sheetNamed(t('android.ev.connect.title')));
        return { shown: !!s, body: s?.querySelector('.ad-sheet-b p')?.textContent.trim() || '', buttons: s ? $$('.cx-btn', s).map((b) => b.textContent.trim()) : [] };`);
      record(`${area} offline shows the connect page`, r.shown && r.body.length > 10 && r.buttons.length >= 1, r);
    });
  }
  await step('the connect page opens pairing', async () => {
    const ok = await open('pair');
    record('the connect page opens pairing', !!ok, {});
  });
  for (const name of ['settings', 'hub', 'routines', 'markets', 'pair', 'look']) await sweep(name);

  /* ---------- pseudo-locale */
  await step('pseudo-locale on every screen', async () => {
    const t0 = Date.now();
    const unzip = (f) => JSON.parse(execFileSync('unzip', ['-p', apk, `assets/public/i18n/${f}`], { encoding: 'utf8', maxBuffer: 64 << 20 }));
    const en = unzip('en.json');
    const kept = unzip('pt-BR.json');
    const gen = await import(pathToFileURL(path.join(REPO, 'scripts', 'pseudo-i18n.mjs')).href);
    const { LOCALES } = await import(pathToFileURL(path.join(REPO, 'i18n', 'index.js')).href);
    const table = gen.pseudoTable(en);
    const data = {
      keys: Object.keys(en),
      vocab: [...gen.englishVocabulary(en, kept, ['HiveDesk', 'Chirp', 'Favo', ...LOCALES.map((l) => l.name)])],
      enValues: [...new Set(Object.entries(en).filter(([k, v]) => typeof v === 'string' && kept[k] !== v && !/\{/.test(v)).map(([, v]) => v.trim()))]
    };
    fs.writeFileSync(path.join(out, 'pseudo-i18n.json'), JSON.stringify(table));
    const on = await page(`window.__e2ePseudo = ${JSON.stringify(data)};
      window.__e2ePseudoTable = ${JSON.stringify(table)};
      window.__e2eFetch ||= window.fetch;
      window.fetch = (u, o) => String(u?.url || u).includes('/i18n/pt-BR.json')
        ? Promise.resolve(new Response(JSON.stringify(window.__e2ePseudoTable), { status: 200, headers: { 'content-type': 'application/json' } }))
        : window.__e2eFetch(u, o);
      await closeSheets();
      await i18n.setLocale('pt-BR', { save: false });
      await wait(800);
      return document.body.innerText.includes('\\u27e6');`, 120000);
    const problems = [];
    const seen = {};
    if (!on) problems.push('the pseudo-locale did not reach the page');
    for (const name of ['chat', 'settings', 'hub', 'light chirp', 'light message', 'routines', 'markets', 'pair', 'look']) {
      if (!(await open(name))) { problems.push(`${name}: did not open`); continue; }
      for (const w of [320, 412]) {
        const got = await setWidth(w);
        const r = await scan(true);
        seen[`${name} ${w}`] = { texts: r.texts, pseudo: r.pseudoTexts };
        const at = `${name} ${w}${got !== w ? `(${got})` : ''}`;
        if (r.sideways) problems.push(`${at}: the page scrolls sideways`);
        for (const k of ['rawKeys', 'english', 'cut', 'wideBoxes']) for (const s of r[k]) problems.push(`${at} ${k}: ${s}`);
      }
      await resetWidth();
      await screenshot(`pseudo-${name}`);
    }
    await page(`await closeSheets(); await i18n.setLocale('en', { save: false }); if (window.__e2eFetch) window.fetch = window.__e2eFetch; return true;`, 120000);
    const unique = [...new Set(problems)];
    record('pseudo-locale on every screen', unique.length === 0, { problems: unique.slice(0, 30), count: unique.length, screens: seen, ms: Date.now() - t0 });
  });
}
