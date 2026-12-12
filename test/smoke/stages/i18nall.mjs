// Smoke stage "i18nall": all 10 languages of the PACKAGED app switched one after another in the same page, in
// Chrome, without a reload or a restart (ui/js/i18n.js setLocale, what Settings does). For each main view (the
// chat, and in Dev mode the city, the office and the desktop) and each language:
//   applied      html[lang] follows, and the app's own strings on screen change to that language;
//   no raw keys  no visible text or label (title, aria-label, placeholder, alt) is an i18n key;
//   no English   no visible text or label is an English message whose translation in that language is
//                different (texts the person or the assistant wrote are not counted; a word that is the same in
//                both languages, like "OK", is not English);
// and, in each language, through the app's own formatter:
//   plurals      every message with {count, plural, ...} and no other placeholder, for 0, 1, 2, 3, 5, 11, 21,
//                22, 25 and 1000, gives the branch Intl.PluralRules of that language picks, with the number
//                written the local way, and no "{", "}" or "#" left;
//   dates        fmtDate, fmtDateTime and fmtNumber write what Intl writes for that language (and differ between
//                en, de and ja, so the locale is really used).
// The language the run started in is put back.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { tools, openPage } from '../lib/stage.mjs';
import { appAddress, viewContext, openView, closeDialogs } from '../lib/ui.mjs';

const USER_CONTENT = ['.cx-body', '.cx-msg', '.cx-item-t', '.cx-item-b', 'textarea', 'input', 'select', 'pre', 'code', '[contenteditable]',
  '.cm-editor', '.md', '.markdown', '.fl-name', '.file-name', '.term', '.xterm', '[data-user-content]', 'iframe', 'svg text', '.task-n', '.win[data-type=chat] li',
  // the language picker lists every language by its own name
  '[data-lang-list]', '.lang-list', 'option'].join(', ');
const COUNTS = [0, 1, 2, 3, 5, 11, 21, 22, 25, 1000];

/** The branches of the first {count, plural, ...} of a message: { head, options, tail } or null. */
export function pluralParts(msg) {
  const start = msg.indexOf('{count, plural,');
  if (start < 0) return null;
  let depth = 0;
  let end = -1;
  for (let i = start; i < msg.length; i++) {
    if (msg[i] === '{') depth++;
    else if (msg[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0) return null;
  const body = msg.slice(start + '{count, plural,'.length, end);
  const options = {};
  const re = /\s*(=\d+|zero|one|two|few|many|other)\s*\{/g;
  let m;
  while ((m = re.exec(body))) {
    let d = 1;
    let j = re.lastIndex;
    for (; j < body.length && d > 0; j++) { if (body[j] === '{') d++; else if (body[j] === '}') d--; }
    options[m[1]] = body.slice(re.lastIndex, j - 1);
    re.lastIndex = j;
  }
  return { head: msg.slice(0, start), options, tail: msg.slice(end + 1) };
}

/** A message with one {count, plural, ...} and no other placeholder, plural or select. */
export function onlyCount(msg) {
  if (typeof msg !== 'string' || (msg.match(/, (plural|select),/g) || []).length !== 1) return false;
  const p = pluralParts(msg);
  if (!p || !p.options.other) return false;
  const rest = [p.head, p.tail, ...Object.values(p.options)].join(' ');
  return !/\{(?!count\})[^}]*\}/.test(rest);
}

/** What a plural message must read for n in a locale (only for messages whose one placeholder is count). */
export function expectPlural(msg, locale, n) {
  const p = pluralParts(msg);
  const num0 = new Intl.NumberFormat(locale).format(n);
  // languages without plural forms (ja, ko, zh) write the number in a plain {count}
  if (!p) return /^[^{}]*(\{count\}[^{}]*)+$/.test(msg) ? msg.replace(/\{count\}/g, num0) : null;
  const branch = p.options[`=${n}`] ?? p.options[new Intl.PluralRules(locale).select(n)] ?? p.options.other ?? '';
  const num = new Intl.NumberFormat(locale).format(n);
  return (p.head + branch.replace(/#/g, num) + p.tail).replace(/\{count\}/g, num);
}

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const { page: chat, why } = await openPage(ctx);
  if (!chat) fail(`switching languages needs the app page in Chrome: ${why}`);
  const { LOCALES } = await import(pathToFileURL(path.join(ctx.app, 'i18n', 'index.js')).href);
  const codes = LOCALES.map((l) => l.code);
  const read = (c) => JSON.parse(fs.readFileSync(path.join(ctx.app, 'i18n', `${c}.json`), 'utf8'));
  const en = read('en');
  const keys = Object.keys(en);
  const byLocale = Object.fromEntries(codes.map((c) => [c, read(c)]));
  // per language: the English strings that must not show (translated to something else there)
  const english = {};
  for (const c of codes) {
    if (c === 'en') { english[c] = []; continue; }
    const loc = byLocale[c];
    const own = new Set(Object.values(loc).filter((v) => typeof v === 'string').map((v) => v.trim()));
    english[c] = [...new Set(keys.filter((k) => typeof en[k] === 'string' && loc[k] && loc[k] !== en[k] && !/[{<]/.test(en[k]) && en[k].trim().length >= 3)
      .map((k) => en[k].trim()).filter((v) => !own.has(v)))];
  }
  const plurals = keys.filter((k) => onlyCount(en[k]));

  const at = await appAddress(chat);
  const context = await viewContext(chat, { width: 1280, height: 800, lang: 'en' });
  const detail = { languages: codes.length, views: {}, plurals: { messages: plurals.length, checked: 0 }, dates: {} };
  const problems = [];
  const englishAll = new Set();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message.split('\n')[0]));
    const views = [['chat', null], ['dev', 'city'], ['dev', 'office'], ['dev', 'desktop']];
    for (const [mode, view] of views) {
      const name = view || 'chat';
      await openView(page, at, mode, view);
      detail.views[name] = {};
      let before = null;
      for (const code of codes) {
        await page.evaluate(async (code) => { const i = await import('/js/i18n.js'); await i.setLocale(code, { save: false }); }, code);
        await page.waitForTimeout(500);
        await closeDialogs(page);
        const r = await page.evaluate(({ keys, english, userSel }) => {
          const keySet = new Set(keys);
          const enSet = new Set(english);
          const out = { lang: document.documentElement.lang, raw: [], english: [], sample: '' };
          const vis = (el) => { if (!el.getClientRects().length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity || 1) > 0.05; };
          const where = (el) => { const win = el.closest('.win')?.dataset.type; const c = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''; return (win ? `[${win}] ` : '') + el.tagName.toLowerCase() + (c ? '.' + c : ''); };
          const look = (s, el, kind) => {
            const v = String(s || '').replace(/\s+/g, ' ').trim();
            if (!v) return;
            if (keySet.has(v)) out.raw.push(`${where(el)} ${kind}: ${v}`);
            else if (enSet.has(v)) out.english.push(`${where(el)} ${kind}: ${v.slice(0, 80)}`);
          };
          const texts = [];
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode(); n; n = w.nextNode()) {
            const el = n.parentElement;
            if (!el || el.closest(userSel) || el.closest('script, style, noscript, template') || !vis(el)) continue;
            look(n.nodeValue, el, 'text');
            if (n.nodeValue.trim()) texts.push(n.nodeValue.trim());
          }
          for (const el of document.body.querySelectorAll('[title], [aria-label], [placeholder], img[alt]')) {
            if (el.closest(userSel) || !vis(el)) continue;
            for (const a of ['title', 'aria-label', 'placeholder', 'alt']) if (el.hasAttribute(a)) look(el.getAttribute(a), el, a);
          }
          out.sample = texts.join(' | ').slice(0, 4000);
          return out;
        }, { keys, english: english[code], userSel: USER_CONTENT });
        detail.views[name][code] = { raw: r.raw.length, english: r.english.length };
        if (r.lang !== code) problems.push(`${name} ${code}: html lang is ${r.lang}`);
        for (const s of r.raw.slice(0, 5)) problems.push(`${name} ${code} raw key: ${s}`);
        for (const s of r.english.slice(0, 5)) problems.push(`${name} ${code} English: ${s}`);
        // every distinct English text of every view once, so one run lists all there is to fix
        for (const s of [...r.raw, ...r.english]) englishAll.add(`${name}: ${s}`);
        // the screen changed with the language (a view that keeps its first language did not follow)
        if (before && code !== 'en' && r.sample.length > 40 && r.sample === before.sample) problems.push(`${name} ${code}: the screen did not change from ${before.code}`);
        before = { code, sample: r.sample };
      }
      await page.evaluate(async () => { const i = await import('/js/i18n.js'); await i.setLocale('en', { save: false }); });
    }

    /* plurals, dates and numbers through the app's formatter */
    for (const code of codes) {
      const msgs = Object.fromEntries(plurals.filter((k) => onlyCount(byLocale[code][k]) || expectPlural(byLocale[code][k] || '', code, 1) !== null).map((k) => [k, byLocale[code][k]]));
      const got = await page.evaluate(async ({ code, keys, counts }) => {
        const i = await import('/js/i18n.js');
        await i.setLocale(code, { save: false });
        const ts = Date.UTC(2026, 2, 7, 15, 4, 0);
        const out = { plural: {}, date: i.fmtDate(ts), dateTime: i.fmtDateTime(ts), number: i.fmtNumber(1234567.891),
          want: { date: new Intl.DateTimeFormat(code, { dateStyle: 'medium' }).format(ts), dateTime: new Intl.DateTimeFormat(code, { dateStyle: 'medium', timeStyle: 'short' }).format(ts), number: new Intl.NumberFormat(code).format(1234567.891) } };
        for (const k of keys) out.plural[k] = counts.map((n) => i.t(k, { count: n }));
        return out;
      }, { code, keys: Object.keys(msgs), counts: COUNTS });
      detail.dates[code] = { date: got.date, number: got.number };
      for (const f of ['date', 'dateTime', 'number']) if (got[f] !== got.want[f]) problems.push(`${code} ${f}: "${got[f]}", Intl writes "${got.want[f]}"`);
      let wrong = 0;
      for (const [k, msg] of Object.entries(msgs)) {
        COUNTS.forEach((n, j) => {
          detail.plurals.checked++;
          const s = got.plural[k][j];
          const want = expectPlural(msg, code, n);
          if (/[{}#]/.test(s) || (want !== null && s !== want)) { if (wrong++ < 4) problems.push(`${code} plural ${k} n=${n}: "${s}"${want !== null ? `, expected "${want}"` : ''}`); }
        });
      }
      if (wrong > 4) problems.push(`${code}: ${wrong - 4} more plural problems`);
    }
    const d = detail.dates;
    if (d.en && d.de && d.ja && (d.en.date === d.de.date || d.en.date === d.ja.date)) problems.push(`dates do not follow the language: en "${d.en.date}", de "${d.de.date}", ja "${d.ja.date}"`);
    detail.pageErrors = errors.slice(0, 10);
  } finally {
    await context.close().catch(() => {});
  }
  detail.problems = problems.slice(0, 80);
  detail.englishAll = [...englishAll].slice(0, 400);
  if (problems.length) fail(`${problems.length} language problems: ${problems.slice(0, 25).join(' | ').slice(0, 2500)}`, detail);
  ctx.log(`${codes.length} languages switched live on ${Object.keys(detail.views).length} views with no raw key or English left; ${detail.plurals.checked} plural forms and dates per language as Intl writes them`);
  return { ok: true, detail };
}
