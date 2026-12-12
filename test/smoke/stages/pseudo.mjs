// Smoke stage "pseudo": every view of the PACKAGED app in a pseudo-locale, in Chrome.
// The pseudo-locale is made from the packaged i18n/en.json by scripts/pseudo-i18n.mjs (accented, every vowel twice,
// between the markers U+27E6 and U+27E7). It is test only: a separate browser context serves it in place of
// /i18n/pt-BR.json (page.route), so nothing is saved and the app's languages stay the same. The context is 1280x720.
// Views: the chat, the city, the office, the desktop, and every window type the desktop registers (read from the
// packaged wm.js at run time, through the same route), each with the onboarding and model dialogs closed.
// For each view the stage asserts:
//   no raw keys        no text or label (title, aria-label, placeholder, alt) equal to an i18n key;
//   no English         no text or label that is an English message, or three or more English words of the app's
//                      messages with no pseudo letter (what the person types and the answers are not counted);
//   no overflow        the page does not scroll sideways, no text leaves the screen, and no button, tab,
//                      label or heading cuts its text without an ellipsis.
// Windows that cannot open without an argument (an editor needs a file) are listed, not failed: the "views"
// stage already checks that windows open.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { tools, openPage } from '../lib/stage.mjs';

const REPLACED = 'pt-BR';
// what the person typed or the assistant wrote is not app text
const USER_CONTENT = ['.cx-body', '.cx-msg', '.cx-item-t', '.cx-item-b', 'textarea', 'input', 'select', 'pre', 'code', '[contenteditable]',
  '.cm-editor', '.cm-content', '.md', '.markdown', '.fl-name', '.file-name', '.term', '.xterm', '[data-user-content]', 'iframe', 'svg text',
  // what the crew wrote while it worked (task notes, check findings in the crew chat) is job output, not app text
  '.task-n', '.win[data-type=chat] li',
  // names that stay as they are in every language (model names, file paths: translate="no") and content written in
  // a declared language (the crew's English prompt library, an extension's own description: lang="en")
  '[translate=no]', 'body [lang]'].join(', ');
// the names of the crew members are names, the same in every language
const NAMES = ['Mel', 'Dev', 'Designer', 'QA', 'Writer', 'Chat'];

/** Runs in the page: every finding of one view (or of one window, when root is given). */
function scanScript() {
  return `window.__smkScan = (rootSel) => {
    const { keys, vocab, enValues, userSel } = window.__smkData;
    const pseudoLetters = /[\\u00c0-\\u017f\\u0180-\\u024f\\u1e00-\\u1eff\\u27e6\\u27e7]/;
    const keySet = new Set(keys), vocabSet = new Set(vocab), enSet = new Set(enValues);
    const root = rootSel ? document.querySelector(rootSel) : document.body;
    const out = { rawKeys: [], english: [], offscreen: [], clipped: [], sideways: false, texts: 0 };
    if (!root) return out;
    const visible = (el) => { if (!el || !el.getClientRects().length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity || 1) > 0.05; };
    const where = (el) => { const id = el.id ? '#' + el.id : ''; const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : ''; const win = el.closest('.win')?.dataset.type; return (win ? '[' + win + '] ' : '') + el.tagName.toLowerCase() + id + cls; };
    const english = (s) => {
      const text = s.replace(/\\s+/g, ' ').trim();
      if (!text || pseudoLetters.test(text)) return false;
      // markup or code shown from a file is content
      if (/<[a-z!\/][^>]*>/i.test(text)) return false;
      if (text.length >= 3 && enSet.has(text)) return true;
      const words = text.match(/[A-Za-z]{2,}/g) || [];
      const hits = words.filter((w) => w.length >= 4 && vocabSet.has(w.toLowerCase()));
      return hits.length >= 3 && hits.length / words.length >= 0.6;
    };
    const look = (text, el, kind) => {
      const s = String(text || '').trim();
      if (!s) return;
      out.texts++;
      if (keySet.has(s)) out.rawKeys.push(where(el) + ' ' + kind + ': ' + s);
      else if (english(s)) out.english.push(where(el) + ' ' + kind + ': ' + s.slice(0, 100));
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || el.closest(userSel) || el.closest('script, style, noscript, template') || !visible(el)) continue;
      look(n.nodeValue, el, 'text');
      if (!seen.has(el) && n.nodeValue.trim()) {
        seen.add(el);
        const r = el.getBoundingClientRect();
        let scroller = false;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if (ox === 'auto' || ox === 'scroll') { scroller = true; break; } }
        // a box moved wholly off the left edge on purpose (a skip link until it gets focus) is hidden, not cut
        if (!scroller && r.width > 0 && r.right > 0 && (r.right > innerWidth + 2 || r.left < -2)) out.offscreen.push(where(el) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ': ' + n.nodeValue.trim().slice(0, 60));
      }
    }
    for (const el of root.querySelectorAll('[title], [aria-label], [placeholder], img[alt]')) {
      if (el.closest('script, style') || el.closest('[translate=no], body [lang]') || !visible(el)) continue;
      for (const a of ['title', 'aria-label', 'placeholder', 'alt']) if (el.hasAttribute(a)) look(el.getAttribute(a), el, a);
    }
    for (const el of root.querySelectorAll('button, [role=tab], [role=button], [role=menuitem], label, h1, h2, h3, h4, th, .chip, .btn')) {
      if (!visible(el) || el.closest(userSel)) continue;
      const cs = getComputedStyle(el);
      const text = (el.innerText || '').trim();
      if (!text) continue;
      if (el.scrollWidth > el.clientWidth + 4 && el.clientWidth > 0 && /hidden|clip/.test(cs.overflowX) && cs.textOverflow !== 'ellipsis')
        out.clipped.push(where(el) + ' ' + el.scrollWidth + '>' + el.clientWidth + ': ' + text.slice(0, 60));
    }
    out.sideways = document.documentElement.scrollWidth > innerWidth + 1;
    return out;
  };`;
}

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const { page: chat, why } = await openPage(ctx);
  if (!chat) fail(`the pseudo-locale needs the app in Chrome: ${why}`);
  const gen = await import(pathToFileURL(path.join(ctx.repo, 'scripts', 'pseudo-i18n.mjs')).href);
  const en = JSON.parse(fs.readFileSync(path.join(ctx.app, 'i18n', 'en.json'), 'utf8'));
  const kept = JSON.parse(fs.readFileSync(path.join(ctx.app, 'i18n', `${REPLACED}.json`), 'utf8'));
  const { LOCALES } = await import(pathToFileURL(path.join(ctx.app, 'i18n', 'index.js')).href);
  const table = gen.pseudoTable(en);
  const keys = Object.keys(en);
  const vocab = [...gen.englishVocabulary(en, kept, ['HiveDesk', ...LOCALES.map((l) => l.name)])];
  const enValues = [...new Set(Object.entries(en).filter(([k, v]) => typeof v === 'string' && kept[k] !== v && !/\{/.test(v)).map(([, v]) => v.trim()).filter((v) => !NAMES.includes(v)))];
  fs.writeFileSync(path.join(ctx.out, 'pseudo-i18n.json'), JSON.stringify(table, null, 2));

  const url = new URL(chat.url());
  const base = `${url.protocol}//${url.host}`;
  const token = url.searchParams.get('t') || await chat.evaluate(async () => (await import('/js/net.js')).token).catch(() => '');
  const browser = chat.context().browser();
  if (!browser) fail('no browser to open a separate context for the pseudo-locale');
  const context = await browser.newContext({ locale: REPLACED, viewport: { width: 1280, height: 720 } });
  const detail = { messages: keys.length, vocabulary: vocab.length, views: {}, windows: {}, notOpened: {} };
  const problems = [];
  try {
    await context.route(`**/i18n/${REPLACED}.json*`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(table) }));
    // the list of window types, read from the packaged wm.js as served (test only, the file is not changed)
    await context.route('**/js/wm.js*', async (route) => {
      const res = await route.fetch();
      const text = await res.text();
      await route.fulfill({ response: res, body: `${text}\nexport const __smokeTypes = () => [...types.keys()];\n` });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message.split('\n')[0]));
    const go = async (mode, view) => {
      await page.goto(`${base}/?t=${token}${view ? `&view=${view}` : ''}`, { waitUntil: 'domcontentloaded' });
      await page.evaluate((m) => localStorage.setItem('hivedesk.mode', m), mode);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__hiveBooted === true, null, { timeout: 90000 });
      await page.evaluate(async (code) => { const i = await import('/js/i18n.js'); if (i.locale() !== code) await i.setLocale(code, { save: false }); }, REPLACED);
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(1200);
      await closeDialogs(page);
      await page.evaluate(scanScript());
      await page.evaluate((data) => { window.__smkData = data; }, { keys, vocab, enValues, userSel: USER_CONTENT });
    };
    const scan = (rootSel) => page.evaluate((r) => window.__smkScan(r), rootSel);
    const note = (name, r, bucket) => {
      bucket[name] = { texts: r.texts, rawKeys: r.rawKeys.length, english: r.english.length, offscreen: r.offscreen.length, clipped: r.clipped.length, sideways: r.sideways };
      if (!r.texts) problems.push(`${name}: no text at all on screen`);
      for (const k of ['rawKeys', 'english', 'offscreen', 'clipped']) for (const s of r[k].slice(0, 6)) problems.push(`${name} ${k}: ${s}`);
      if (r.sideways) problems.push(`${name}: the page scrolls sideways`);
    };

    await go('chat');
    const pseudoOn = await page.evaluate(() => document.body.innerText.includes('⟦'));
    if (!pseudoOn) fail('the pseudo-locale did not reach the page (no marker on screen after setLocale)');
    note('chat', await scan(null), detail.views);
    await page.screenshot({ path: path.join(ctx.out, 'pseudo-chat.png') }).catch(() => {});
    for (const v of ['city', 'office', 'desktop']) {
      await go('dev', v);
      note(v, await scan(null), detail.views);
      await page.screenshot({ path: path.join(ctx.out, `pseudo-${v}.png`) }).catch(() => {});
    }
    // every window type, on the desktop
    const types = await page.evaluate(async () => (await import('/js/wm.js')).__smokeTypes?.() || null);
    if (!types?.length) fail('could not read the window types from wm.js');
    detail.windowTypes = types.length;
    for (const type of types) {
      const r = await page.evaluate(async (type) => {
        const wm = await import('/js/wm.js');
        try {
          const w = wm.open(type);
          if (!w) return { opened: false, why: 'open returned nothing' };
          await new Promise((res) => setTimeout(res, 900));
          return { opened: true, id: w.id || document.querySelector(`.win[data-type="${type}"]`)?.dataset.id };
        } catch (err) { return { opened: false, why: String(err?.message || err).slice(0, 160) }; }
      }, type);
      if (!r.opened) { detail.notOpened[type] = r.why; continue; }
      await closeDialogs(page);
      const sel = `.win[data-type="${type}"]`;
      const has = await page.$(sel);
      const found = await scan(has ? sel : null);
      // a window made for one thing (one crew member, one file) is empty when opened bare: it needs an argument
      if (!found.texts) { detail.notOpened[type] = 'empty when opened without an argument'; if (r.id) await page.evaluate(async (id) => { (await import('/js/wm.js')).close(id); }, r.id).catch(() => {}); continue; }
      note(type, found, detail.windows);
      // the window title bar and the page around it
      await page.screenshot({ path: path.join(ctx.out, `pseudo-win-${type}.png`) }).catch(() => {});
      if (r.id) await page.evaluate(async (id) => { (await import('/js/wm.js')).close(id); }, r.id).catch(() => {});
      await page.waitForTimeout(200);
    }
    detail.pageErrors = errors.slice(0, 10);
  } finally {
    await context.close().catch(() => {});
  }
  detail.problems = problems.slice(0, 80);
  if (problems.length) fail(`${problems.length} pseudo-locale problems: ${problems.slice(0, 25).join(' | ').slice(0, 2500)}`, detail);
  ctx.log(`${Object.keys(detail.views).length} views and ${Object.keys(detail.windows).length} windows clean in the pseudo-locale (${Object.keys(detail.notOpened).length} windows need an argument)`);
  return { ok: true, detail };
}

/** The first run choice and other modal dialogs, closed the way a person would. */
async function closeDialogs(page) {
  for (let i = 0; i < 3; i++) {
    const open = await page.evaluate(() => [...document.querySelectorAll('.ob-scrim, .hd-scrim, [role=dialog][aria-modal=true]')].some((e) => e.getClientRects().length)).catch(() => false);
    if (!open) return;
    await page.locator('.ob-card[data-p="all"]').click({ timeout: 1500 }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(400);
  }
}
