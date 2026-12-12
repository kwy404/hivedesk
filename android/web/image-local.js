// Pictures made on the phone: the desktop's command line builder (src/image/args.js) and progress reader
// (src/image/progress.js) around HiveNative.imageRun (stable-diffusion.cpp built for Android). Downloads
// of the picture model with consent, a progress fraction for the bar, cancel, and edits of a picture
// (img2img). The plugin and the two desktop modules are passed in, so tests run this with fakes.

import { IMAGE_MODELS, pickImageModel, imageSize, modelBytes } from './ondevice.js';

/**
 * @param {{ hive: any, info: () => Promise<any>, buildSdArgs: Function, createProgressParser: Function, threads?: () => number }} o
 */
export function createLocalImage(o) {
  const hive = o.hive;
  let paths = null;
  const dirs = async () => (paths = paths || await hive.paths());

  async function have() {
    const r = await hive.assets().catch(() => null);
    return new Set((r?.image || []).map((x) => x.name));
  }

  const api = {
    /** { runtime, model, ready, missingBytes }: whether this APK can make pictures and the model is here. */
    async status({ quality } = {}) {
      const st = await hive.imageStatus().catch(() => ({ available: false }));
      const h = await have();
      const model = pickImageModel(await o.info(), { have: h, quality });
      const missing = model ? model.files.filter((f) => !h.has(f.file)) : [];
      return { runtime: !!st.available, busy: !!st.busy, model, ready: !!st.available && !!model && !missing.length, missingBytes: missing.reduce((n, f) => n + f.size, 0) };
    },

    /** Downloads the files of a model that are missing (the caller asked first). */
    async download(model, { onProgress, signal } = {}) {
      const h = await have();
      const total = modelBytes(model);
      let before = model.files.filter((f) => h.has(f.file)).reduce((n, f) => n + f.size, 0);
      for (const f of model.files) {
        if (h.has(f.file)) continue;
        if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
        const sub = await hive.addListener('download', (p) => { if (p?.file === f.file) onProgress?.({ received: before + (p.received || 0), total }); });
        const stop = () => hive.cancelDownload().catch(() => {});
        signal?.addEventListener('abort', stop, { once: true });
        try {
          await hive.fetchAsset({ url: f.url, dir: f.dir, file: f.file, size: f.size, sha256: f.sha256 });
        } finally {
          await sub?.remove?.();
          signal?.removeEventListener?.('abort', stop);
        }
        before += f.size;
        onProgress?.({ received: before, total });
      }
    },

    /** Removes one model's files, or every picture file on the phone when no model is given. */
    async remove(model) {
      const names = model ? model.files.map((f) => f.file) : ((await hive.assets().catch(() => null))?.image || []).map((x) => x.name);
      for (const name of names) await hive.deleteAsset({ dir: 'image', name }).catch(() => {});
    },

    /**
     * Makes one picture. init: a data URL to edit (img2img) with strength. Resolves { url (PNG data URL), ms, model }.
     * onProgress({ phase, step, steps, fraction }).
     * @param {{ prompt: string, model?: any, init?: string, strength?: number, seed?: number, size?: number, onProgress?: Function, signal?: AbortSignal }} req
     */
    async generate(req) {
      const info = await o.info();
      const model = req.model || pickImageModel(info, { have: await have() });
      if (!model) throw Object.assign(new Error('this phone has too little memory for pictures'), { code: 'too_small' });
      const p = await dirs();
      const paths2 = {};
      for (const f of model.files) paths2[f.role] = `${p.image}/${f.file}`;
      if (model.defaults?.lora) paths2.loraDir = p.image;
      const out = `${p.cache}/pictures/hd-${Date.now()}.png`;
      let init;
      if (req.init) {
        const m = /^data:image\/(png|jpe?g);base64,(.+)$/.exec(String(req.init));
        if (!m) throw Object.assign(new Error('the picture to edit is not a PNG or JPEG'), { code: 'bad_request' });
        init = (await hive.writeTemp({ name: `edit-${Date.now()}.${m[1] === 'png' ? 'png' : 'jpg'}`, base64: m[2] })).path;
      }
      const size = req.size || imageSize(model, info);
      const args = o.buildSdArgs({
        mode: init ? 'img2img' : 'txt2img', model, paths: paths2, output: out, prompt: req.prompt,
        width: size, height: size, seed: req.seed ?? Math.floor(Math.random() * 2 ** 31), init, strength: req.strength,
        loraDir: paths2.loraDir, threads: o.threads?.() || undefined
      });
      const parser = o.createProgressParser({ onProgress: req.onProgress });
      const sub = await hive.addListener('image', (ev) => { if (ev?.line) parser.push(`${ev.line}\n`); });
      const cancel = () => hive.imageCancel().catch(() => {});
      req.signal?.addEventListener('abort', cancel, { once: true });
      try {
        const r = await hive.imageRun({ args, output: out });
        return { url: `data:image/png;base64,${r.base64}`, ms: r.ms, model: model.id, path: r.path };
      } catch (err) {
        if (req.signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
        throw Object.assign(new Error(parser.lastError || err?.message || 'the picture failed'), { code: err?.code || 'image_failed' });
      } finally {
        await sub?.remove?.();
        req.signal?.removeEventListener?.('abort', cancel);
      }
    },

    models: IMAGE_MODELS
  };
  return api;
}
