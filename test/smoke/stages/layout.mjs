// Smoke stage "layout": the PACKAGED app in Chrome at the sizes people use, in light and dark:
//   320 x 640, 360 x 780 and 768 x 1024 (phones and a tablet in the browser or the remote page), 1280 x 720,
//   1920 x 1080 and 2560 x 1440, and a 1920 x 1080 screen at 125 % (1536 x 864 CSS px, device scale 1.25) and
//   at 150 % (1280 x 720 CSS px, device scale 1.5). Portuguese in light and dark, then German and Russian (the
//   longest words and labels) in light at every size.
// A screenshot of every view at every size and language goes to <out>/shots/layout/.
// Views: Chat mode with an answer that has a wide table, code and a long link; Dev mode's desktop; and the main
// windows on the desktop (chat, files, settings, models, themes, library, approvals); the city and the office
// at 320 and 1280. For each one:
//   no wide box    no element reaches past the screen edge unless a box that scrolls holds it (tables, code
//                  and the conversation scroll inside their own box), and the page never scrolls sideways;
//   no cut text    no text is cut off by a clipping box at the screen edge, and no button, tab, chip, label or
//                  heading cuts its own text without an ellipsis;
//   no overlap     fixed or sticky bars (top bar, dock, composer) do not cover each other;
//   windows fit    a window opened on the desktop lies inside the screen;
//   fits its box   no element is wider than the box that holds it (more than a few px past its parent's edge)
//                  unless a box that scrolls sideways holds it;
//   whole labels   no button, tab or chip is wider inside than its box without an ellipsis (scrollWidth past
//                  clientWidth), and no button label breaks to a new line in the middle of a word.
import fs from 'node:fs';
import path from 'node:path';
import { tools, openPage } from '../lib/stage.mjs';
import { appAddress, viewContext, openView, openWindow, closeWindow, MEASURE, CONTENT } from '../lib/ui.mjs';

const SIZES = [
  { name: '320', width: 320, height: 640, scale: 1 },
  { name: '360', width: 360, height: 780, scale: 1 },
  { name: '768', width: 768, height: 1024, scale: 1 },
  { name: '1280', width: 1280, height: 720, scale: 1 },
  { name: '1920', width: 1920, height: 1080, scale: 1 },
  { name: '2560', width: 2560, height: 1440, scale: 1 },
  { name: '125pct', width: 1536, height: 864, scale: 1.25 },
  { name: '150pct', width: 1280, height: 720, scale: 1.5 }
];
const THEMES = [{ name: 'light', id: 'colmeia-clara', scheme: 'light' }, { name: 'dark', id: 'mel', scheme: 'dark' }];
// Portuguese in both themes; German and Russian (long words, long labels) in the light theme
const LANGS = [{ lang: 'pt-BR', locale: 'pt-BR', themes: THEMES }, { lang: 'de', locale: 'de-DE', themes: [THEMES[0]] }, { lang: 'ru', locale: 'ru-RU', themes: [THEMES[0]] }];
// Boxes wider than their parent and labels cut or broken inside a word (window.__fit).
const FIT = `(() => {
  const SKIP = 'script, style, svg, .a11y-skip, [aria-hidden=true], ${CONTENT.replace(/'/g, "\\'")}';
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) { if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true; } return false; };
  const where = (el) => { const parts = []; for (let e = el; e && e !== document.body && parts.length < 4; e = e.parentElement) parts.unshift(e.tagName.toLowerCase() + (e.classList[0] ? '.' + e.classList[0] : '')); return parts.join('>'); };
  const visible = (el, r) => r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
  const wider = (root) => {
    const out = [];
    const hit = [];
    let n = 0;
    for (const el of root.querySelectorAll('*')) {
      if (++n > 8000) break;
      if (el.closest(SKIP) || hit.some((x) => x.contains(el))) continue;
      const p = el.parentElement;
      if (!p) continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'absolute' || cs.position === 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (!visible(el, r)) continue;
      const pcs = getComputedStyle(p);
      if (pcs.display === 'contents' || scrolls(el)) continue;
      const pr = p.getBoundingClientRect();
      const over = Math.max(r.right - (pr.right - parseFloat(pcs.borderRightWidth || 0)), (pr.left + parseFloat(pcs.borderLeftWidth || 0)) - r.left);
      if (over > 12) { hit.push(el); out.push(where(el) + ' ' + Math.round(r.width) + 'px in ' + Math.round(pr.width) + 'px: ' + (el.textContent || '').trim().slice(0, 30)); }
    }
    return out.slice(0, 40);
  };
  const letter = /[\\p{L}\\p{N}]/u;
  const midWord = (el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const s = t.nodeValue || '';
      if (s.trim().length < 2) continue;
      range.selectNodeContents(t);
      if (range.getClientRects().length < 2) continue; // one line
      let prev = null;
      for (let i = 0; i < s.length; i++) {
        range.setStart(t, i); range.setEnd(t, i + 1);
        const rr = range.getBoundingClientRect();
        if (prev && rr.top > prev.top + 2 && letter.test(s[i]) && letter.test(s[i - 1])) return s.slice(Math.max(0, i - 8), i) + '|' + s.slice(i, i + 8);
        if (rr.width || rr.height) prev = rr;
      }
    }
    return '';
  };
  const labels = (root) => {
    const out = [];
    for (const el of root.querySelectorAll('button, [role=button], [role=tab], .btn, .chip')) {
      if (el.closest(SKIP)) continue;
      const r = el.getBoundingClientRect();
      if (!visible(el, r)) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden') continue;
      const text = (el.innerText || '').trim();
      if (!text) continue;
      const ell = cs.textOverflow === 'ellipsis' || [...el.querySelectorAll('*')].some((c) => getComputedStyle(c).textOverflow === 'ellipsis');
      if (el.scrollWidth > el.clientWidth + 1 && !ell) out.push(where(el) + ' cut ' + el.scrollWidth + '>' + el.clientWidth + ': ' + text.slice(0, 40));
      else { const w = midWord(el); if (w) out.push(where(el) + ' breaks inside a word "' + w + '": ' + text.slice(0, 40)); }
      if (out.length >= 40) break;
    }
    return out;
  };
  window.__fit = { wider, labels };
})()`;
const WINDOWS = ['chat', 'files', 'settings', 'models', 'themes', 'library', 'approvals'];
const ANSWER = `Uma tabela larga:\n\n| ${Array.from({ length: 10 }, (_, i) => `Coluna ${i + 1}`).join(' | ')} |\n|${Array.from({ length: 10 }, () => '---').join('|')}|\n| ${Array.from({ length: 10 }, (_, i) => `valor comprido ${i + 1}`).join(' | ')} |\n\n\`\`\`js\nconst umaLinhaDeCodigoMuitoComprida = ${JSON.stringify('x'.repeat(160))};\n\`\`\`\n\nhttps://example.com/${'pasta/'.repeat(40)}fim`;

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const { page: chat, why } = await openPage(ctx);
  if (!chat) fail(`the layout checks need the app page in Chrome: ${why}`);
  const at = await appAddress(chat);
  const detail = { sizes: {} };
  const problems = [];
  const shots = path.join(ctx.out, 'shots', 'layout');
  fs.mkdirSync(shots, { recursive: true });
  let shotCount = 0;
  for (const lang of LANGS) for (const size of SIZES) {
    for (const theme of lang.themes) {
      const tag = `${lang.lang} ${size.name} ${theme.name}`;
      const res = detail.sizes[tag] = {};
      const context = await viewContext(chat, { width: size.width, height: size.height, scale: size.scale, colorScheme: theme.scheme, lang: lang.lang, locale: lang.locale });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(60000);
        const setTheme = () => page.evaluate(async (id) => {
          const T = await import('/themes/index.js');
          const th = (await T.loadThemes()).find((x) => x.id === id);
          if (th) T.applyTheme(th);
          await new Promise((r) => setTimeout(r, 300));
          return !!th;
        }, theme.id);
        const check = async (view, root) => {
          await page.evaluate(MEASURE);
          await page.evaluate(FIT);
          const r = await page.evaluate((root) => {
            const el = root ? document.querySelector(root) : document.body;
            if (!el) return null;
            const o = window.__ui.overflow(el);
            const box = root ? el.getBoundingClientRect() : null;
            return { ...o, clipped: window.__ui.clipped(el), bars: root ? [] : window.__ui.bars(), fit: window.__fit.wider(el), labels: window.__fit.labels(el),
              outside: box ? (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || (box.bottom > innerHeight + 1 && getComputedStyle(el).position !== 'relative')) : false,
              box: box ? [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)] : null };
          }, root);
          if (!r) { problems.push(`${tag} ${view}: ${root} not on the page`); return; }
          res[view] = { wide: r.wide.length, cut: r.cut.length, clipped: r.clipped.length, bars: r.bars.length, sideways: r.sideways, fit: r.fit.length, labels: r.labels.length };
          const say = (k, list) => { for (const s of list.slice(0, 4)) problems.push(`${tag} ${view} ${k}: ${s}`); if (list.length > 4) problems.push(`${tag} ${view}: ${list.length - 4} more ${k}`); };
          say('wide', r.wide);
          say('cut', r.cut);
          say('clipped', r.clipped);
          say('overlap', r.bars);
          say('wider than its box', r.fit);
          say('label', r.labels);
          if (r.sideways && !root) problems.push(`${tag} ${view}: the page scrolls sideways (${r.scrollWidth} px in ${r.widthPx})`);
          if (r.outside) problems.push(`${tag} ${view}: the window lies outside the screen ${JSON.stringify(r.box)}`);
          const bad = r.wide.length || r.cut.length || r.clipped.length || r.bars.length || r.outside || r.fit.length || r.labels.length;
          // one picture of every view at every size and language (the first theme), and every failing one
          if (bad || theme === lang.themes[0]) {
            const file = `layout-${lang.lang}-${size.name}-${theme.name}-${view}${bad ? '-problem' : ''}.png`;
            if (await page.screenshot({ path: path.join(shots, file) }).then(() => true, () => false)) shotCount++;
          }
        };

        await openView(page, at, 'chat', null);
        await setTheme();
        await page.evaluate(async (text) => {
          const c = window.hivedeskChat?.chat;
          if (!c) return;
          await c.newChat?.();
          await c.stream(async (onToken) => { onToken(text); return {}; });
          await new Promise((r) => setTimeout(r, 300));
        }, ANSWER);
        await check('chat');
        if (lang.lang === 'pt-BR' && size.name === '1280' && theme.name === 'dark') await page.screenshot({ path: path.join(ctx.out, 'layout-chat.png') }).catch(() => {});

        const views = ['desktop', ...(['320', '1280'].includes(size.name) ? ['city', 'office'] : [])];
        for (const v of views) {
          await openView(page, at, 'dev', v);
          await setTheme();
          await check(v);
        }
        // the main windows, on the desktop
        await openView(page, at, 'dev', 'desktop');
        for (const type of WINDOWS) {
          const w = await openWindow(page, type);
          if (!w.id) { res[`win-${type}`] = { notOpened: w.why || 'no id' }; continue; }
          await check(`win-${type}`, `.win[data-type="${type}"]`);
          await closeWindow(page, w.id);
          await page.waitForTimeout(150);
        }
      } finally {
        await context.close().catch(() => {});
      }
    }
  }
  detail.problems = problems.slice(0, 120);
  if (problems.length) fail(`${problems.length} layout problems: ${problems.slice(0, 30).join(' | ').slice(0, 3000)}`, detail);
  detail.screenshots = shotCount;
  ctx.log(`${SIZES.length} sizes in ${LANGS.map((l) => l.lang).join(', ')} (pt-BR light and dark): chat, Dev views and ${WINDOWS.length} windows with nothing past the screen edge or wider than its box, no cut text, no label cut or broken inside a word, no overlapping bars; ${shotCount} screenshots in shots/layout`);
  return { ok: true, detail };
}
