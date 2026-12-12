// Smoke stage "quickask": quick ask with text selected in ANOTHER app (CHAT POWER 6). A real (not headless) Chrome
// window shows a paragraph; the stage selects it with a real triple click (xdotool), presses the global hotkey
// Ctrl+Alt+Space (xdotool), and checks that:
//   1. the packaged app grabbed the hotkey on the X server (desktop/helpers/linux-hotkeys.py, live.hotkeys);
//   2. the press reached the engine and came back as live.hotkey { id: 'ask' } with the selected paragraph,
//      read from the X11 primary selection (live.selection gives the same text);
//   3. the app page opened its quick ask box with that text (the placeholder counts its characters), and, when a
//      model is loaded, "Summarize" streams an answer into the box.
// Linux under Xvfb only: Windows reads the selection with UI Automation or Ctrl+C and macOS with Cmd+C, which
// need a person's desktop session (skipped there with the reason).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tools, appFile, openPage, sleep, waitUntil, collect } from '../lib/stage.mjs';
import { findColor } from './control.mjs';

const TEXT = 'Photosynthesis turns light, water and carbon dioxide into sugar and oxygen inside the leaves of plants.';
const PAGE = `<!doctype html><meta charset="utf-8"><title>quick ask source</title>
<style>html,body{margin:0;background:#fff;font:22px/1.5 sans-serif}#p{position:absolute;left:60px;top:60px;width:620px;padding:16px;background:#00ffff;color:#000}</style>
<p id="p">${TEXT}</p>`;
const CYAN = (r, g, b) => r < 40 && g > 220 && b > 220;

const run = (cmd, args) => new Promise((resolve, reject) => {
  const c = spawn(cmd, args, { stdio: 'ignore' });
  c.on('error', reject);
  c.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited with ${code}`))));
});

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = { platform: process.platform };
  if (process.platform !== 'linux') return { skipped: true, detail: { reason: `selection from another app is checked on the Linux runner; on ${process.platform} it needs a person's desktop session (UI Automation, Ctrl+C or Cmd+C)` } };
  if (!process.env.DISPLAY) fail('no DISPLAY: the Linux smoke runs under xvfb-run');
  const [screen, { decodePng }] = await Promise.all([import(appFile(ctx, 'src/control/screen.js')), import(appFile(ctx, 'src/control/png.js'))]);

  // 1. the hotkey on the X server
  const hk = await cmd('live.hotkeys', {}, 30000);
  detail.hotkeys = hk.linux;
  if (!hk.linux?.ok || !hk.linux.ids?.includes('ask')) fail(`the quick ask hotkey was not grabbed: ${JSON.stringify(hk.linux)}`, detail);

  const exe = chromePath();
  if (!exe) fail('no Chrome found to open the source window: set CHROME_PATH');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: exe, headless: false, args: ['--no-first-run', '--no-default-browser-check', '--window-position=40,40', '--window-size=800,500'] });
  await ctx.client.connect();
  const frames = collect(ctx.client, (type, data) => (type === 'live.hotkey' ? { ...data, at: Date.now() } : null));
  try {
    const page = await (await browser.newContext({ viewport: null })).newPage();
    await page.setContent(PAGE);
    await page.bringToFront();
    await sleep(1200);

    // a real triple click on the paragraph selects it (and fills the X11 primary selection)
    const shot = await screen.captureScreen({});
    const box = findColor(decodePng(shot.png), CYAN);
    if (!box) { fs.writeFileSync(path.join(ctx.out, 'quickask-screen.png'), shot.png); fail('the paragraph is not on the screen (see quickask-screen.png)'); }
    const x = Math.round(shot.display.x + box.cx * (shot.display.w / shot.width));
    const y = Math.round(shot.display.y + box.cy * (shot.display.h / shot.height));
    await run('xdotool', ['mousemove', String(x), String(y), 'click', '--repeat', '3', '--delay', '90', '1']);
    await sleep(500);
    detail.pageSelection = await page.evaluate(() => String(getSelection()).trim());
    if (!detail.pageSelection.includes('Photosynthesis')) fail(`the triple click did not select the paragraph ("${detail.pageSelection}")`, detail);

    // 2. the hotkey with the selection
    const pressedAt = Date.now();
    await run('xdotool', ['key', '--clearmodifiers', 'ctrl+alt+space']);
    const got = await waitUntil(() => frames.list.find((f) => f.id === 'ask' && f.at >= pressedAt), 15000);
    detail.frame = got ? { selection: got.selection, via: got.via, reason: got.reason || null, ms: got.at - pressedAt } : null;
    if (!got) fail('pressing Ctrl+Alt+Space sent no live.hotkey ask frame', detail);
    if (!String(got.selection || '').includes(TEXT.slice(0, 40))) fail(`the hotkey came without the selected text (got "${String(got.selection).slice(0, 80)}", via ${got.via}, ${got.reason || ''})`, detail);
    const direct = await cmd('live.selection', {}, 20000);
    detail.direct = { via: direct.via, same: String(direct.text).includes(TEXT.slice(0, 40)) };
    if (!detail.direct.same) fail('live.selection does not give the selected text', detail);

    // 3. the app page opens the quick ask box with that text
    const { page: app, why } = await openPage(ctx);
    if (!app) { detail.ui = { skipped: why }; }
    else {
      const t0 = Date.now();
      await run('xdotool', ['key', '--clearmodifiers', 'ctrl+alt+space']);
      const opened = await app.waitForFunction(() => { const b = document.querySelector('.cx-qa'); return b && !b.hidden && b.classList.contains('cx-qa-sel') ? document.querySelector('.cx-qa-in')?.placeholder || 'open' : null; }, null, { timeout: 20000 }).then((h) => h.jsonValue()).catch(() => null);
      detail.ui = { opened: !!opened, placeholder: opened, ms: Date.now() - t0 };
      if (!opened) fail('the app page did not open the quick ask box with the selected text', detail);
      await app.screenshot({ path: path.join(ctx.out, 'quickask-box.png') }).catch(() => {});
      const status = await ctx.client.getJson('/api/assist/status').catch(() => ({}));
      if (status.ready === true) {
        await app.locator('.cx-qa [data-qa="summarize"]').click({ timeout: 10000 });
        const answer = await app.waitForFunction(() => { const o = document.querySelector('.cx-qa-out'); const t = o?.innerText?.trim() || ''; const busy = o?.querySelector('.cx-help'); return !busy && t.length > 10 ? t : null; }, null, { timeout: 240000, polling: 500 }).then((h) => h.jsonValue()).catch(() => null);
        detail.ui.answer = answer ? answer.slice(0, 200) : null;
        if (!answer) fail('Summarize on the selected text gave no answer in the quick ask box', detail);
      } else detail.ui.answer = { skipped: 'no model loaded' };
      await app.keyboard.press('Escape').catch(() => {});
    }
    ctx.log(`selection via ${got.via} in ${detail.frame.ms} ms; box ${detail.ui.opened ? 'opened' : detail.ui.skipped}`);
    return { ok: true, detail };
  } finally {
    frames.off();
    await browser.close().catch(() => {});
  }
}
