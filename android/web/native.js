// The Android side of the app, as plain async functions. Inside the APK every call goes to a Capacitor
// plugin; in a desktop browser (development) each one falls back to a harmless web version, so the
// pages can be opened without a phone. Plugins: @capacitor/* (haptics, share, filesystem, camera,
// preferences, status bar, keyboard, app), @capacitor-community/* (speech recognition, text to speech,
// keep awake), @capacitor-mlkit/barcode-scanning, and HiveNative (android/overlay, the on-device model).

import { Capacitor, registerPlugin } from './vendor/capacitor-core.js';
import { webPower } from './thermal.js';

export const isNative = () => !!Capacitor?.isNativePlatform?.();

const P = {
  hive: registerPlugin('HiveNative'),
  haptics: registerPlugin('Haptics'),
  share: registerPlugin('Share'),
  fs: registerPlugin('Filesystem'),
  camera: registerPlugin('Camera'),
  prefs: registerPlugin('Preferences'),
  status: registerPlugin('StatusBar'),
  app: registerPlugin('App'),
  keyboard: registerPlugin('Keyboard'),
  speech: registerPlugin('SpeechRecognition'),
  tts: registerPlugin('TextToSpeech'),
  awake: registerPlugin('KeepAwake'),
  scanner: registerPlugin('BarcodeScanner'),
  splash: registerPlugin('SplashScreen')
};

export const hive = P.hive;

const quiet = async (fn, fallback) => {
  try { return await fn(); } catch { return fallback; }
};

// ---------------------------------------------------------------- feel

/** A short tap of the vibration motor: 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' | 'select'. */
export function haptic(kind = 'light') {
  if (!isNative()) return;
  if (kind === 'select') return void quiet(() => P.haptics.selectionChanged());
  if (kind === 'success' || kind === 'warning' || kind === 'error') return void quiet(() => P.haptics.notification({ type: kind.toUpperCase() }));
  return void quiet(() => P.haptics.impact({ style: kind.toUpperCase() }));
}

/** Status bar colors for the theme ('dark' | 'light'). */
export async function statusBar(theme, color) {
  if (!isNative()) return;
  await quiet(() => P.status.setStyle({ style: theme === 'dark' ? 'DARK' : 'LIGHT' }));
  if (color) await quiet(() => P.status.setBackgroundColor({ color }));
}

/**
 * How far the system bars, the cutout and the keyboard cover the page, in CSS pixels (HiveNative.insets).
 * Null outside the app or when the plugin cannot tell.
 */
export const insets = () => (isNative() ? quiet(() => P.hive.insets(), null) : Promise.resolve(null));

/** Calls fn when the keyboard opens or closes. */
export function onKeyboard(fn) {
  if (!isNative()) return;
  for (const ev of ['keyboardDidShow', 'keyboardDidHide']) quiet(() => P.keyboard.addListener(ev, fn));
}

export const hideSplash = () => isNative() && quiet(() => P.splash.hide());

/** Back button: fn() returns true when it handled the press, else the app goes to the background. */
export function onBack(fn) {
  if (!isNative()) return;
  P.app.addListener('backButton', () => {
    if (!fn()) quiet(() => P.app.minimizeApp());
  });
}

export function onResume(fn) {
  if (isNative()) P.app.addListener('resume', fn);
  else document.addEventListener('visibilitychange', () => !document.hidden && fn());
}

export const keepAwake = (on) => isNative() && quiet(() => (on ? P.awake.keepAwake() : P.awake.allowSleep()));

// ---------------------------------------------------------------- storage

export async function getPref(key, fallback = null) {
  if (!isNative()) {
    try { const v = localStorage.getItem(`hd.${key}`); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  }
  const r = await quiet(() => P.prefs.get({ key }), { value: null });
  if (r?.value == null) return fallback;
  try { return JSON.parse(r.value); } catch { return fallback; }
}

export async function setPref(key, value) {
  const s = JSON.stringify(value);
  if (!isNative()) { try { localStorage.setItem(`hd.${key}`, s); } catch { /* full */ } return; }
  await quiet(() => P.prefs.set({ key, value: s }));
}

// ---------------------------------------------------------------- files and sharing

const toBase64 = (bytes) => {
  let s = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(s);
};

/**
 * Opens the share sheet with a file ({ name, mime, bytes: Uint8Array }). In a browser it downloads it.
 * @returns {Promise<boolean>} false when the person closed the sheet
 */
export async function shareFile(file, title) {
  const safe = String(file.name || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 80) || 'file';
  if (!isNative()) {
    const url = URL.createObjectURL(new Blob([file.bytes], { type: file.mime || 'application/octet-stream' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: safe });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return true;
  }
  const w = await P.fs.writeFile({ path: `exports/${safe}`, data: toBase64(file.bytes), directory: 'CACHE', recursive: true });
  try {
    await P.share.share({ title: title || safe, files: [w.uri], dialogTitle: title || safe });
    return true;
  } catch {
    return false;
  }
}

export async function shareText(text, title) {
  if (!isNative()) {
    if (navigator.share) return quiet(() => navigator.share({ title, text }).then(() => true), false);
    await quiet(() => navigator.clipboard.writeText(text));
    return true;
  }
  return quiet(() => P.share.share({ title, text, dialogTitle: title }).then(() => true), false);
}

/**
 * A photo from the camera or the gallery as a data URL (JPEG, at most 1600 px), or null when cancelled.
 * @param {'camera'|'photos'|'prompt'} source
 */
export async function takePhoto(source = 'prompt') {
  if (!isNative()) return pickWebImage();
  try {
    const p = await P.camera.getPhoto({
      resultType: 'dataUrl', quality: 82, width: 1600, height: 1600, correctOrientation: true, allowEditing: false,
      source: source === 'camera' ? 'CAMERA' : source === 'photos' ? 'PHOTOS' : 'PROMPT'
    });
    return p?.dataUrl || null;
  } catch {
    return null;
  }
}

function pickWebImage() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => resolve(null);
      r.readAsDataURL(f);
    };
    input.click();
  });
}

/** Scans a QR code with the Google code scanner; resolves the text or null. */
export async function scanQr() {
  if (!isNative()) return null;
  try {
    const ok = await P.scanner.isGoogleBarcodeScannerModuleAvailable().catch(() => ({ available: true }));
    if (ok && ok.available === false) await P.scanner.installGoogleBarcodeScannerModule();
    const r = await P.scanner.scan({ formats: ['QR_CODE'] });
    return r?.barcodes?.[0]?.rawValue || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- voice

/** Speech recognition: { available, start({ lang, onPartial }) => Promise<string>, stop() }. */
export const speech = {
  async available() {
    if (!isNative()) return !!(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition);
    const r = await quiet(() => P.speech.available(), { available: false });
    return !!r.available;
  },
  async permission() {
    if (!isNative()) return true;
    const c = await quiet(() => P.speech.checkPermissions(), {});
    if (c.speechRecognition === 'granted') return true;
    const r = await quiet(() => P.speech.requestPermissions(), {});
    return r.speechRecognition === 'granted';
  },
  /**
   * Listens until the person stops talking (or stop() is called). Resolves the final text ('' for silence).
   * @param {{ lang?: string, onPartial?: (text: string) => void }} o
   */
  async listen(o = {}) {
    if (!isNative()) return webListen(o);
    let last = '';
    const subs = [];
    const done = new Promise((resolve) => {
      subs.push(P.speech.addListener('partialResults', (d) => {
        last = d?.matches?.[0] || last;
        o.onPartial?.(last);
      }));
      subs.push(P.speech.addListener('listeningState', (d) => { if (d?.status === 'stopped') resolve(); }));
    });
    try {
      const r = await P.speech.start({ language: o.lang, partialResults: true, popup: false, maxResults: 1 });
      if (r?.matches?.[0]) last = r.matches[0];
      else await done;
    } catch {
      /* no speech heard, or stopped */
    } finally {
      for (const s of subs) (await s)?.remove?.();
    }
    return last.trim();
  },
  async stop() {
    if (!isNative()) return webStop?.();
    await quiet(() => P.speech.stop());
  }
};

let webStop = null;
function webListen(o) {
  const R = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!R) return Promise.resolve('');
  return new Promise((resolve) => {
    const r = new R();
    r.lang = o.lang || navigator.language;
    r.interimResults = true;
    let text = '';
    r.onresult = (e) => {
      text = [...e.results].map((x) => x[0].transcript).join('');
      o.onPartial?.(text);
    };
    r.onend = () => resolve(text.trim());
    r.onerror = () => resolve(text.trim());
    webStop = () => r.stop();
    r.start();
  });
}

/** Text to speech with the phone's voices. speak() resolves when the sentence is done or stopped. */
export const voice = {
  async speak(text, o = {}) {
    if (!text) return;
    if (!isNative()) {
      if (!globalThis.speechSynthesis) return;
      return new Promise((resolve) => {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = o.lang || navigator.language;
        u.rate = o.rate || 1;
        u.onend = resolve;
        u.onerror = resolve;
        speechSynthesis.speak(u);
      });
    }
    await quiet(() => P.tts.speak({ text, lang: o.lang, rate: o.rate || 1, pitch: 1, volume: 1, category: 'playback' }));
  },
  async stop() {
    if (!isNative()) return void globalThis.speechSynthesis?.cancel();
    await quiet(() => P.tts.stop());
  }
};

// ---------------------------------------------------------------- the phone itself

/** { totalRam, availRam, freeDisk, cores, sdk, abi, versionName, loaded } (bytes). In a browser: a guess. */
export async function deviceInfo() {
  if (!isNative()) {
    const gb = (navigator.deviceMemory || 4) * 2 ** 30;
    return { totalRam: gb, availRam: gb / 2, freeDisk: 8 * 2 ** 30, cores: navigator.hardwareConcurrency || 4, sdk: 0, abi: 'web', versionName: '', loaded: null, web: true };
  }
  return P.hive.info();
}

/**
 * The battery and how hot the phone is: { level, charging, tempC, thermal, saver } (HiveNative.power; in a
 * browser the Battery API, without temperature). Fields the phone cannot tell are missing or null.
 */
export async function power() {
  if (!isNative()) return webPower();
  return quiet(() => P.hive.power(), {});
}

const fromBase64 = (s) => Uint8Array.from(atob(String(s || '')), (c) => c.charCodeAt(0));

/**
 * A request to an outside site through the app's own network path: in the app HiveNative.request (native
 * HTTP on the phone, so sites that do not allow the app's page (CORS) answer too, redirects followed, a
 * timeout); in a browser fetch. Resolves { status, url, headers, text } (or base64 with as: 'base64') for any
 * HTTP status; rejects with code 'network' and the exact cause (the host, what failed) when nothing answers.
 * @param {string} url https only
 * @param {{ method?: string, headers?: Record<string, string>, body?: string, timeout?: number, maxBytes?: number, as?: 'text'|'base64' }} [o]
 */
export async function request(url, o = {}) {
  if (!isNative()) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeout || 20000);
    try {
      const r = await fetch(url, { method: o.method || 'GET', headers: o.headers, body: o.body, cache: 'no-store', signal: ctrl.signal });
      const buf = new Uint8Array(await r.arrayBuffer());
      const headers = Object.fromEntries([...r.headers].map(([k, v]) => [k.toLowerCase(), v]));
      return o.as === 'base64' ? { status: r.status, url: r.url, headers, base64: toBase64(buf) } : { status: r.status, url: r.url, headers, text: new TextDecoder().decode(buf) };
    } catch (e) {
      throw Object.assign(new Error(`${new URL(url).host}: ${e?.name === 'AbortError' ? 'no answer in time' : e?.message || 'failed'}`), { code: 'network' });
    } finally {
      clearTimeout(timer);
    }
  }
  try {
    return await P.hive.request({ url, ...o });
  } catch (e) {
    throw Object.assign(new Error(e?.message || 'the request failed'), { code: e?.code || 'network' });
  }
}

/**
 * GET a https URL as bytes: { status, bytes, error? } (request above, so the GitHub release redirects work
 * without CORS). Never rejects: a failure is status 0 with the exact cause in error.
 */
export async function httpGet(url) {
  try {
    const r = await request(url, { as: 'base64', headers: { accept: '*/*' }, timeout: 20000, maxBytes: 16 << 20 });
    return { status: r.status, bytes: r.base64 != null ? fromBase64(r.base64) : new TextEncoder().encode(r.text || '') };
  } catch (e) {
    return { status: 0, bytes: new Uint8Array(), error: e?.message || 'failed' };
  }
}

/** Opens a https link in the browser (the APK download of an update). */
export async function openUrl(url) {
  if (!isNative()) return void window.open(url, '_blank', 'noopener');
  await P.hive.openUrl({ url });
}

// ---------------------------------------------------------------- phone notifications on the computer

/** Notification access for HiveDesk (phone Settings): { granted, running, forward }. */
export async function alertsAccess() {
  if (!isNative()) return { granted: false, running: false, forward: false };
  return quiet(() => P.hive.notificationAccess(), { granted: false, running: false, forward: false });
}

/** Opens the phone settings page where notification access is turned on. */
export async function openAlertsAccess() {
  if (isNative()) await quiet(() => P.hive.openNotificationAccess());
}

/** Turns forwarding on or off; fn gets each { kind: 'post' | 'remove', key, app, pkg, title, text, at, canReply }. */
let alertSub = null;
// The native listener hands notifications to the app while either user wants them: forwarding to the computer,
// or a routine that starts on "a notification arrived" (android/web/phone-events.js).
const alertWant = { forward: false, routines: false };
const applyAlertFlag = () => quiet(() => P.hive.setNotificationForward({ on: alertWant.forward || alertWant.routines }));
export async function forwardAlerts(on, fn) {
  if (!isNative()) return false;
  alertWant.forward = !!on;
  await applyAlertFlag();
  if (alertSub) { await quiet(() => alertSub.remove()); alertSub = null; }
  if (on && fn) alertSub = await quiet(() => P.hive.addListener('phoneAlert', fn), null);
  return !!on;
}

/** Answers a phone notification through its reply action, or clears it. */
export const replyAlert = (key, text) => (isNative() ? quiet(() => P.hive.replyNotification({ key, text }), { sent: false }) : Promise.resolve({ sent: false }));
export const dismissAlert = (key) => (isNative() ? quiet(() => P.hive.dismissNotification({ key }), { dismissed: false }) : Promise.resolve({ dismissed: false }));

/** Notifications for routines that start when one arrives (needs notification access): fn(n) or null to stop. */
let routineAlertSub = null;
export async function watchAlerts(fn) {
  if (!isNative()) return false;
  alertWant.routines = !!fn;
  await applyAlertFlag();
  if (routineAlertSub) { await quiet(() => routineAlertSub.remove()); routineAlertSub = null; }
  if (fn) routineAlertSub = await quiet(() => P.hive.addListener('phoneAlert', fn), null);
  return !!fn;
}

// ---------------------------------------------------------------- notifications from the app

/**
 * Shows a notification on the phone (a Chirp character's message, a routine notice, a price alert):
 * { title, text, id?, channel? } -> { posted, reason? }. Older app builds without the native method, or a
 * browser, show nothing natively and give { posted: false } (the caller then shows an in-app notice).
 */
export async function postNotification(n) {
  const title = String(n?.title || 'HiveDesk').slice(0, 120);
  const text = String(n?.text || '').slice(0, 600);
  if (!isNative()) return { posted: false, reason: 'web' };
  if (typeof P.hive.postNotification !== 'function') return { posted: false, reason: 'old_app' };
  return quiet(() => P.hive.postNotification({ title, text, id: Number(n?.id) || 1, channel: n?.channel || 'everyday', channelName: n?.channelName || 'HiveDesk' }), { posted: false, reason: 'failed' });
}

// ---------------------------------------------------------------- where the phone is

/**
 * Watches the phone's position for routines that start on arriving at or leaving a place: fn({ lat, lon, acc })
 * or null to stop. The WebView asks the person for the location permission the first time. Works while the app runs.
 */
let geoWatch = null;
export function watchPosition(fn, onError) {
  const geo = globalThis.navigator?.geolocation;
  if (geoWatch !== null && geo) { geo.clearWatch(geoWatch); geoWatch = null; }
  if (!fn || !geo) return false;
  geoWatch = geo.watchPosition((p) => fn({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }), (e) => onError?.(e), { enableHighAccuracy: false, maximumAge: 120000, timeout: 60000 });
  return true;
}

/** The network the phone is on: { online, wifi } (the WebView Network Information API; wifi null when unknown). */
export function network() {
  const c = globalThis.navigator?.connection;
  const online = globalThis.navigator?.onLine !== false;
  const type = c?.type;
  return { online, wifi: typeof type === 'string' && type !== 'unknown' ? type === 'wifi' || type === 'ethernet' : null };
}

/** Calls fn() when the network changes; returns the stop function. */
export function onNetwork(fn) {
  const c = globalThis.navigator?.connection;
  const h = () => fn(network());
  c?.addEventListener?.('change', h);
  globalThis.addEventListener?.('online', h);
  globalThis.addEventListener?.('offline', h);
  return () => { c?.removeEventListener?.('change', h); globalThis.removeEventListener?.('online', h); globalThis.removeEventListener?.('offline', h); };
}
