// Smoke stage "a11y": the accessibility modes (ui/js/a11y.js, src/a11y) in the real chat page of the PACKAGED app,
// in Chrome. Each mode is turned on through the app's own module and checked on the computed styles of real
// elements, not on attributes:
//   legible font      body and the chat box use "HD Hyperlegible", and the font file really loads;
//   dyslexia font     the font stack starts with OpenDyslexic and letters are spaced wider;
//   high contrast     the high contrast theme is applied and the page text reaches 7:1 (WCAG AAA);
//   text size 150 %   the conversation and the chat box are zoomed 1.5;
//   spacing           line height 1.9 and letter spacing 0.12 em (WCAG 1.4.12) on the chat box;
//   reduce motion     transitions and animations last 0.01 ms;
//   screen reader     the skip links exist with names (to the box to type, the conversation, the list), Tab from
//                     the top reaches the first one and shows it, Enter on it puts the keyboard in the chat box;
//                     a polite live region is there and every visible button has a name;
//   focus mode        the side list is hidden and the focus bar with its timer is shown.
// The choices reach the engine (a11y.get returns what was set). Then a11ymedic (the owner's checker, from the
// driver's node_modules) audits the whole chat page with real layout and colors, in the default look and in high
// contrast: no critical or serious finding, and no contrast finding in high contrast. Everything is put back.
import fs from 'node:fs';
import path from 'node:path';
import { tools, openPage } from '../lib/stage.mjs';

/** Contrast ratio of two CSS colors as the page computes them ("rgb(...)" / "rgba(...)"). */
function ratioScript() {
  return `
    const rgb = (s) => (s.match(/[\\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c[3] === undefined || c[3] > 0.5)) return c; } return [255, 255, 255]; };
    window.__smkRatio = (el) => { const a = lum(rgb(getComputedStyle(el).color)); const b = lum(bgOf(el)); return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100; };
  `;
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const { page, why } = await openPage(ctx);
  if (!page) fail(`the accessibility modes need the app page in Chrome: ${why}`);
  const detail = { modes: {} };
  const set = (patch) => page.evaluate(async (p) => { const A = await import('/js/a11y.js'); await A.setPrefs(p); await new Promise((r) => setTimeout(r, 400)); }, patch);
  const reset = () => page.evaluate(async () => { const A = await import('/js/a11y.js'); await A.reset(); await new Promise((r) => setTimeout(r, 400)); });
  const style = (sel, props) => page.evaluate(({ sel, props }) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    return Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)]));
  }, { sel, props });
  const bad = [];
  const check = (mode, ok, facts, why) => { detail.modes[mode] = { ok, ...facts }; if (!ok) bad.push(`${mode}: ${why}`); };

  try {
    await page.evaluate(() => window.hivedeskChat?.setMode?.('chat'));
    await page.waitForSelector('textarea.cx-input', { state: 'visible', timeout: 30000 });
    await page.evaluate(ratioScript());
    await reset();
    const base = await style('textarea.cx-input', ['font-size', 'line-height', 'letter-spacing', 'font-family']);
    detail.base = base;

    /* fonts */
    await set({ font: 'legible' });
    const legible = await page.evaluate(async () => {
      await document.fonts.load('16px "HD Hyperlegible"').catch(() => []);
      return { body: getComputedStyle(document.body).fontFamily, box: getComputedStyle(document.querySelector('textarea.cx-input')).fontFamily, loaded: document.fonts.check('16px "HD Hyperlegible"') && [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'HD Hyperlegible' && f.status === 'loaded') };
    });
    check('legible', /HD Hyperlegible/.test(legible.body) && /HD Hyperlegible/.test(legible.box) && legible.loaded, legible, 'the hyperlegible font is not used or did not load');
    await set({ font: 'dyslexic' });
    const dys = await style('textarea.cx-input', ['font-family', 'letter-spacing']);
    check('dyslexic', /^"?OpenDyslexic/.test(dys['font-family']) && parseFloat(dys['letter-spacing']) > 0, dys, 'the dyslexia font stack or its wider letters are missing');
    await set({ font: 'default' });

    /* high contrast */
    await set({ contrast: 'high' });
    const hc = await page.evaluate(() => {
      const box = document.querySelector('textarea.cx-input');
      const body = document.querySelector('.cx-main') || document.body;
      return { contrast: document.documentElement.getAttribute('data-a11y-contrast'), theme: localStorage.getItem('hivedesk.theme'), body: window.__smkRatio(body), box: window.__smkRatio(box) };
    });
    check('contrast', hc.contrast === 'high' && hc.body >= 7 && hc.box >= 7, hc, `text contrast ${hc.body}:1 and ${hc.box}:1 (7:1 needed)`);
    detail.highContrastAudit = await audit(ctx, page);
    await set({ contrast: 'default' });

    /* text size */
    await set({ text: 150 });
    const zoom = await page.evaluate(() => ({ thread: getComputedStyle(document.querySelector('.cx-thread') || document.body).zoom, box: getComputedStyle(document.querySelector('.cx-composer') || document.body).zoom }));
    check('text150', parseFloat(zoom.thread) === 1.5 && parseFloat(zoom.box) === 1.5, zoom, `zoom is ${zoom.thread} / ${zoom.box}, not 1.5`);
    await set({ text: 100 });

    /* spacing */
    await set({ line: 'loose', letter: 'wider' });
    const sp = await style('textarea.cx-input', ['font-size', 'line-height', 'letter-spacing']);
    const fs0 = parseFloat(sp['font-size']);
    check('spacing', Math.abs(parseFloat(sp['line-height']) - 1.9 * fs0) < 1 && Math.abs(parseFloat(sp['letter-spacing']) - 0.12 * fs0) < 0.5, sp, 'line height 1.9 or letter spacing 0.12 em is not applied to the chat box');
    await set({ line: 'default', letter: 'default' });

    /* reduce motion */
    await set({ motion: 'reduce' });
    const mo = await page.evaluate(() => {
      const els = [...document.querySelectorAll('button, .cx-msg, .cx-input, a')].slice(0, 40);
      const longest = Math.max(0, ...els.flatMap((e) => { const cs = getComputedStyle(e); return [...cs.transitionDuration.split(','), ...cs.animationDuration.split(',')].map((v) => parseFloat(v) * (/ms/.test(v) ? 0.001 : 1)); }));
      return { attr: document.documentElement.getAttribute('data-a11y-motion'), elements: els.length, longestSeconds: longest };
    });
    check('motion', mo.attr === 'reduce' && mo.elements > 0 && mo.longestSeconds <= 0.0001, mo, `an element still animates for ${mo.longestSeconds} s`);
    await set({ motion: 'system' });

    /* screen reader mode */
    await set({ reader: true });
    const sr = await page.evaluate(() => {
      const links = [...document.querySelectorAll('.a11y-skip a')].map((a) => ({ href: a.getAttribute('href'), name: (a.textContent || '').trim() }));
      const live = !!document.querySelector('.a11y-live[aria-live=polite]');
      const unnamed = [...document.querySelectorAll('button, [role=button]')].filter((b) => b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden')
        .filter((b) => !(b.getAttribute('aria-label') || b.getAttribute('aria-labelledby') || (b.textContent || '').trim() || b.getAttribute('title')))
        .map((b) => b.outerHTML.slice(0, 120));
      return { attr: document.documentElement.getAttribute('data-a11y-reader'), links, live, unnamed: unnamed.slice(0, 5), unnamedCount: unnamed.length };
    });
    const rawKey = (s) => /^[a-z][\w-]*(\.[\w-]+)+$/.test(s);
    // keyboard: from the very top, Tab reaches the first skip link, which shows; Enter on it moves to the chat box
    await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
    await page.focus('body').catch(() => {});
    await page.evaluate(() => { const b = document.body; b.setAttribute('tabindex', '-1'); b.focus(); b.removeAttribute('tabindex'); });
    await page.keyboard.press('Tab');
    const firstTab = await page.evaluate(() => { const a = document.activeElement; const r = a?.getBoundingClientRect(); return { skip: !!a?.closest('.a11y-skip'), href: a?.getAttribute('href'), visible: !!r && r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth }; });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    const afterEnter = await page.evaluate(() => ({ inBox: !!document.activeElement?.matches?.('textarea.cx-input, .cx-input') }));
    sr.keyboard = { firstTab, afterEnter };
    const srOk = sr.attr === 'on' && sr.links.length >= 3 && ['#input', '#thread', '#side'].every((h) => sr.links.some((l) => l.href === h && l.name && !rawKey(l.name)))
      && sr.live && sr.unnamedCount === 0 && firstTab.skip && firstTab.visible && (firstTab.href !== '#input' || afterEnter.inBox);
    check('reader', srOk, sr, `skip links ${JSON.stringify(sr.links)}, live region ${sr.live}, unnamed buttons ${sr.unnamedCount}, first Tab ${JSON.stringify(firstTab)}, Enter in box ${afterEnter.inBox}`);
    await set({ reader: false });

    /* focus mode */
    await set({ focus: { on: true, minutes: 25 } });
    const fo = await page.evaluate(() => {
      const side = document.querySelector('.cx-side');
      const bar = document.querySelector('.a11y-focusbar');
      return { side: side ? getComputedStyle(side).display : 'missing', bar: !!bar && !bar.hidden && bar.getClientRects().length > 0, barText: (bar?.innerText || '').replace(/\s+/g, ' ').slice(0, 80) };
    });
    check('focus', (fo.side === 'none' || fo.side === 'missing') && fo.bar && /\d+:\d{2}/.test(fo.barText), fo, `side list ${fo.side}, focus bar ${fo.bar} "${fo.barText}"`);

    /* the engine copy */
    await set({ text: 125, line: 'relaxed' });
    await page.waitForTimeout(800);
    const eng = await cmd('a11y.get', {});
    detail.engine = { saved: eng.saved, text: eng.prefs?.text, line: eng.prefs?.line, focus: eng.prefs?.focus?.on };
    if (!eng.saved || eng.prefs.text !== 125 || eng.prefs.line !== 'relaxed' || eng.prefs.focus.on !== true) bad.push(`the engine did not keep the choices: ${JSON.stringify(detail.engine)}`);

    /* a11ymedic on the chat page, default look */
    await reset();
    detail.audit = await audit(ctx, page);
    if (detail.audit.error) bad.push(`a11ymedic: ${detail.audit.error}`);
    else if (detail.audit.serious.length) bad.push(`a11ymedic found ${detail.audit.serious.length} critical or serious problems: ${detail.audit.serious.slice(0, 4).join(' | ')}`);
    const hca = detail.highContrastAudit;
    if (hca.error) bad.push(`a11ymedic in high contrast: ${hca.error}`);
    else {
      if (hca.serious.length) bad.push(`a11ymedic in high contrast found ${hca.serious.length} critical or serious problems: ${hca.serious.slice(0, 4).join(' | ')}`);
      if (hca.contrast) bad.push(`a11ymedic found ${hca.contrast} contrast problems in high contrast`);
    }
    await page.screenshot({ path: path.join(ctx.out, 'a11y-chat.png') }).catch(() => {});
  } finally {
    await reset().catch(() => {});
    await cmd('a11y.set', { prefs: { font: 'default', contrast: 'default', text: 100, line: 'default', letter: 'default', motion: 'system', reader: false, focus: { on: false } } }).catch(() => {});
  }
  if (bad.length) fail(`${bad.length} accessibility checks failed: ${bad.join(' || ').slice(0, 1500)}`, detail);
  ctx.log(`modes ok (${Object.keys(detail.modes).join(', ')}); a11ymedic score ${detail.audit.score} (${JSON.stringify(detail.audit.counts)}), high contrast ${detail.highContrastAudit.score}`);
  return { ok: true, detail };
}

/** a11ymedic (the browser bundle in the driver's node_modules) on the live page. */
async function audit(ctx, page) {
  const file = [path.join(ctx.repo || '', 'node_modules', 'a11ymedic', 'dist', 'a11ymedic.js'), path.join(process.cwd(), 'node_modules', 'a11ymedic', 'dist', 'a11ymedic.js')].find((f) => f && fs.existsSync(f));
  if (!file) return { error: 'a11ymedic is not installed in the driver checkout (npm ci)' };
  const has = await page.evaluate(() => typeof window.a11ymedic?.audit === 'function');
  if (!has) await page.addScriptTag({ path: file });
  const r = await page.evaluate(async () => {
    const res = await window.a11ymedic.audit(document);
    const say = (m) => (m && typeof m === 'object' ? m.en || JSON.stringify(m) : m || '');
    return {
      score: res.score, counts: res.counts, styles: res.styles, rules: res.rules?.length || 0,
      serious: res.findings.filter((f) => f.severity === 'critical' || f.severity === 'serious').map((f) => `${f.rule}: ${say(f.message || f.title)} ${f.selector}`.slice(0, 300)),
      contrast: res.findings.filter((f) => /contrast/.test(f.rule)).length,
      top: res.findings.slice(0, 12).map((f) => `${f.severity} ${f.rule} ${f.selector}`.slice(0, 200))
    };
  }).catch((err) => ({ error: err.message.split('\n')[0] }));
  return r;
}
