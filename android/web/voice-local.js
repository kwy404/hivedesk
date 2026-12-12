// The phone's own offline voice for the chat: HiveNative's voice engine (Whisper, Silero, Piper through
// sherpa-onnx) behind the same shapes as the system voice in native.js, so voice.js's conversation loop
// and hold to talk work with either. Also the downloads of the voice pack (with consent, SHA-256 checked)
// and the things only the offline engine has: barge-in by talking, the headset route and button, and the
// lock screen conversation. The plugin is passed in, so tests run this with a fake.

import { voicePack, voiceFiles } from './ondevice.js';

/**
 * @param {{ hive: any, info: () => Promise<any>, locale: () => string }} o
 */
export function createLocalVoice(o) {
  const hive = o.hive;
  const handlers = { barge: new Set(), button: new Set(), end: new Set(), level: new Set(), route: new Set(), speech: new Set() };
  const heardQueue = [];
  let waiter = null; // { resolve, onPartial }
  let sub = null;
  let loadedKey = '';
  let paths = null;

  async function listen() {
    if (sub) return;
    sub = await hive.addListener('voice', (ev) => {
      const type = ev?.type;
      if (type === 'heard') {
        const text = String(ev.text || '').trim();
        if (!text) return;
        if (waiter) { const w = waiter; waiter = null; w.resolve(text); } else heardQueue.push(text);
      } else if (type === 'speech' && ev.on && waiter) {
        waiter.onPartial?.('');
      } else if (handlers[type]) {
        for (const fn of handlers[type]) { try { fn(ev); } catch { /* a listener never breaks the voice */ } }
      }
      if (type === 'speech') for (const fn of handlers.speech) { try { fn(ev); } catch { /* idem */ } }
    });
  }

  async function have() {
    const r = await hive.assets().catch(() => null);
    return new Set((r?.voice || []).filter((x) => x.ok !== false).map((x) => x.name));
  }

  const api = {
    /** { runtime, pack, ready } for this phone and language: whether the engine is in the APK and the files are here. */
    async status() {
      const st = await hive.voiceStatus().catch(() => ({ runtime: false }));
      const pack = voicePack({ info: await o.info(), locale: o.locale(), have: await have() });
      return { runtime: !!st.runtime, pack, ready: !!st.runtime && pack.ready, loaded: !!(st.asr && st.vad) };
    },

    /** Downloads what is missing (the caller asked the person first). onProgress({ received, total, item }). */
    async download({ onProgress, signal } = {}) {
      const pack = voicePack({ info: await o.info(), locale: o.locale(), have: await have() });
      const total = pack.bytes;
      let before = 0;
      for (const it of pack.missing) {
        if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
        const s = await hive.addListener('download', (p) => {
          if (p?.file === it.file) onProgress?.({ received: before + (p.received || 0), total, item: it.id });
        });
        const stop = () => hive.cancelDownload().catch(() => {});
        signal?.addEventListener('abort', stop, { once: true });
        try {
          await hive.fetchAsset({ url: it.url, dir: it.dir, file: it.file, size: it.size, sha256: it.sha256, ...(it.extract ? { extract: it.extract } : {}), ...(it.skip ? { skip: it.skip } : {}) });
        } finally {
          await s?.remove?.();
          signal?.removeEventListener?.('abort', stop);
        }
        before += it.size;
        onProgress?.({ received: before, total, item: it.id });
      }
      return api.status();
    },

    /** Loads the engines for the current language (fast when they are already loaded). */
    async load() {
      await listen();
      paths = paths || await hive.paths();
      const pack = voicePack({ info: await o.info(), locale: o.locale(), have: await have() });
      if (!pack.ready) throw Object.assign(new Error('the voice pack is not downloaded'), { code: 'voice_missing' });
      const files = voiceFiles(pack, paths.voice, o.locale());
      const key = JSON.stringify(files);
      if (key === loadedKey) return files;
      await hive.voiceLoad({ ...files, threads: 2 });
      loadedKey = key;
      return files;
    },

    async remove() {
      const pack = voicePack({ info: await o.info(), locale: o.locale(), have: new Set() });
      for (const it of pack.items) await hive.deleteAsset({ dir: 'voice', name: pack.nameOf(it) }).catch(() => {});
      loadedKey = '';
    },

    on(type, fn) {
      handlers[type]?.add(fn);
      return () => handlers[type]?.delete(fn);
    },

    /** Same shape as native.js speech: hands-free turns come from the voice activity detection. */
    speech: {
      available: async () => (await api.status()).ready,
      permission: async () => true, // the caller asks for the microphone with the system plugin first
      async listen(opts = {}) {
        await api.load();
        if (heardQueue.length) return heardQueue.shift();
        await hive.listenStart({ hold: false, bargeIn: true });
        return new Promise((resolve) => { waiter = { resolve, onPartial: opts.onPartial }; });
      },
      async stop() {
        if (waiter) { const w = waiter; waiter = null; w.resolve(''); }
        heardQueue.length = 0;
        await hive.listenStop().catch(() => {});
      }
    },

    /** Press and hold: everything said until release, as one text. */
    hold: {
      async start() {
        await api.load();
        await hive.listenStart({ hold: true, bargeIn: false });
      },
      async stop() {
        const r = await hive.listenStop().catch(() => ({ text: '' }));
        return String(r?.text || '').trim();
      }
    },

    /** Same shape as native.js voice (speak resolves when the sentence ended), plus prepare for the next one. */
    tts: {
      async speak(text) {
        if (!text) return;
        await hive.speak({ text });
      },
      prepare(text) {
        if (text) hive.speakPrepare({ text }).catch(() => {});
      },
      async stop() {
        await hive.speakStop().catch(() => {});
      }
    },

    /** The conversation runs on: headset route, audio focus and the lock screen notification. */
    async start(texts) {
      await listen();
      await hive.conversationStart(texts).catch(() => {});
    },
    async end() {
      heardQueue.length = 0;
      await hive.listenStop().catch(() => {});
      await hive.speakStop().catch(() => {});
      await hive.conversationEnd().catch(() => {});
    }
  };
  return api;
}
