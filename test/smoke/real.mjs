#!/usr/bin/env node
// The real end to end smoke test of a PACKAGED HiveDesk (what CI runs on Ubuntu, Windows and macOS before a
// release, .github/workflows/smoke.yml). The engine runs from the package with its bundled Node.js and a real
// tiny GGUF; this driver runs with the Node.js of the repository checkout (playwright-core from node_modules)
// and drives Google Chrome headless. Nothing is faked: real model answers streamed into the real chat UI, real
// files, a real picture model and runtime downloaded by the engine, ffmpeg, the screen, every view.
//
//   node test/smoke/real.mjs --app <package app dir with src/cli.js> --node <bundled node> --gguf <tiny chat GGUF>
//        --out <artifact dir> [--stages chat,effort,files,image,video,live,views,native] [--home <cache dir>]
//        [--chat-timeout 240] [--model-timeout 1800] [--image-timeout 1200] [--video-timeout 900] [--image-model <id>]
//        [--demo]   (engine --demo instead of a model: a quick check of the driver itself, chat answers are scripted)
//
// Env: CHROME_PATH (else the usual Chrome or Edge paths of each OS).
// Writes <out>/engine.log, <out>/console.log, <out>/report.json, <out>/shots/*.png, <out>/files/*, <out>/native.log.
// Exit code 1 when a stage that ran failed (skipped stages do not count), 2 on bad arguments.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startEngine, engineClient, freePort, killTree, exited } from './lib/engine.mjs';
import { checkPng, checkPdf, checkDocx, checkMp4, makePng, languageOf, comparable, firstDiff } from './lib/validate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const BUILTIN = ['chat', 'effort', 'files', 'image', 'video', 'live', 'views', 'native'];
// Stages of newer features live in test/smoke/stages/<name>.mjs (default export async (ctx) => result) and run
// after the built-in ones, before the native window.
const STAGES_DIR = path.join(HERE, 'stages');
const EXTRA = fs.existsSync(STAGES_DIR) ? fs.readdirSync(STAGES_DIR).filter((f) => /^[a-z][\w-]*\.mjs$/.test(f)).map((f) => f.replace(/\.mjs$/, '')).sort() : [];
const ALL = [...BUILTIN.slice(0, -1), ...EXTRA, 'native'];
const BROWSER_STAGES = new Set(['chat', 'effort', 'views', 'remote2', 'layout', 'themes', 'i18nall', 'version', 'stream', 'perf', 'quickask', 'widget', 'look', 'chirp-world', 'chirp-chat', 'svgstudio', 'player', 'vegas', 'appshots']);
const ON_DEMAND = new Set(['appshots']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- arguments ---------------- */
function parseArgs(argv) {
  const o = { stages: ALL.join(','), chatTimeout: 240, modelTimeout: 1800, imageTimeout: 1200, videoTimeout: 900 };
  const keys = { app: 'app', node: 'node', gguf: 'gguf', out: 'out', stages: 'stages', home: 'home', 'chat-timeout': 'chatTimeout', 'model-timeout': 'modelTimeout', 'image-timeout': 'imageTimeout', 'video-timeout': 'videoTimeout', 'image-model': 'imageModel' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--demo') { o.demo = true; continue; }
    if (a === '--help' || a === '-h') { o.help = true; continue; }
    const k = keys[a.replace(/^--/, '')];
    if (!k || argv[i + 1] === undefined) throw new Error(`unknown option or missing value: ${a}`);
    o[k] = argv[++i];
  }
  for (const k of ['chatTimeout', 'modelTimeout', 'imageTimeout', 'videoTimeout']) {
    o[k] = Number(o[k]);
    if (!(o[k] > 0)) throw new Error(`--${k} must be a number of seconds`);
  }
  // "all" leaves out the stages that only make pictures for the site (ON_DEMAND)
  o.list = String(o.stages).trim() === 'all' ? ALL.filter((s) => !ON_DEMAND.has(s)) : String(o.stages).split(',').map((s) => s.trim()).filter(Boolean);
  const bad = o.list.filter((s) => !ALL.includes(s));
  if (bad.length) throw new Error(`unknown stage: ${bad.join(', ')} (stages: ${ALL.join(', ')})`);
  if (!o.app || !fs.existsSync(path.join(o.app, 'src', 'cli.js'))) throw new Error('--app must be a package app folder with src/cli.js');
  o.app = path.resolve(o.app);
  o.node = path.resolve(o.node || process.execPath);
  if (!fs.existsSync(o.node)) throw new Error(`--node: ${o.node} does not exist`);
  if (o.gguf) { o.gguf = path.resolve(o.gguf); if (!fs.existsSync(o.gguf)) throw new Error(`--gguf: ${o.gguf} does not exist`); }
  if (!o.demo && !o.gguf && o.list.some((s) => s === 'chat' || s === 'effort')) throw new Error('the chat and effort stages need --gguf (or --demo)');
  o.out = path.resolve(o.out || fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-out-')));
  return o;
}

const HELP = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l, i, a) => a.slice(0, i + 1).every((x) => x.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n');
let A;
if (process.argv.includes('--help') || process.argv.includes('-h')) { console.log(HELP); process.exit(0); }
try { A = parseArgs(process.argv.slice(2)); } catch (err) { console.error(`smoke: ${err.message}\n\n${HELP}`); process.exit(2); }
if (A.help) { console.log(HELP); process.exit(0); }

fs.mkdirSync(path.join(A.out, 'shots'), { recursive: true });
fs.mkdirSync(path.join(A.out, 'files'), { recursive: true });
const T0 = Date.now();
const since = () => `${((Date.now() - T0) / 1000).toFixed(0).padStart(5)}s`;
const log = (line) => console.log(`[smoke ${since()}] ${line}`);

/* ---------------- report ---------------- */
const report = { startedAt: new Date().toISOString(), platform: `${process.platform}-${process.arch}`, driverNode: process.version, app: A.app, node: A.node, gguf: A.gguf || null, demo: !!A.demo, stages: {} };
let current = 'setup';
async function stage(name, fn) {
  current = name;
  const t = Date.now();
  log(`stage ${name}: start`);
  let res;
  try {
    const r = (await fn()) || {};
    res = { ok: !r.skipped && r.ok !== false, ...(r.skipped ? { skipped: true } : {}), ms: Date.now() - t, detail: r.detail ?? r };
    if (r.skipped) res.ok = true;
  } catch (err) {
    res = { ok: false, ms: Date.now() - t, detail: { error: String(err?.message || err), ...(err?.detail ? { more: err.detail } : {}) } };
  }
  report.stages[name] = res;
  log(`stage ${name}: ${res.skipped ? 'SKIPPED' : res.ok ? 'ok' : 'FAILED'} in ${(res.ms / 1000).toFixed(1)} s`);
  writeReport();
  current = 'between';
  return res;
}
function writeReport() {
  try { fs.writeFileSync(path.join(A.out, 'report.json'), JSON.stringify({ ...report, ms: Date.now() - T0 }, null, 2) + '\n'); } catch { /* the final write tries again */ }
}
const fail = (msg, detail) => Object.assign(new Error(msg), detail ? { detail } : {});

/* ---------------- console of the pages ---------------- */
const consoleFile = path.join(A.out, 'console.log');
fs.writeFileSync(consoleFile, '');
const consoleEntries = [];
// Explicit allowlist. Each entry is something that is not a defect of the app.
const ALLOW = [
  // A navigation (the views stage goes from page to page on purpose) aborts the requests still in flight.
  // A request that really fails shows as another net:: error or an HTTP status of 400 or more.
  (e) => e.kind === 'requestfailed' && /net::ERR_ABORTED/.test(e.text),
  // The Android web app runs here with the test stub of @capacitor/core (as in test/android/screens.test.js),
  // whose plugin calls reject with Error('web'). On a phone the real plugins answer.
  (e) => e.page === 'android' && (e.kind === 'console' || e.kind === 'pageerror') && /(^|\W)web$/.test(e.text.trim())
];
function watch(page, tag) {
  const add = (kind, text, url = '') => {
    const e = { t: since().trim(), stage: current, page: tag, kind, text: String(text).slice(0, 2000), url };
    e.allowed = ALLOW.some((f) => f(e));
    consoleEntries.push(e);
    fs.appendFileSync(consoleFile, `${e.t} [${e.stage}/${tag}] ${e.allowed ? '(allowed) ' : ''}${kind}: ${e.text}${url ? ` <${url}>` : ''}\n`);
  };
  page.on('console', (m) => { if (m.type() === 'error') add('console', m.text(), m.location()?.url || ''); });
  page.on('pageerror', (err) => add('pageerror', err?.stack || err?.message || err));
  page.on('requestfailed', (r) => add('requestfailed', `${r.method()} ${r.failure()?.errorText || 'failed'}`, r.url()));
  page.on('response', (r) => { if (r.status() >= 400) add('http', `${r.status()} ${r.request().method()}`, r.url()); });
}
const problems = (stageName) => consoleEntries.filter((e) => e.stage === stageName && !e.allowed);

/* ---------------- engine ---------------- */
const TMPS = [];
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); TMPS.push(d); return d; };
const project = tmp('hd-smoke-proj-');
const home = A.home ? path.resolve(A.home) : tmp('hd-smoke-home-');
fs.mkdirSync(home, { recursive: true });
let engine = null;
let client = null;
let browser = null;
let androidServer = null;
let token = '';
let baseUrl = '';
let appUrl = '';
const modelReadyLines = [];

async function cleanup() {
  try { await browser?.close(); } catch { /* closing anyway */ }
  try { androidServer?.close(); } catch { /* closing anyway */ }
  try { client?.close(); } catch { /* closing anyway */ }
  try { await engine?.stop(); } catch { /* closing anyway */ }
}
let cleaning = null;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    log(`${sig}: stopping the engine and the browser`);
    cleaning = cleaning || cleanup();
    await cleaning;
    process.exit(130);
  });
}

async function startTheEngine() {
  const port = await freePort();
  const args = A.demo
    ? ['--demo', '--no-open', '--demo-dir', project, '--port', String(port)]
    : [...(A.gguf ? ['--model', A.gguf] : ['--no-download']), '--no-open', '--yes', '--dir', project, '--port', String(port)];
  const env = { ...process.env, HIVEDESK_HOME: home, ...(A.gguf ? { HIVEDESK_MODEL_PATH: A.gguf } : {}) };
  log(`engine: ${A.node} ${A.app}/src/cli.js ${args.join(' ')} (HIVEDESK_HOME=${home})`);
  engine = startEngine({ node: A.node, app: A.app, args, env, logFile: path.join(A.out, 'engine.log'), timeoutMs: 180000, onLine: (l) => { if (/model ready/i.test(l)) modelReadyLines.push(l.trim()); } });
  appUrl = await engine.url;
  const u = new URL(appUrl);
  token = u.searchParams.get('t') || '';
  baseUrl = `${u.protocol}//${u.host}`;
  client = engineClient(baseUrl, token, { log });
  const ws = await client.connect();
  const health = await client.getJson('/api/health');
  log(`engine: up at ${baseUrl} (version ${health.version || '?'}, websocket ${ws})`);
  report.engine = { url: baseUrl, version: health.version || null, websocket: ws };
  return health;
}

/** Waits until the engine's model answers: brain.status ready (state.brain), or fails with what the engine says. */
async function waitModel() {
  const t = Date.now();
  let last = '';
  let errorSince = 0;
  while (Date.now() - t < A.modelTimeout * 1000) {
    let st;
    try { st = await client.getJson('/api/state'); } catch (err) { log(`model: /api/state failed: ${err.message}`); await sleep(3000); continue; }
    const b = st.brain || {};
    const rt = st.runtime || {};
    const line = `${b.state || '?'} ${b.backend || ''} ${b.model || ''} ${b.detail || ''} | runtime ${rt.state || '-'} ${rt.version || ''}`;
    if (line !== last) { log(`model: ${line}`); last = line; }
    if (b.state === 'ready') return { model: b.model, backend: b.backend, detail: b.detail, runtime: rt.version || rt.state || null, seconds: Math.round((Date.now() - t) / 1000), logLine: modelReadyLines[0] || null };
    if (b.state === 'error' || b.state === 'needs_download' || rt.state === 'failed') {
      // a short grace: the manager may step down (GPU to CPU) after a first error
      errorSince = errorSince || Date.now();
      if (Date.now() - errorSince > 20000) throw fail(`the model did not start: ${b.detail || rt.message || b.state}`, { brain: b, runtime: rt, lastEngineLines: engine.lines.slice(-25) });
    } else errorSince = 0;
    await sleep(3000);
  }
  throw fail(`the model was not ready after ${A.modelTimeout} s (last: ${last})`, { lastEngineLines: engine.lines.slice(-25) });
}

/* ---------------- browser ---------------- */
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

let context = null;
let chatPage = null;
async function openBrowser() {
  if (browser) return;
  const exe = chromePath();
  if (!exe) throw fail('no Chrome found: set CHROME_PATH');
  const { chromium } = await import('playwright-core');
  browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-first-run', '--no-default-browser-check', '--disable-gpu'] });
  report.browser = { path: exe, version: browser.version() };
  log(`browser: ${exe} ${browser.version()}`);
  context = await browser.newContext({ locale: 'pt-BR', viewport: { width: 1440, height: 900 } });
  // A person who already picked "Everything" in the first run choice, in Portuguese, in Chat mode. Only set
  // when missing, so a stage can change them and reload.
  await context.addInitScript(() => {
    try {
      const set = (k, v) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); };
      set('hivedesk.profile', 'all');
      set('hivedesk.mode', 'chat');
      set('hivedesk.lang', 'pt-BR');
    } catch { /* about:blank has no storage */ }
  });
}

async function shot(page, name) {
  try { await page.screenshot({ path: path.join(A.out, 'shots', `${name}.png`), fullPage: false }); } catch (err) { log(`screenshot ${name}: ${err.message}`); }
}

/** Open dialogs over the page (the first run choice, the model dialog): their text, then they are closed. */
async function dialogsShown(page) {
  const found = await page.evaluate(() => [...document.querySelectorAll('.ob-scrim, .hd-scrim, [role=dialog][aria-modal=true]')]
    .filter((e) => e.getClientRects().length)
    .map((e) => (e.innerText || '').replace(/\s+/g, ' ').slice(0, 160))).catch(() => []);
  if (found.length) {
    await page.locator('.ob-card[data-p="all"]').click({ timeout: 2000 }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
  }
  return found;
}

async function openChatPage() {
  if (chatPage && !chatPage.isClosed()) return chatPage;
  chatPage = await context.newPage();
  chatPage.setDefaultTimeout(60000);
  watch(chatPage, 'desktop');
  await chatPage.goto(appUrl, { waitUntil: 'domcontentloaded' });
  await chatPage.waitForFunction(() => window.__hiveBooted === true, null, { timeout: 90000 });
  await chatPage.waitForFunction(async () => (await import('/js/net.js')).isOpen(), null, { timeout: 30000, polling: 250 });
  await chatPage.waitForSelector('textarea.cx-input', { state: 'visible', timeout: 30000 });
  return chatPage;
}

/* ---------------- stage: chat ---------------- */
const PT_Q = 'Qual é a capital da França? Responda com uma frase completa em português, começando com "A capital da França".';
const EN_Q = 'What is the capital of Japan? Answer with one full sentence in English, starting with "The capital of Japan".';

/** Types a question in the real composer and follows the streamed answer in the DOM. */
async function ask(page, { question, locale, expect, topic, lang, name }) {
  await page.evaluate(async (loc) => {
    const i18n = await import('/js/i18n.js');
    if (i18n.locale() !== loc) await i18n.setLocale(loc);
    window.hivedeskChat?.chat?.newChat?.();
  }, locale);
  await page.waitForTimeout(300);
  const before = await page.locator('article.cx-msg.cx-a').count();
  await page.evaluate(() => {
    clearInterval(window.__smkTimer);
    const t0 = performance.now();
    window.__smk = [];
    window.__smkTimer = setInterval(() => {
      const a = [...document.querySelectorAll('article.cx-msg.cx-a')].pop();
      const b = a?.querySelector('.cx-body');
      window.__smk.push({ t: Math.round(performance.now() - t0), len: b ? b.textContent.length : -1, typing: !!a?.querySelector('.cx-typing') });
    }, 50);
  });
  const input = page.locator('textarea.cx-input');
  await input.click();
  await input.pressSequentially(question, { delay: 8 });
  const t = Date.now();
  await page.keyboard.press('Enter');
  const problemsOut = [];
  try {
    await page.waitForFunction((n) => {
      const arts = document.querySelectorAll('article.cx-msg.cx-a');
      if (arts.length < n + 1) return false;
      const a = arts[arts.length - 1];
      return !a.querySelector('.cx-typing') && !document.querySelector('.cx-send.busy');
    }, before, { timeout: A.chatTimeout * 1000, polling: 250 });
  } catch {
    problemsOut.push(`no finished answer within ${A.chatTimeout} s`);
  }
  const ms = Date.now() - t;
  const samples = await page.evaluate(() => { clearInterval(window.__smkTimer); return window.__smk || []; });
  await shot(page, name);
  const view = await page.evaluate(async () => {
    const a = [...document.querySelectorAll('article.cx-msg.cx-a')].pop();
    const b = a?.querySelector('.cx-body');
    let dom = '';
    if (b) {
      const c = b.cloneNode(true);
      for (const x of c.querySelectorAll('button, [aria-hidden="true"]')) x.remove();
      dom = c.textContent || '';
    }
    const store = await import('/chat/store.js');
    const md = await import('/chat/markdown.js');
    const conv = (await store.list())[0];
    const last = conv ? [...(conv.messages || [])].reverse().find((m) => m.role === 'assistant') : null;
    return {
      dom, shown: b ? b.innerText : '', error: a?.classList.contains('cx-err') ? (a.querySelector('.cx-errbox')?.innerText || 'error') : null,
      stored: last?.content ?? null, plain: last ? md.plainText(last.content || '') : null, storedError: last?.error || null, convs: (await store.list()).length
    };
  });
  // Streaming: the text of the answer grew at least twice while the typing dots were on.
  let grew = 0;
  let prev = 0;
  let first = null;
  for (const s of samples) {
    if (s.len > 0 && first === null) first = s.t;
    if (s.typing && s.len > prev) grew++;
    if (s.len > prev) prev = s.len;
  }
  const text = view.shown || view.dom || '';
  const L = languageOf(text);
  if (view.error) problemsOut.push(`the chat shows an error: ${view.error.replace(/\s+/g, ' ').slice(0, 200)}`);
  if (!text.trim()) problemsOut.push('the answer is empty');
  // A very short answer can arrive between two samples on a fast machine; a longer one must be seen growing.
  if (grew < (text.trim().length < 40 ? 1 : 2)) problemsOut.push(`the answer did not stream into the page (text grew ${grew} times while typing)`);
  // The tiny CI model sometimes names the wrong city (Kyoto for Japan). The stage checks that the answer is about
  // the question, streams, is in the right language and matches the saved conversation; a wrong fact on a
  // sentence about the right subject is recorded, not failed. An answer about something else still fails.
  let factMiss = false;
  if (!expect.test(text)) {
    if (topic && topic.test(text)) factMiss = true;
    else problemsOut.push(`the answer does not mention ${expect}`);
  }
  if (L.lang !== lang) problemsOut.push(`the answer is not in ${lang === 'pt' ? 'Portuguese' : 'English'} (pt words ${L.pt}, en words ${L.en})`);
  let diff = null;
  if (view.stored === null) problemsOut.push('no assistant message in the saved conversation');
  else {
    diff = firstDiff(comparable(view.dom), comparable(view.plain, { markdown: true }));
    if (diff) problemsOut.push(`the page shows a different text than the saved conversation (first difference at ${diff.at})`);
  }
  return {
    ok: problemsOut.length === 0, problems: problemsOut, factMiss, question, answer: text.slice(0, 600), ms, firstTextMs: first, growthSteps: grew,
    samples: samples.length, language: L, renderDiff: diff, stored: (view.stored || '').slice(0, 600), storedError: view.storedError
  };
}

async function stageChat() {
  const page = await openChatPage();
  const dialogs = await dialogsShown(page);
  await shot(page, 'chat-home');
  const pt = await ask(page, { question: PT_Q, locale: 'pt-BR', expect: /paris/i, topic: /fran[cç]a/i, lang: 'pt', name: 'chat-pt' });
  log(`chat pt: ${pt.ok ? 'ok' : pt.problems.join('; ')} | ${pt.answer.replace(/\s+/g, ' ').slice(0, 160)}`);
  const en = await ask(page, { question: EN_Q, locale: 'en', expect: /tokyo|tóquio/i, topic: /japan/i, lang: 'en', name: 'chat-en' });
  log(`chat en: ${en.ok ? 'ok' : en.problems.join('; ')} | ${en.answer.replace(/\s+/g, ' ').slice(0, 160)}`);
  await page.evaluate(async () => (await import('/js/i18n.js')).setLocale('pt-BR'));
  const errors = problems('chat');
  return { ok: pt.ok && en.ok, detail: { pt, en, dialogs, consoleErrors: errors.length, firstConsoleErrors: errors.slice(0, 5) } };
}

/* ---------------- stage: effort ---------------- */
async function stageEffort() {
  const page = await openChatPage();
  const efforts = await page.evaluate(async () => (await import('/chat/effort.js')).EFFORTS);
  const out = {};
  let ok = efforts.length > 0;
  for (const e of efforts) {
    const limit = (e === 'max' || e === 'think' ? 2 : 1) * A.chatTimeout * 1000;
    const r = await page.evaluate(async ({ e, ms }) => {
      const net = await import('/js/net.js');
      const t0 = Date.now();
      try {
        const r = await net.command('assist.send', { reqId: `smoke-${e}-${Date.now()}`, messages: [{ role: 'user', content: 'Em uma frase curta: para que serve a fotossíntese?' }], effort: e, lang: 'pt-BR' }, { timeout: ms });
        return { ok: true, text: String(r.text || ''), plan: r.plan || null, ttc: r.ttc?.strategy || null, model: r.model || null, ms: Date.now() - t0, stopped: !!r.stopped };
      } catch (err) {
        return { ok: false, code: err.code || null, message: String(err.message || err), ms: Date.now() - t0 };
      }
    }, { e, ms: limit });
    const good = r.ok && r.text.trim().length > 0 && !r.stopped;
    if (!good) ok = false;
    out[e] = { ok: good, ms: r.ms, ...(r.ok ? { answer: r.text.slice(0, 300), plan: r.plan, ttc: r.ttc } : { error: `${r.code}: ${r.message}` }) };
    log(`effort ${e}: ${good ? 'ok' : 'FAILED'} in ${(r.ms / 1000).toFixed(1)} s ${r.ok ? r.text.replace(/\s+/g, ' ').slice(0, 100) : out[e].error}`);
  }
  return { ok, detail: { efforts: out } };
}

/* ---------------- stage: files ---------------- */
const FILE_MD = '# HiveDesk smoke\n\nRelatório de teste: ação, coração e Paris. Código SMOKE-4821.\n\n- item um\n- item dois\n';
const FILE_NEEDLES = ['SMOKE-4821', 'Relatório'];

/** The bytes of a files.make result, whatever form the engine gives them in (url, base64, byte array, path). */
async function bytesOf(r) {
  if (!r || typeof r !== 'object') throw fail(`files.make answered ${JSON.stringify(r)}`);
  if (typeof r.url === 'string' && r.url) {
    const u = new URL(r.url, baseUrl);
    return { bytes: (await client.getBytes(u.pathname + u.search)).bytes, via: 'url' };
  }
  const b = r.bytes ?? r.base64 ?? r.data ?? r.dataUrl;
  if (typeof b === 'string') return { bytes: Buffer.from(b.replace(/^data:[^,]*;base64,/, ''), 'base64'), via: 'base64' };
  if (Array.isArray(b)) return { bytes: Buffer.from(b), via: 'array' };
  if (b && b.type === 'Buffer' && Array.isArray(b.data)) return { bytes: Buffer.from(b.data), via: 'buffer-json' };
  if (b && typeof b === 'object' && '0' in b) return { bytes: Buffer.from(Object.keys(b).sort((x, y) => x - y).map((k) => b[k])), via: 'typed-array-json' };
  if (typeof r.path === 'string' && fs.existsSync(r.path)) return { bytes: fs.readFileSync(r.path), via: 'path' };
  throw fail(`files.make gave no file bytes (keys: ${Object.keys(r).join(', ')})`);
}

async function stageFiles() {
  const out = {};
  let ok = true;
  for (const format of ['pdf', 'docx']) {
    try {
      const r = await client.command('files.make', { format, name: `hivedesk-smoke.${format}`, content: FILE_MD }, { timeoutMs: 180000 });
      const { bytes, via } = await bytesOf(r);
      fs.writeFileSync(path.join(A.out, 'files', `smoke.${format}`), bytes);
      const v = format === 'pdf' ? checkPdf(bytes, FILE_NEEDLES) : checkDocx(bytes, FILE_NEEDLES);
      out[format] = { ...v, via, name: r.name || null, mime: r.mime || null };
      if (!v.ok) ok = false;
    } catch (err) {
      ok = false;
      out[format] = { ok: false, error: /unknown command/.test(err.engineMessage || err.message) ? `files.make is not an engine command (${err.message})` : err.message };
    }
    log(`files ${format}: ${out[format].ok ? 'ok' : out[format].error}`);
  }
  return { ok, detail: out };
}

/* ---------------- stage: image ---------------- */
const imageIds = [];
let lastLog = 0;
const progressLog = (label, d) => {
  if (Date.now() - lastLog < 30000 && !d.done) return;
  lastLog = Date.now();
  const pct = d.total ? ` ${((100 * d.received) / d.total).toFixed(1)}% of ${(d.total / 1e6).toFixed(0)} MB` : '';
  log(`${label}:${pct}${d.bps ? ` at ${(d.bps / 1e6).toFixed(1)} MB/s` : ''}${d.fraction !== undefined ? ` ${(d.fraction * 100).toFixed(0)}%` : ''}${d.phase ? ` ${d.phase}` : ''}${d.stage ? ` ${d.stage}` : ''}${d.done ? ' done' : ''}`);
};

async function stageImage() {
  const deadline = Date.now() + A.imageTimeout * 1000;
  const left = () => Math.max(1000, deadline - Date.now());
  const st = await client.command('image.status');
  if (!st.available) throw fail(`the picture engine has no build for ${process.platform}-${process.arch}`, { platform: st.platform });
  const light = (st.models || []).filter((m) => m.tier === 'light').sort((a, b) => a.bytes - b.bytes);
  const model = (A.imageModel && st.models.find((m) => m.id === A.imageModel)) || light[0] || [...(st.models || [])].sort((a, b) => a.bytes - b.bytes)[0];
  if (!model) throw fail('image.status lists no picture model');
  const detail = { model: model.id, modelBytes: model.bytes, runtime: { installed: st.runtime?.installed, tag: st.runtime?.tag }, hardware: st.hardware };
  log(`image: model ${model.id} (${model.size}), runtime ${st.runtime?.installed ? 'installed' : `to download (${st.runtime?.size})`}`);
  const inst = await client.command('image.install', { id: model.id, yes: true });
  detail.install = { installed: !!inst.installed, downloading: !!inst.downloading, bytes: inst.bytes || 0, items: (inst.items || []).map((x) => x.id) };
  if (inst.needsConsent) throw fail('image.install with yes: true still asks for consent', inst);
  if (!inst.installed) {
    const t = Date.now();
    let polls = 0;
    await client.waitFor({
      label: 'image install',
      ms: left(),
      test: (type, d) => {
        if (type !== 'image.download' || d.id !== model.id) return null;
        progressLog('image download', d);
        if (d.error) throw fail(`the picture download failed: ${d.code || ''} ${d.error}${d.hint ? ` (${d.hint})` : ''}`);
        return d.done ? 'frame' : null;
      },
      poll: async () => {
        polls++;
        const s = await client.command('image.status');
        const m = s.models.find((x) => x.id === model.id);
        if (s.runtime.installed && m?.installed) return 'poll';
        if (polls > 2 && !m?.downloading && !s.runtime.downloading) throw fail('the picture download stopped without finishing and without an error frame');
        return null;
      },
      pollMs: 15000
    });
    detail.install.seconds = Math.round((Date.now() - t) / 1000);
  }
  const sel = await client.command('image.select', { id: model.id });
  detail.selected = sel.model || sel.editor || null;
  const t1 = Date.now();
  let g;
  try {
    g = await client.command('image.generate', { prompt: 'a red apple on a wooden table, soft daylight, photo', width: 256, height: 256, steps: model.defaults?.steps || 4, seed: 42 });
  } catch (err) {
    // A Mac runner is a virtual machine whose Metal cannot hold the model; the app says so in plain words
    // (src/image/engine.js needReady). That is the honest result there, not a pass and not a hidden failure.
    if (/virtual_gpu/.test(`${err.code || ''} ${err.engineMessage || ''} ${err.message}`)) return { skipped: true, detail: { ...detail, reason: 'virtual Mac GPU: the app shows its plain message', message: err.message } };
    throw err;
  }
  if (g.needsInstall) throw fail(`image.generate says the engine is not installed: ${g.message}`, { detail, g });
  if (g.refused) throw fail(`image.generate refused a harmless prompt: ${g.rule} ${g.message}`, { detail, g });
  detail.generate = { jobId: g.jobId, width: g.width, height: g.height, estimate: g.estimate };
  const images = await client.waitFor({
    label: 'image generate',
    ms: left(),
    test: (type, d) => {
      if (d.jobId !== g.jobId) return null;
      if (type === 'image.progress') { progressLog('image generate', d); return null; }
      if (type === 'image.error') throw fail(`image generation failed: ${d.code} ${d.message}${d.hint ? ` (${d.hint})` : ''}`);
      return type === 'image.done' ? d.images : null;
    },
    poll: async () => {
      const s = await client.command('image.status');
      const busy = s.queue?.running?.jobId === g.jobId || (s.queue?.waiting || []).some((j) => j.jobId === g.jobId);
      if (busy) return null;
      const list = await client.command('image.list', { limit: 5 });
      const fresh = (list.items || []).filter((x) => Date.parse(x.createdAt) >= t1 - 2000);
      if (fresh.length) return fresh;
      throw fail('the picture job ended without a picture and without an error frame');
    },
    pollMs: 20000
  });
  detail.generate.seconds = Math.round((Date.now() - t1) / 1000);
  const id = images?.[0]?.id;
  if (!id) throw fail('image.done without a picture id', { detail, images });
  imageIds.push(id);
  const { bytes, type } = await client.getBytes(`/api/image/file?id=${encodeURIComponent(id)}`);
  fs.writeFileSync(path.join(A.out, 'files', 'image.png'), bytes);
  const v = checkPng(bytes, { width: g.width, height: g.height });
  detail.png = { ...v, contentType: type, id };
  if (!v.ok) throw fail(`the picture is not a valid PNG of ${g.width}x${g.height}: ${v.error}`, detail);
  // The way people ask (owner report: "it does not create images"): a sentence typed in the chat must end with the
  // picture shown in the answer, not only a file on disk.
  if (context) {
    const page = await openChatPage();
    await page.evaluate(() => window.hivedeskChat?.chat?.newChat?.());
    await page.waitForTimeout(300);
    const before = await page.locator('img.im-pic').count();
    const input = page.locator('textarea.cx-input');
    await input.click();
    await input.pressSequentially('crie uma imagem de um gato laranja dormindo no sofa', { delay: 8 });
    const t2 = Date.now();
    await page.keyboard.press('Enter');
    const shown = await page.waitForFunction((n) => {
      const pics = [...document.querySelectorAll('img.im-pic')];
      const last = pics[pics.length - 1];
      if (pics.length > n && last.complete && last.naturalWidth > 0) return { w: last.naturalWidth, h: last.naturalHeight };
      const err = [...document.querySelectorAll('.im-card')].pop()?.querySelector('.im-err, [role=alert]');
      return err ? { error: err.textContent.trim().slice(0, 300) } : false;
    }, before, { timeout: A.imageTimeout * 1000, polling: 1000 }).then((x) => x.jsonValue()).catch((err) => ({ error: `no picture in the chat: ${err.message.split('\n')[0]}` }));
    await shot(page, 'image-chat');
    detail.chat = { seconds: Math.round((Date.now() - t2) / 1000), ...shown };
    if (shown.error) throw fail(`asking for a picture in the chat: ${shown.error}`, detail);
  } else detail.chat = { skipped: 'no browser in this run' };
  return { ok: true, detail };
}

/* ---------------- stage: video ---------------- */
/** Two pictures for the video: generated ones when the image stage made one, else PNGs written here into the gallery. */
function seedPictures() {
  if (A.demo) return [];
  const dir = path.join(home, 'images');
  fs.mkdirSync(dir, { recursive: true });
  const ids = [];
  const colors = [[[220, 60, 40], [40, 90, 200]], [[30, 160, 90], [240, 200, 40]]];
  for (let i = 0; i < 2; i++) {
    const id = `img_smoke${Date.now().toString(36)}${i}`;
    const png = makePng(320, 240, ...colors[i]);
    fs.writeFileSync(path.join(dir, `${id}.png`), png);
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, kind: 'image', mode: 'txt2img', prompt: `smoke test picture ${i + 1}`, width: 320, height: 240, createdAt: new Date().toISOString(), bytes: png.length }, null, 1) + '\n');
    ids.push(id);
  }
  return ids;
}

async function stageVideo() {
  const deadline = Date.now() + A.videoTimeout * 1000;
  const left = () => Math.max(1000, deadline - Date.now());
  const detail = {};
  const st = await client.command('video.status');
  detail.ffmpeg = { installed: !!st.ffmpeg?.installed, available: !!st.ffmpeg?.available, tag: st.ffmpeg?.tag, size: st.ffmpeg?.size };
  if (!st.ffmpeg?.installed) {
    if (!st.ffmpeg?.available) throw fail(`no ffmpeg build for ${process.platform}-${process.arch}`, detail);
    const inst = await client.command('video.install', { what: 'ffmpeg', yes: true });
    if (!inst.installed) {
      const t = Date.now();
      let polls = 0;
      await client.waitFor({
        label: 'ffmpeg download', ms: left(), pollMs: 10000,
        test: (type, d) => {
          if (type !== 'video.download' || d.id !== 'ffmpeg') return null;
          progressLog('ffmpeg download', d);
          if (d.error) throw fail(`the ffmpeg download failed: ${d.code || ''} ${d.error}${d.hint ? ` (${d.hint})` : ''}`);
          return d.done ? 'frame' : null;
        },
        poll: async () => {
          polls++;
          const s = await client.command('video.status');
          if (s.ffmpeg.installed) return 'poll';
          if (polls > 2 && !s.ffmpeg.downloading) throw fail('the ffmpeg download stopped without finishing and without an error frame');
          return null;
        }
      });
      detail.ffmpeg.downloadSeconds = Math.round((Date.now() - t) / 1000);
    }
  }
  let ids = imageIds.length ? [imageIds[0], imageIds[imageIds.length - 1]] : [];
  detail.pictures = ids.length ? 'generated' : 'seeded';
  if (!ids.length) ids = seedPictures();
  if (ids.length < 2) throw fail('no pictures for the video (the image stage made none and the demo home cannot be seeded)', detail);
  const t1 = Date.now();
  const m = await client.command('video.make', { scenes: [{ imageId: ids[0], seconds: 2, caption: 'Teste de vídeo' }, { imageId: ids[1], seconds: 2 }], size: 'square' });
  if (m.needsInstall) throw fail(`video.make says ${m.what} is not installed: ${m.message}`, detail);
  if (m.refused) throw fail(`video.make refused: ${m.rule} ${m.message}`, detail);
  detail.make = { jobId: m.jobId, videoId: m.videoId, estimate: m.estimate };
  await client.waitFor({
    label: 'video make', ms: left(), pollMs: 15000,
    test: (type, d) => {
      if (d.jobId !== m.jobId) return null;
      if (type === 'video.progress') { progressLog('video', d); return null; }
      if (type === 'video.error') throw fail(`the video failed: ${d.code} ${d.message}${d.hint ? ` (${d.hint})` : ''}`);
      return type === 'video.done' ? d.video || true : null;
    },
    poll: async () => {
      const s = await client.command('video.status');
      if (s.queue?.running?.jobId === m.jobId || s.queue?.waiting) return null;
      const list = await client.command('video.list');
      if ((list.items || []).some((x) => x.id === m.videoId)) return 'poll';
      throw fail('the video job ended without a video and without an error frame');
    }
  });
  detail.make.seconds = Math.round((Date.now() - t1) / 1000);
  const { bytes, type } = await client.getBytes(`/api/video/file?id=${encodeURIComponent(m.videoId)}`);
  fs.writeFileSync(path.join(A.out, 'files', 'video.mp4'), bytes);
  const v = checkMp4(bytes);
  detail.mp4 = { ...v, contentType: type };
  if (!v.ok) throw fail(`the video is not a valid MP4: ${v.error}`, detail);
  return { ok: true, detail };
}

/* ---------------- stage: live ---------------- */
async function stageLive() {
  const detail = {};
  const frames = [];
  const off = client.on((type, d) => { if (/^live\./.test(type) && type !== 'live.annotate') frames.push({ type, code: d.code, message: d.message, state: d.state }); });
  let noScreen = null;
  try {
    const shotR = await client.command('screen.capture', { keep: false }, { timeoutMs: 60000 });
    const b64 = String(shotR.dataUrl || '').replace(/^data:image\/png;base64,/, '');
    const v = checkPng(Buffer.from(b64, 'base64'), { width: shotR.width, height: shotR.height });
    detail.capture = { ...v, width: shotR.width, height: shotR.height, scale: shotR.scale };
    if (v.ok) fs.writeFileSync(path.join(A.out, 'files', 'screen.png'), Buffer.from(b64, 'base64'));
  } catch (err) {
    detail.capture = { ok: false, code: err.code, error: err.engineMessage || err.message };
    if (err.code === 'no_capture') noScreen = err.engineMessage || err.message;
  }
  try {
    const s1 = await client.command('live.start', { lang: 'pt-BR' }, { timeoutMs: 120000 });
    await sleep(3000);
    const s2 = await client.command('live.status');
    const s3 = await client.command('live.stop');
    const s4 = await client.command('live.status');
    detail.live = { afterStart: s1.state, status: s2.state, afterStop: s3.state, statusAfterStop: s4.state, overlay: s2.overlay, fps: s2.fps ?? null };
    detail.live.ok = s1.state !== 'off' && s2.state !== 'off' && s4.state === 'off';
  } catch (err) {
    detail.live = { ok: false, code: err.code, error: err.engineMessage || err.message };
  } finally {
    off();
  }
  detail.frames = frames.slice(0, 20);
  const liveCaptureError = frames.find((f) => f.type === 'live.error');
  if (liveCaptureError) detail.liveError = liveCaptureError;
  const captureOk = !!detail.capture.ok;
  // Without a screen (a headless macOS or Windows runner) the engine says so with no_capture: that is reported
  // as skipped, not passed. Linux runs under xvfb, so there a missing screen is a failure.
  if (!captureOk && noScreen && process.platform !== 'linux') {
    return { skipped: true, detail: { reason: `no screen: ${noScreen}`, ...detail } };
  }
  const ok = captureOk && detail.live.ok;
  return { ok, detail };
}

/* ---------------- stage: views ---------------- */
const WINDOWS = ['chat', 'timeline', 'files', 'runlog', 'preview', 'playbooks', 'replay', 'approvals', 'settings', 'brief', 'memory', 'providers', 'prompts',
  'library', 'activity', 'machines', 'models', 'themes', 'extensions', 'github', 'changelog', 'profile', 'matrix', 'canvas', 'lend', 'lending', 'phone', 'remote-home', 'code'];

async function idle(page, ms = 1500) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

/** The Android web app (android/web assembled like the APK), served from a folder, in a phone sized page. */
async function androidPage(out) {
  const www = tmp('hd-smoke-www-');
  const { assemble } = await import('../../android/scripts/assemble.mjs');
  assemble({ www, vendor: false, log: () => {} });
  // the web fallback of @capacitor/core, as test/android/screens.test.js uses
  fs.mkdirSync(path.join(www, 'android', 'vendor'), { recursive: true });
  fs.writeFileSync(path.join(www, 'android', 'vendor', 'capacitor-core.js'),
    "export const Capacitor = { isNativePlatform: () => false, getPlatform: () => 'web' };\n" +
    "export function registerPlugin() { return new Proxy({}, { get: () => async () => { throw new Error('web'); } }); }\n");
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
  androidServer = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(www, p === '/' ? 'index.html' : p);
    if (!file.startsWith(www) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  const port = await freePort();
  await new Promise((r) => androidServer.listen(port, '127.0.0.1', r));
  const ctx = await browser.newContext({ locale: 'pt-BR', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  watch(page, 'android');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  const ready = await page.waitForFunction(() => document.documentElement.classList.contains('ready'), null, { timeout: 30000 }).then(() => true).catch(() => false);
  await idle(page);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await shot(page, 'view-android');
  out.android = { ready, sidewaysScroll: wide };
  await ctx.close();
  if (!ready) throw fail('the Android web app never became ready (html.ready)');
  if (wide) throw fail('the Android web app scrolls sideways at 390 px');
}

async function stageViews() {
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  watch(page, 'desktop');
  const out = { views: {}, windows: {}, notRegistered: [] };
  const go = async (mode, view) => {
    await page.evaluate((m) => localStorage.setItem('hivedesk.mode', m), mode).catch(() => {});
    await page.goto(`${baseUrl}/?t=${token}${view ? `&view=${view}` : ''}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__hiveBooted === true, null, { timeout: 90000 });
    await idle(page);
  };
  await page.goto(`${baseUrl}/?t=${token}`, { waitUntil: 'domcontentloaded' });
  await go('chat');
  out.views.chat = { dialogs: await dialogsShown(page) };
  await shot(page, 'view-chat');
  for (const v of ['city', 'office', 'desktop']) {
    await go('dev', v);
    out.views[v] = { dialogs: await dialogsShown(page) };
    await shot(page, `view-${v}`);
  }
  // every window of the desktop, one at a time
  for (const type of WINDOWS) {
    const r = await page.evaluate(async (type) => {
      const wm = await import('/js/wm.js');
      try {
        const w = wm.open(type);
        if (!w) return { registered: false };
        await new Promise((res) => setTimeout(res, 700));
        const el = document.querySelector(`.win[data-type="${type}"]`);
        const text = (el?.querySelector('.win-body')?.innerText || '').trim();
        const id = w.id || el?.dataset.id;
        return { registered: true, id, chars: text.length };
      } catch (err) { return { registered: true, error: String(err?.stack || err) }; }
    }, type);
    if (!r.registered) out.notRegistered.push(type);
    else out.windows[type] = r;
    if (r.registered && !r.error) await shot(page, `win-${type}`);
    if (r.id) await page.evaluate(async (id) => { (await import('/js/wm.js')).close(id); }, r.id).catch(() => {});
    await page.waitForTimeout(200);
  }
  // the phone pairing dialog of the desktop
  const phone = await page.evaluate(async () => { if (!window.hivedeskPhone?.open) return 'missing'; await window.hivedeskPhone.open(); return 'opened'; }).catch((err) => `error: ${err.message}`);
  await idle(page, 1000);
  await shot(page, 'view-phone-pairing');
  out.phonePairing = phone;
  await page.keyboard.press('Escape').catch(() => {});
  await page.close();
  try { await androidPage(out); } catch (err) { out.androidError = err.message; }
  const errs = problems('views');
  const windowErrors = Object.entries(out.windows).filter(([, r]) => r.error).map(([t, r]) => `${t}: ${r.error.split('\n')[0]}`);
  out.consoleErrors = errs.length;
  out.firstConsoleErrors = errs.slice(0, 15).map((e) => `[${e.page}] ${e.kind}: ${e.text.split('\n')[0].slice(0, 300)}${e.url ? ` <${e.url}>` : ''}`);
  const reasons = [];
  if (errs.length) reasons.push(`${errs.length} console errors or failed requests (see console.log)`);
  if (windowErrors.length) reasons.push(`windows failed to open: ${windowErrors.join('; ')}`);
  if (out.androidError) reasons.push(`Android: ${out.androidError}`);
  if (phone !== 'opened') reasons.push(`phone pairing: ${phone}`);
  out.problems = reasons;
  return { ok: reasons.length === 0, detail: out };
}

/* ---------------- stage: native ---------------- */
async function stageNative() {
  let script = path.join(A.app, 'desktop', 'scripts', 'smoke.mjs');
  let copied = false;
  if (!fs.existsSync(script)) {
    // desktop/scripts is not shipped in the package: run the checkout's script from inside the package, so
    // its relative imports (../../src/index.js, ../controller.js, ../runtime.js) load the packaged code.
    const from = path.join(REPO, 'desktop', 'scripts', 'smoke.mjs');
    if (!fs.existsSync(from)) throw fail('desktop/scripts/smoke.mjs is neither in the package nor in the checkout');
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.copyFileSync(from, script);
    copied = true;
  }
  const nhome = tmp('hd-smoke-native-');
  const logFile = path.join(A.out, 'native.log');
  const child = spawn(A.node, [script], { cwd: A.app, env: { ...process.env, HIVEDESK_HOME: nhome }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
  let text = '';
  const add = (d) => { text += d; fs.appendFileSync(logFile, d); };
  child.stdout.on('data', add);
  child.stderr.on('data', add);
  const done = await exited(child, 300000);
  if (!done) { killTree(child, 'SIGKILL'); await exited(child, 5000); }
  if (copied) { try { fs.rmSync(script, { force: true }); } catch { /* left in the stage folder */ } }
  const code = child.exitCode;
  const json = (() => { const m = /\{[\s\S]*\}\s*\n[^\n]*smoke: (ok|FAILED)/.exec(text); try { return m ? JSON.parse(text.slice(m.index, text.lastIndexOf('}') + 1)) : null; } catch { return null; } })();
  const detail = { exitCode: code, timedOut: !done, copiedFromCheckout: copied, result: json, tail: text.split('\n').slice(-12).join('\n') };
  if (/smoke: no desktop runtime for/.test(text)) return { skipped: true, detail: { reason: 'no desktop runtime for this platform', ...detail } };
  return { ok: done && code === 0, detail };
}

/* ---------------- stages from test/smoke/stages ---------------- */
async function runExtra(name, browserOk) {
  const mod = await import(pathToFileURL(path.join(STAGES_DIR, `${name}.mjs`)).href);
  const out = path.join(A.out, 'stages', name);
  fs.mkdirSync(out, { recursive: true });
  let page = null;
  const ctx = {
    client, log: (l) => log(`${name}: ${l}`), out, fail, app: A.app, node: A.node, home: A.home || null, baseUrl, repo: REPO,
    // the tiny chat GGUF (null with --demo): for stages that start a second engine with a model or run an eval
    gguf: A.gguf || null,
    // The app page in Chrome, opened on first use (null when the browser did not start).
    page: async () => { if (!browserOk) return null; page = page || await openChatPage(); return page; }
  };
  const r = await mod.default(ctx);
  return r && typeof r === 'object' ? r : { ok: !!r, detail: r };
}

/* ---------------- run ---------------- */
let exitCode = 0;
try {
  log(`out: ${A.out}`);
  await stage('engine', async () => ({ detail: await startTheEngine() }));
  if (report.stages.engine.ok) {
    const wantModel = A.list.includes('chat') || A.list.includes('effort');
    if (wantModel) await stage('model', waitModel);
    const modelOk = !wantModel || report.stages.model.ok;
    if (A.list.some((s) => BROWSER_STAGES.has(s))) await stage('browser', async () => { await openBrowser(); return { detail: report.browser }; });
    const browserOk = !report.stages.browser || report.stages.browser.ok;
    const blocked = (why) => async () => { throw fail(why); };
    const plan = {
      chat: modelOk && browserOk ? stageChat : blocked(modelOk ? 'no browser' : 'the model is not ready (see the model stage)'),
      effort: modelOk && browserOk ? stageEffort : blocked(modelOk ? 'no browser' : 'the model is not ready (see the model stage)'),
      files: stageFiles, image: stageImage, video: stageVideo, live: stageLive,
      views: browserOk ? stageViews : blocked('no browser'),
      native: stageNative
    };
    for (const name of EXTRA) plan[name] = () => runExtra(name, browserOk);
    for (const s of ALL) if (A.list.includes(s)) await stage(s, plan[s]);
  }
} catch (err) {
  log(`driver error: ${err.stack || err.message}`);
  report.driverError = String(err.stack || err.message);
} finally {
  current = 'teardown';
  cleaning = cleaning || cleanup();
  await cleaning;
  report.finishedAt = new Date().toISOString();
  report.consoleTotals = { all: consoleEntries.length, allowed: consoleEntries.filter((e) => e.allowed).length };
  writeReport();
  const rows = Object.entries(report.stages);
  console.log('\nHiveDesk real smoke test');
  console.log(`platform ${report.platform}, app ${A.app}${A.demo ? ' (DEMO engine)' : ''}`);
  for (const [name, r] of rows) {
    const d = r.detail || {};
    const nested = Object.entries(d).filter(([, v]) => v && typeof v === 'object' && v.ok === false).map(([k, v]) => `${k}: ${v.error || (v.problems || []).join(', ') || 'failed'}`).join('; ');
    const why = r.ok ? (r.skipped ? d.reason || '' : '') : (d.error || (d.problems || []).join('; ') || nested || JSON.stringify(d).slice(0, 300));
    console.log(`  ${(r.skipped ? 'SKIP' : r.ok ? 'ok' : 'FAIL').padEnd(5)}${name.padEnd(9)}${`${(r.ms / 1000).toFixed(1)}s`.padStart(8)}  ${String(why).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
  const failed = rows.filter(([, r]) => !r.ok && !r.skipped).map(([n]) => n);
  if (report.driverError) failed.push('driver');
  console.log(failed.length ? `FAILED: ${failed.join(', ')} (report: ${path.join(A.out, 'report.json')})` : `all stages passed (report: ${path.join(A.out, 'report.json')})`);
  exitCode = failed.length ? 1 : 0;
  // temporary folders (the home only when --home was not given: then it is one of them)
  for (const d of TMPS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* the OS cleans its temp folder */ } }
}
process.exit(exitCode);
