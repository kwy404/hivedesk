// PC time machine: opt in, on this computer only. While it is on, a screenshot is taken every so often (one
// minute by default), the text on it is read (src/wow/osinfo.js OCR, or the vision model), and both are kept
// encrypted (src/wow/vault.js) under <home>/wow/tm. The person can search anything that was on the screen and go
// back to that moment. Never on by default; the yes is asked first. A screenshot is not taken while it is paused,
// while an excluded app or a private browsing window is in front, or when the screen did not change. Old moments
// go after the days chosen and when the space limit is reached; one press deletes everything (and the key).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WowError, str, words } from './common.js';
import { seal, open, loadKey, dropKey } from './vault.js';
import { activeWindow, ocrPng, systemOcr, PRIVATE_TITLES } from './osinfo.js';

export const DEFAULTS = Object.freeze({ enabled: false, intervalSec: 60, retentionDays: 7, maxMB: 2000, excludeApps: [], excludePrivate: true, visionOcr: true });
const SHOT_ID = /^tm_[a-z0-9]{6,40}$/;

/** Search: every word of the question must be in the moment's text (accents and case ignored), newest first. */
export function search(entries, q, limit = 50) {
  const want = words(q);
  if (!want.length) return [];
  const hits = [];
  for (let i = entries.length - 1; i >= 0 && hits.length < limit; i--) {
    const e = entries[i];
    const have = new Set(words(`${e.text} ${e.title} ${e.app}`));
    if (want.every((w) => have.has(w) || [...have].some((h) => h.startsWith(w)))) hits.push(e);
  }
  return hits;
}

/** A short piece of the text around the first word searched. */
export function snippet(text, q, size = 160) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const fold = t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const w = words(q)[0];
  const at = w ? fold.indexOf(w) : -1;
  if (at < 0) return t.slice(0, size);
  const a = Math.max(0, at - size / 2);
  return `${a > 0 ? '...' : ''}${t.slice(a, a + size)}${a + size < t.length ? '...' : ''}`;
}

/** Whether the window in front is left out: an app in the list, or a private browsing window. */
export function excluded(win, settings) {
  const app = String(win.app || '').toLowerCase();
  const title = String(win.title || '');
  if (settings.excludePrivate && PRIVATE_TITLES.test(title)) return 'private';
  for (const x of settings.excludeApps || []) {
    const n = String(x || '').trim().toLowerCase();
    if (n && (app === n || app.includes(n) || title.toLowerCase().includes(n))) return 'app';
  }
  return null;
}

/**
 * @param {{ home: string, capture?: (o: object) => Promise<{ png: Buffer, width: number, height: number }>, window?: () => Promise<{ app: string, title: string }>,
 *   ocr?: (png: Buffer) => Promise<string>, ocrKind?: () => string|null, vision?: object|null, live?: Function, now?: () => number,
 *   keyOptions?: object, setTimer?: Function, clearTimer?: Function }} o
 */
export function createTimeMachine(o) {
  const dir = path.join(o.home, 'wow', 'tm');
  const shots = path.join(dir, 'shots');
  const now = o.now || Date.now;
  const live = o.live || (() => {});
  const settingsFile = path.join(dir, 'settings.json');
  let settings = { ...DEFAULTS };
  try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) }; } catch { /* first time */ }
  let key = null;
  let where = null;
  let entries = null; // decrypted index in memory while on
  let timer = null;
  let pausedUntil = 0;
  let last = { hash: '', skipped: null, at: 0, error: null };
  let busy = false;
  const ocrQueue = [];
  let ocrRunning = false;
  const capture = o.capture || (async (opts) => (await import('../control/screen.js')).captureScreen(opts));
  const winInfo = o.window || (() => activeWindow());
  const ocrKind = o.ocrKind || (() => systemOcr());

  const saveSettings = () => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(settings)); };
  const indexFile = path.join(dir, 'index.enc');
  async function unlock() {
    if (key) return;
    const k = await loadKey({ dir, ...(o.keyOptions || {}) });
    key = k.key;
    where = k.where;
    try { entries = JSON.parse(open(key, fs.readFileSync(indexFile)).toString('utf8')); } catch (err) {
      if (fs.existsSync(indexFile) && err.code !== 'ENOENT') throw new WowError('damaged', 'the time machine index could not be opened with this computer\'s key');
      entries = [];
    }
  }
  const saveIndex = () => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${indexFile}.tmp`, seal(key, Buffer.from(JSON.stringify(entries)))); fs.renameSync(`${indexFile}.tmp`, indexFile); };
  const shotFile = (id) => path.join(shots, `${id}.enc`);
  const usedBytes = () => entries.reduce((n, e) => n + (e.bytes || 0), 0);

  function prune() {
    const min = now() - settings.retentionDays * 86400000;
    const max = settings.maxMB * 1024 * 1024;
    let changed = false;
    while (entries.length && (entries[0].t < min || usedBytes() > max)) {
      const e = entries.shift();
      fs.rmSync(shotFile(e.id), { force: true });
      changed = true;
    }
    if (changed) saveIndex();
  }

  async function readText(png) {
    const kind = ocrKind();
    if (kind) return { text: await (o.ocr || ((p) => ocrPng(p)))(png), by: kind };
    if (settings.visionOcr && o.vision?.status?.().ready) {
      const r = await o.vision.ask({ images: [`data:image/png;base64,${png.toString('base64')}`], prompt: 'Write all the text you can read in this screenshot, line by line, as it is. Only the text.', maxTokens: 700, temperature: 0 });
      return { text: str(r?.text, 20000).trim(), by: 'vision' };
    }
    return { text: '', by: null };
  }

  async function pumpOcr() {
    if (ocrRunning) return;
    ocrRunning = true;
    try {
      while (ocrQueue.length) {
        const { id, png } = ocrQueue.shift();
        const e = entries?.find((x) => x.id === id);
        if (!e) continue;
        try { const r = await readText(png); e.text = r.text; e.ocr = r.by; } catch (err) { e.ocr = 'failed'; e.ocrError = str(err.message, 200); }
        saveIndex();
        live('wow.tm.indexed', { id, chars: e.text.length, by: e.ocr });
      }
    } finally { ocrRunning = false; }
  }

  /** Keeps one picture: encrypted to disk, in the index, its text read in the background. */
  async function keep(png, meta) {
    await unlock();
    const id = `tm_${now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
    const box = seal(key, png);
    fs.mkdirSync(shots, { recursive: true });
    fs.writeFileSync(shotFile(id), box);
    const e = { id, t: now(), app: str(meta.app, 120), title: str(meta.title, 300), w: meta.width || 0, h: meta.height || 0, bytes: box.length, text: '', ocr: 'pending', source: meta.source || 'screen' };
    entries.push(e);
    saveIndex();
    ocrQueue.push({ id, png });
    const pumped = pumpOcr();
    prune();
    live('wow.tm.shot', { id, t: e.t, app: e.app });
    return { entry: e, indexed: pumped };
  }

  async function tick(force = false) {
    if (busy) return { skipped: 'busy' };
    if (!settings.enabled) return { skipped: 'off' };
    if (!force && pausedUntil > now()) return { skipped: 'paused' };
    busy = true;
    try {
      const win = await winInfo().catch(() => ({ app: '', title: '' }));
      const why = excluded(win, settings);
      if (why) { last = { ...last, skipped: why, at: now() }; live('wow.tm.state', state()); return { skipped: why }; }
      const shot = await capture({ maxWidth: 1600 });
      const png = Buffer.isBuffer(shot.png) ? shot.png : Buffer.from(shot.png);
      const hash = crypto.createHash('sha256').update(png).digest('hex');
      if (!force && hash === last.hash) { last = { ...last, skipped: 'same', at: now() }; return { skipped: 'same' }; }
      const r = await keep(png, { ...win, width: shot.width, height: shot.height });
      last = { hash, skipped: null, at: now(), error: null };
      return { id: r.entry.id, indexed: r.indexed };
    } catch (err) {
      last = { ...last, error: { code: err.code || 'failed', message: str(err.message, 300) }, at: now() };
      live('wow.tm.state', state());
      throw err;
    } finally { busy = false; }
  }

  const schedule = () => {
    (o.clearTimer || clearInterval)(timer);
    timer = settings.enabled ? (o.setTimer || setInterval)(() => { tick().catch(() => {}); }, Math.max(10, settings.intervalSec) * 1000) : null;
    timer?.unref?.();
  };

  function state() {
    return {
      enabled: settings.enabled, recording: settings.enabled && pausedUntil <= now(), pausedUntil: pausedUntil > now() ? pausedUntil : 0,
      settings: { ...settings }, key: where, ocr: ocrKind() || (o.vision?.status?.().ready && settings.visionOcr ? 'vision' : null),
      moments: entries ? entries.length : null, bytes: entries ? usedBytes() : null, first: entries?.[0]?.t || null, lastShot: entries?.[entries.length - 1]?.t || null,
      last: { skipped: last.skipped, at: last.at, error: last.error }, pending: ocrQueue.length
    };
  }

  if (settings.enabled) unlock().then(schedule, (err) => { last.error = { code: err.code || 'no_key', message: str(err.message, 300) }; });

  return {
    state,
    async status() { if (settings.enabled) await unlock().catch(() => {}); return state(); },
    /** Turns it on (needs yes: true) with the settings given. */
    async enable(d = {}) {
      if (d.yes !== true) throw new WowError('bad_request', 'the time machine needs the yes of the person at this computer');
      await unlock();
      settings = { ...settings, ...clean(d.settings || {}), enabled: true };
      saveSettings();
      pausedUntil = 0;
      schedule();
      live('wow.tm.state', state());
      return state();
    },
    disable() { settings = { ...settings, enabled: false }; saveSettings(); schedule(); live('wow.tm.state', state()); return state(); },
    configure(d = {}) { settings = { ...settings, ...clean(d) }; saveSettings(); schedule(); if (entries) prune(); live('wow.tm.state', state()); return state(); },
    pause(minutes = 30) { pausedUntil = now() + Math.max(1, Math.min(24 * 60, Number(minutes) || 30)) * 60000; live('wow.tm.state', state()); return state(); },
    resume() { pausedUntil = 0; live('wow.tm.state', state()); return state(); },
    /** A screenshot now (the button, and the smoke test). */
    snap: () => tick(true),
    /** A still picture through the same path (a picture the person adds, or a test without a screen). */
    async ingest({ png, app = '', title = '' }) {
      if (!settings.enabled) throw new WowError('conflict', 'turn the time machine on first');
      const buf = Buffer.isBuffer(png) ? png : Buffer.from(String(png || '').replace(/^data:image\/png;base64,/, ''), 'base64');
      if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new WowError('bad_request', 'send a PNG');
      const r = await keep(buf, { app, title, source: 'picture' });
      return { id: r.entry.id, indexed: r.indexed };
    },
    async search({ q, limit = 50 }) {
      await unlock();
      return { hits: search(entries, str(q, 200), Math.min(200, Number(limit) || 50)).map((e) => ({ id: e.id, t: e.t, app: e.app, title: e.title, snippet: snippet(e.text, q), ocr: e.ocr })) };
    },
    async timeline({ from = 0, to = Infinity, limit = 300 } = {}) {
      await unlock();
      const list = entries.filter((e) => e.t >= from && e.t <= to);
      const step = Math.max(1, Math.ceil(list.length / limit));
      return { moments: list.filter((_, i) => i % step === 0).map((e) => ({ id: e.id, t: e.t, app: e.app, title: e.title, ocr: e.ocr })), total: list.length };
    },
    async moment(id) {
      await unlock();
      const i = entries.findIndex((e) => e.id === id);
      if (i < 0) throw new WowError('not_found', 'no such moment');
      const e = entries[i];
      return { moment: { id: e.id, t: e.t, app: e.app, title: e.title, w: e.w, h: e.h, text: e.text, ocr: e.ocr }, prev: entries[i - 1]?.id || null, next: entries[i + 1]?.id || null };
    },
    /** The PNG of a moment (decrypted in memory for the window that shows it). */
    async picture(id) {
      if (!SHOT_ID.test(String(id || ''))) throw new WowError('not_found', 'no such moment');
      await unlock();
      try { return open(key, fs.readFileSync(shotFile(id))); } catch { throw new WowError('not_found', 'no such moment'); }
    },
    async remove({ id, from, to }) {
      await unlock();
      const gone = entries.filter((e) => (id ? e.id === id : e.t >= Number(from || 0) && e.t <= Number(to || Infinity)));
      for (const e of gone) fs.rmSync(shotFile(e.id), { force: true });
      entries = entries.filter((e) => !gone.includes(e));
      saveIndex();
      return { removed: gone.length };
    },
    /** One click: every picture, the index, the settings and the key. */
    async eraseAll() {
      (o.clearTimer || clearInterval)(timer);
      timer = null;
      const n = entries ? entries.length : 0;
      ocrQueue.length = 0;
      fs.rmSync(shots, { recursive: true, force: true });
      fs.rmSync(indexFile, { force: true });
      await dropKey({ dir, ...(o.keyOptions || {}) });
      key = null; where = null; entries = null;
      settings = { ...DEFAULTS };
      saveSettings();
      live('wow.tm.state', state());
      return { removed: n };
    },
    idle: () => new Promise((r) => { const w = () => (ocrRunning || ocrQueue.length ? setTimeout(w, 20) : r()); w(); }),
    close() { (o.clearTimer || clearInterval)(timer); timer = null; }
  };
}

function clean(d) {
  const out = {};
  const num = (v, a, b) => (Number.isFinite(Number(v)) ? Math.max(a, Math.min(b, Math.round(Number(v)))) : undefined);
  if (d.intervalSec !== undefined) out.intervalSec = num(d.intervalSec, 10, 3600);
  if (d.retentionDays !== undefined) out.retentionDays = num(d.retentionDays, 1, 365);
  if (d.maxMB !== undefined) out.maxMB = num(d.maxMB, 50, 100000);
  if (Array.isArray(d.excludeApps)) out.excludeApps = d.excludeApps.map((x) => str(x, 80).trim()).filter(Boolean).slice(0, 50);
  if (typeof d.excludePrivate === 'boolean') out.excludePrivate = d.excludePrivate;
  if (typeof d.visionOcr === 'boolean') out.visionOcr = d.visionOcr;
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}
