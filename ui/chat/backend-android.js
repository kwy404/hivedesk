// The chat backend of the Android app (contracts: "Chat UI backend"). Same shape as the engine backend
// (ui/chat/backend.js), so the chat UI does not care where the answer comes from:
//   mode 'local'     the small model on the phone (llama.cpp through the HiveNative plugin)
//   mode 'computer'  the person's own HiveDesk on their PC, paired over the phone protocol (bigger
//                    models, pictures, image generation), through a link from android/web/remote.js
// Everything it needs is passed in, so it runs in tests with fakes:
//   hive     the HiveNative plugin: info, models, download, cancelDownload, load, complete, stop, addListener
//   remote   { status(), chat({ messages, signal, onToken, options }), image?({ prompt, signal }) } or null
//   models   { MODELS, pickModel, modelUrl, fitMessages, byId } (android/web/models.js)
//   check    checkContent(text, { kind }) from src/policy/content.js (optional)
//   makeFile makeFile({ format, name, content }) from src/files (optional)

/** @typedef {{ role: 'system'|'user'|'assistant', content: string, images?: string[] }} ChatMessage */

const err = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

let seq = 0;

/**
 * @param {{ hive: any, remote?: any, models: any, check?: Function, makeFile?: Function,
 *   mode?: 'local'|'computer', modelId?: string, info?: () => Promise<any> }} o
 */
export function createAndroidBackend(o) {
  const { hive, models } = o;
  let mode = o.mode === 'computer' ? 'computer' : 'local';
  let remote = o.remote || null;
  let modelId = o.modelId || null;
  let loaded = null;
  let loading = null;
  let busy = null; // { id, stop() }
  const listeners = new Set();
  const changed = () => { for (const fn of listeners) { try { fn(); } catch { /* listener */ } } };

  async function info() {
    if (o.info) return o.info();
    return hive.info();
  }

  async function currentModel() {
    if (modelId && models.byId(modelId)) return models.byId(modelId);
    const m = models.pickModel(await info());
    modelId = m.id;
    return m;
  }

  async function downloaded(m) {
    const r = await hive.models();
    return (r?.models || []).some((x) => x.file === m.file && x.size === m.size);
  }

  /** Downloads (when needed, SHA-256 checked by the plugin) and loads the chosen model. */
  async function ensureModel({ onProgress } = {}) {
    const m = await currentModel();
    if (loaded === m.file) return m;
    if (loading) return loading;
    loading = (async () => {
      if (!(await downloaded(m))) {
        const sub = await hive.addListener('download', (p) => { if (p?.file === m.file) onProgress?.({ phase: 'download', received: p.received, total: p.total }); });
        try {
          await hive.download({ url: models.modelUrl(m), file: m.file, size: m.size, sha256: m.sha256 });
        } finally {
          await sub?.remove?.();
        }
      }
      onProgress?.({ phase: 'load' });
      await hive.load({ file: m.file, nCtx: m.nCtx });
      loaded = m.file;
      changed();
      return m;
    })();
    try {
      return await loading;
    } finally {
      loading = null;
    }
  }

  function policy(messages, kind = 'text') {
    if (!o.check) return;
    const last = [...messages].reverse().find((m) => m.role === 'user');
    const r = last ? o.check(last.content, { kind, withPhoto: !!last.images?.length }) : { blocked: false };
    if (r?.blocked) throw err('policy', r.message, { rule: r.rule });
  }

  async function chatLocal({ messages, signal, onToken, options = {} }) {
    if (messages.some((m) => m.images?.length)) throw err('no_vision', 'the model on the phone cannot see pictures; connect your computer for that');
    const m = await ensureModel({ onProgress: options.onProgress });
    const id = `c${Date.now().toString(36)}${(seq++).toString(36)}`;
    let text = '';
    const sub = await hive.addListener('token', (ev) => {
      if (ev?.id !== id || !ev.text) return;
      text += ev.text;
      onToken?.(ev.text, text);
    });
    const stop = () => hive.stop().catch(() => {});
    busy = { id, stop };
    signal?.addEventListener('abort', stop, { once: true });
    const plain = messages.map((x) => ({ role: x.role, content: String(x.content || '') }));
    const run = (budget) => hive.complete({
      id, messages: models.fitMessages(plain, budget),
      maxTokens: options.maxTokens || 1024, temperature: options.temperature ?? 0.7, topP: options.topP ?? 0.95
    });
    try {
      const budget = Math.max(512, (m.nCtx || 4096) - (options.maxTokens || 1024) - 128);
      let r;
      try {
        r = await run(budget);
      } catch (e) {
        if (e?.code !== 'context_full' && !/context_full/.test(String(e?.message))) throw e;
        r = await run(Math.floor(budget / 2));
      }
      return { text: r?.text ?? text, finish: r?.finish || 'ok', model: m.name };
    } finally {
      busy = null;
      signal?.removeEventListener?.('abort', stop);
      await sub?.remove?.();
    }
  }

  return {
    kind: 'android-local',
    get mode() { return mode; },
    /** 'local' or 'computer'. */
    setMode(m) { mode = m === 'computer' ? 'computer' : 'local'; changed(); },
    setRemote(r) { remote = r || null; changed(); },
    setModel(id) { if (models.byId(id) && id !== modelId) { modelId = id; changed(); } },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    ensureModel,

    /** { ready, model, detail, mode, canImage, canSee, needsDownload?, size? } */
    async status() {
      if (mode === 'computer') {
        if (!remote) return { ready: false, model: null, detail: 'not_paired', mode, canImage: false, canSee: false };
        try {
          return { mode, ...(await remote.status()) };
        } catch (e) {
          return { ready: false, model: null, detail: e?.code || 'offline', mode, canImage: false, canSee: false };
        }
      }
      const m = await currentModel();
      const have = await downloaded(m).catch(() => false);
      return {
        ready: loaded === m.file, model: m.name, modelId: m.id, mode, canImage: false, canSee: false,
        detail: loaded === m.file ? 'ready' : have ? 'not_loaded' : 'download', needsDownload: !have, size: m.size
      };
    },

    /**
     * @param {{ messages: ChatMessage[], signal?: AbortSignal, onToken?: (piece: string, all: string) => void,
     *   options?: { maxTokens?: number, temperature?: number, onProgress?: Function } }} req
     * @returns {Promise<{ text: string }>}
     */
    async chat(req) {
      policy(req.messages);
      if (mode === 'computer') {
        if (!remote) throw err('not_paired', 'pair this phone with your computer first');
        return remote.chat(req);
      }
      return chatLocal(req);
    },

    /** Image generation runs on the computer only. */
    async image({ prompt, signal, withPhoto } = {}) {
      if (o.check) {
        const r = o.check(prompt, { kind: 'image', withPhoto: !!withPhoto });
        if (r?.blocked) throw err('policy', r.message, { rule: r.rule });
      }
      if (mode !== 'computer' || !remote?.image) throw err('no_image', 'pictures are made by your computer; connect it first');
      return remote.image({ prompt, signal });
    },

    async makeFile(spec) {
      if (!o.makeFile) throw err('no_files', 'file creation is not available in this build');
      return o.makeFile(spec);
    },

    stop() {
      busy?.stop();
      if (mode === 'computer') remote?.stop?.();
    },

    /** Removes the downloaded model files (settings, "free space"). */
    async deleteModel(id) {
      const m = models.byId(id);
      if (!m) return;
      if (loaded === m.file) loaded = null;
      await hive.deleteModel({ file: m.file });
      changed();
    }
  };
}
