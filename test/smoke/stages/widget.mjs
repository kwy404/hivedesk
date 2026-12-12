// Smoke stage "widget": the floating assistant (1i) of the PACKAGED app. The desktop shell shows
// ui/live/widget.html in a small always on top window (desktop/widget.js); this stage opens that same page from
// the engine, at the window's size, in the driver's Chrome (the native window itself is a webview the driver
// cannot type into), and checks:
//   1. the window the shell would open: always on top, frameless, out of the taskbar, on the widget page with the
//      engine token (widgetConfig of the packaged desktop/widget.js);
//   2. the page boots, a click on the orb opens the card (text box, mic, quick actions);
//   3. a question typed in the card is answered there: the chat model's tokens stream into the card (assist
//      frames of that request) and the final answer stays in the card, without opening the main window.
import fs from 'node:fs';
import path from 'node:path';
import { tools, appFile, openPage, collect } from '../lib/stage.mjs';
import { engineToken } from '../lib/speech.mjs';

const QUESTION = 'Quanto é 2 + 2? Responda só com o número.';

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const detail = {};
  const { widgetConfig } = await import(appFile(ctx, 'desktop/widget.js'));
  const token = await engineToken(ctx);
  const url = `${ctx.baseUrl}/live/widget.html${token ? `?t=${token}` : ''}`;
  const cfg = widgetConfig({ url, pos: { x: 20, y: 20 } });
  const win = cfg.modes.window;
  detail.window = { url: cfg.url.replace(/t=[0-9a-f]+/, 't=…'), alwaysOnTop: win.alwaysOnTop, borderless: win.borderless, skipTaskbar: win.skipTaskbar, size: `${win.width}x${win.height}` };
  if (!win.alwaysOnTop || !win.borderless || !win.skipTaskbar || !/\/live\/widget\.html/.test(cfg.url)) fail('the floating window is not a small always on top window on the widget page', detail);

  const { page: main, why } = await openPage(ctx);
  if (!main) fail(`no browser for the widget page: ${why}`);
  const page = await main.context().newPage();
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 200)));
  await page.setViewportSize({ width: 380, height: 560 });
  await ctx.client.connect();
  // Stages share one engine: a live tutor session left on by an earlier stage would send the plain question to
  // the screen tutor. The session found on is recorded (with its last lines, to find the stage that left it)
  // and stopped, so this stage checks the plain answer path it is about.
  const liveBefore = await ctx.client.command('live.status', {}, { timeoutMs: 20000 }).catch(() => null);
  if (liveBefore && (liveBefore.state && liveBefore.state !== 'off' || liveBefore.control)) {
    detail.liveLeftOn = { state: liveBefore.state, control: liveBefore.control, transcript: (liveBefore.transcript || []).slice(-4) };
    await ctx.client.command('live.stop', {}, { timeoutMs: 20000 }).catch(() => {});
  }
  const frames = collect(ctx.client, (type, data) => (type === 'assist.token' || type === 'assist.phase' ? { type, reqId: data?.reqId, at: Date.now() } : null));
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.lv-fl-orb', { state: 'visible', timeout: 60000 });
    await page.waitForFunction(async () => (await import('/js/net.js')).isOpen(), null, { timeout: 30000, polling: 250 });
    await page.click('.lv-fl-orb');
    await page.waitForSelector('.lv-fl-card:not([hidden]) .lv-input', { state: 'visible', timeout: 15000 });
    detail.card = await page.evaluate(() => ({ mic: !!document.querySelector('.lv-fl-card .lv-mic'), buttons: [...document.querySelectorAll('.lv-fl-card .lv-btn')].length }));
    if (!detail.card.mic || detail.card.buttons < 5) fail('the widget card has no mic or quick actions', detail);
    const status = await ctx.client.getJson('/api/assist/status').catch(() => ({}));
    if (status.ready !== true) return { skipped: true, detail: { ...detail, reason: 'no chat model is loaded in this run' } };

    const t0 = Date.now();
    await page.fill('.lv-input', QUESTION);
    await page.press('.lv-input', 'Enter');
    await page.waitForFunction((q) => [...document.querySelectorAll('.lv-line.user')].some((l) => l.textContent === q), QUESTION, { timeout: 10000 });
    const answer = await page.waitForFunction(() => {
      const lines = [...document.querySelectorAll('.lv-line.assistant')];
      const last = lines.at(-1)?.textContent?.trim() || '';
      // the card is busy (its screen button disabled) while the answer streams
      const busy = [...document.querySelectorAll('.lv-fl-card .lv-btn')].some((b) => b.disabled);
      return last && last !== '...' && !busy ? last : null;
    }, null, { timeout: 300000, polling: 500 }).then((h) => h.jsonValue()).catch(() => null);
    await page.screenshot({ path: path.join(ctx.out, 'widget-answer.png') }).catch(() => {});
    const tokens = frames.list.filter((f) => f.type === 'assist.token' && f.at >= t0);
    detail.answer = { text: answer ? answer.slice(0, 200) : null, ms: Date.now() - t0, tokens: tokens.length, firstTokenMs: tokens[0] ? tokens[0].at - t0 : null };
    detail.pageErrors = errors.slice(0, 5);
    if (!answer) fail('the widget showed no answer to the typed question', detail);
    if (!tokens.length) fail('no assist tokens streamed for the widget question', detail);
    if (/error|erro/i.test(answer) && answer.length < 80) fail(`the widget showed an error: ${answer}`, detail);
    if (errors.length) fail(`the widget page threw: ${errors[0]}`, detail);
    fs.writeFileSync(path.join(ctx.out, 'widget-answer.txt'), answer);
    ctx.log(`answered in ${detail.answer.ms} ms with ${tokens.length} tokens: ${answer.slice(0, 60)}`);
    return { ok: true, detail };
  } finally {
    frames.off();
    await page.close().catch(() => {});
  }
}
