// Smoke stage "control": computer control of the PACKAGED app moves the real mouse and keyboard.
// A small local page opens in a real (not headless) Chrome window: a magenta button that counts its clicks and
// keeps where it was hit, and a text box with a green border. The packaged control loop (src/control/loop.js)
// runs with the packaged screen capture and the packaged OS input (src/control/screen.js, input.js); in place of
// the vision model a scripted planner reads the same screenshots and finds the button and the box by color, so
// the run is the same on every OS. It asserts:
//   the loop ends done after click, click, type;
//   the page saw exactly one trusted click, within 10 px of the button center, and the box holds the typed text;
//   the click went where the screenshot showed the button (the 0..1000 to pixels mapping, within 4 px);
//   the overlay: at each "point" step the packaged overlay draws its ring there, and the command that reaches the
//   native helper carries the target in the helper's units (physical on Windows, points elsewhere, within 2).
// Skipped, with the reason the app gives, only where the OS does not let a program look or type: no screen
// (a runner without a desktop), screen recording or accessibility permission missing (macOS), no input tool
// (Wayland without ydotool). On Linux under Xvfb a missing xdotool fails: smoke.yml installs it. The overlay is not checked (and says why) where it cannot run: no compositor
// under Xvfb, no GTK. The overlay hides itself from screenshots on Windows and macOS (display affinity), so its
// position is read from the helper's commands, not from pixels.
import fs from 'node:fs';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { tools, appFile, sleep } from '../lib/stage.mjs';

const TEXT = 'smoke ok 42';
const PAGE = `<!doctype html><meta charset="utf-8"><title>control target</title>
<style>html,body{margin:0;background:#fff;font:16px sans-serif}#go{position:absolute;left:60px;top:60px;width:240px;height:110px;background:#ff00ff;border:0;color:#fff;font-size:22px}
#box{position:absolute;left:60px;top:230px;width:320px;height:56px;border:8px solid #00ff00;outline:none;font-size:22px;padding:0 10px;background:#fff}</style>
<button id="go">click me</button><input id="box" autocomplete="off">
<script>window.hits=[];document.getElementById('go').addEventListener('click',(e)=>{const r=e.currentTarget.getBoundingClientRect();window.hits.push({trusted:e.isTrusted,x:e.clientX-r.left,y:e.clientY-r.top,w:r.width,h:r.height,detail:e.detail});});</script>`;

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const env = process.env;
  const list = process.platform === 'win32'
    ? [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((r) => [path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')])
    : process.platform === 'darwin'
      ? ['Google Chrome', 'Chromium', 'Microsoft Edge'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`)
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge'];
  return list.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

/** The bounding box of the pixels of one color in a decoded screenshot (physical pixels of the display). */
export function findColor(img, test, { step = 2 } = {}) {
  const { width, height, channels, data } = img;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, n = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * channels;
      if (test(data[i], data[i + 1], data[i + 2])) { n++; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    }
  }
  if (n < 40) return null;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, cx: Math.round((x0 + x1) / 2), cy: Math.round((y0 + y1) / 2), n };
}
export const MAGENTA = (r, g, b) => r > 220 && g < 50 && b > 220;
export const GREEN = (r, g, b) => r < 50 && g > 220 && b < 50;

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const skip = (reason, detail = {}) => ({ skipped: true, detail: { reason, ...detail } });
  const [{ runControl }, screen, inputMod, { decodePng }, { toNormalized }, overlayMod] = await Promise.all([
    import(appFile(ctx, 'src/control/loop.js')), import(appFile(ctx, 'src/control/screen.js')), import(appFile(ctx, 'src/control/input.js')),
    import(appFile(ctx, 'src/control/png.js')), import(appFile(ctx, 'src/control/coords.js')), import(appFile(ctx, 'src/live/overlay.js'))
  ]);
  const detail = { platform: process.platform };

  // what the OS lets a program do, as the app sees it
  const support = inputMod.inputSupport();
  detail.input = support;
  // Linux under Xvfb can always take input (XTEST): a missing xdotool is a runner setup gap, not a limit
  if (!support.ok && process.platform === 'linux' && process.env.DISPLAY && support.code === 'no_input') fail(`input tool missing on this runner (the workflow must install xdotool): ${support.hint}`);
  if (!support.ok) return skip(`the OS does not let the app type here: ${support.code} (${support.hint})`, detail);
  let first;
  try { first = await screen.captureScreen({}); } catch (err) {
    if (err.code === 'no_capture' && process.platform !== 'linux') return skip(`no screen to look at: ${err.message}`, detail);
    fail(`screen capture failed: ${err.code || ''} ${err.message}`);
  }
  detail.screen = { width: first.width, height: first.height, scale: first.scale, display: first.display };

  // the target window, in a real Chrome window on the desktop
  const exe = chromePath();
  if (!exe) fail('no Chrome found to open the target window: set CHROME_PATH');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: exe, headless: false, args: ['--no-first-run', '--no-default-browser-check', '--window-position=40,40', '--window-size=760,560', '--disable-features=Translate'] });
  let input = null;
  let overlay = null;
  try {
    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    await page.setContent(PAGE);
    await page.bringToFront();
    await sleep(1500);

    // the window must be visible in a screenshot, or the OS hides other apps' windows from this one
    const seen = findColor(decodePng((await screen.captureScreen({})).png), MAGENTA);
    if (!seen) {
      await fs.promises.writeFile(path.join(ctx.out, 'control-screen.png'), (await screen.captureScreen({}).catch(() => ({ png: Buffer.alloc(0) }))).png).catch(() => {});
      if (process.platform === 'darwin') return skip('the screenshot does not show other apps’ windows (macOS Screen Recording permission is off for this runner)', detail);
      fail('the target window is not in the screenshot (see control-screen.png)');
    }
    detail.buttonOnScreen = seen;

    // the overlay, with the commands to the native helper recorded on their way
    const sent = [];
    const spawn = (cmd, args, opts) => {
      const c = nodeSpawn(cmd, args, opts);
      const write = c.stdin.write.bind(c.stdin);
      c.stdin.write = (chunk, ...rest) => { sent.push(String(chunk)); return write(chunk, ...rest); };
      return c;
    };
    overlay = overlayMod.createOverlay({ spawn, listDisplays: () => screen.listDisplays(), readyMs: 20000 });
    const overlayOn = await overlay.available();
    const draws = [];

    input = inputMod.createInput({ indicatorText: 'smoke test control' });
    const plan = [];
    const decide = async ({ screenshot, history }) => {
      const img = decodePng(screenshot.png);
      const n = history.length;
      if (n === 0) {
        const b = findColor(img, MAGENTA);
        if (!b) return { type: 'ask', say: 'the magenta button is not on the screen' };
        const at = toNormalized({ x: screenshot.display.x + b.cx * (screenshot.display.w / screenshot.width), y: screenshot.display.y + b.cy * (screenshot.display.h / screenshot.height) }, screenshot);
        plan.push({ step: 'button', box: b, at });
        return { type: 'click', ...at, say: 'click the button' };
      }
      if (n === 1) {
        const g = findColor(img, GREEN);
        if (!g) return { type: 'ask', say: 'the green text box is not on the screen' };
        const at = toNormalized({ x: screenshot.display.x + g.cx * (screenshot.display.w / screenshot.width), y: screenshot.display.y + g.cy * (screenshot.display.h / screenshot.height) }, screenshot);
        plan.push({ step: 'box', box: g, at });
        return { type: 'click', ...at, say: 'click the text box' };
      }
      if (n === 2) return { type: 'type', text: TEXT, say: 'type the text' };
      return { type: 'done', say: 'done' };
    };
    const points = [];
    let result;
    try {
      result = await runControl({
        goal: 'click the magenta button, then type in the green box',
        look: () => screen.captureScreen({}),
        decide,
        input,
        confirm: async () => true,
        maxSteps: 6,
        onStep: (s) => {
          if (s.phase !== 'point') return;
          points.push({ x: s.x, y: s.y });
          if (overlayOn) draws.push(overlay.draw([{ t: 'circle', x: s.x, y: s.y, r: 30 }]));
        }
      });
    } catch (err) {
      if (err.code === 'needs_permission') return skip(`the OS asks for a permission to move the mouse: ${err.message}`, detail);
      if (err.code === 'no_input' || err.code === 'unsupported') return skip(`no input on this system: ${err.message}`, detail);
      throw err;
    }
    const drawn = await Promise.all(draws);
    await sleep(500);
    const state = await page.evaluate(() => ({ hits: window.hits, value: document.getElementById('box').value, focused: document.activeElement?.id || null }));
    await page.screenshot({ path: path.join(ctx.out, 'control-target.png') }).catch(() => {});
    detail.run = { done: result.done, stoppedBy: result.stoppedBy, reason: result.reason, question: result.question, steps: result.steps.map((s) => ({ type: s.action.type, at: s.at, error: s.error, changed: s.changed })) };
    detail.plan = plan;
    detail.page = state;
    detail.points = points;

    const bad = [];
    if (result.question && /not on the screen/.test(result.question)) bad.push(`the planner could not see the target: ${result.question}`);
    if (!result.done) bad.push(`the control run did not finish: ${result.stoppedBy || ''} ${result.reason || result.question || result.error || ''}`);
    const types = result.steps.map((s) => s.action.type).join(',');
    if (types !== 'click,click,type,done') bad.push(`steps were ${types}`);
    for (const s of result.steps) if (s.error) bad.push(`step ${s.action.type} failed: ${s.error}`);
    if (state.hits.length !== 1) bad.push(`the button saw ${state.hits.length} clicks (1 expected)`);
    const hit = state.hits[0];
    if (hit) {
      if (!hit.trusted) bad.push('the click was not a real (trusted) input event');
      const off = Math.hypot(hit.x - hit.w / 2, hit.y - hit.h / 2);
      detail.offCenterCssPx = Math.round(off * 10) / 10;
      if (off > 10) bad.push(`the click landed ${Math.round(off)} px from the button center`);
    }
    if (state.value !== TEXT) bad.push(`the text box holds "${state.value}" ("${TEXT}" expected)`);
    // the mapping: the point clicked is the center the planner saw
    const p0 = points[0];
    const b0 = plan[0]?.box;
    if (p0 && b0) {
      const want = { x: first.display.x + b0.cx * (first.display.w / first.width), y: first.display.y + b0.cy * (first.display.h / first.height) };
      const d = Math.hypot(p0.x - want.x, p0.y - want.y);
      detail.mappingErrorPx = Math.round(d * 10) / 10;
      if (d > 4) bad.push(`the click point ${p0.x},${p0.y} is ${Math.round(d)} px from the button center ${Math.round(want.x)},${Math.round(want.y)}`);
    }

    // the overlay ring at the points, in the helper's units
    if (!overlayOn) detail.overlay = { checked: false, reason: overlay.reason() };
    else if (!drawn.every(Boolean)) detail.overlay = { checked: false, reason: overlay.reason() || 'the helper did not start' };
    else {
      const sup = overlay.support();
      const displays = await screen.listDisplays().catch(() => []);
      const rings = sent.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((m) => m?.t === 'draw').map((m) => m.cmds.find((c) => c.t === 'circle')).filter(Boolean);
      const want = points.map((p) => {
        if (sup.units !== 'logical') return { x: p.x, y: p.y };
        const d = displays.find((s) => p.x >= s.x && p.x < s.x + s.width && p.y >= s.y && p.y < s.y + s.height) || displays.find((s) => s.primary) || { x: 0, y: 0, scale: 1 };
        const s = d.scale || 1;
        return { x: d.x / s + (p.x - d.x) / s, y: d.y / s + (p.y - d.y) / s };
      });
      detail.overlay = { checked: true, kind: sup.kind, units: sup.units, rings: rings.slice(0, 4), want };
      // A helper that starts slowly (Windows) gets the newest ring only: draws are merged, never wrong. Each ring must sit
      // on one of the click points and the last ring on the last click.
      if (!rings.length) bad.push(`the overlay helper got no ring for ${points.length} points`);
      const near = (r, w) => Math.hypot(r.x - w.x, r.y - w.y) <= 2;
      rings.forEach((r, i) => { if (!want.some((w) => near(r, w))) bad.push(`overlay ring ${i + 1} at ${r.x},${r.y} is on none of the click points (${sup.units})`); });
      const lastRing = rings[rings.length - 1], lastWant = want[want.length - 1];
      if (lastRing && lastWant && !near(lastRing, lastWant)) bad.push(`the last overlay ring at ${lastRing.x},${lastRing.y}, expected ${Math.round(lastWant.x)},${Math.round(lastWant.y)} (${sup.units})`);
      await overlay.clear();
    }
    if (bad.length) fail(`${bad.length} control checks failed: ${bad.join(' | ')}`, detail);
    ctx.log(`${support.kind}: clicked ${detail.offCenterCssPx} px from center, typed "${state.value}", overlay ${detail.overlay.checked ? `ok (${detail.overlay.units})` : `not checked: ${detail.overlay.reason}`}`);
    return { ok: true, detail };
  } finally {
    try { input?.release(); input?.close(); } catch { /* closing */ }
    try { overlay?.close(); } catch { /* closing */ }
    await browser.close().catch(() => {});
  }
}
