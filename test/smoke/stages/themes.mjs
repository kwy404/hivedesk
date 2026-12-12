// Smoke stage "themes": every icon visible and every text readable in the PACKAGED app, in Chrome, measured on
// the computed colors of the real page (not on the tokens: scripts/check-contrast.mjs does those). Looks:
//   light            the light theme (Colmeia Clara) and the paper theme (Papel);
//   dark             the default theme (Mel);
//   high contrast    the accessibility setting "high contrast" over a dark and a light theme (it applies
//                    alto-contraste or alto-contraste-claro);
//   forced colors    Windows high contrast / forced colors (Playwright forcedColors: active) over the light and
//                    the dark theme;
//   forced dark      Chrome's automatic dark mode (the "Auto Dark Mode for Web Contents" flag, through the
//                    DevTools Protocol Emulation.setAutoDarkModeOverride) over the light theme: the light theme
//                    must stay as designed (same page background), not be inverted into a broken mix.
// Views: the chat with an answer that has code, a table, a link and math, the Dev desktop and its Settings
// window. For each look and view:
//   icons   every visible svg icon up to 64 px has a paint (stroke or fill) that is not transparent and reaches
//           3:1 against what is behind it;
//   text    every visible text reaches 4.5:1 (3:1 when large), disabled controls excepted (WCAG 1.4.3).
import path from 'node:path';
import { tools, openPage } from '../lib/stage.mjs';
import { appAddress, viewContext, openView, openWindow, closeWindow, MEASURE } from '../lib/ui.mjs';

const LOOKS = [
  { name: 'light', theme: 'colmeia-clara', scheme: 'light' },
  { name: 'paper', theme: 'papel', scheme: 'light' },
  { name: 'dark', theme: 'mel', scheme: 'dark' },
  { name: 'contrast-dark', theme: 'mel', scheme: 'dark', contrast: true },
  { name: 'contrast-light', theme: 'colmeia-clara', scheme: 'light', contrast: true },
  { name: 'forced-light', theme: 'colmeia-clara', scheme: 'light', forced: true },
  { name: 'forced-dark', theme: 'mel', scheme: 'dark', forced: true },
  { name: 'auto-dark', theme: 'colmeia-clara', scheme: 'light', autoDark: true }
];
const ANSWER = 'Texto com `código`, um [link](https://example.com) e uma tabela:\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```js\nconst x = 1;\n```\n\n$$\nx^2\n$$';

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const { page: chat, why } = await openPage(ctx);
  if (!chat) fail(`the color checks need the app page in Chrome: ${why}`);
  const at = await appAddress(chat);
  const detail = { looks: {} };
  const problems = [];
  for (const look of LOOKS) {
    const context = await viewContext(chat, { width: 1280, height: 800, colorScheme: look.scheme, forcedColors: !!look.forced, lang: 'pt-BR', locale: 'pt-BR' });
    const res = detail.looks[look.name] = {};
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(60000);
      let cdp = null;
      const theme = async () => {
        const ok = await page.evaluate(async (id) => {
          const T = await import('/themes/index.js');
          const list = await T.loadThemes();
          const th = list.find((x) => x.id === id);
          if (!th) return false;
          T.applyTheme(th);
          await new Promise((r) => setTimeout(r, 400));
          return true;
        }, look.theme);
        if (!ok) problems.push(`${look.name}: theme ${look.theme} is not in the app`);
        // the accessibility setting puts the high contrast theme of the scheme on top
        if (look.contrast) {
          const hc = await page.evaluate(async () => { const A = await import('/js/a11y.js'); await A.setPrefs({ contrast: 'high' }); await new Promise((r) => setTimeout(r, 500)); return document.documentElement.getAttribute('data-a11y-contrast'); });
          if (hc !== 'high') problems.push(`${look.name}: high contrast did not turn on (${hc})`);
        }
      };
      const measure = async (view, root) => {
        await page.evaluate(MEASURE);
        const r = await page.evaluate((root) => {
          const el = root ? document.querySelector(root) : document.body;
          if (!el) return null;
          const icons = window.__ui.icons(el);
          const texts = window.__ui.texts(el);
          return {
            icons: icons.length, texts: texts.length,
            badIcons: icons.filter((i) => !(i.ratio >= 3)).map((i) => `${i.where} in ${i.parent}: ${i.ratio}:1 (${i.paint} on ${i.bg})`),
            badTexts: texts.filter((x) => !x.disabled && x.ratio < (x.large ? 3 : 4.5)).map((x) => `${x.where} "${x.text}" ${x.ratio}:1 (${x.color})`),
            bg: getComputedStyle(document.body).backgroundColor, htmlBg: getComputedStyle(document.documentElement).backgroundColor
          };
        }, root);
        if (!r) { problems.push(`${look.name} ${view}: ${root} not found`); return null; }
        res[view] = { icons: r.icons, texts: r.texts, badIcons: r.badIcons.length, badTexts: r.badTexts.length, bg: r.bg };
        if (!r.icons) problems.push(`${look.name} ${view}: no icon measured`);
        for (const s of r.badIcons.slice(0, 5)) problems.push(`${look.name} ${view} icon: ${s}`);
        if (r.badIcons.length > 5) problems.push(`${look.name} ${view}: ${r.badIcons.length - 5} more icons`);
        for (const s of r.badTexts.slice(0, 5)) problems.push(`${look.name} ${view} text: ${s}`);
        if (r.badTexts.length > 5) problems.push(`${look.name} ${view}: ${r.badTexts.length - 5} more texts`);
        await page.screenshot({ path: path.join(ctx.out, `themes-${look.name}-${view}.png`) }).catch(() => {});
        return r;
      };

      await openView(page, at, 'chat', null);
      await theme();
      let plainBg = null;
      if (look.autoDark) {
        plainBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setAutoDarkModeOverride', { enabled: true });
        await page.waitForTimeout(400);
      }
      // an answer with the parts that have colors of their own
      await page.evaluate(async (text) => {
        const chat = window.hivedeskChat?.chat;
        if (!chat) return;
        await chat.newChat?.();
        await chat.stream(async (onToken) => { onToken(text); return {}; });
        await new Promise((r) => setTimeout(r, 300));
      }, ANSWER);
      const c = await measure('chat', null);
      if (look.autoDark && c) {
        // a page that declares "only light" keeps its colors under Chrome's automatic dark mode
        res.autoDark = { before: plainBg, after: c.bg };
        if (plainBg !== c.bg) problems.push(`auto-dark: Chrome's forced dark changed the light theme background from ${plainBg} to ${c.bg}`);
      }

      await openView(page, at, 'dev', 'desktop');
      await theme();
      if (cdp) await cdp.send('Emulation.setAutoDarkModeOverride', { enabled: true }).catch(() => {});
      await measure('desktop', null);
      const w = await openWindow(page, 'settings');
      if (w.id) {
        await measure('settings', '.win[data-type="settings"]');
        await closeWindow(page, w.id);
      } else problems.push(`${look.name}: the Settings window did not open (${w.why})`);
      if (cdp) await cdp.detach().catch(() => {});
      if (look.contrast) await page.evaluate(async () => { const A = await import('/js/a11y.js'); await A.setPrefs({ contrast: 'default' }); }).catch(() => {});
    } finally {
      await context.close().catch(() => {});
    }
  }
  detail.problems = problems.slice(0, 100);
  if (problems.length) fail(`${problems.length} color problems: ${problems.slice(0, 30).join(' | ').slice(0, 3000)}`, detail);
  const counted = Object.values(detail.looks).flatMap((l) => Object.values(l)).filter((v) => v && v.icons !== undefined);
  ctx.log(`${LOOKS.length} looks x ${counted.length / LOOKS.length} views: ${counted.reduce((n, v) => n + v.icons, 0)} icons at 3:1 or more, ${counted.reduce((n, v) => n + v.texts, 0)} texts at AA`);
  return { ok: true, detail };
}
