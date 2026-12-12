// Smoke stage "screenvision": screen vision mode (1h) of the PACKAGED app on a real screen. A real Chrome window
// shows a known synthetic screen: large black text "HIVEDESK 4821" on white. It checks:
//   1. screenshot: screen.capture gives a valid PNG of the screen's size;
//   2. describe: screen.describe reads the drawn text with the system's OCR (Tesseract on Linux, Windows OCR,
//      the macOS Vision framework) and says it in its description (asserted on the drawn words, not on wording);
//   3. recording: screen.record (the engine's own capture, 4 s at 2 frames a second) while the page switches to
//      a second scene "SCENE TWO 7350" halfway: every captured frame counted, the scene change kept as a key
//      frame (smart sampling), the last key frame read back by OCR shows the second scene, and the MP4 of the
//      recording (ffmpeg, downloaded by the app after a yes when missing) is a valid video of about that length.
// Skipped where the OS hides other apps' windows from screenshots (macOS without Screen Recording permission) or
// has no screen; on Linux a missing tesseract fails (smoke.yml installs it).
import fs from 'node:fs';
import path from 'node:path';
import { tools, sleep, collect } from '../lib/stage.mjs';
import { checkPng, checkMp4 } from '../lib/validate.mjs';

const ONE = 'HIVEDESK 4821';
const TWO = 'SCENE TWO 7350';
const PAGE = `<!doctype html><meta charset="utf-8"><title>screen vision target</title>
<style>html,body{margin:0;background:#fff;color:#000;font:bold 72px/1.2 Arial,Helvetica,sans-serif}#t{position:absolute;left:60px;top:80px;letter-spacing:4px}
body.two{background:#fff}body.two #t{top:220px}</style><div id="t">${ONE}</div>`;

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

const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const hasWords = (text, want) => { const n = ` ${norm(text)} `; return want.split(' ').every((w) => n.includes(` ${w} `) || n.replace(/ /g, '').includes(w)); };

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'screenvision');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { platform: process.platform };
  const skip = (reason) => ({ skipped: true, detail: { ...detail, reason } });

  // 1. screenshot
  let shot;
  try { shot = await cmd('screen.capture', { keep: false }, 60000); } catch (err) {
    if (err.code === 'no_capture' && process.platform !== 'linux') return skip(`no screen: ${err.engineMessage || err.message}`);
    fail(`screen.capture failed: ${err.code || ''} ${err.engineMessage || err.message}`);
  }
  const png = Buffer.from(String(shot.dataUrl).replace(/^data:image\/png;base64,/, ''), 'base64');
  detail.capture = { ...checkPng(png, { width: shot.width, height: shot.height }), width: shot.width, height: shot.height };
  if (!detail.capture.ok) fail(`the screenshot is not a valid PNG: ${detail.capture.error}`, detail);

  const exe = chromePath();
  if (!exe) fail('no Chrome found to draw the known screen: set CHROME_PATH');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: exe, headless: false, args: ['--no-first-run', '--no-default-browser-check', '--window-position=0,0', '--window-size=1100,700', '--disable-features=Translate'] });
  await ctx.client.connect();
  const progress = collect(ctx.client, (type, data) => (type === 'screen.recording' ? data : null));
  try {
    const page = await (await browser.newContext({ viewport: null })).newPage();
    await page.setContent(PAGE);
    await page.bringToFront();
    await sleep(1500);

    // 2. describe the known screen
    const d1 = await cmd('screen.describe', { model: false }, 120000);
    detail.describe = { ocr: d1.ocr, via: d1.via, text: String(d1.text || '').slice(0, 300), answer: String(d1.answer || '').slice(0, 300), window: d1.window, ocrError: d1.ocrError || null };
    if (!d1.ocr) fail(process.platform === 'linux' ? 'no OCR on this runner (the workflow must install tesseract-ocr)' : 'the app found no OCR on this system', detail);
    if (!hasWords(d1.text, ONE)) {
      if (process.platform === 'darwin' && !norm(d1.text)) return skip('the screenshot shows no other app windows here (macOS Screen Recording permission off on this runner)');
      fail(`the OCR did not read "${ONE}" on the screen (read: "${String(d1.text).slice(0, 160)}")`, detail);
    }
    if (!hasWords(d1.answer, ONE)) fail('the description does not say the text that is on the screen', detail);

    // 3. a short recording with a scene change halfway
    const vs = await cmd('video.status', {}, 60000);
    if (!vs.ffmpeg?.installed && vs.ffmpeg?.available) {
      const inst = await cmd('video.install', { what: 'ffmpeg', yes: true }, 60000);
      if (!inst.installed) {
        const end = Date.now() + 10 * 60000;
        while (Date.now() < end && !(await cmd('video.status', {}, 60000)).ffmpeg?.installed) await sleep(5000);
      }
    }
    detail.ffmpeg = !!(await cmd('video.status', {}, 60000)).ffmpeg?.installed;
    const switchAt = setTimeout(() => { page.evaluate((two) => { document.body.className = 'two'; document.getElementById('t').textContent = two; }, TWO).catch(() => {}); }, 2000);
    const t0 = Date.now();
    const rec = await cmd('screen.record', { seconds: 4, fps: 2, max: 8 }, 300000);
    clearTimeout(switchAt);
    detail.record = { ms: Date.now() - t0, captured: rec.captured, seconds: rec.seconds, size: `${rec.width}x${rec.height}`, frames: rec.frames.map((f) => `${f.at}:${f.why}`), video: rec.video, progressFrames: progress.list.length };
    const bad = [];
    if (rec.captured < 6) bad.push(`only ${rec.captured} frames were captured in 4 s at 2 a second`);
    if (!rec.frames.some((f) => f.why === 'change')) bad.push('the scene change was not kept as a key frame');
    if (rec.frames.length < 2) bad.push(`${rec.frames.length} key frames kept`);
    if (!progress.list.length) bad.push('no screen.recording progress frame arrived');
    const last = rec.frames[rec.frames.length - 1];
    if (last) {
      const d2 = await cmd('screen.describe', { frameId: last.id, model: false }, 120000);
      detail.lastFrame = { text: String(d2.text || '').slice(0, 200) };
      if (!hasWords(d2.text, TWO)) bad.push(`the last key frame does not show the second scene (OCR: "${String(d2.text).slice(0, 120)}")`);
    }
    if (!detail.ffmpeg) bad.push('ffmpeg is not installed, so the recording has no video');
    else if (!rec.video?.id) bad.push(`the recording has no MP4: ${JSON.stringify(rec.video)}`);
    else {
      const { bytes } = await ctx.client.getBytes(`/api/screen/recording?id=${encodeURIComponent(rec.video.id)}`);
      fs.writeFileSync(path.join(dir, 'recording.mp4'), bytes);
      const v = { ...checkMp4(bytes), duration: mp4Seconds(bytes) };
      detail.mp4 = { ok: v.ok, error: v.error, bytes: bytes.length, duration: v.duration };
      if (!v.ok) bad.push(`the recording is not a valid MP4: ${v.error}`);
      else if (v.duration && (v.duration < 2 || v.duration > 8)) bad.push(`the MP4 lasts ${v.duration} s (about 4 expected)`);
    }
    if (bad.length) fail(`${bad.length} screen vision checks failed: ${bad.join(' | ')}`, detail);
    ctx.log(`ocr ${d1.ocr} read "${ONE}"; recorded ${rec.captured} frames, kept ${rec.frames.length}, video ${rec.video?.bytes || 0} bytes`);
    return { ok: true, detail };
  } finally {
    progress.off();
    await browser.close().catch(() => {});
  }
}

/** The length of an MP4 in seconds, from its mvhd box (null when not found). */
function mp4Seconds(buf) {
  const i = buf.indexOf(Buffer.from('mvhd'));
  if (i < 4) return null;
  const box = i - 4;
  const v = buf[box + 8];
  const scale = v === 1 ? buf.readUInt32BE(box + 28) : buf.readUInt32BE(box + 20);
  const dur = v === 1 ? Number(buf.readBigUInt64BE(box + 32)) : buf.readUInt32BE(box + 24);
  return scale ? Math.round((dur / scale) * 10) / 10 : null;
}
