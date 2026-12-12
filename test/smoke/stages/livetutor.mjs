// Smoke stage "livetutor": the live screen tutor (1i) of the PACKAGED app on a real screen (Xvfb on Linux, the
// runner's desktop on Windows and macOS). A real Chrome window plays a tiny app: a magenta "Inserir" button; once
// it is clicked a cyan "Tabela dinâmica" button appears elsewhere; once that is clicked a green "Pronto" box shows.
// The packaged tutor session (src/live/session.js) runs with the packaged screen capture, overlay and native input;
// in place of the vision model a scripted planner reads the same screenshots and finds the buttons by color, so
// the run is the same on every OS. It checks:
//   1. voice in: the question, spoken by the app's Piper voice into a WAV, goes through speech to text and starts
//      the lesson (the tutor's goal holds the heard words);
//   2. step 1: the mascot flies to the "Inserir" button and points there, the overlay gets a ring on it, and the
//      tutor waits (waiting_for_user) without going on by itself;
//   3. the person's step: a real click with the native input layer on the point the tutor showed; the tutor sees
//      the screen change, looks again and points at "Tabela dinâmica"; after that click it says it is done;
//   4. voice out: every sentence the tutor says is a real, not silent WAV from the TTS.
// Skipped only where the OS does not let a program look or type (as "control"); the voice parts are reported as
// not checked where there is no speech build (macOS without whisper).
import fs from 'node:fs';
import path from 'node:path';
import { tools, appFile, sleep } from '../lib/stage.mjs';
import { ensureSpeech, speak, transcribe, readWav, rms, fold } from '../lib/speech.mjs';
import { findColor, MAGENTA } from './control.mjs';

const QUESTION = 'Como eu crio uma tabela dinâmica?';
const CYAN = (r, g, b) => r < 40 && g > 220 && b > 220;
const PAGE = `<!doctype html><meta charset="utf-8"><title>tutor target</title>
<style>html,body{margin:0;background:#fff;font:18px sans-serif}button{position:absolute;border:0;color:#000;font-size:20px}
#ins{left:60px;top:60px;width:200px;height:90px;background:#ff00ff}#piv{left:380px;top:250px;width:240px;height:90px;background:#00ffff;display:none}
#done{position:absolute;left:60px;top:380px;width:300px;height:80px;background:#00ff00;display:none}</style>
<button id="ins">Inserir</button><button id="piv">Tabela dinâmica</button><div id="done">Pronto</div>
<script>window.clicks=[];document.getElementById('ins').onclick=(e)=>{clicks.push(['ins',e.isTrusted]);e.target.style.display='none';document.getElementById('piv').style.display='block';};
document.getElementById('piv').onclick=(e)=>{clicks.push(['piv',e.isTrusted]);e.target.style.display='none';document.getElementById('done').style.display='block';};</script>`;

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

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const skip = (reason, d = {}) => ({ skipped: true, detail: { reason, ...d } });
  const dir = path.join(ctx.out, 'livetutor');
  fs.mkdirSync(dir, { recursive: true });
  const [screen, inputMod, { decodePng }, { createLiveSession }, overlayMod] = await Promise.all([
    import(appFile(ctx, 'src/control/screen.js')), import(appFile(ctx, 'src/control/input.js')), import(appFile(ctx, 'src/control/png.js')),
    import(appFile(ctx, 'src/live/session.js')), import(appFile(ctx, 'src/live/overlay.js'))
  ]);
  const detail = { platform: process.platform };
  const support = inputMod.inputSupport();
  if (!support.ok && process.platform === 'linux' && process.env.DISPLAY) fail(`input tool missing on this runner: ${support.hint}`);
  if (!support.ok) return skip(`the OS does not let the app type here: ${support.code}`);
  try { await screen.captureScreen({}); } catch (err) {
    if (process.platform !== 'linux') return skip(`no screen to look at: ${err.message}`);
    fail(`screen capture failed: ${err.message}`);
  }

  // voice: the app's own voice and speech to text
  const sp = await ensureSpeech(ctx);
  let goal = QUESTION;
  if (sp.skip) detail.voice = { checked: false, reason: sp.skip };
  else {
    const wav = await speak(ctx, QUESTION, sp.voiceId);
    fs.writeFileSync(path.join(dir, 'question.wav'), wav);
    const heard = await transcribe(ctx, wav, 'pt-BR');
    goal = String(heard.text || '').trim();
    detail.voice = { checked: true, heard: goal };
    if (!/tabela/.test(fold(goal)) || !/dinamica/.test(fold(goal))) fail(`speech to text did not hear the question: "${goal}"`, detail);
  }
  const spoken = [];
  const speakOut = async (text) => {
    if (sp.skip) { spoken.push({ text, checked: false }); return; }
    const wav = await speak(ctx, text, sp.voiceId);
    const w = readWav(wav);
    fs.writeFileSync(path.join(dir, `said-${spoken.length + 1}.wav`), wav);
    spoken.push({ text, seconds: Math.round(w.seconds * 10) / 10, rms: Math.round(rms(w.samples) * 1000) / 1000 });
  };

  const exe = chromePath();
  if (!exe) fail('no Chrome found to open the target window: set CHROME_PATH');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: exe, headless: false, args: ['--no-first-run', '--no-default-browser-check', '--window-position=40,40', '--window-size=760,600', '--disable-features=Translate'] });
  let input = null;
  let overlay = null;
  let session = null;
  try {
    const page = await (await browser.newContext({ viewport: null })).newPage();
    await page.setContent(PAGE);
    await page.bringToFront();
    await sleep(1500);
    const first = await screen.captureScreen({});
    if (!findColor(decodePng(first.png), MAGENTA)) {
      fs.writeFileSync(path.join(dir, 'screen.png'), first.png);
      if (process.platform === 'darwin') return skip('the screenshot does not show other apps’ windows (Screen Recording permission off on this runner)');
      fail('the tutor target window is not in the screenshot (see livetutor/screen.png)');
    }

    // the planner in place of the vision model: the same screenshots, the buttons found by color
    const asks = [];
    const vision = {
      ask: async ({ images, prompt }) => {
        const img = decodePng(images[0]);
        const norm = (b) => ({ x: Math.round((b.cx / img.width) * 1000), y: Math.round((b.cy / img.height) * 1000), box: { x: Math.round((b.x / img.width) * 1000), y: Math.round((b.y / img.height) * 1000), w: Math.round((b.w / img.width) * 1000), h: Math.round((b.h / img.height) * 1000) } });
        const ins = findColor(img, MAGENTA);
        const piv = findColor(img, CYAN);
        let a;
        if (ins) a = { say: 'Primeiro, clique em Inserir.', steps: [{ n: 1, label: 'Inserir', shape: 'circle', ...norm(ins) }], wait_for_change: true, done: false };
        else if (piv) a = { say: 'Agora clique em Tabela dinâmica.', steps: [{ n: 2, label: 'Tabela dinâmica', shape: 'rect', ...norm(piv) }], wait_for_change: true, done: true };
        else a = { say: 'Pronto.', steps: [], wait_for_change: false, done: true };
        asks.push({ prompt: String(prompt).slice(0, 400), saw: ins ? 'ins' : piv ? 'piv' : 'none' });
        return { json: a };
      }
    };
    overlay = overlayMod.createOverlay({ listDisplays: () => screen.listDisplays(), readyMs: 20000 });
    detail.overlayNative = await overlay.available();
    const drawn = [];
    const mascots = [];
    const ov = {
      draw: (cmds) => { drawn.push(cmds); return overlay.draw(cmds); },
      clear: () => overlay.clear(),
      mascot: (m) => { mascots.push(m); return overlay.mascot(m); },
      badge: (on, text) => overlay.badge?.(on, text)
    };
    input = inputMod.createInput({ indicatorText: 'smoke test: the person follows the tutor' });
    const states = [];
    const steps = [];
    const clicks = [];
    let lastStep = null;
    let clicking = false;
    const userDoes = async () => {
      if (clicking || !lastStep) return;
      clicking = true;
      const s = lastStep;
      await sleep(1500); // the tutor waits; it must not go on by itself in this time
      const before = states.at(-1);
      clicks.push({ step: s.n, x: s.x, y: s.y, stateBefore: before, at: Date.now() });
      await input.click(s.x, s.y);
      clicking = false;
    };
    session = createLiveSession({
      capture: () => screen.captureScreen({}), vision, overlay: ov, speak: speakOut, lang: 'pt-BR', fps: 2,
      stepTimeoutMs: 30000, stepPauseMs: 300, maxRounds: 5,
      emit: (type, data) => {
        if (type === 'live.state') { states.push(data.state); if (data.state === 'waiting_for_user') userDoes().catch((err) => clicks.push({ error: err.message })); }
        if (type === 'live.step') { lastStep = data; steps.push({ ...data, at: Date.now() }); }
      }
    });
    const t0 = Date.now();
    const how = await Promise.race([session.heard(goal), sleep(150000).then(() => 'stage_timeout')]);
    detail.lesson = { ended: how, ms: Date.now() - t0, asks, steps: steps.map((s) => ({ n: s.n, label: s.label, x: s.x, y: s.y })), clicks, states: states.slice(0, 30), spoken };
    const pageState = await page.evaluate(() => ({ clicks: window.clicks, done: getComputedStyle(document.getElementById('done')).display !== 'none' }));
    detail.page = pageState;
    await page.screenshot({ path: path.join(dir, 'target-end.png') }).catch(() => {});

    const bad = [];
    if (how !== 'done') bad.push(`the lesson ended "${how}" (done expected)`);
    if (!/tabela/i.test(fold(asks[0]?.prompt || ''))) bad.push('the tutor was not asked with the heard question');
    if (steps.map((s) => s.n).join(',') !== '1,2') bad.push(`the tutor showed steps ${steps.map((s) => s.n).join(',')} (1,2 expected)`);
    if (JSON.stringify(pageState.clicks) !== JSON.stringify([['ins', true], ['piv', true]])) bad.push(`the page saw ${JSON.stringify(pageState.clicks)} (one real click on each button expected)`);
    if (!pageState.done) bad.push('the page did not reach "Pronto"');
    // the tutor waited for each step (the click came while it was waiting, after 1.5 s of waiting)
    for (const c of clicks) if (c.error) bad.push(`the click failed: ${c.error}`); else if (c.stateBefore !== 'waiting_for_user') bad.push(`step ${c.step}: the tutor was "${c.stateBefore}" before the person's click (waiting_for_user expected)`);
    // where it pointed: the mascot and the ring on each step point, inside its button
    const want = [MAGENTA, CYAN];
    for (const [i, s] of steps.entries()) {
      const p = mascots.find((m) => m.state === 'pointing' && m.x === s.x && m.y === s.y);
      if (!p) bad.push(`the mascot did not point at step ${s.n} (${s.x},${s.y})`);
      const ring = drawn.find((cmds) => cmds.some((c) => c.t === 'step' && c.n === s.n));
      if (!ring) bad.push(`the overlay got no drawing for step ${s.n}`);
      const b = findColor(decodePng(first.png), want[i]) || null;
      if (i === 0 && b) {
        const px = { x: (s.x - first.display.x) * (first.width / first.display.w), y: (s.y - first.display.y) * (first.height / first.display.h) };
        if (px.x < b.x || px.x > b.x + b.w || px.y < b.y || px.y > b.y + b.h) bad.push(`step 1 points at ${Math.round(px.x)},${Math.round(px.y)}, outside the Inserir button`);
      }
    }
    if (!spoken.length) bad.push('the tutor said nothing');
    for (const s of spoken) if (s.checked !== false && (s.seconds < 0.3 || s.rms < 0.003)) bad.push(`the spoken sentence "${s.text}" is silent`);
    detail.mascotStates = [...new Set(mascots.map((m) => m.state || (m.hide ? 'hide' : '')))];
    if (bad.length) fail(`${bad.length} live tutor checks failed: ${bad.join(' | ')}`, detail);
    ctx.log(`lesson ${how} in ${detail.lesson.ms} ms, steps ${steps.length}, spoken ${spoken.length}, overlay ${detail.overlayNative ? 'native' : 'in-app'}`);
    return { ok: true, detail };
  } finally {
    try { session?.stop(); } catch { /* stopping */ }
    try { input?.release(); input?.close(); } catch { /* closing */ }
    try { overlay?.close(); } catch { /* closing */ }
    await browser.close().catch(() => {});
  }
}
