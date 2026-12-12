// Full airplane mode. A setting that keeps HiveDesk itself off the internet (every connection the engine tries to
// a host that is not this computer is refused and counted), and a self-check that proves the core features work
// with the network blocked that way: chat with the local model, the local voice (speech out and back in), a
// picture, the offline Wikipedia packs and the files the chat makes. Each check does the real thing and says
// ok, missing (with what to download) or failed (with the reason). "Prepare for airplane mode" downloads what is
// missing with the app's own downloaders, after one yes.
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { str } from './common.js';
import { readWav } from './audio.js';

const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|::1|0\.0\.0\.0|::ffff:127\.\d+\.\d+\.\d+|\[::1\])$/i;

/** host of the many argument shapes of net.connect, http.request and fetch. */
export function hostOf(args) {
  const a = args[0];
  if (a == null) return null;
  if (typeof a === 'string') {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(a)) { try { return new URL(a).hostname.replace(/^\[|\]$/g, ''); } catch { return a; } }
    if (/^\d+$/.test(a)) return typeof args[1] === 'string' ? args[1] : 'localhost';
    return a.includes('/') || a.includes('\\') ? null : a; // a unix socket or pipe path is local
  }
  if (typeof a === 'number') return typeof args[1] === 'string' ? args[1] : 'localhost';
  if (a instanceof URL) return a.hostname.replace(/^\[|\]$/g, '');
  if (typeof a === 'object') {
    if (a.path && !a.host && !a.hostname && !a.port) return null;
    if (typeof a.url === 'string') return hostOf([a.url]);
    return String(a.hostname || a.host || 'localhost').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  }
  return null;
}

export const isLocal = (host) => host == null || LOCAL.test(String(host));

/**
 * Refuses connections to other computers while on. One guard for the whole process.
 * @returns {{ on(): void, off(): void, active(): boolean, blocked(): Array<{ host: string, via: string, at: number }>, reset(): void }}
 */
export function createNetGuard() {
  const saved = [];
  let attempts = [];
  let active = false;
  const refuse = (host, via) => {
    attempts.push({ host: String(host), via, at: Date.now() });
    if (attempts.length > 200) attempts = attempts.slice(-200);
    return Object.assign(new Error(`airplane mode: HiveDesk is not going online (${host})`), { code: 'EAIRPLANE' });
  };
  const wrap = (obj, name, via, async = false) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    saved.push([obj, name, orig]);
    obj[name] = function guarded(...args) {
      const host = hostOf(args);
      if (!isLocal(host)) {
        const err = refuse(host, via);
        if (async) return Promise.reject(err);
        throw err;
      }
      return orig.apply(this, args);
    };
  };
  const wrapLookup = (obj, name, promise) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    saved.push([obj, name, orig]);
    obj[name] = function guarded(host, ...rest) {
      if (!isLocal(host)) {
        const err = refuse(host, 'dns');
        if (promise) return Promise.reject(err);
        const cb = rest.find((x) => typeof x === 'function');
        if (cb) { process.nextTick(() => cb(err)); return undefined; }
        throw err;
      }
      return orig.call(this, host, ...rest);
    };
  };
  return {
    on() {
      if (active) return;
      active = true;
      wrap(net, 'connect', 'net'); wrap(net, 'createConnection', 'net'); wrap(tls, 'connect', 'tls');
      wrap(http, 'request', 'http'); wrap(http, 'get', 'http'); wrap(https, 'request', 'https'); wrap(https, 'get', 'https');
      if (typeof globalThis.fetch === 'function') wrap(globalThis, 'fetch', 'fetch', true);
      wrapLookup(dns, 'lookup', false); wrapLookup(dns.promises, 'lookup', true);
    },
    off() {
      while (saved.length) { const [obj, name, orig] = saved.pop(); obj[name] = orig; }
      active = false;
    },
    active: () => active,
    blocked: () => attempts.slice(),
    reset() { attempts = []; }
  };
}

const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error(`${what} took longer than ${Math.round(ms / 1000)} s`), { code: 'timeout' })), ms).unref?.())]);

/**
 * The checks. Each returns { id, state: 'ok'|'missing'|'failed', ms, detail?, missing? }.
 * @param {{ run: (type: string, data?: object) => Promise<any>, ask: Function|null, hasModel: () => boolean, voice: any, bus?: any,
 *   lang?: string, timeouts?: object }} o
 */
export function createChecks(o) {
  const lang = o.lang || 'en';
  const T = { chat: 300000, voice: 240000, image: 1200000, wiki: 60000, files: 60000, ...(o.timeouts || {}) };
  return {
    async chat() {
      if (!o.ask || !o.hasModel()) return { state: 'missing', missing: { what: 'model' } };
      const r = await withTimeout(o.ask({ messages: [{ role: 'user', content: 'Reply with one short friendly sentence that says you work offline.' }], maxTokens: 60, temperature: 0 }), T.chat, 'the chat answer');
      const text = str(r?.text, 400).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (!text) return { state: 'failed', detail: 'the local model gave an empty answer' };
      return { state: 'ok', detail: text.slice(0, 160) };
    },
    async voice() {
      if (!o.voice) return { state: 'missing', missing: { what: 'voice' } };
      const st = await o.voice.status();
      const ttsLang = (st.tts?.ready || []).includes(lang) ? lang : (st.tts?.ready || [])[0];
      if (!ttsLang || !st.stt?.ready) return { state: 'missing', missing: { what: 'voice', stt: !st.stt?.ready, tts: !ttsLang } };
      const wav = await withTimeout(o.voice.speak({ text: lang === 'pt-BR' ? 'Bom dia, isto funciona sem internet.' : 'Good morning, this works without the internet.', lang: ttsLang }), T.voice, 'the local voice');
      const w = readWav(wav);
      if (w.seconds < 0.5) return { state: 'failed', detail: 'the local voice made no sound' };
      const heard = await withTimeout(o.voice.transcribe(Buffer.from(wav), ttsLang), T.voice, 'the speech to text');
      const text = str(heard?.text, 300).trim();
      if (!text) return { state: 'failed', detail: 'the speech to text heard nothing' };
      return { state: 'ok', detail: `${Math.round(w.seconds * 10) / 10} s spoken, heard: ${text.slice(0, 120)}` };
    },
    async image() {
      const st = await o.run('image.status', {}).catch(() => null);
      if (!st) return { state: 'missing', missing: { what: 'image' } };
      const model = (st.models || []).find((m) => m.selected) || (st.models || []).find((m) => m.installed);
      if (!st.runtime?.installed || !model?.installed) return { state: 'missing', missing: { what: 'image', bytes: (st.runtime?.installed ? 0 : st.runtime?.bytes || 0) + (model?.installed ? 0 : model?.bytes || 0) } };
      if (!o.bus) return { state: 'ok', detail: 'installed' };
      const done = new Promise((resolve, reject) => {
        let jobId = null;
        const off = o.bus.onLive((type, d) => {
          if (!jobId || d?.jobId !== jobId) return;
          if (type === 'image.done') { off(); resolve(d.images || []); }
          if (type === 'image.error') { off(); reject(Object.assign(new Error(d.message || 'the picture failed'), { code: d.code })); }
        });
        o.run('image.generate', { prompt: 'a red apple on a table, simple', width: 256, height: 256, steps: model.defaults?.steps || 4, seed: 7 })
          .then((g) => { if (!g?.jobId) { off(); reject(Object.assign(new Error(g?.message || 'the picture did not start'), { code: g?.needsInstall ? 'missing' : 'failed' })); } else jobId = g.jobId; }, (err) => { off(); reject(err); });
      });
      const images = await withTimeout(done, T.image, 'the picture');
      return images.length ? { state: 'ok', detail: `picture ${images[0].id || ''} made` } : { state: 'failed', detail: 'no picture came' };
    },
    async wiki() {
      const st = await o.run('knowledge.state', {}).catch(() => null);
      const packs = st?.packs || [];
      if (!packs.length) return { state: 'missing', missing: { what: 'wiki' } };
      for (const q of ['a', 'e', 'the', 'de']) {
        const r = await withTimeout(o.run('knowledge.search', { query: q, limit: 3 }), T.wiki, 'the offline search');
        const hit = r?.hits?.[0];
        if (!hit) continue;
        const page = await withTimeout(o.run('knowledge.read', { pack: hit.pack, url: hit.url, max: 600 }), T.wiki, 'the offline article');
        if (str(page?.text).trim().length > 20) return { state: 'ok', detail: `${hit.packTitle || hit.pack}: ${page.title || hit.title}` };
      }
      return { state: 'failed', detail: 'no article could be read from the packs' };
    },
    async files() {
      const content = '# Offline\n\nThis file was made with the network off.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
      const pdf = await withTimeout(o.run('files.make', { format: 'pdf', name: 'offline-check', content }), T.files, 'the PDF');
      const docx = await withTimeout(o.run('files.make', { format: 'docx', name: 'offline-check', content }), T.files, 'the Word file');
      if (!(pdf?.bytes > 200) || !(docx?.bytes > 200)) return { state: 'failed', detail: 'a file came out empty' };
      return { state: 'ok', detail: `PDF ${pdf.bytes} bytes, DOCX ${docx.bytes} bytes` };
    }
  };
}

export const CHECKS = ['chat', 'voice', 'image', 'wiki', 'files'];

/**
 * The airplane mode setting and the self-check.
 * @param {{ home: string, guard: ReturnType<typeof createNetGuard>, checks: ReturnType<typeof createChecks>, live?: Function }} o
 */
export function createAirplane(o) {
  const file = path.join(o.home, 'wow', 'airplane.json');
  let saved = { on: false, last: null };
  try { saved = { ...saved, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* first time */ }
  const live = o.live || (() => {});
  const write = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(saved)); };
  if (saved.on) o.guard.on();
  let running = null;

  return {
    status: () => ({ on: saved.on, guard: o.guard.active(), blocked: o.guard.blocked().length, recent: o.guard.blocked().slice(-5), last: saved.last, running: !!running }),
    set(on) {
      saved.on = !!on;
      if (saved.on) o.guard.on(); else o.guard.off();
      write();
      live('wow.airplane.state', { on: saved.on });
      return { on: saved.on };
    },
    /** Runs every check with the network blocked (the guard stays on after when the setting is on). */
    async check({ only, checks } = {}) {
      if (running) return running;
      const list = CHECKS.filter((c) => !only || only.includes(c));
      running = (async () => {
        const wasOn = o.guard.active();
        o.guard.reset();
        o.guard.on();
        const results = [];
        const t0 = Date.now();
        try {
          for (const id of list) {
            live('wow.airplane.progress', { id, phase: 'running' });
            const t = Date.now();
            let r;
            try { r = await (checks || o.checks)[id](); } catch (err) { r = { state: 'failed', detail: str(err.message, 300), code: err.code || null }; }
            const res = { id, ...r, ms: Date.now() - t };
            results.push(res);
            live('wow.airplane.progress', { id, phase: 'done', state: res.state });
          }
        } finally {
          if (!wasOn && !saved.on) o.guard.off();
        }
        const blocked = o.guard.blocked();
        const report = { at: Date.now(), ms: Date.now() - t0, results, blocked: blocked.length, hosts: [...new Set(blocked.map((b) => b.host))].slice(0, 20), ok: results.every((r) => r.state === 'ok') };
        saved.last = report;
        write();
        return report;
      })();
      try { return await running; } finally { running = null; }
    }
  };
}
