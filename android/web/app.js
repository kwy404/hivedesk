// HiveDesk for Android: the chat app. The chat itself is the same as the desktop's Chat mode
// (ui/chat/app.js mountChat, mobile layout); this file adds what a phone needs around it:
//   where answers come from (the small model on the phone, or the person's own computer once paired),
//   the model download chosen by the phone's memory (SHA-256 checked by the HiveNative plugin),
//   hold to talk and the hands free voice mode, the camera, pictures made by the computer and the touch
//   picture editor, files from answers through the share sheet, the thinking effort, light and dark,
//   haptics, the back button and the in-app update. No developer features.
//   v1.5.0: the offline voice on the phone (voice-local.js: Whisper, voice activity, Piper voices, barge-in,
//   Bluetooth, the lock screen), pictures made on the phone (image-local.js) with the computer as the
//   fallback for weak phones or the best quality, the speed options found by the tuner (speed.js) and a
//   speed report per phone, and the motion tiers of the desktop (ui/js/perf.js), lowered on a hot phone.

import { init as initI18n, whenComplete as whenStrings, t, locale, onLocale, setLocale, LOCALES, fmtBytes } from '../js/i18n.js';
import { h } from '../js/dom.js';
import { assist, glowOf, ribbonOrb } from '../js/siri.js';
import { installTextGuard } from '../js/text-guard.js';
import { mountChat } from '../chat/app.js';
import { createAndroidBackend } from '../chat/backend-android.js';
import { systemPrompt, langName } from '../src/chat/prompts.js';
import { checkContent } from '../src/policy/content.js';
import * as N from './native.js';
import * as M from './models.js';
import { TALK_STYLES, chatBackend, suggestMode, errorKey, dataUrlToFile, updateDue } from './logic.js';
import { createMakeFile, forChat } from './files.js';
import { ComputerLink } from './remote.js';
import { svgIcon } from './icons.js';
import { followViewport } from './viewport.js';
import { profileValid, recordSpeed, markBad } from './tuner.js';
import { createWatch } from './thermal.js';
import { createDownloads } from './download.js';
import { imageRoute, imageSeconds, imageSize, draftFor, chooseVoice } from './ondevice.js';
import PHONE from './phone-models.js';
import { initPerf, setCap } from '../js/perf.js';
import * as chatStore from '../chat/store.js';
import { defaultEffort, rememberEffort } from '../chat/effort-picker.js';
import { createOnline } from './online.js';

// Everything that is not the chat itself loads on first use (dynamic import), so the composer is usable fast:
// the picture and voice engines, the editor, the touchpad, Chirp/routines/markets, continuity, updates, legal.
const once = (load) => { let p = null; return () => (p ||= load().catch((err) => { p = null; throw err; })); };
const lazy = {
  editor: once(() => import('./editor.js')),
  pad: once(() => import('./padview.js')),
  update: once(() => import('./update.js')),
  voiceChat: once(() => import('./voice.js')),
  alerts: once(() => import('./alerts.js')),
  speed: once(() => import('./speed.js')),
  tuner: once(() => import('./tuner.js')),
  wordedit: once(() => import('../src/image/wordedit.js')),
  continuity: once(() => import('../chat/continuity.js')),
  legal: once(() => import('../legal/index.js')),
  everyday: once(() => import('./everyday.js'))
};
/** The phone's own voice engine, made on first use. */
const voiceEngine = once(async () => {
  const { createLocalVoice } = await import('./voice-local.js');
  return createLocalVoice({ hive: N.hive, info: () => N.deviceInfo(), locale });
});
/** The phone's own picture engine, made on first use. */
const imageEngine = once(async () => {
  const [{ createLocalImage }, { buildSdArgs }, { createProgressParser }] = await Promise.all([
    import('./image-local.js'), import('../src/image/args.js'), import('../src/image/progress.js')]);
  return createLocalImage({ hive: N.hive, info: () => N.deviceInfo(), buildSdArgs, createProgressParser, threads: () => heat?.state.threads || 0 });
});
/** Runs fn when the phone is idle (after the first paint), at the latest after `ms`. */
const whenIdle = (fn, ms = 1500) => (globalThis.requestIdleCallback ? requestIdleCallback(() => fn(), { timeout: ms }) : setTimeout(fn, 30));

/** Startup timings (read by the emulator test): ms from the page start until the composer can be used. */
const startup = { composerMs: null, deferredMs: null };
globalThis.__hdStartup = startup;

installTextGuard(); // the same missing-value guard as the desktop (ui/js/text-guard.js)

const S = {
  version: '', // from android/build.json (package.json at build time), then the installed versionName
  mode: 'local',
  effort: 'auto',
  theme: 'system',
  talkStyle: 'friendly',
  profile: 'all',
  talk: null, // { style, langName } while the voice mode is on
  info: null,
  status: { ready: false, label: '' },
  dl: null, // { received, total } while the model downloads
  dlError: null, // the last download error, shown with a "Try again" button until it works
  tune: null, // the auto-tuner's profile for this phone (android/web/tuner.js), saved as the pref 'tune'
  tuning: false,
  linkState: 'off',
  imageWant: 'auto', // where pictures are made: 'auto' | 'phone' | 'computer' (Settings)
  speedExtra: {} // the last measured picture and voice timings, for the speed report
};

const statusListeners = new Set();
const backs = []; // closers of open sheets, newest last
const ic = (name, cls) => svgIcon(name, cls);
const describe = (err) => { const k = errorKey(err?.code); return k ? t(k) : null; };
/** A network or download error for the screen: the plain words of its code plus the exact cause (host, HTTP status, what failed). */
const errText = (err, fallbackKey) => {
  const plain = describe(err) || t(fallbackKey);
  const exact = String(err?.message || '').trim();
  return exact && exact !== err?.code && !plain.includes(exact) ? `${plain} (${exact})` : plain;
};

let backend;
let chat;
let chatUi;
let link;
let alertFwd;
let downloads;
let heat;
let continuity;
let everyday; // Chirp, routines, markets and "look at this screen" (everyday.js)

// ---------------------------------------------------------------- start

async function boot() {
  const build = await fetch('/android/build.json').then((r) => r.json()).catch(() => ({}));
  S.version = build.version || S.version;
  [S.mode, S.effort, S.theme, S.talkStyle, S.profile] = await Promise.all([
    N.getPref('mode', null), N.getPref('effort', 'auto'), N.getPref('theme', 'system'), N.getPref('talkStyle', 'friendly'), N.getPref('profile', 'all')
  ]);
  applyTheme();
  followViewport({ read: N.insets, onKeyboard: N.onKeyboard }).catch(() => {});
  // Only the strings of the chat and the phone screens at start; the rest of the language comes after the first paint.
  await initI18n(navigator.language, { core: true });
  S.info = await N.deviceInfo().catch(() => ({ totalRam: 4 * 2 ** 30 }));
  if (S.info?.versionName) S.version = S.info.versionName;

  link = new ComputerLink();
  await link.load().catch(() => null);
  const modelId = await N.getPref('modelId', null);
  S.tune = await N.getPref('tune', null);
  if (!profileValid(S.tune, S.info)) S.tune = null;
  downloads = createDownloads({ hive: N.hive, info: N.deviceInfo, url: M.modelUrl });
  [S.imageWant, S.speedExtra] = await Promise.all([N.getPref('imageWant', 'auto'), N.getPref('speedExtra', {})]);
  // The speed options the tuner kept (KV cache, GPU layers, draft model) apply to every load of the chat model.
  if (S.tune?.extras && N.isNative()) N.hive.setLoadOptions(loadOptions(S.tune.extras)).catch(() => {});
  // Fewer threads while the phone is hot or saving battery; the tuned count (or the plugin's default) otherwise.
  heat = createWatch({ read: N.power, best: () => S.tune?.threads || Math.max(2, Math.min(4, (Number(S.info?.cores) || 4) - 2)), onChange: onHeat });
  backend = createAndroidBackend({
    hive: N.hive, models: M, check: checkContent, info: N.deviceInfo, modelId,
    // the computer's backend is always set (it checks the pairing itself): pictures go there in every chat mode
    mode: S.mode === 'computer' ? 'computer' : 'local', remote: link.backend(),
    makeFile: createMakeFile((p) => import(p)),
    threads: () => heat.state.threads,
    download: (m, o) => downloads.get(m, o),
    onSpeed: noteSpeed
  });
  chat = chatBackend({
    backend,
    systemPrompt: (o) => systemPrompt(o),
    effort: () => chatUi?.effort || S.effort,
    talk: () => S.talk,
    makeFile: async (spec) => forChat(await backend.makeFile(spec)),
    onProgress: progress,
    describe,
    // weather, money, crypto and web search on the phone itself, through the app's native network path
    online: createOnline({ request: N.request, t, locale })
  });
  backend.onChange(() => refreshStatus());
  link.on('state', ({ state }) => { S.linkState = state; refreshStatus(); });
  link.on('removed', () => { toast(t('android.pair.removed')); refreshStatus(); });

  const root = document.getElementById('app');
  chatUi = mountChat({
    root, backend: chat, mode: 'mobile', devFeatures: false,
    profile: () => S.profile,
    features: FEATURES,
    status: () => S.status,
    onStatus: (fn) => { statusListeners.add(fn); return () => statusListeners.delete(fn); },
    speak: (text) => N.voice.speak(text, { lang: locale() })
  });
  decorate(chatUi.el);
  onLocale(() => { decorate(chatUi.el); refreshStatus(); });

  N.onBack(handleBack);
  N.onResume(() => { if (link.paired && S.mode === 'computer' && S.linkState === 'off') link.connect().catch(() => {}); checkUpdates(false); alertFwd?.sync().catch(() => {}); });
  await N.hideSplash();
  document.documentElement.classList.add('ready');
  startup.composerMs = Math.round(performance.now());
  try { performance.mark('hd-composer'); } catch { /* old WebView */ }

  if (link.paired && (S.mode === 'computer' || S.imageWant !== 'phone')) link.connect().catch(() => {});
  heat.start();
  refreshStatus();
  if (!S.mode) firstRun();
  else { checkUpdates(false); askTermsOnce(); }
  whenIdle(() => { deferredStart().catch((err) => console.error(err)); }, 800);
  // The emulator test (test/android/e2e) stands in for a paired computer with a fake one: { status, chat, image }.
  globalThis.__hdTest = {
    computer(fake) { S.testComputer = !!fake; backend.setRemote(fake || link.backend()); }
  };
}

/** What can wait until the chat is on screen: the rest of the strings, Chirp/routines/markets, continuity, alerts. */
async function deferredStart() {
  const t0 = performance.now();
  initPerf().catch(() => {});
  await whenStrings().catch(() => {});
  try {
    const { installEveryday } = await lazy.everyday();
    everyday = installEveryday({ link, N, sheet, toast, ic, attach, chatEl: () => chatUi.el, pairSheet });
    decorate(chatUi.el);
  } catch (err) { console.error(err); }
  // the phone's notifications on the computer, while allowed on both sides (alerts.js)
  try {
    const { createAlertForward } = await lazy.alerts();
    alertFwd = createAlertForward({ link, N });
    for (const ev of ['state', 'grants', 'paired']) link.on(ev, () => { alertFwd.sync().catch(() => {}); });
    alertFwd.sync().catch(() => {});
  } catch (err) { console.error(err); }
  await startContinuity().catch((err) => console.error(err));
  startup.deferredMs = Math.round(performance.now() - t0);
}

// The chat's features on the phone. sendTo and sendLabel ("Send to the computer") are set while paired.
const FEATURES = { image: makePicture, route: routePicture, askImage, editor: openPictureEditor, fileCard, imageCard, model: () => readySheet() };

// ---------------------------------------------------------------- continuity with the computer

/**
 * Chats, language and thinking effort follow the person between this phone and their computer, and files go
 * both ways (ui/chat/continuity.js; the computer keeps the shared copy, src/sync). Only while paired, connected
 * and allowed, and only when the person did not turn it off in Settings.
 */
async function startContinuity() {
  S.syncOn = await N.getPref('syncChats', true);
  const { createContinuity } = await lazy.continuity();
  continuity = createContinuity({
    store: chatStore,
    call: (op, a) => link.cmd(op === 'push' ? 'sync.push' : 'sync.pull', a),
    batchChars: 400_000, // a phone command stays under 512 KB
    state: { get: () => N.getPref('syncState', {}), set: (st) => N.setPref('syncState', st) },
    settings: {
      read: () => ({ locale: locale(), effort: defaultEffort() }),
      apply: (k, v) => { if (k === 'locale') setLocale(v); else if (k === 'effort') rememberEffort(v); },
      load: () => N.getPref('syncSettings', {}),
      save: (m) => N.setPref('syncSettings', m),
      get: () => link.cmd('sync.settings', {}),
      put: (settings) => link.cmd('sync.settings', { settings })
    },
    onSynced: () => { if (S.linkState === 'on') checkInbox(); }
  });
  const follow = () => {
    const ready = link.paired && S.linkState === 'on' && link.grants.includes('phone.crew');
    FEATURES.sendTo = link.paired ? sendToComputer : null;
    FEATURES.sendLabel = link.paired ? () => t('android.sync.sendPc') : null;
    if (ready && S.syncOn) continuity.start(); else continuity.stop();
  };
  link.on('state', follow);
  link.on('removed', follow);
  link.on('paired', follow);
  link.on('sync.changed', (b) => {
    if (b?.what === 'file') checkInbox();
    else if (S.syncOn) continuity.syncNow();
  });
  follow();
}

async function sendToComputer(item) {
  N.haptic('light');
  try {
    let bytes;
    if (item.blob) bytes = new Uint8Array(await item.blob.arrayBuffer());
    else if (item.dataUrl || String(item.url || '').startsWith('data:')) {
      const f = dataUrlToFile(item.dataUrl || item.url, item.name);
      bytes = new Uint8Array(await f.arrayBuffer());
      item = { ...item, mime: item.mime || f.type };
    } else throw Object.assign(new Error('nothing to send'), { code: 'bad_request' });
    toast(t('android.sync.sending', { name: item.name }));
    const { sendFile } = await lazy.continuity();
    await sendFile({ call: (op, a) => link.cmd(`file.${op}`, a), bytes, name: item.name || 'file', mime: item.mime });
    N.haptic('success');
    toast(t('android.sync.sent', { host: link.hostName }));
  } catch (err) {
    N.haptic('error');
    toast(describe(err) || t('android.sync.failed'));
  }
}

let inboxBusy = false;
/** Files the computer sent to this phone: taken, checked, then offered to save or share. */
async function checkInbox() {
  if (inboxBusy || !link.paired || S.linkState !== 'on') return;
  inboxBusy = true;
  try {
    const { files = [] } = await link.cmd('file.list', {});
    const { receiveFile } = await lazy.continuity();
    for (const f of files.filter((x) => !x.delivered).slice(0, 5)) {
      const bytes = await receiveFile({ call: (op, a) => link.cmd('file.read', a), file: f });
      await link.cmd('file.done', { fileId: f.fileId }).catch(() => {});
      N.haptic('success');
      const s = sheet('android.sync.got.title', [
        h('p', { class: 'ad-lead', text: t('android.sync.got.text', { host: link.hostName, name: f.name, size: fmtBytes(f.size) }) }),
        h('button', { type: 'button', class: 'cx-btn cx-btn-q ad-wide', on: { click: async () => { await N.shareFile({ name: f.name, mime: f.mime, bytes }, f.name); s.close(); } } }, ic('share'), h('span', { tx: 'android.sync.got.share' })),
        h('button', { type: 'button', class: 'cx-btn ad-wide', tx: 'android.close', on: { click: () => s.close() } })
      ]);
    }
  } catch {
    /* tried again at the next sync */
  } finally {
    inboxBusy = false;
  }
}

// ---------------------------------------------------------------- theme

function applyTheme() {
  const dark = S.theme === 'dark' || (S.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  N.statusBar(dark ? 'dark' : 'light', dark ? '#0d0e10' : '#ffffff');
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (S.theme === 'system') applyTheme(); });

// ---------------------------------------------------------------- status line of the chat

function setStatus(s) {
  S.status = s;
  for (const fn of statusListeners) { try { fn(); } catch { /* repaint */ } }
}

function progress(p) {
  if (p?.phase === 'download') {
    S.dl = { received: p.received || 0, total: p.total || 0 };
    setStatus({ ready: false, label: t('android.status.downloading', { done: fmtBytes(S.dl.received), total: fmtBytes(S.dl.total) }), progress: S.dl.total ? S.dl.received / S.dl.total : null,
      action: { label: t('android.dl.pause'), run: () => downloads.cancel() } });
  } else if (p?.phase === 'retry') {
    setStatus({ ready: false, label: t('android.dl.retryingNow', { n: p.attempt }) + (p.message ? ` (${p.message})` : ''), progress: S.dl?.total ? S.dl.received / S.dl.total : null });
  } else if (p?.phase === 'load') {
    S.dl = null;
    setStatus({ ready: false, label: t('android.status.loading') });
  }
}

async function refreshStatus() {
  if (!backend) return;
  if (S.dl) return;
  const s = await backend.status().catch((e) => ({ ready: false, detail: e?.code || 'offline', mode: backend.mode }));
  if (s.mode === 'computer') {
    if (s.detail === 'not_paired' || !link.paired) setStatus({ ready: false, label: t('android.status.notPaired'), action: { label: t('android.pair.button'), run: () => pairSheet() } });
    else if (s.ready) setStatus({ ready: true, label: t('android.status.computer', { host: link.hostName }), detail: s.model || '' });
    else if (S.linkState === 'connecting') setStatus({ ready: false, label: t('android.status.connecting', { host: link.hostName }) });
    else setStatus({ ready: false, label: describe({ code: s.detail }) || t('android.status.offline', { host: link.hostName }), action: { label: t('android.retry'), run: () => link.connect().then(refreshStatus, refreshStatus) } });
    return;
  }
  if (s.detail === 'download' && S.dlError) {
    showDownloadError(S.dlError);
  } else if (s.detail === 'download') {
    setStatus({ ready: false, label: t('android.status.needDownload', { model: s.model, size: fmtBytes(s.size || 0) }), action: { label: t('android.dl.start'), run: () => downloadModel() } });
  } else {
    const notice = heat?.state.notice;
    setStatus({ ready: true, label: t('android.status.local', { model: s.model }), detail: notice ? t(notice) : t('android.status.private') });
  }
}

async function downloadModel() {
  if (downloads.busy) return;
  S.dlError = null;
  N.keepAwake(true);
  let failed = null;
  try {
    await backend.ensureModel({ onProgress: progress });
    N.haptic('success');
    toast(t('android.dl.done'));
  } catch (err) {
    failed = err;
    N.haptic('error');
    // A model that does not open on this phone is not recommended again.
    if (err?.code === 'load_failed' && err.modelId && S.tune) { S.tune = markBad(S.tune, err.modelId); N.setPref('tune', S.tune); }
  } finally {
    S.dl = null;
    N.keepAwake(false);
  }
  if (failed) {
    if (failed.code === 'cancelled') { toast(t('android.dl.paused')); refreshStatus(); } else showDownloadError(failed);
    return;
  }
  await refreshStatus();
  if (!S.tune) tunePhone(false);
}

/** The download error in plain words (with the numbers when space is short) and a "Try again" button. */
function showDownloadError(err) {
  S.dlError = err;
  const label = err?.code === 'no_space' && err.need
    ? t('android.dl.noSpace', { need: fmtBytes(err.need), free: fmtBytes(err.free || 0) })
    : errText(err, 'android.err.download');
  setStatus({ ready: false, label, action: { label: t('android.retry'), run: () => downloadModel() } });
}

// ---------------------------------------------------------------- speed, heat and battery

/** About how many words a second, from tokens a second (a word is about 1.3 tokens). */
const words = (tps) => Math.max(1, Math.round((Number(tps) || 0) * 0.75));

/**
 * The first-run speed test (android/web/tuner.js) on the downloaded model: thread counts, then the best
 * model for this phone, saved per device. Offers the recommended model when it is not the current one.
 */
async function tunePhone(manual) {
  if (S.tuning || backend.mode !== 'local') return;
  S.tuning = true;
  N.keepAwake(true);
  try {
    const model = await backend.currentModel();
    const have = new Set(((await N.hive.models().catch(() => null))?.models || []).filter((x) => !x.partial).map((x) => x.file));
    if (!have.has(model.file)) { if (manual) toast(t('android.tune.needModel')); return; }
    const info = (await N.deviceInfo().catch(() => null)) || S.info;
    const [{ runTune }, { tuneExtras }] = await Promise.all([lazy.tuner(), lazy.speed()]);
    const profile = await runTune({
      hive: N.hive, info, model, catalog: M.CATALOG, have,
      onProgress: (p) => setStatus({ ready: false, label: t('android.tune.running', { n: p.i + 1, total: p.n }) })
    });
    // Then the speed options on the best thread count: quantized KV cache, GPU, draft model (when downloaded).
    try {
      const entry = phoneEntry(model.file);
      const draft = entry ? draftFor({ ...entry, params: entry.params }, PHONE) : null;
      profile.extras = await tuneExtras({
        hive: N.hive, model, threads: profile.threads, info, draft: draft && have.has(draft.file) ? draft : null,
        onProgress: (p) => setStatus({ ready: false, label: t('android.tune.extra', { n: p.i + 1, total: p.n }) })
      });
      const base = profile.extras.tried.find((x) => x.id === profile.extras.best);
      if (base?.tps > profile.ref.tps) profile.measured[model.id] = base.tps;
    } catch {
      profile.extras = null;
      N.hive.setLoadOptions({ kv: 1, gpuLayers: 0, draft: '', draftMax: 0 }).catch(() => {});
    }
    S.tune = profile;
    await N.setPref('tune', profile);
    toast(t('android.tune.done', { words: words(profile.measured[model.id] || profile.ref.tps) }));
    offerPick(profile, model);
  } catch {
    toast(t('android.tune.failed'));
  } finally {
    backend.reset();
    S.tuning = false;
    N.keepAwake(false);
    refreshStatus();
  }
}

function offerPick(profile, current) {
  const pick = profile.pick && M.byId(profile.pick.id);
  if (!pick || pick.id === current.id) return;
  const better = (pick.quality || 0) > (current.quality || 0);
  const s = sheet('android.tune.offer.title', [
    h('p', { class: 'ad-lead', text: t(better ? 'android.tune.offer.better' : 'android.tune.offer.faster', { model: pick.name, size: fmtBytes(pick.size), words: words(profile.pick.tps) }) }),
    h('button', { type: 'button', class: 'cx-btn cx-btn-q ad-wide', tx: 'android.tune.offer.get', on: { click: async () => {
      s.close();
      backend.setModel(pick.id);
      await N.setPref('modelId', pick.id);
      downloadModel();
    } } }),
    h('button', { type: 'button', class: 'cx-btn ad-wide', tx: 'android.tune.offer.keep', on: { click: () => s.close() } })
  ]);
}

/** The speed of a real answer refines the tuner (not while the phone is slowed down on purpose). */
function noteSpeed(id, tps) {
  if (!S.tune || heat.state.heat !== 'ok' || heat.state.battery !== 'ok') return;
  const next = recordSpeed(S.tune, id, tps);
  if (next !== S.tune) { S.tune = next; N.setPref('tune', next); }
}

function onHeat(st) {
  if (st.heat === 'hot' || st.heat === 'critical') toast(t(st.notice));
  // A hot phone or battery saver also gets calmer animations (the motion tier of ui/js/perf.js).
  setCap(st.heat === 'critical' ? 'minimal' : st.heat === 'hot' || st.battery !== 'ok' ? 'light' : null);
  refreshStatus();
}

const loadOptions = (x) => ({ kv: x.kv, gpuLayers: x.gpuLayers || 0, draft: x.draft || '', draftMax: x.draftMax || 0 });

/** The phone catalog entry of a model file (family and role, for the draft model). */
const phoneEntry = (file) => PHONE.find((e) => e.file === file) || null;

// ---------------------------------------------------------------- around the chat

/** Adds the phone's buttons to the chat: effort and settings in the header, camera and voice in the composer. */
function decorate(root) {
  root.querySelectorAll('.ad-x').forEach((n) => n.remove());
  const head = root.querySelector('.cx-head');
  if (head) {
    head.append(
      h('button', { type: 'button', class: 'ad-x cx-ib', ta: 'android.settings.title', on: { click: () => settingsSheet() } }, ic('settings')),
      ...(everyday ? [everyday.button()] : []));
  }
  const row = root.querySelector('.cx-row');
  const grow = row?.querySelector('.cx-grow');
  if (row && grow) {
    grow.before(h('button', { type: 'button', class: 'ad-x cx-ib', ta: 'android.photo.take', on: { click: () => photo() } }, ic('camera')));
    const mic = h('button', { type: 'button', class: 'ad-x cx-ib ad-mic', ta: 'android.voice.button', title: t('android.voice.hint') }, ic('mic'));
    holdToTalk(mic);
    grow.after(mic);
  }
  // A light tap when a message goes out and when the answer is complete.
  if (!root.dataset.adObserved) {
    root.dataset.adObserved = '1';
    root.addEventListener('click', (e) => { if (e.target.closest('.cx-send')) N.haptic('light'); });
    let busy = false;
    new MutationObserver(() => {
      const now = root.classList.contains('cx-busy');
      if (busy && !now) N.haptic('light');
      busy = now;
    }).observe(root, { attributes: true, attributeFilter: ['class'] });
  }
}

/** Puts a picture into the composer as an attachment (the same path as picking a file). */
function attach(dataUrl, name) {
  const file = dataUrlToFile(dataUrl, name || `photo-${Date.now()}.jpg`);
  const input = chatUi.el.querySelector('.cx-composer input[type=file]');
  if (!file || !input) return;
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change'));
  chatUi.focus();
}

async function photo() {
  N.haptic('light');
  const url = await N.takePhoto('prompt');
  if (!url) return;
  attach(url);
  if (backend.mode !== 'computer') toast(t('android.photo.needComputer'));
  else chatUi.el.querySelector('.cx-input')?.setAttribute('placeholder', t('android.photo.ask'));
}

// mountChat returns a copy of its handle, so it has no live "current" conversation: a photo question
// goes as one turn, and the voice mode keeps the turns of its own session.
async function askImage({ images, question, onToken, signal }) {
  const messages = [{ role: 'user', content: question || t('android.photo.defaultQ'), images }];
  return chat.chat({ messages, onToken, signal, lang: locale() });
}

// ---------------------------------------------------------------- pictures

async function makePicture({ prompt, text, chat: api }) {
  // From the tools menu the description is whatever is typed (text); from a message it is the prompt.
  prompt = String(prompt ?? text ?? '').trim();
  if (!prompt) {
    const input = chatUi.el.querySelector('.cx-input');
    if (input) { input.placeholder = t('cx.tool.image.ph'); input.focus(); }
    S.pendingImage = true; // the next message is the description (routePicture)
    return;
  }
  // The same two hard rules as everywhere, before anything is made (on the phone or the computer).
  const policy = checkContent(prompt, { kind: 'image' });
  if (policy.blocked) {
    const key = `policy.refusal.${policy.rule}`;
    await api.addAssistant({ content: t(key) !== key ? t(key) : policy.message || t('android.image.failed') });
    return;
  }
  const where = await pictureRoute();
  if (where.where === 'none') {
    // plain words and the way out: connect the computer (it makes the pictures)
    await api.addAssistant({ content: t(where.reason === 'too_small' ? 'android.image.tooSmall' : 'android.image.needComputer') });
    readySheet('image');
    return;
  }
  if (where.where === 'computer' && !S.testComputer && S.linkState !== 'on') link.connect().catch(() => {});
  if (where.where === 'phone' && !(await ensurePictureModel(where.model))) return;
  const ctrl = new AbortController();
  const started = Date.now();
  const label = h('span', { text: t(where.where === 'phone' ? 'android.image.makingPhone' : 'android.image.making') });
  const bar = h('progress', { class: 'ad-progress', max: 1, value: 0, 'aria-label': t('android.image.making') });
  const card = h('div', { class: 'ad-making', role: 'status' }, h('span', { class: 'ad-spin', 'aria-hidden': 'true' }), h('div', { class: 'ad-grow' }, label, where.where === 'phone' ? bar : null),
    h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'android.cancel', on: { click: () => ctrl.abort() } }));
  chatUi.el.querySelector('.cx-foot')?.prepend(card);
  let phase = where.where === 'phone' ? 'loading' : '';
  const tick = setInterval(() => {
    const s = Math.round((Date.now() - started) / 1000);
    label.textContent = phase ? t(`android.image.phase.${phase}`, { s }) : t('android.image.makingFor', { s });
  }, 1000);
  try {
    let r;
    if (where.where === 'phone') {
      N.keepAwake(true);
      const localImage = await imageEngine();
      r = await localImage.generate({
        prompt, model: where.model, signal: ctrl.signal,
        onProgress: (p) => { bar.value = p.fraction || 0; phase = p.phase || phase; }
      });
      S.speedExtra = { ...S.speedExtra, imageMs: r.ms, imageModel: r.model, imageSize: imageSize(where.model, S.info) };
      N.setPref('speedExtra', S.speedExtra);
    } else {
      r = await backend.image({ prompt, signal: ctrl.signal });
    }
    if (!r?.url) throw Object.assign(new Error(t('android.image.failed')), { code: 'model_error' });
    await api.addAssistant({ content: '', images: [{ url: r.url, prompt }] });
    N.haptic('success');
  } catch (err) {
    if (ctrl.signal.aborted || err?.code === 'cancelled') return;
    const content = err?.code === 'policy'
      ? (t(`policy.refusal.${err.rule}`) !== `policy.refusal.${err.rule}` ? t(`policy.refusal.${err.rule}`) : err.message)
      : describe(err) || err?.message || t('android.image.failed');
    await api.addAssistant({ content });
  } finally {
    clearInterval(tick);
    N.keepAwake(false);
    card.remove();
  }
}

/** True when a computer can make pictures: paired (any chat mode), or the emulator test's stand-in computer. */
const computerPaired = () => !!S.testComputer || link.paired;

/** Where the next picture is made: on this phone, on the paired computer, or nowhere (with the reason). */
async function pictureRoute() {
  const st = await imageEngine().then((e) => e.status()).catch(() => ({ runtime: false }));
  const have = new Set(((await N.hive.assets().catch(() => null))?.image || []).map((x) => x.name));
  return imageRoute({ info: S.info, runtime: st.runtime, paired: computerPaired(), online: !!S.testComputer || S.linkState === 'on', want: S.imageWant, have });
}

/** Asks before the picture model is downloaded the first time (its size and license), then downloads it. */
async function ensurePictureModel(model) {
  const have = new Set(((await N.hive.assets().catch(() => null))?.image || []).map((x) => x.name));
  const missing = model.files.filter((f) => !have.has(f.file));
  if (!missing.length) return true;
  const size = missing.reduce((n, f) => n + f.size, 0);
  const ok = await confirmSheet('android.image.get.title', t('android.image.get.text', { model: model.name, size: fmtBytes(size), license: model.license.name, s: imageSeconds(model, { size: imageSize(model, S.info), tps: S.tune?.ref?.tps }) }), 'android.image.get.yes');
  if (!ok) return false;
  return runDownload(async (o) => (await imageEngine()).download(model, o), 'android.image.get.done');
}

/** A download with the status line's progress and pause button (voice pack, picture model, draft model). */
async function runDownload(fn, doneKey) {
  const ctrl = new AbortController();
  let failed = null;
  N.keepAwake(true);
  try {
    await fn({
      signal: ctrl.signal,
      onProgress: (p) => setStatus({ ready: false, label: t('android.dl.progress', { done: fmtBytes(p.received || 0), total: fmtBytes(p.total || 0) }), progress: p.total ? p.received / p.total : null,
        action: { label: t('android.dl.pause'), run: () => ctrl.abort() } })
    });
    N.haptic('success');
    toast(t(doneKey));
    return true;
  } catch (err) {
    N.haptic('error');
    const text = err?.code === 'cancelled' ? t('android.dl.paused') : err?.code === 'no_space' ? t('android.err.space') : errText(err, 'android.err.download');
    toast(text);
    // the exact error stays on the status line with a "Try again" button (a toast alone goes away)
    if (err?.code !== 'cancelled') failed = text;
    return false;
  } finally {
    N.keepAwake(false);
    if (failed) setStatus({ ready: false, label: failed, action: { label: t('android.retry'), run: () => runDownload(fn, doneKey) } });
    else refreshStatus();
  }
}

/** A yes or no sheet: resolves true for yes. */
function confirmSheet(titleKey, text, yesKey) {
  return new Promise((resolve) => {
    let answered = false;
    const done = (v) => { if (answered) return; answered = true; s.close(); resolve(v); };
    const s = sheet(titleKey, [
      h('p', { class: 'ad-lead', text }),
      h('button', { type: 'button', class: 'cx-btn cx-btn-q ad-wide', tx: yesKey, on: { click: () => done(true) } }),
      h('button', { type: 'button', class: 'cx-btn ad-wide', tx: 'android.update.later', on: { click: () => done(false) } })
    ]);
    const close = s.close;
    s.close = () => { close(); if (!answered) { answered = true; resolve(false); } };
  });
}

/** After "Create an image" with an empty box, the next message describes the picture. */
async function routePicture({ text, images, chat: api }) {
  // "edita essa imagem: deixa de noite" with a picture attached: the whole picture changed by the words
  const asked = images?.length && text ? (await lazy.wordedit()).parseEditRequest(text) : null;
  if (asked) {
    await api.addUser(text, { attachments: images.map((a) => ({ name: a.name })) });
    await editInChat({ words: asked.instruction, photo: images[0].dataUrl, api });
    return true;
  }
  if (!S.pendingImage || images?.length || !text) return false;
  S.pendingImage = false;
  await api.addUser(text);
  await makePicture({ prompt: text, chat: api });
  return true;
}

async function editPicture(src) {
  const { openEditor } = await lazy.editor();
  await openEditor({
    src, t, icon: ic, haptic: N.haptic,
    onUse: (url) => attach(url, `edit-${Date.now()}.jpg`),
    onShare: (url) => shareDataUrl(url),
    onAi: await editRoute(src)
  });
}

/**
 * The editor's "change with words": on the phone when it can (one img2img pass with the English words and the
 * strength for the kind of change, src/image/wordedit.js), else on the computer (its instruction editor or its
 * close redraw with automatic masks: image.edit mode words), else none. The same two hard rules as everywhere.
 */
async function editRoute(src) {
  const where = await pictureRoute().catch(() => ({ where: 'none' }));
  const policy = (prompt) => {
    const pol = checkContent(prompt, { kind: 'image', withPhoto: true });
    if (pol.blocked) throw Object.assign(new Error(t(`policy.refusal.${pol.rule}`)), { code: 'policy', rule: pol.rule });
  };
  if (where.where === 'phone') {
    return async (prompt, o = {}) => {
      policy(prompt);
      if (!(await ensurePictureModel(where.model))) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
      const { fallbackPlan, classifyEdit } = await lazy.wordedit();
      const plan = fallbackPlan(classifyEdit(prompt), {});
      return (await (await imageEngine()).generate({ prompt: plan.prompt, model: where.model, init: src, strength: plan.strength, signal: o.signal, onProgress: o.onProgress })).url;
    };
  }
  if (where.where === 'computer' || computerPaired()) {
    return async (prompt, o = {}) => {
      policy(prompt);
      return (await backend.image({ prompt, image: await shrinkPicture(src), signal: o.signal })).url;
    };
  }
  return null;
}

/** A JPEG data URL small enough for one message to the computer (the long side down to 1024, then lower quality). */
async function shrinkPicture(src, max = 240 * 1024) {
  const img = new Image();
  img.src = src;
  await img.decode();
  let side = Math.min(1024, Math.max(img.naturalWidth, img.naturalHeight));
  for (let i = 0; i < 6; i++) {
    const k = side / Math.max(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', i < 3 ? 0.86 : 0.7);
    if (url.length <= max) return url;
    side = Math.round(side * 0.8);
  }
  throw Object.assign(new Error(t('android.image.failed')), { code: 'too_big' });
}

/** "edita essa imagem: ..." in the chat: progress with cancel, then the changed picture as an answer. */
async function editInChat({ words, photo, api }) {
  const run = await editRoute(photo);
  if (!run) { await api.addAssistant({ content: t('android.image.needComputer') }); return; }
  const ctrl = new AbortController();
  const started = Date.now();
  const label = h('span', { text: t('android.image.making') });
  const bar = h('progress', { class: 'ad-progress', max: 1, value: 0, 'aria-label': t('android.image.making') });
  const card = h('div', { class: 'ad-making', role: 'status' }, h('span', { class: 'ad-spin', 'aria-hidden': 'true' }), h('div', { class: 'ad-grow' }, label, bar),
    h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'android.cancel', on: { click: () => ctrl.abort() } }));
  chatUi.el.querySelector('.cx-foot')?.prepend(card);
  const tick = setInterval(() => { label.textContent = t('android.image.makingFor', { s: Math.round((Date.now() - started) / 1000) }); }, 1000);
  try {
    N.keepAwake(true);
    const url = await run(words, { signal: ctrl.signal, onProgress: (p) => { bar.value = p.fraction || 0; } });
    await api.addAssistant({ content: '', images: [{ url, prompt: words }] });
    N.haptic('success');
  } catch (err) {
    if (ctrl.signal.aborted || err?.code === 'cancelled') return;
    await api.addAssistant({ content: err?.code === 'policy' ? err.message : describe(err) || err?.message || t('android.image.failed') });
  } finally {
    clearInterval(tick);
    N.keepAwake(false);
    card.remove();
  }
}

async function openPictureEditor() {
  const url = await N.takePhoto('prompt');
  if (url) editPicture(url);
}

function shareDataUrl(url, name) {
  const f = dataUrlToFile(url, name || `hivedesk-${Date.now()}.jpg`);
  if (!f) return;
  f.arrayBuffer().then((b) => N.shareFile({ name: f.name, mime: f.type, bytes: new Uint8Array(b) }, f.name));
}

function imageCard(im) {
  const src = im.url || im.dataUrl;
  const img = h('img', { class: 'cx-img', src, alt: im.prompt || '', loading: 'lazy', on: { click: () => editPicture(src) } });
  return h('figure', { class: 'ad-imgcard' }, img,
    h('figcaption', { class: 'ad-row' },
      h('button', { type: 'button', class: 'cx-btn cx-btn-s', on: { click: () => editPicture(src) } }, ic('edit'), h('span', { tx: 'android.image.edit' })),
      h('button', { type: 'button', class: 'cx-btn cx-btn-s', on: { click: () => shareDataUrl(src) } }, ic('share'), h('span', { tx: 'android.share' }))));
}

// ---------------------------------------------------------------- files

function fileCard(f) {
  const share = async () => {
    N.haptic('light');
    const bytes = f.blob ? new Uint8Array(await f.blob.arrayBuffer()) : null;
    if (!bytes) { toast(t('android.file.gone')); return; }
    await N.shareFile({ name: f.name, mime: f.mime, bytes }, f.name);
  };
  const ext = String(f.name || '').split('.').pop().toUpperCase().slice(0, 4);
  return h('button', { type: 'button', class: 'ad-file', on: { click: share } },
    h('span', { class: 'ad-file-ext', text: ext }),
    h('span', { class: 'ad-file-n' }, h('b', { text: f.name }), h('small', { text: f.bytes ? fmtBytes(f.bytes) : '' })),
    ic('share'));
}

// ---------------------------------------------------------------- voice

/**
 * The voice to use: the phone's own offline voice (Whisper and Piper) when its pack is here, else the system
 * recognizer and voice. The first time, when the engine is in the app but the pack is not, asks once to
 * download it (its size), so talking works without the internet from then on.
 * @returns {Promise<{ kind: 'local'|'system'|'none', speech?: any, tts?: any, hold?: any }>}
 */
async function pickVoice() {
  const localVoice = await voiceEngine();
  let st = await localVoice.status().catch(() => ({ runtime: false, ready: false }));
  if (st.runtime && !st.ready && !(await N.getPref('voiceAsked', false))) {
    await N.setPref('voiceAsked', true);
    const ok = await confirmSheet('android.voice.get.title', t('android.voice.get.text', { size: fmtBytes(st.pack.bytes) }), 'android.voice.get.yes');
    if (ok && await runDownload((o) => localVoice.download(o), 'android.voice.get.done')) st = await localVoice.status().catch(() => st);
  }
  const kind = chooseVoice({ localReady: !!st.ready, systemAvailable: await N.speech.available() });
  if (kind === 'local') {
    try { await localVoice.load(); } catch { return { kind: 'system', speech: N.speech, tts: systemTts() }; }
    return { kind, speech: localVoice.speech, tts: localVoice.tts, hold: localVoice.hold };
  }
  return { kind, speech: N.speech, tts: systemTts() };
}

function systemTts() {
  return { speak: (text) => N.voice.speak(text, { lang: locale() }), stop: () => N.voice.stop() };
}

/** Press and hold: speak, let go: it sends. A short tap opens the hands free voice mode. */
function holdToTalk(btn) {
  let timer = null;
  let listening = null;
  let pill = null;
  let held = null;
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    btn.setPointerCapture?.(e.pointerId);
    timer = setTimeout(async () => {
      timer = null;
      if (!(await N.speech.permission())) { toast(t('android.voice.noPermission')); return; }
      const localVoice = await voiceEngine().catch(() => null);
      const st = localVoice ? await localVoice.status().catch(() => ({ ready: false })) : { ready: false };
      N.haptic('medium');
      btn.classList.add('on');
      pill = h('div', { class: 'ad-pill', role: 'status' }, h('span', { class: 'ad-wave', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span', { class: 'ad-pill-t', tx: 'android.voice.listening' }));
      chatUi.el.querySelector('.cx-foot')?.prepend(pill);
      if (st.ready) {
        held = localVoice.hold;
        listening = held.start().then(() => null).catch(() => { held = null; return ''; });
      } else {
        held = null;
        listening = N.speech.listen({ lang: locale(), onPartial: (s) => { const tx = pill?.querySelector('.ad-pill-t'); if (tx && s) tx.textContent = s; } });
      }
    }, 280);
  });
  const release = async () => {
    if (timer) { clearTimeout(timer); timer = null; voiceMode(); return; }
    if (!listening) return;
    let text;
    if (held) { await listening; text = await held.stop(); } else { await N.speech.stop(); text = await listening; }
    listening = null;
    held = null;
    btn.classList.remove('on');
    pill?.remove();
    pill = null;
    if (text) { N.haptic('light'); chatUi.send(text); } else toast(t('android.voice.nothing'));
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
}

async function voiceMode() {
  if (!(await N.speech.permission())) { toast(t('android.voice.noPermission')); return; }
  const [localVoice, { createConversation }] = await Promise.all([voiceEngine(), lazy.voiceChat()]);
  const v = await pickVoice();
  if (v.kind === 'none') { toast(t('android.voice.unavailable')); return; }
  const local = v.kind === 'local';
  S.talk = { style: S.talkStyle, langName: langName(locale()) };
  talkTurns = [];
  N.keepAwake(true);
  const ribbon = ribbonOrb({ size: 168, state: 'listening' });
  const orb = h('button', { type: 'button', class: 'vm-orb vm-orb-ribbon', ta: 'android.voice.interrupt' }, ribbon);
  const said = h('p', { class: 'vm-said' });
  const stateEl = h('p', { class: 'vm-state', tx: 'android.voice.listening' });
  const styles = h('div', { class: 'vm-styles', role: 'radiogroup', 'aria-label': t('android.voice.style') },
    TALK_STYLES.map((s) => h('button', { type: 'button', role: 'radio', class: 'vm-style', 'aria-checked': String(s === S.talkStyle), dataset: { s }, tx: `android.voice.style.${s}`,
      on: { click: () => { S.talkStyle = s; S.talk.style = s; N.setPref('talkStyle', s); N.haptic('select'); for (const b of styles.children) b.setAttribute('aria-checked', String(b.dataset.s === s)); } } })));
  const end = h('button', { type: 'button', class: 'vm-end', ta: 'android.voice.end', on: { click: () => close() } }, ic('close'));
  const where = h('span', { class: 'vm-where', text: backend.mode === 'computer' ? t('android.voice.onComputer') : t(local ? 'android.voice.offline' : 'android.voice.onPhone') });
  const box = h('div', { class: 'vm', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('android.voice.title'), dataset: { state: 'listening', engine: v.kind } },
    h('div', { class: 'vm-top' }, where, local ? h('span', { class: 'vm-hint', tx: 'android.voice.bargeHint' }) : null),
    orb, stateEl, said, styles, end);
  document.body.append(box);
  requestAnimationFrame(() => box.classList.add('in'));

  const conv = createConversation({
    speech: v.speech,
    tts: v.tts,
    lang: locale(),
    ask: talkAsk,
    onState: (state, text) => {
      box.dataset.state = state;
      ribbon.setState(state);
      assist('voice', glowOf(state));
      if (state !== 'idle') { stateEl.textContent = t(`android.voice.${state}`); if (text) said.textContent = text; }
      if (state === 'idle' && box.isConnected) close();
    }
  });
  const interrupt = () => { if (box.dataset.state === 'speaking' || box.dataset.state === 'thinking') { N.haptic('light'); conv.interrupt(); } };
  orb.addEventListener('click', interrupt);
  // The offline voice also stops the answer when the person starts talking over it, or presses the headset button,
  // keeps running with the screen off (a notification with End), and follows a Bluetooth headset.
  const offs = [];
  if (local) {
    offs.push(localVoice.on('barge', interrupt), localVoice.on('button', interrupt), localVoice.on('end', () => close()),
      localVoice.on('level', (ev) => box.style.setProperty('--vm-level', String(Math.max(0, Math.min(1, Number(ev.level) || 0))))),
      localVoice.on('route', (ev) => { where.textContent = ['bluetooth', 'wired', 'speaker', 'earpiece'].includes(ev.device) ? t(`android.voice.route.${ev.device}`) : t('android.voice.offline'); }));
    localVoice.start({ title: t('android.voice.note.title'), text: t('android.voice.note.text'), end: t('android.voice.end') });
  }
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    assist('voice', null);
    conv.stop();
    for (const off of offs) off();
    if (local) localVoice.end();
    S.talk = null;
    N.keepAwake(false);
    box.classList.remove('in');
    setTimeout(() => box.remove(), 220);
    const i = backs.indexOf(close);
    if (i >= 0) backs.splice(i, 1);
  }
  backs.push(close);
  conv.start();
}

/** One spoken turn: saved in the open chat like a typed one, the answer streamed to the speaker. */
let talkTurns = [];
async function talkAsk(heard, onPiece, talkSignal) {
  const before = talkTurns.slice(-12);
  await chatUi.addUser(heard);
  return chatUi.stream(async (onToken, signal) => {
    const ac = new AbortController();
    const abort = () => ac.abort();
    signal?.addEventListener('abort', abort, { once: true });
    talkSignal?.addEventListener('abort', abort, { once: true });
    let text = '';
    try {
      const r = await chat.chat({ messages: [...before, { role: 'user', content: heard }], lang: locale(), signal: ac.signal, onToken: (tk) => { text += tk; onToken(tk); onPiece(tk); } });
      talkTurns.push({ role: 'user', content: heard }, { role: 'assistant', content: r?.text || text });
      return r;
    } catch (err) {
      if (ac.signal.aborted) { talkTurns.push({ role: 'user', content: heard }, { role: 'assistant', content: text }); return { text, stopped: true }; }
      throw err;
    }
  });
}

// ---------------------------------------------------------------- sheets

function sheet(titleKey, body, { full = false } = {}) {
  const panel = h('div', { class: `ad-sheet${full ? ' full' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': t(titleKey) },
    h('div', { class: 'ad-grip', 'aria-hidden': 'true' }),
    h('header', { class: 'ad-sheet-h' }, h('h2', { tx: titleKey }), h('button', { type: 'button', class: 'cx-ib', ta: 'android.close', on: { click: () => close() } }, ic('close'))),
    h('div', { class: 'ad-sheet-b' }, body));
  const scrim = h('div', { class: 'ad-scrim', on: { click: (e) => { if (e.target === scrim) close(); } } }, panel);
  document.body.append(scrim);
  requestAnimationFrame(() => scrim.classList.add('in'));
  N.haptic('light');
  let open = true;
  function close() {
    if (!open) return;
    open = false;
    scrim.classList.remove('in');
    setTimeout(() => scrim.remove(), 220);
    const i = backs.indexOf(close);
    if (i >= 0) backs.splice(i, 1);
  }
  backs.push(close);
  return { close, panel };
}

function choice(items, current, onPick) {
  const box = h('div', { class: 'ad-choices', role: 'radiogroup' });
  for (const it of items) {
    box.append(h('button', { type: 'button', role: 'radio', class: 'ad-choice', 'aria-checked': String(it.id === current), on: { click: () => {
      for (const b of box.children) b.setAttribute('aria-checked', String(b === box.children[items.indexOf(it)]));
      N.haptic('select');
      onPick(it.id);
    } } }, it.icon ? ic(it.icon) : null, h('span', { class: 'ad-choice-t' }, h('b', { text: it.title }), it.text ? h('small', { text: it.text }) : null)));
  }
  return box;
}

async function setMode(mode) {
  S.mode = mode;
  await N.setPref('mode', mode);
  backend.setMode(mode);
  if (mode === 'computer' && link.paired) { backend.setRemote(link.backend()); link.connect().catch(() => {}); }
  refreshStatus();
}

function firstRun() {
  const pick = suggestMode(S.info);
  const m = M.pickModel(S.info);
  const s = sheet('android.welcome.title', [
    h('p', { class: 'ad-lead', tx: 'android.welcome.text' }),
    choice([
      { id: 'local', icon: 'phone', title: t('android.mode.local'), text: t('android.welcome.local', { model: m.name, size: fmtBytes(m.size) }) },
      { id: 'computer', icon: 'computer', title: t('android.mode.computer'), text: t('android.welcome.computer') }
    ], pick, async (id) => {
      // Choosing is the acceptance of the terms of use and privacy named in the notice below.
      const { LEGAL_VERSION } = await lazy.legal();
      await N.setPref('legal', { version: LEGAL_VERSION, at: new Date().toISOString(), via: 'first-run' });
      await setMode(id);
      s.close();
      if (id === 'computer' && !link.paired) pairSheet();
      else if (id === 'local') toast(t('android.welcome.ready'));
    }),
    h('p', { class: 'ad-note', tx: 'android.welcome.privacy' }),
    h('p', { class: 'ad-note' }, h('span', { tx: 'legal.ob.notice' }), ' ',
      h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'legal.ob.read', on: { click: () => legalSheet('terms') } }))
  ], { full: true });
}

/** Terms of use or privacy, the readable text (ui/legal), with an "I accept" button when asked. */
async function legalSheet(kind = 'terms', { ask = false } = {}) {
  const { textView: legalText, LEGAL_VERSION } = await lazy.legal();
  const s = sheet(kind === 'privacy' ? 'legal.tab.privacy' : 'legal.tab.terms', [
    legalText(kind),
    h('div', { class: 'ad-row' },
      h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: kind === 'privacy' ? 'legal.tab.terms' : 'legal.tab.privacy', on: { click: () => { s.close(); legalSheet(kind === 'privacy' ? 'terms' : 'privacy', { ask }); } } }),
      ask ? h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'legal.accept', on: { click: async () => { await N.setPref('legal', { version: LEGAL_VERSION, at: new Date().toISOString(), via: 'update' }); s.close(); } } }) : null)
  ], { full: true });
  return s;
}

/** People who set the app up before the terms existed are asked once. */
async function askTermsOnce() {
  const saved = await N.getPref('legal', null);
  const { LEGAL_VERSION } = await lazy.legal();
  if (saved?.version === LEGAL_VERSION) return;
  legalSheet('terms', { ask: true });
}

/**
 * What to do when the chat (or a picture) cannot run yet: download the small model for this phone, or connect
 * the computer. Opened by the chat's error box ("Set up"), and when a picture has nowhere to be made.
 * @param {'chat'|'image'} kind
 */
async function readySheet(kind = 'chat') {
  const m = await backend.currentModel().catch(() => M.pickModel(S.info));
  const items = [h('p', { class: 'ad-lead', text: t(kind === 'image' ? 'android.ready.image' : 'android.ready.chat') })];
  if (kind === 'chat') {
    items.push(h('button', { type: 'button', class: 'cx-btn cx-btn-q ad-wide', on: { click: async () => {
      s.close();
      if (backend.mode !== 'local') await setMode('local');
      downloadModel();
    } } }, ic('download'), h('span', { text: t('android.ready.download', { model: m.name, size: fmtBytes(m.size) }) })));
  }
  items.push(h('button', { type: 'button', class: `cx-btn ad-wide${kind === 'image' ? ' cx-btn-q' : ''}`, on: { click: () => { s.close(); pairSheet(); } } }, ic('link'), h('span', { tx: 'android.ready.pair' })));
  const s = sheet(kind === 'image' ? 'android.ready.imageTitle' : 'android.ready.title', items);
  return s;
}

function pairSheet() {
  const field = h('textarea', { class: 'ad-input', rows: 3, tp: 'android.pair.paste' });
  const name = h('input', { class: 'ad-input', value: t('android.pair.defaultName'), 'aria-label': t('android.pair.name') });
  const steps = h('p', { class: 'ad-steps', role: 'status' });
  const go = async (text) => {
    if (!text?.trim()) return;
    steps.textContent = t('android.pair.step.relays');
    try {
      const r = await link.pair(text, name.value.trim() || t('android.pair.defaultName'), (step, extra) => {
        steps.textContent = step === 'waiting' ? t('android.pair.step.waiting', { code: extra?.sas || '', host: extra?.host?.name || '' }) : t(`android.pair.step.${step}`);
      });
      backend.setRemote(link.backend());
      await setMode('computer');
      N.haptic('success');
      s.close();
      toast(t('android.pair.done', { host: r.host || link.hostName }));
    } catch (err) {
      N.haptic('error');
      steps.textContent = describe(err) || err?.message || t('android.err.refused');
    }
  };
  const s = sheet('android.pair.title', [
    h('ol', { class: 'ad-how' }, h('li', { tx: 'android.pair.how1' }), h('li', { tx: 'android.pair.how2' }), h('li', { tx: 'android.pair.how3' })),
    h('button', { type: 'button', class: 'cx-btn ad-wide', on: { click: async () => { const code = await N.scanQr(); if (code) go(code); else toast(t('android.pair.noScan')); } } }, ic('qr'), h('span', { tx: 'android.pair.scan' })),
    h('label', { class: 'ad-label', tx: 'android.pair.orPaste' }), field,
    h('label', { class: 'ad-label', tx: 'android.pair.name' }), name,
    h('button', { type: 'button', class: 'cx-btn cx-btn-q ad-wide', tx: 'android.pair.connect', on: { click: () => go(field.value) } }),
    steps
  ], { full: true });
}

async function modelList() {
  const have = new Set(((await N.hive.models().catch(() => null))?.models || []).map((x) => x.file));
  const current = (await backend.status().catch(() => ({}))).modelId || M.pickModel(S.info).id;
  const ram = (Number(S.info?.totalRam) || 0) / 2 ** 30;
  const box = h('div', { class: 'ad-models' });
  const shown = M.MODELS.some((m) => m.id === current) || !M.byId(current) ? M.MODELS : [M.byId(current), ...M.MODELS];
  for (const m of shown) {
    const fits = m.minRamGB <= ram + 0.5;
    const row = h('div', { class: `ad-model${m.id === current ? ' on' : ''}` },
      h('button', { type: 'button', class: 'ad-model-pick', disabled: !fits, on: { click: async () => { backend.setModel(m.id); await N.setPref('modelId', m.id); N.haptic('select'); box.replaceWith(await modelList()); } } },
        h('b', { text: m.name }),
        h('small', { text: t('android.model.meta', { size: fmtBytes(m.size), ram: m.minRamGB || 2, license: m.license }) }),
        !fits ? h('small', { class: 'ad-warn', tx: 'android.model.tooBig' }) : null),
      have.has(m.file)
        ? h('button', { type: 'button', class: 'cx-ib', ta: 'android.model.delete', on: { click: async () => { await backend.deleteModel(m.id); box.replaceWith(await modelList()); refreshStatus(); } } }, ic('trash'))
        : m.id === current ? h('button', { type: 'button', class: 'cx-ib', ta: 'android.dl.start', on: { click: () => downloadModel() } }, ic('download')) : null);
    box.append(row);
  }
  return box;
}

async function settingsSheet() {
  const section = (key, ...kids) => h('section', { class: 'ad-sec' }, h('h3', { tx: key }), ...kids);
  const where = choice([
    { id: 'local', icon: 'phone', title: t('android.mode.local'), text: t('android.mode.local.d') },
    { id: 'computer', icon: 'computer', title: t('android.mode.computer'), text: link.paired ? t('android.mode.computer.paired', { host: link.hostName }) : t('android.mode.computer.d') }
  ], backend.mode, async (id) => { await setMode(id); if (id === 'computer' && !link.paired) pairSheet(); });
  const lang = h('select', { class: 'ad-input', 'aria-label': t('android.settings.language'), on: { change: () => setLocale(lang.value) } },
    LOCALES.map((l) => h('option', { value: l.code, text: l.name, selected: l.code === locale() })));
  const computer = link.paired
    ? [h('div', { class: 'ad-row' }, h('span', { class: 'ad-grow', text: t('android.pair.pairedWith', { host: link.hostName }) }),
      h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'android.pair.forget', on: { click: async () => { await link.forget(); backend.setRemote(null); await setMode('local'); s.close(); } } })),
    choice([
      { id: 'on', icon: 'link', title: t('android.sync.toggle', { host: link.hostName }), text: t('android.sync.toggle.d') },
      { id: 'off', title: t('android.sync.off') }
    ], S.syncOn ? 'on' : 'off', async (id) => {
      S.syncOn = id === 'on';
      await N.setPref('syncChats', S.syncOn);
      if (S.syncOn && S.linkState === 'on') continuity?.start(); else continuity?.stop();
    }),
    // the phone as the computer's mouse, keyboard, air mouse and slide remote (padview.js)
    h('button', { type: 'button', class: 'cx-btn ad-wide', on: { click: () => { s.close(); lazy.pad().then(({ openPad }) => openPad({ h, t, ic, sheet, link, toast, haptic: N.haptic, keepAwake: N.keepAwake })).catch((err) => toast(errText(err, 'android.err.model'))); } } }, ic('mouse'), h('span', { tx: 'android.pad.open' })),
    await alertsRow()]
    : h('button', { type: 'button', class: 'cx-btn ad-wide', on: { click: () => pairSheet() } }, ic('link'), h('span', { tx: 'android.pair.button' }));
  const s = sheet('android.settings.title', [
    section('android.settings.where', where),
    section('android.settings.model', h('p', { class: 'ad-note', tx: 'android.model.note' }), await modelList(),
      h('div', { class: 'ad-row' },
        h('span', { class: 'ad-grow', text: S.tune ? t('android.tune.speed', { words: words(S.tune.ref?.tps), threads: S.tune.threads }) : t('android.tune.never') }),
        h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'android.tune.again', on: { click: () => { s.close(); tunePhone(true); } } }))),
    section('android.settings.computer', ...[computer].flat()),
    section('android.settings.focus', choice([
      { id: 'all', title: t('android.focus.all') }, { id: 'everyday', title: t('android.focus.everyday') }, { id: 'study', title: t('android.focus.study') }
    ], S.profile, (id) => { S.profile = id; N.setPref('profile', id); chatUi.newChat(); })),
    section('android.settings.look', choice([
      { id: 'system', icon: 'contrast', title: t('android.theme.system') }, { id: 'light', icon: 'sun', title: t('android.theme.light') }, { id: 'dark', icon: 'contrast', title: t('android.theme.dark') }
    ], S.theme, (id) => { S.theme = id; N.setPref('theme', id); applyTheme(); })),
    section('android.settings.language', lang),
    section('android.settings.voice', choice(TALK_STYLES.map((x) => ({ id: x, title: t(`android.voice.style.${x}`) })), S.talkStyle, (id) => { S.talkStyle = id; N.setPref('talkStyle', id); }),
      await phoneVoiceRow(() => s.close())),
    section('android.settings.pictures', await picturesRows(() => s.close())),
    section('android.settings.speed', ...(await speedRows(() => s.close()))),
    section('android.settings.update',
      h('div', { class: 'ad-row' }, h('span', { class: 'ad-grow', text: t('android.update.version', { version: S.version }) }),
        h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'android.update.check', on: { click: () => checkUpdates(true) } }))),
    section('legal.title', h('div', { class: 'ad-row' },
      h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'legal.tab.terms', on: { click: () => legalSheet('terms') } }),
      h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'legal.tab.privacy', on: { click: () => legalSheet('privacy') } }))),
    h('p', { class: 'ad-note', tx: 'android.settings.privacy' })
  ], { full: true });
}

/** Settings: the phone's notifications on the computer (notification access here, the permission there). */
async function alertsRow() {
  const access = await N.alertsAccess();
  const state = h('small', { text: t(alertFwd?.on ? 'android.pad.alerts.on' : 'android.pad.alerts.d') });
  return h('div', { class: 'ad-row' },
    h('span', { class: 'ad-grow' }, h('b', { tx: 'android.pad.alerts' }), h('br'), state),
    access.granted ? null : h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'android.pad.alerts.open', on: { click: () => N.openAlertsAccess() } }));
}

/** Settings: the offline voice pack for this language (download or remove). */
async function phoneVoiceRow(closeSheet) {
  const localVoice = await voiceEngine().catch(() => null);
  if (!localVoice) return h('p', { class: 'ad-note', tx: 'android.voice.pack.none' });
  const st = await localVoice.status().catch(() => ({ runtime: false }));
  if (!st.runtime) return h('p', { class: 'ad-note', tx: 'android.voice.pack.none' });
  const text = st.pack.ready ? t('android.voice.pack.ready') : t('android.voice.pack.missing', { size: fmtBytes(st.pack.bytes) });
  const btn = st.pack.ready
    ? h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'android.remove', on: { click: async () => { await localVoice.remove(); closeSheet(); toast(t('android.voice.pack.removed')); } } })
    : h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'android.dl.start', on: { click: () => { closeSheet(); runDownload((o) => localVoice.download(o), 'android.voice.get.done'); } } });
  return h('div', { class: 'ad-row' }, h('span', { class: 'ad-grow', text }), btn);
}

/** Settings: where pictures are made, and the picture model on the phone. */
async function picturesRows(closeSheet) {
  const localImage = await imageEngine().catch(() => null);
  const st = await (localImage ? localImage.status() : Promise.reject(new Error('no engine'))).catch(() => ({ runtime: false }));
  const where = choice([
    { id: 'auto', title: t('android.image.where.auto'), text: t('android.image.where.auto.d') },
    { id: 'phone', icon: 'phone', title: t('android.image.where.phone'), text: st.runtime ? '' : t('android.image.where.phone.none') },
    { id: 'computer', icon: 'computer', title: t('android.image.where.computer') }
  ], S.imageWant, (id) => { S.imageWant = id; N.setPref('imageWant', id); });
  const have = ((await N.hive.assets().catch(() => null))?.image || []);
  const bytes = have.reduce((n, x) => n + (Number(x.size) || 0), 0);
  const row = have.length
    ? h('div', { class: 'ad-row' }, h('span', { class: 'ad-grow', text: t('android.image.model.here', { size: fmtBytes(bytes) }) }),
      h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'android.remove', on: { click: async () => { await localImage?.remove(); closeSheet(); toast(t('android.image.model.removed')); } } }))
    : h('p', { class: 'ad-note', tx: 'android.image.model.none' });
  return [where, row];
}

/** Settings: this phone's speed report (measured and estimated numbers), to read or share; and the draft model. */
async function speedRows(closeSheet) {
  const label = (k) => t(`android.speed.${k}`);
  const { speedReport } = await lazy.speed();
  const rep = speedReport({ profile: S.tune, info: S.info, catalog: M.CATALOG, extra: S.speedExtra || {}, label });
  const list = h('dl', { class: 'ad-speed' }, rep.rows.flatMap((r) => [
    h('dt', { text: r.name || label(r.key) }),
    h('dd', {}, h('span', { text: r.value }), r.kind === 'info' ? null : h('small', { class: `ad-kind ad-kind-${r.kind}`, text: label(r.kind) }))
  ]));
  const out = [rep.rows.length > 1 ? list : h('p', { class: 'ad-note', tx: 'android.tune.never' }),
    h('div', { class: 'ad-row' }, h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'android.speed.share', on: { click: () => N.shareText(rep.text, t('android.speed.title')) } }))];
  // The draft model makes answers faster on bigger models (speculative decoding): offered when it is not here yet.
  if (backend.mode === 'local') {
    const model = await backend.currentModel().catch(() => null);
    const entry = model ? phoneEntry(model.file) : null;
    const draft = entry ? draftFor(entry, PHONE) : null;
    const have = new Set(((await N.hive.models().catch(() => null))?.models || []).filter((x) => !x.partial).map((x) => x.file));
    if (draft && !have.has(draft.file)) {
      out.push(h('div', { class: 'ad-row' }, h('span', { class: 'ad-grow', text: t('android.speed.draft.offer', { model: draft.name, size: fmtBytes(draft.size) }) }),
        h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'android.dl.start', on: { click: async () => {
          closeSheet();
          const ok = await runDownload((o) => { o.signal.addEventListener('abort', () => downloads.cancel(), { once: true }); return downloads.get(draft, { onProgress: (p) => { if (p.phase === 'download') o.onProgress(p); } }); }, 'android.speed.draft.done');
          if (ok) tunePhone(true);
        } } })));
    }
  }
  return out;
}

// ---------------------------------------------------------------- update

async function checkUpdates(force) {
  const last = await N.getPref('updateCheck', 0);
  if (!updateDue(last, Date.now(), force)) return;
  await N.setPref('updateCheck', Date.now());
  const r = await lazy.update().then(({ checkForUpdate }) => checkForUpdate(S.version, N.httpGet)).catch((e) => ({ offer: null, reason: 'offline', detail: e?.message }));
  if (!r.offer) { if (force) toast(r.reason === 'offline' ? t('android.update.offline') + (r.detail ? ` (${r.detail})` : '') : t('android.update.none')); return; }
  const o = r.offer;
  const notes = o.notes?.[locale()] || o.notes?.en || '';
  const s = sheet('android.update.title', [
    h('p', { class: 'ad-lead', text: t('android.update.text', { version: o.version, size: o.size ? fmtBytes(o.size) : '' }) }),
    notes ? h('div', { class: 'ad-notes', text: notes.slice(0, 1200) }) : null,
    h('p', { class: 'ad-note', tx: 'android.update.unknownSources' }),
    h('button', { type: 'button', class: 'cx-btn cx-btn-q ad-wide', tx: 'android.update.download', on: { click: () => { N.openUrl(o.url); s.close(); } } }),
    h('button', { type: 'button', class: 'cx-btn ad-wide', tx: 'android.update.later', on: { click: () => s.close() } })
  ]);
}

// ---------------------------------------------------------------- small things

function handleBack() {
  const editor = document.querySelector('.ed');
  if (editor?.hiveBack) return editor.hiveBack();
  if (backs.length) { backs[backs.length - 1](); return true; }
  // a panel over the chat (Chirp, routines, markets): its own sheet first, then the panel (ui/matrix/sheet.js closes on Escape)
  const inner = document.querySelector('.mxs .chp-sheet, .mxs .cs-sheet');
  if (inner) { inner.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); if (!inner.isConnected) return true; }
  if (document.querySelector('.mxs')) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; }
  const cx = chatUi?.el;
  if (cx?.dataset.side === 'open') { cx.querySelector('.cx-scrim')?.click(); return true; }
  if (cx?.classList.contains('cx-busy')) { cx.querySelector('.cx-send')?.click(); return true; }
  return false;
}

function toast(text) {
  if (chatUi?.toast) { chatUi.toast(text); return; }
  const n = h('div', { class: 'cx-toast', role: 'status', text });
  document.body.append(n);
  setTimeout(() => n.remove(), 4000);
}

boot().catch((err) => {
  console.error(err);
  document.getElementById('app').replaceChildren(h('div', { class: 'ad-fatal', role: 'alert' }, h('p', { text: t('android.fatal') === 'android.fatal' ? 'HiveDesk could not start.' : t('android.fatal') }) /* i18n-ok: English when the strings never loaded */, h('pre', { text: String(err?.message || err) })));
});
