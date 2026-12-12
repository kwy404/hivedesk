// Helpers of the UI quality stages (layout, themes, i18nall, perf, stream): pages of the PACKAGED app opened in
// their own browser context (a size, a device scale, a color scheme, forced colors), the way the pseudo stage
// opens them, and the in-page measures they share (contrast, icon paint, overflow).
//   appAddress(chat)                 -> { base, token } of the app the chat page shows
//   viewContext(chat, o)             -> a new context of the same browser (o: width, height, scale, colorScheme,
//                                       forcedColors, locale, lang, theme, mode)
//   openView(page, at, mode, view)   -> loads the chat (mode "chat") or a Dev view (city, office, desktop)
//   closeDialogs(page)               -> closes the first run choice and modal dialogs as a person would
//   MEASURE                          -> page script defining window.__ui (contrast, paint, overflow, clipped, bars)
import { sleep } from './stage.mjs';

export async function appAddress(chat) {
  const url = new URL(chat.url());
  const base = `${url.protocol}//${url.host}`;
  const token = url.searchParams.get('t') || await chat.evaluate(async () => (await import('/js/net.js')).token).catch(() => '');
  return { base, token };
}

/** A context of the chat page's browser. Choices are put in localStorage before any app script runs. */
export async function viewContext(chat, o = {}) {
  const browser = chat.context().browser();
  if (!browser) throw new Error('no browser to open a separate context');
  const context = await browser.newContext({
    locale: o.locale || 'en-US',
    viewport: { width: o.width || 1280, height: o.height || 800 },
    deviceScaleFactor: o.scale || 1,
    colorScheme: o.colorScheme || 'light',
    forcedColors: o.forcedColors ? 'active' : 'none',
    reducedMotion: o.reducedMotion || 'no-preference'
  });
  await context.addInitScript((p) => {
    try {
      const set = (k, v) => { if (v !== undefined && v !== null && localStorage.getItem(k) === null) localStorage.setItem(k, v); };
      set('hivedesk.profile', 'all');
      set('hivedesk.mode', p.mode || 'chat');
      set('hivedesk.lang', p.lang || 'en');
      set('hivedesk.theme', p.theme);
    } catch { /* about:blank has no storage */ }
  }, { mode: o.mode, lang: o.lang, theme: o.theme });
  return context;
}

export async function openView(page, at, mode, view) {
  await page.goto(`${at.base}/?t=${at.token}${view ? `&view=${view}` : ''}`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((m) => localStorage.setItem('hivedesk.mode', m), mode);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__hiveBooted === true, null, { timeout: 90000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(900);
  await closeDialogs(page);
  await page.evaluate(MEASURE);
}

export async function closeDialogs(page) {
  for (let i = 0; i < 3; i++) {
    const open = await page.evaluate(() => [...document.querySelectorAll('.ob-scrim, .hd-scrim, [role=dialog][aria-modal=true]')].some((e) => e.getClientRects().length)).catch(() => false);
    if (!open) return;
    await page.locator('.ob-card[data-p="all"]').click({ timeout: 1500 }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    await sleep(400);
  }
}

/** Opens a window type on the desktop view; { id } or { why }. */
export async function openWindow(page, type) {
  return page.evaluate(async (type) => {
    const wm = await import('/js/wm.js');
    try {
      const w = wm.open(type);
      if (!w) return { why: 'open returned nothing' };
      await new Promise((r) => setTimeout(r, 800));
      return { id: w.id || document.querySelector(`.win[data-type="${type}"]`)?.dataset.id || null };
    } catch (err) { return { why: String(err?.message || err).slice(0, 160) }; }
  }, type);
}

export async function closeWindow(page, id) {
  if (id) await page.evaluate(async (id) => { (await import('/js/wm.js')).close(id); }, id).catch(() => {});
}

// What a person types or the assistant writes is content; code and tables scroll inside their own box.
export const CONTENT = '.cx-body, pre, code, textarea, input, select, [contenteditable], .cm-editor, .xterm, iframe';

/**
 * The page side measures, as one script string (window.__ui):
 *   contrast(a, b)       WCAG ratio of two [r, g, b] colors
 *   bgOf(el)             the first opaque background under an element, composited
 *   icons(root)          every visible svg icon: its paint (stroke or fill as computed), the background, the ratio
 *   texts(root)          every visible text run: its color, background, ratio and whether it is large
 *   overflow(root)       boxes past the screen edge that no scrolling box holds (wide), text cut off by a
 *                        clipping box (cut), and page side scroll
 *   clipped(root)        buttons, tabs and labels whose text is cut without an ellipsis
 *   bars()               fixed and sticky bars that overlap each other
 */
export const MEASURE = `(() => {
  if (window.__ui) return;
  // Chrome computes a color-mix() in srgb as color(srgb r g b / a) with 0..1 channels, not as rgb(): read both
  const rgb = (s) => {
    const str = String(s || '');
    const m = str.match(/rgba?\\(([^)]+)\\)/);
    if (m) { const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]]; }
    const c = str.match(/color\\(srgb ([^)]+)\\)/);
    if (!c) return null;
    const q = c[1].split(/[ \\/]+/).filter(Boolean).map((x) => (x === 'none' ? 0 : Number(x)));
    return [q[0] * 255, q[1] * 255, q[2] * 255, q[3] === undefined ? 1 : q[3]];
  };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100; };
  const over = (top, under) => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1]; };
  const pageBg = () => rgb(getComputedStyle(document.documentElement).backgroundColor) || [255, 255, 255, 1];
  const bgOf = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== 'none' && !/gradient/.test(cs.backgroundImage)) return null; // a picture: not measurable
      const c = rgb(cs.backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 0.99) break; }
    }
    let base = layers.length && layers[layers.length - 1][3] >= 0.99 ? layers.pop() : pageBg();
    if (base[3] < 0.99) base = over(base, [255, 255, 255, 1]);
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  };
  const shown = (el) => {
    if (!el.getClientRects().length) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) return false; }
    return true;
  };
  const where = (el) => { const id = el.id ? '#' + el.id : ''; const c = typeof el.className === 'string' ? el.className : el.className?.baseVal || ''; const cls = c.trim() ? '.' + c.trim().split(/\\s+/).slice(0, 2).join('.') : ''; const win = el.closest('.win')?.dataset.type; return (win ? '[' + win + '] ' : '') + el.tagName.toLowerCase() + id + cls; };
  const icons = (root = document.body) => {
    const out = [];
    for (const svg of root.querySelectorAll('svg')) {
      if (!shown(svg) || svg.closest('.cx-body, iframe, canvas, .orb, [data-art]')) continue;
      const r = svg.getBoundingClientRect();
      if (r.width > 64 || r.height > 64) continue; // a picture or a chart, not an icon
      // text counts too: a monogram avatar is its initials (the letters are the mark, the tile is a frame)
      const shapes = [...svg.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse, text')];
      if (!shapes.length) continue;
      const bg = bgOf(svg.parentElement || svg);
      if (!bg) continue;
      let best = 0, paint = 'none', fixed = false;
      for (const s of shapes) {
        const cs = getComputedStyle(s);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        for (const [kind, val, op] of [['stroke', cs.stroke, cs.strokeOpacity], ['fill', cs.fill, cs.fillOpacity]]) {
          const c = rgb(val);
          if (!c || c[3] === 0 || Number(op) === 0 || (kind === 'stroke' && parseFloat(cs.strokeWidth) === 0)) continue;
          const alpha = c[3] * Number(op || 1) * Number(getComputedStyle(svg).opacity || 1);
          const ratio = contrast(over([c[0], c[1], c[2], alpha], bg), bg);
          if (ratio > best) { best = ratio; paint = kind + ' ' + val; }
          const attr = s.getAttribute(kind);
          if (attr && attr !== 'none' && attr !== 'currentColor' && !/var\\(/.test(attr)) fixed = true;
        }
      }
      out.push({ where: where(svg) + (svg.dataset.icon ? ' ' + svg.dataset.icon : ''), parent: where(svg.parentElement || svg), ratio: best, paint, bg: 'rgb(' + bg.slice(0, 3).map(Math.round).join(',') + ')', fixed });
    }
    return out;
  };
  const texts = (root = document.body) => {
    const out = [];
    const seen = new Set();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !n.nodeValue.trim() || el.closest('script, style, noscript, template, .a11y-skip, option') || !shown(el)) continue;
      seen.add(el);
      const cs = getComputedStyle(el);
      const c = rgb(cs.color);
      const bg = bgOf(el);
      if (!c || !bg || c[3] === 0) continue;
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
      const disabled = !!el.closest('[disabled], [aria-disabled=true], .disabled, [inert]');
      out.push({ where: where(el), text: n.nodeValue.trim().slice(0, 40), ratio: contrast(over(c, bg), bg), large, disabled, color: cs.color });
    }
    return out;
  };
  // The nearest box that clips this one sideways: "scroll" (the person can scroll to it), "clip" (cut off).
  const clipper = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === 'visible') continue;
      const r = p.getBoundingClientRect();
      if (p !== document.documentElement && (r.right > innerWidth + 1 || r.left < -1)) continue; // itself too wide: look further out
      return ox === 'auto' || ox === 'scroll' ? 'scroll' : 'clip';
    }
    return null;
  };
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
  const overflow = (root = document.body) => {
    const wide = [];
    const cut = [];
    const hit = new Set();
    for (const el of root.querySelectorAll('*')) {
      if (el.closest('script, style, svg, .a11y-skip, [aria-hidden=true], ${CONTENT.replace(/'/g, "\\'")}')) continue;
      if ([...hit].some((h) => h.contains(el))) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || (r.right <= innerWidth + 1 && r.left >= -1)) continue;
      // off screen on purpose (a closed drawer moved out by transform, a skip link) is hidden, not cut
      if (r.right <= 0 || r.left >= innerWidth) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const by = clipper(el);
      if (by === 'scroll') continue;
      if (by === 'clip') { if (ownText(el) && shown(el)) { hit.add(el); cut.push(where(el) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ': ' + el.textContent.trim().slice(0, 40)); } continue; }
      hit.add(el);
      wide.push(where(el) + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
    }
    // the outermost box only: a child of a reported box is the same problem
    return { sideways: document.documentElement.scrollWidth > innerWidth + 1, wide: wide.slice(0, 40), cut: cut.slice(0, 40), widthPx: innerWidth, scrollWidth: document.documentElement.scrollWidth };
  };
  const clipped = (root = document.body) => {
    const out = [];
    for (const el of root.querySelectorAll('button, [role=tab], [role=button], [role=menuitem], .chip, .btn, label, h1, h2, h3')) {
      if (!shown(el) || el.closest('${CONTENT.replace(/'/g, "\\'")}')) continue;
      const cs = getComputedStyle(el);
      const text = (el.innerText || '').trim();
      if (!text) continue;
      const cutX = el.scrollWidth > el.clientWidth + 2 && /hidden|clip/.test(cs.overflowX) && cs.textOverflow !== 'ellipsis' && !el.querySelector('[style*=ellipsis], .ell');
      const cutY = el.scrollHeight > el.clientHeight + 3 && /hidden|clip/.test(cs.overflowY) && !/-webkit-box/.test(cs.display);
      if (cutX || cutY) out.push(where(el) + ' ' + (cutX ? el.scrollWidth + '>' + el.clientWidth : el.scrollHeight + 'v' + el.clientHeight) + ': ' + text.slice(0, 40));
    }
    return out;
  };
  const bars = () => {
    const list = [...document.querySelectorAll('body *')].filter((el) => { const p = getComputedStyle(el).position; return (p === 'fixed' || p === 'sticky') && shown(el) && !el.closest('[role=dialog], .ntoast, .toast, .tip, .tooltip, .cmenu, .popover, [popover]'); })
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width >= innerWidth * 0.5 && r.height < innerHeight * 0.4);
    const out = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      if (h > 4 && w > 40) out.push(where(a.el) + ' over ' + where(b.el) + ' by ' + Math.round(h) + ' px');
    }
    return out;
  };
  window.__ui = { contrast, bgOf, icons, texts, overflow, clipped, bars, shown, where };
})();`;
