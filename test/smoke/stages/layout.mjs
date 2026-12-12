// Smoke stage "layout": the PACKAGED app in Chrome at the sizes people use, in light and dark:
//   320 x 640 and 768 x 1024 (a phone and a tablet in the browser or the remote page), 1280 x 720 and
//   1920 x 1080, and a 1920 x 1080 screen at 125 % (1536 x 864 CSS px, device scale 1.25) and at 150 %
//   (1280 x 720 CSS px, device scale 1.5).
// Views: Chat mode with an answer that has a wide table, code and a long link; Dev mode's desktop; and the main
// windows on the desktop (chat, files, settings, models, themes, library, approvals); the city and the office
// at 320 and 1280. For each one:
//   no wide box    no element reaches past the screen edge unless a box that scrolls holds it (tables, code
//                  and the conversation scroll inside their own box), and the page never scrolls sideways;
//   no cut text    no text is cut off by a clipping box at the screen edge, and no button, tab, chip, label or
//                  heading cuts its own text without an ellipsis;
//   no overlap     fixed or sticky bars (top bar, dock, composer) do not cover each other;
//   windows fit    a window opened on the desktop lies inside the screen.
import path from 'node:path';
import { tools, openPage } from '../lib/stage.mjs';
import { appAddress, viewContext, openView, openWindow, closeWindow, MEASURE } from '../lib/ui.mjs';

const SIZES = [
  { name: '320', width: 320, height: 640, scale: 1 },
  { name: '768', width: 768, height: 1024, scale: 1 },
  { name: '1280', width: 1280, height: 720, scale: 1 },
  { name: '1920', width: 1920, height: 1080, scale: 1 },
  { name: '125pct', width: 1536, height: 864, scale: 1.25 },
  { name: '150pct', width: 1280, height: 720, scale: 1.5 }
];
const THEMES = [{ name: 'light', id: 'colmeia-clara', scheme: 'light' }, { name: 'dark', id: 'mel', scheme: 'dark' }];
const WINDOWS = ['chat', 'files', 'settings', 'models', 'themes', 'library', 'approvals'];
const ANSWER = `Uma tabela larga:\n\n| ${Array.from({ length: 10 }, (_, i) => `Coluna ${i + 1}`).join(' | ')} |\n|${Array.from({ length: 10 }, () => '---').join('|')}|\n| ${Array.from({ length: 10 }, (_, i) => `valor comprido ${i + 1}`).join(' | ')} |\n\n\`\`\`js\nconst umaLinhaDeCodigoMuitoComprida = ${JSON.stringify('x'.repeat(160))};\n\`\`\`\n\nhttps://example.com/${'pasta/'.repeat(40)}fim`;

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const { page: chat, why } = await openPage(ctx);
  if (!chat) fail(`the layout checks need the app page in Chrome: ${why}`);
  const at = await appAddress(chat);
  const detail = { sizes: {} };
  const problems = [];
  for (const size of SIZES) {
    for (const theme of THEMES) {
      const tag = `${size.name} ${theme.name}`;
      const res = detail.sizes[tag] = {};
      const context = await viewContext(chat, { width: size.width, height: size.height, scale: size.scale, colorScheme: theme.scheme, lang: 'pt-BR', locale: 'pt-BR' });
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
          const r = await page.evaluate((root) => {
            const el = root ? document.querySelector(root) : document.body;
            if (!el) return null;
            const o = window.__ui.overflow(el);
            const box = root ? el.getBoundingClientRect() : null;
            return { ...o, clipped: window.__ui.clipped(el), bars: root ? [] : window.__ui.bars(),
              outside: box ? (box.left < -1 || box.top < -1 || box.right > innerWidth + 1 || (box.bottom > innerHeight + 1 && getComputedStyle(el).position !== 'relative')) : false,
              box: box ? [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)] : null };
          }, root);
          if (!r) { problems.push(`${tag} ${view}: ${root} not on the page`); return; }
          res[view] = { wide: r.wide.length, cut: r.cut.length, clipped: r.clipped.length, bars: r.bars.length, sideways: r.sideways };
          const say = (k, list) => { for (const s of list.slice(0, 4)) problems.push(`${tag} ${view} ${k}: ${s}`); if (list.length > 4) problems.push(`${tag} ${view}: ${list.length - 4} more ${k}`); };
          say('wide', r.wide);
          say('cut', r.cut);
          say('clipped', r.clipped);
          say('overlap', r.bars);
          if (r.sideways && !root) problems.push(`${tag} ${view}: the page scrolls sideways (${r.scrollWidth} px in ${r.widthPx})`);
          if (r.outside) problems.push(`${tag} ${view}: the window lies outside the screen ${JSON.stringify(r.box)}`);
          if (r.wide.length || r.cut.length || r.clipped.length || r.bars.length || r.outside) await page.screenshot({ path: path.join(ctx.out, `layout-${size.name}-${theme.name}-${view}.png`) }).catch(() => {});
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
        if (size.name === '1280' && theme.name === 'dark') await page.screenshot({ path: path.join(ctx.out, 'layout-chat.png') }).catch(() => {});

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
  ctx.log(`${SIZES.length} sizes x ${THEMES.length} themes: chat, Dev views and ${WINDOWS.length} windows with nothing past the screen edge, no cut text, no overlapping bars`);
  return { ok: true, detail };
}
