// The Android emulator test (CI job "e2e" in .github/workflows/android.yml). With the debug APK installed
// on an x86_64 emulator and the network switched off, it drives the real app through its WebView (Chrome
// DevTools protocol over adb) and checks, offline:
//   0. first, with the network on (online.mjs): a web request to an outside site and a real model download
//      from Hugging Face through the app's own network path, with progress, resume and exact error texts
//   1. the app starts and cannot reach the internet
//   2. chat: the small model pushed with adb answers a question
//   3. voice: a recorded sentence becomes text (Whisper), the model answers it, the answer is spoken
//      (Piper, saved as WAV) and that speech is heard back as text
//   4. microphone: the same recording played into the emulator's microphone is heard by the voice activity
//      detection and transcribed (best effort: an emulator microphone is not always wired up; then a warning)
//   5. pictures: one small picture is made on the phone (stable-diffusion.cpp with SDXS) and is a valid PNG
//   6. the owner's journeys in the app's own screens (journeys.mjs): first run, the download state and an answer
//      typed in the chat, light and dark, light Chirp with posts, a reply and a DM, Routines and Markets offline,
//      every screen at 320 to 480 px with no sideways scroll and readable icons, and the pseudo-locale
//   7. real phone and tablet display sizes (phones.mjs): a long conversation wraps inside its bubbles, nothing is
//      wider than the screen, and a screenshot of every main screen at each size
// Numbers printed are from an emulated x86_64 CPU, not from a phone.
// usage: node test/android/e2e/drive.mjs <apk> <stage dir from fetch.mjs> <out dir>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { MODELS } from '../../../android/web/models.js';
import { runJourneys } from './journeys.mjs';
import { runPhones } from './phones.mjs';
import { runOnline } from './online.mjs';

const PKG = 'io.github.kwy404.hivedesk';
const PORT = 9333;
const [apk, stage, out] = process.argv.slice(2).map((p) => path.resolve(p));
if (!apk || !stage || !out) { console.error('usage: drive.mjs <apk> <stage> <out>'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });

const results = [];
let failed = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
const adbTry = (...args) => { try { return adb(...args); } catch (err) { return String(err.stdout || err.message); } };
function record(name, ok, detail = {}, { soft = false } = {}) {
  results.push({ name, ok, soft, ...detail });
  const tag = ok ? 'PASS' : soft ? 'WARN' : 'FAIL';
  console.log(`${tag} ${name} ${JSON.stringify(detail).slice(0, 400)}`);
  if (!ok && soft) console.log(`::warning::${name}: ${detail.note || 'see the log'}`);
  if (!ok && !soft) { failed++; console.log(`::error::${name} failed`); }
}

/** Share of the expected words that were heard (lower case, letters and digits only). */
function overlap(expected, got) {
  const words = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter((w) => w.length > 1);
  const want = words(expected);
  const have = new Set(words(got));
  if (!want.length) return 0;
  return Math.round((want.filter((w) => have.has(w)).length / want.length) * 100) / 100;
}

function pngInfo(buf) {
  const sig = buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const ihdr = buf.subarray(12, 16).toString('latin1') === 'IHDR';
  const iend = buf.subarray(buf.length - 8, buf.length - 4).toString('latin1') === 'IEND';
  return { sig, ihdr, iend, width: ihdr ? buf.readUInt32BE(16) : 0, height: ihdr ? buf.readUInt32BE(20) : 0, bytes: buf.length };
}

// ------------------------------------------------------------------ install, files, network off

adb('wait-for-device');
console.log(adb('shell', 'getprop', 'ro.build.version.release'), adb('shell', 'getprop', 'ro.product.cpu.abi'));
console.log(adb('install', '-r', '-g', apk));
adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`); // creates the data folders
await sleep(3000);
adb('shell', 'am', 'force-stop', PKG);
adb('shell', 'rm', '-rf', '/data/local/tmp/hd');
console.log(adb('push', stage, '/data/local/tmp/hd'));
adb('shell', `run-as ${PKG} mkdir -p files && cd /data/local/tmp/hd && tar cf - models voice image e2e | run-as ${PKG} tar xf - -C files`);
adb('shell', 'rm', '-rf', '/data/local/tmp/hd');
console.log(adb('shell', `run-as ${PKG} ls -la files files/models files/voice files/image files/e2e`));

// With the network still on: the app's own web requests and a real model download (online.mjs).
await runOnline({ adb, adbTry, sleep, record, out });

adbTry('shell', 'svc', 'wifi', 'disable');
adbTry('shell', 'svc', 'data', 'disable');
adbTry('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable');
await sleep(2000);
console.log('network:', adbTry('shell', 'dumpsys', 'connectivity').split('\n').filter((l) => /Active default network|NetworkAgentInfo/.test(l)).slice(0, 3).join(' | ') || 'none');

// ------------------------------------------------------------------ the app and its WebView

adb('logcat', '-c');
adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
let pid = '';
for (let i = 0; i < 30 && !pid; i++) { pid = adbTry('shell', 'pidof', PKG).split(/\s+/)[0]; if (!/^\d+$/.test(pid)) { pid = ''; await sleep(1000); } }
if (!pid) throw new Error('the app did not start');
let sock = '';
for (let i = 0; i < 60 && !sock; i++) {
  const m = adbTry('shell', 'cat', '/proc/net/unix').match(new RegExp(`@(webview_devtools_remote_${pid})`));
  if (m) sock = m[1]; else await sleep(1000);
}
if (!sock) throw new Error('no WebView debugging socket (is the APK a debug build?)');
adbTry('forward', '--remove', `tcp:${PORT}`);
adb('forward', `tcp:${PORT}`, `localabstract:${sock}`);

let target = null;
for (let i = 0; i < 30 && !target; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    target = list.find((t) => t.type === 'page' && /^(https?|capacitor):\/\/localhost/.test(t.url));
  } catch { /* not yet */ }
  if (!target) await sleep(1000);
}
if (!target) throw new Error('the app page was not found over DevTools');
console.log('page:', target.url);

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
function send(method, params = {}, timeoutMs = 15 * 60 * 1000) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(t); resolve(m); });
  });
}
/** Runs an async function body in the page and returns its value (JSON). */
async function page(body, timeoutMs) {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true }, timeoutMs);
  if (r.error) throw new Error(r.error.message);
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result?.result?.value;
}
const HIVE = 'const hive = window.Capacitor?.Plugins?.HiveNative || window.Capacitor.registerPlugin("HiveNative");';
async function step(name, fn, opts) {
  const t0 = Date.now();
  try { await fn(); } catch (err) { record(name, false, { error: String(err?.message || err).slice(0, 600), ms: Date.now() - t0, note: String(err?.message || err).slice(0, 200) }, opts); }
}

const speech = fs.readFileSync(path.join(stage, 'e2e', 'speech.txt'), 'utf8').trim();
const chatModel = fs.readdirSync(path.join(stage, 'models')).find((f) => f.endsWith('.gguf'));
let files = '';

await step('app starts offline', async () => {
  let ready = null;
  for (let i = 0; i < 60; i++) {
    ready = await page('const app = document.getElementById("app"); return { kids: app ? app.children.length : 0, fatal: !!document.querySelector(".ad-fatal"), native: !!window.Capacitor?.isNativePlatform?.() };').catch(() => null);
    if (ready && ready.kids > 0) break;
    await sleep(1000);
  }
  const net = await page('try { await fetch("https://huggingface.co/", { mode: "no-cors", cache: "no-store" }); return "online"; } catch { return "offline"; }');
  const paths = await page(`${HIVE} return await hive.paths();`);
  files = paths.files;
  record('app starts offline', !!ready && ready.kids > 0 && !ready.fatal && ready.native && net === 'offline', { ...ready, network: net, files });
});

// android/web/app.js writes window.__hdStartup.composerMs (page start to a usable composer) and deferredMs (what
// loads after it: the rest of the strings, Chirp/routines/markets, continuity). A cold start, the app just launched.
await step('startup: the composer is usable in under 2 s', async () => {
  let r = null;
  for (let i = 0; i < 30; i++) {
    r = await page(`const s = window.__hdStartup || {}; const input = document.querySelector('.cx-input');
      const mods = performance.getEntriesByType('resource').filter((e) => /\.m?js$/.test(e.name.split('?')[0]));
      const strings = performance.getEntriesByType('resource').filter((e) => /\/i18n\//.test(e.name)).map((e) => e.name.split('/').pop());
      return { composerMs: s.composerMs, deferredMs: s.deferredMs, input: !!input && !input.disabled, modules: mods.length, strings };`).catch(() => null);
    if (r?.composerMs != null && r.deferredMs != null) break;
    await sleep(500);
  }
  record('startup: the composer is usable in under 2 s', !!r && r.input && r.composerMs != null && r.composerMs < 2000, { ...r, ms: r?.composerMs });
});

let firstAnswer = '';
await step('chat answers offline', async () => {
  const r = await page(`${HIVE}
    const t0 = Date.now();
    await hive.load({ file: ${JSON.stringify(chatModel)}, nCtx: 2048, threads: 4 });
    const loadMs = Date.now() - t0;
    const r = await hive.complete({ id: 'e2e-chat', messages: [{ role: 'user', content: 'What is the capital of France? Answer with one word.' }], maxTokens: 24, temperature: 0, topP: 1 });
    const devices = await hive.devices().catch((e) => ({ error: String(e.message) }));
    return { text: r.text, finish: r.finish, stats: r.stats, loadMs, devices };`);
  firstAnswer = r.text;
  record('chat answers offline', /paris/i.test(r.text || ''), { answer: r.text, loadMs: r.loadMs, stats: r.stats, devices: r.devices });
});

let heardFile = '';
let reply = '';
await step('recorded speech becomes text, the answer is spoken and heard back', async () => {
  const r = await page(`${HIVE}
    const { createLocalVoice } = await import('/android/voice-local.js');
    const v = createLocalVoice({ hive, info: async () => ({ totalRam: 3 * 2 ** 30 }), locale: () => 'en' });
    const st = await v.status();
    if (!st.ready) return { status: st };
    const t0 = Date.now();
    await v.load();
    const loadMs = Date.now() - t0;
    const files = (await hive.paths()).files;
    const heard = await hive.transcribeFile({ path: files + '/e2e/speech.wav' });
    const ans = await hive.complete({ id: 'e2e-voice', messages: [
      { role: 'system', content: 'Answer in one short sentence.' }, { role: 'user', content: heard.text }], maxTokens: 40, temperature: 0, topP: 1 });
    const said = await hive.synthToFile({ text: ans.text.slice(0, 300), path: files + '/e2e/reply.wav' });
    const back = await hive.transcribeFile({ path: files + '/e2e/reply.wav' });
    return { status: { runtime: st.runtime, ready: st.ready }, loadMs, heard, answer: ans.text, said, back };`);
  if (!r.status?.ready) { record('recorded speech becomes text, the answer is spoken and heard back', false, { status: r.status }); return; }
  heardFile = r.heard.text;
  reply = r.answer;
  const words = overlap(speech, r.heard.text);
  const backWords = overlap(r.answer, r.back.text);
  const seconds = r.said.samples / (r.said.rate || 22050);
  record('speech to text (Whisper tiny, recording)', words >= 0.6, { expected: speech, heard: r.heard.text, words, ms: r.heard.ms, loadMs: r.loadMs });
  record('spoken reply (Piper)', r.answer.trim().length > 0 && seconds > 0.5, { answer: r.answer, seconds: Math.round(seconds * 10) / 10, ms: r.said.ms });
  record('spoken reply heard back', backWords >= 0.3, { heardBack: r.back.text, words: backWords, note: `only ${backWords} of the reply words were heard back` }, { soft: true });
  fs.writeFileSync(path.join(out, 'reply.wav'), execFileSync('adb', ['exec-out', 'run-as', PKG, 'cat', 'files/e2e/reply.wav'], { maxBuffer: 64 << 20 }));
  const wav = fs.readFileSync(path.join(out, 'reply.wav'));
  record('reply WAV file', wav.subarray(0, 4).toString('latin1') === 'RIFF' && wav.subarray(8, 12).toString('latin1') === 'WAVE' && wav.length > 44, { bytes: wav.length });
});

await step('speech played into the microphone is heard', async () => {
  adbTry('emu', 'avd', 'hostmicon');
  await page(`${HIVE}
    window.__e2eHeard = [];
    window.__e2eSub = await hive.addListener('voice', (ev) => { if (ev.type === 'heard' || ev.type === 'speech') window.__e2eHeard.push(ev); });
    await hive.listenStart({ hold: false, bargeIn: true });
    return true;`);
  await sleep(1500);
  const play = spawnSync('paplay', ['-d', process.env.E2E_SINK || 'hdmic', path.join(stage, 'e2e', 'speech.wav')], { encoding: 'utf8', timeout: 60000 });
  await sleep(6000);
  const evs = await page(`${HIVE} await hive.listenStop(); await window.__e2eSub?.remove?.(); return window.__e2eHeard;`);
  const text = evs.filter((e) => e.type === 'heard').map((e) => e.text).join(' ');
  const words = overlap(speech, text);
  record('speech played into the microphone is heard', words >= 0.5, {
    heard: text, words, speechEvents: evs.filter((e) => e.type === 'speech').length, paplay: play.status, paplayErr: (play.stderr || play.error?.message || '').slice(0, 200),
    note: 'the emulator microphone did not deliver the recording; the same engine passed with the file above'
  }, { soft: true });
});

await step('a picture is made on the phone', async () => {
  const r = await page(`${HIVE}
    const [{ createLocalImage }, { buildSdArgs }, { createProgressParser }] = await Promise.all([
      import('/android/image-local.js'), import('/src/image/args.js'), import('/src/image/progress.js')]);
    const img = createLocalImage({ hive, info: async () => ({ totalRam: 4 * 2 ** 30 }), buildSdArgs, createProgressParser, threads: () => 4 });
    const st = await img.status();
    if (!st.ready) return { status: st };
    const phases = new Set();
    let last = 0;
    const r = await img.generate({ prompt: 'a red apple on a wooden table, photo', size: 256, seed: 42, onProgress: (p) => { phases.add(p.phase); last = p.fraction; } });
    return { status: { runtime: st.runtime, ready: st.ready, model: st.model?.id }, ms: r.ms, model: r.model, base64: r.url.split(',')[1], phases: [...phases], last };`, 30 * 60 * 1000);
  if (!r.status?.ready) { record('a picture is made on the phone', false, { status: r.status }); return; }
  const buf = Buffer.from(r.base64, 'base64');
  fs.writeFileSync(path.join(out, 'picture.png'), buf);
  const info = pngInfo(buf);
  record('a picture is made on the phone', info.sig && info.ihdr && info.iend && info.width === 256 && info.height === 256, { ...info, ms: r.ms, model: r.model, phases: r.phases, lastFraction: r.last });
});

// ------------------------------------------------------------------ the app's screens, like a person taps them

await runJourneys({ page, send, record, step, sleep, out, apk, adbTry, chatModelName: MODELS.find((m) => m.file === chatModel)?.name || MODELS[0].name });

// ------------------------------------------------------------------ real phone and tablet sizes, with screenshots (phones.mjs)

await runPhones({ port: PORT, record, step, sleep, out, adbTry, chatModelName: MODELS.find((m) => m.file === chatModel)?.name || MODELS[0].name });

// ------------------------------------------------------------------ report

fs.writeFileSync(path.join(out, 'logcat.txt'), adbTry('logcat', '-d', '-v', 'time'));
try { fs.writeFileSync(path.join(out, 'screen.png'), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 })); } catch { /* no screen */ }
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ firstAnswer, heardFile, reply, results }, null, 2));
const rows = results.map((r) => `| ${r.ok ? 'pass' : r.soft ? 'warning' : 'FAIL'} | ${r.name} | ${r.ms != null ? `${r.ms} ms` : ''} |`);
const summary = ['### Android emulator test (x86_64, offline; emulator numbers, not phone numbers)', '', '| result | check | time |', '|---|---|---|', ...rows, ''].join('\n');
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
console.log(summary);
ws.close();
process.exit(failed ? 1 : 0);
