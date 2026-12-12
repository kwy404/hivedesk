// Smoke stage "look": "Olha essa tela" in the PACKAGED app on a real screen. A real Chrome window shows a local
// test page with a known error message ("Erro 504: o servidor nao respondeu") and a low contrast button
// ("Enviar pedido", light gray on gray). The picture reader is the smallest vision model (installed after the
// same yes the app asks for, lib/wow.mjs ensureVision).
//   1. look.screen with the question "olha essa tela": the answer comes from the vision model (via "vision") with
//      an opinion, and every mark of the overlay is where its point says on the real screen (box, arrow, label
//      in screen pixels from the picture's origin and size)
//   2. the chat: typing "olha essa tela" in the real composer runs the same look and the answer appears in the
//      chat (when the driver has a browser)
//   3. what the model says: whether the answer mentions the error and the button, and whether a mark falls on
//      the button's place on the screen. A 256M vision model is often too weak for that, so these are reported
//      in detail.quality (with the button's screen rectangle) and do not fail the stage; the engine checks do.
// Skipped where there is no screen (no_capture outside Linux) or the OS hides other apps from screenshots
// (macOS without Screen Recording permission).
import fs from 'node:fs';
import path from 'node:path';
import { tools, openPage, sleep, collect, ensureChat } from '../lib/stage.mjs';
import { ensureVision } from '../lib/wow.mjs';

const ERROR_TEXT = 'Erro 504: o servidor nao respondeu';
const BUTTON = 'Enviar pedido';
const PAGE = `<!doctype html><meta charset="utf-8"><title>Pedido - loja de teste</title>
<style>html,body{margin:0;background:#fff;color:#111;font:20px/1.4 Arial,Helvetica,sans-serif}
#err{position:absolute;left:40px;top:40px;padding:18px 24px;border:3px solid #b00020;color:#b00020;font-weight:bold;font-size:40px}
#form{position:absolute;left:40px;top:200px;font-size:24px}
#send{position:absolute;left:640px;top:420px;width:300px;height:90px;background:#d4d4d4;color:#c4c4c4;border:0;border-radius:8px;font-size:30px}</style>
<div id="err">${ERROR_TEXT}</div><div id="form">Seu pedido numero 7781 nao foi enviado.</div><button id="send">${BUTTON}</button>`;

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const env = process.env;
  const list = process.platform === 'win32'
    ? [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((r) => [path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')])
    : process.platform === 'darwin'
      ? ['Google Chrome', 'Chromium', 'Microsoft Edge'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`)
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return list.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

/** The overlay commands the engine must draw for its points (the same layout as src/look/opinion.js). */
export function expectedBoxes(points, frame) {
  const sx = frame.width / 1000;
  const sy = frame.height / 1000;
  return points.map((p) => {
    const w = Math.max(16, p.w * sx);
    const h = Math.max(16, p.h * sy);
    const cx = frame.origin.x + p.x * sx;
    const cy = frame.origin.y + p.y * sy;
    return { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w: Math.round(w), h: Math.round(h), cx, cy };
  });
}

const inside = (pt, r, m = 40) => pt.cx >= r.x - m && pt.cx <= r.x + r.w + m && pt.cy >= r.y - m && pt.cy <= r.y + r.h + m;

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const log = ctx.log || (() => {});
  const detail = { platform: process.platform };
  const skip = (reason) => ({ skipped: true, detail: { ...detail, reason } });

  try { await cmd('screen.capture', { keep: false }, 60000); } catch (err) {
    if (err.code === 'no_capture' && process.platform !== 'linux') return skip(`no screen: ${err.engineMessage || err.message}`);
    fail(`screen.capture failed: ${err.code || ''} ${err.engineMessage || err.message}`);
  }
  const st0 = await cmd('look.status', {});
  detail.status = { vision: st0.vision, ocr: st0.ocr, overlay: st0.overlay };
  detail.vision = await ensureVision(ctx, log);

  const exe = chromePath();
  if (!exe) fail('no Chrome found to show the test page: set CHROME_PATH');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: exe, headless: false, args: ['--no-first-run', '--no-default-browser-check', '--window-position=0,0', '--window-size=1100,700', '--disable-features=Translate'] });
  await ctx.client.connect();
  const frames = collect(ctx.client, (type, d) => (type === 'look.result' || type === 'look.state' ? { type, ...d } : null));
  try {
    const page = await (await browser.newContext({ viewport: null })).newPage();
    await page.setContent(PAGE);
    await page.bringToFront();
    await sleep(1500);
    // the button on the real screen, in device pixels
    const button = await page.evaluate(() => {
      const r = document.getElementById('send').getBoundingClientRect();
      const k = window.devicePixelRatio || 1;
      const left = window.screenX + (window.outerWidth - window.innerWidth) / 2;
      const top = window.screenY + (window.outerHeight - window.innerHeight);
      return { x: Math.round((left + r.left) * k), y: Math.round((top + r.top) * k), w: Math.round(r.width * k), h: Math.round(r.height * k) };
    });
    detail.button = button;
    if (process.platform === 'darwin') {
      // macOS without Screen Recording permission shows only the desktop in a screenshot
      const d = await cmd('screen.describe', { model: false }, 120000).catch(() => null);
      if (d?.ocr && !/504|servidor|pedido/i.test(String(d.text || ''))) return skip('the screenshot shows no other app windows here (macOS Screen Recording permission off on this runner)');
    }

    /* ---------- 1. the engine ---------- */
    const t0 = Date.now();
    const r = await cmd('look.screen', { target: 'screen', question: 'olha essa tela', lang: 'pt-BR' }, 900000);
    detail.look = { ms: Date.now() - t0, via: r.via, kind: r.kind, title: r.title, opinion: String(r.opinion || '').slice(0, 600), verdict: r.verdict, points: r.points, drawn: r.drawn, target: r.target, frame: { origin: r.origin, width: r.width, height: r.height }, overlay: (r.overlay || []).length, picture: !!r.image };
    if (r.refused) fail(`look.screen refused a harmless question: ${r.message}`, detail);
    const bad = [];
    if (r.via !== 'vision') bad.push(`the answer did not come from the vision model (via ${r.via})`);
    if (!String(r.opinion || '').trim()) bad.push('the opinion is empty');
    if (!(r.width > 0 && r.height > 0 && r.origin && Number.isFinite(r.origin.x))) bad.push('the result has no picture frame (origin, width, height)');
    const rects = (r.overlay || []).filter((c) => c.t === 'rect');
    const want = expectedBoxes(r.points || [], r);
    if (rects.length !== want.length) bad.push(`${rects.length} boxes for ${want.length} points`);
    want.forEach((w, i) => { const g = rects[i]; if (!g || Math.abs(g.x - w.x) > 1 || Math.abs(g.y - w.y) > 1 || Math.abs(g.w - w.w) > 1 || Math.abs(g.h - w.h) > 1) bad.push(`box ${i + 1} is at ${JSON.stringify(g)}, its point says ${JSON.stringify(w)}`); });
    if ((r.points || []).length && !r.drawn && !r.image) bad.push('the marks were neither drawn on the screen nor sent as a marked picture');
    if (!frames.list.some((f) => f.type === 'look.result' && f.id === r.id)) bad.push('no look.result frame for the look');

    /* ---------- 3. what the model said (reported) ---------- */
    const said = `${r.title || ''} ${r.opinion || ''} ${r.verdict || ''} ${(r.points || []).map((p) => p.label).join(' ')}`;
    detail.quality = {
      mentionsError: /504|erro|error|servidor|server/i.test(said),
      mentionsButton: /bot[aã]o|button|enviar|contraste|contrast|pedido/i.test(said),
      markOnButton: want.some((w) => inside(w, button)),
      marks: want.map((w) => ({ x: Math.round(w.cx), y: Math.round(w.cy) }))
    };
    log(`vision answer in ${Math.round(detail.look.ms / 1000)} s, kind ${r.kind}, ${want.length} marks; mentions error ${detail.quality.mentionsError}, button ${detail.quality.mentionsButton}, mark on the button ${detail.quality.markOnButton}`);

    /* ---------- 2. the chat ---------- */
    const { page: app, why } = await openPage(ctx);
    if (!app) detail.chat = `not checked: ${why}`;
    else {
      await ensureChat(app);
      await page.bringToFront().catch(() => {});
      const before = await app.locator('article.cx-msg.cx-a').count();
      const n0 = frames.list.filter((f) => f.type === 'look.result').length;
      const input = app.locator('textarea.cx-input');
      await input.click();
      await input.fill('olha essa tela');
      await app.keyboard.press('Enter');
      const got = await app.waitForFunction((n) => {
        const a = [...document.querySelectorAll('article.cx-msg.cx-a')];
        return a.length > n && (a.at(-1).querySelector('.cx-body')?.textContent || '').trim().length > 10;
      }, before, { timeout: 900000, polling: 500 }).then(() => true, () => false);
      const text = await app.evaluate(() => ([...document.querySelectorAll('article.cx-msg.cx-a')].pop()?.querySelector('.cx-body')?.innerText || '').slice(0, 400));
      const looked = frames.list.filter((f) => f.type === 'look.result').length > n0;
      detail.chat = { answered: got, looked, text };
      if (!got) bad.push('typing "olha essa tela" in the chat gave no answer');
      else if (!looked) bad.push(`the chat answered without looking at the screen: ${text.slice(0, 120)}`);
    }
    if (bad.length) fail(`${bad.length} look checks failed: ${bad.join(' | ')}`, detail);
    return { ok: true, detail };
  } finally {
    frames.off();
    await cmd('look.clear', {}).catch(() => {});
    await browser.close().catch(() => {});
  }
}
