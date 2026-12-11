// Screen vision mode, the engine side: a local vision model (llama.cpp llama-server with --mmproj, the pinned
// release of src/brain/pool/llama-release.json) chosen by hardware, installed only after a yes that showed the
// size, and asked with images as data URIs. Shared interface (contracts.md):
//   createVision({ home, bus, log }) -> { status(), ensure({ onProgress, consent }), ask({ images, prompt, ... }), close() }
// Coordinates the model returns are normalized 0..1000 relative to the image it was given (said in the prompt
// by the caller that asks for them, src/control/decide.js).
import fs from 'node:fs';
import path from 'node:path';
import { detectHardware, formatBytes } from '../brain/hardware.js';
import { downloadModel, modelsDir } from '../brain/models.js';
import { ConsentStore } from '../brain/catalog/consent.js';
import { RELEASE, platformKey, installed as buildInstalled, installBuild } from '../brain/pool/release.js';
import { VISION_MODELS, chooseVisionModel, imagesThatFit, modelBytes, modelFiles, spread, visionModelById } from './catalog.js';
import { VisionServer, VisionError } from './server.js';
import { MAX_IMAGES, toDataUrl } from './images.js';

export { VisionError };

/** The folder of the vision model files. */
export function visionDir(home) {
  return path.join(modelsDir(home), 'vision');
}

const consentItem = (m) => ({ id: `vision:${m.id}`, bytes: modelBytes(m), files: m.files, license: m.license });
const runtimeItem = (key) => {
  const files = RELEASE.platforms[key] || [];
  return { id: `vision-runtime:${RELEASE.tag}:${key}`, bytes: files.reduce((n, f) => n + f.bytes, 0), files, license: { id: RELEASE.license } };
};

/** Strips a code fence and reads the JSON of an answer, or undefined. */
export function parseJson(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(s); } catch { /* not plain JSON */ }
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* no JSON */ } }
  return undefined;
}

/**
 * @param {{ home: string, bus?: any, log?: (s: string) => void, hardware?: () => Promise<object>, fetchImpl?: typeof fetch,
 *   spawnImpl?: any, idleMs?: number, env?: object, installBuildImpl?: typeof installBuild, downloadImpl?: typeof downloadModel }} o
 */
export function createVision(o) {
  const home = o.home;
  const log = o.log || (() => {});
  const env = o.env || process.env;
  const settingsFile = path.join(home, 'vision', 'settings.json');
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {}; } catch { settings = {}; }
  const consent = new ConsentStore(home);
  let hw = null;
  let hwP = null;
  let server = null;
  /** @type {null | { promise: Promise<void>, ctrl: AbortController, progress: object, id: string }} */
  let installing = null;

  const detect = () => {
    if (hw) return Promise.resolve(hw);
    hwP ||= (o.hardware ? o.hardware() : detectHardware({ home })).then((h) => { hw = h || {}; return hw; }, () => { hw = {}; return hw; });
    return hwP;
  };

  const save = () => {
    try { fs.mkdirSync(path.dirname(settingsFile), { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(settings)); } catch { /* read only home */ }
  };

  function plan() {
    const choice = chooseVisionModel(hw || {});
    const want = settings.model && visionModelById(settings.model);
    const model = want || choice.model;
    const key = platformKey(hw || {}, choice.device === 'gpu' ? 'gpu' : 'cpu');
    return { ...choice, model, recommended: choice.model, key };
  }

  function runtime(p = plan()) {
    const sys = env.HIVEDESK_LLAMA_SERVER;
    if (sys && fs.existsSync(sys)) return { server: sys, source: 'system' };
    const b = buildInstalled(home, p.key) || buildInstalled(home, platformKey(hw || {}, 'cpu'));
    return b ? { server: b.server, source: 'download' } : null;
  }

  function modelReady(m) {
    const dir = visionDir(home);
    return m.files.every((f) => { try { return fs.statSync(path.join(dir, f.file)).size === f.bytes; } catch { return false; } });
  }

  function status() {
    const p = plan();
    const rt = runtime(p);
    const rtItem = runtimeItem(p.key);
    const ready = !!rt && modelReady(p.model);
    const need = (rt ? 0 : rtItem.bytes) + (modelReady(p.model) ? 0 : modelBytes(p.model));
    return {
      ready,
      running: !!server?.running,
      hardwareKnown: !!hw,
      device: p.device,
      slow: p.slow,
      weak: p.weak,
      image: p.image,
      model: { id: p.model.id, name: p.model.name, params: p.model.params, bytes: modelBytes(p.model), size: formatBytes(modelBytes(p.model)), installed: modelReady(p.model), license: p.model.license, source: p.model.source },
      recommended: p.recommended.id,
      runtime: { installed: !!rt, source: rt?.source || null, tag: RELEASE.tag, key: p.key, bytes: rtItem.bytes, size: formatBytes(rtItem.bytes), license: RELEASE.license, from: RELEASE.source },
      download: { bytes: need, size: formatBytes(need) },
      consented: consent.has(consentItem(p.model)) && (!!rt || consent.has(rtItem)),
      installing: installing ? { id: installing.id, ...installing.progress } : null,
      models: VISION_MODELS.map((m) => ({ id: m.id, name: m.name, params: m.params, tier: m.tier, bytes: modelBytes(m), size: formatBytes(modelBytes(m)), installed: modelReady(m), recommended: m.id === p.recommended.id, selected: m.id === p.model.id }))
    };
  }

  /** Chooses another catalog model (an advanced choice); the next question uses it. */
  function select(id) {
    if (id != null && !visionModelById(String(id))) throw new VisionError('bad_request', 'unknown vision model');
    settings = { ...settings, model: id ? String(id) : undefined };
    save();
    server?.stop();
    server = null;
    return status();
  }

  /**
   * Installs what is missing (the llama.cpp build, the model and its image projector). Needs the yes:
   * consent true, or a function that gets the sizes first and resolves true.
   * @param {{ onProgress?: (p: object) => void, consent?: boolean | ((info: object) => Promise<boolean> | boolean), signal?: AbortSignal }} [opt]
   */
  async function ensure(opt = {}) {
    await detect();
    const p = plan();
    const rtMissing = !runtime(p);
    const mMissing = !modelReady(p.model);
    if (!rtMissing && !mMissing) return;
    if (installing) return installing.promise;
    const items = [];
    if (rtMissing) items.push(runtimeItem(p.key));
    if (mMissing) items.push(consentItem(p.model));
    const info = { model: p.model.id, name: p.model.name, bytes: items.reduce((n, i) => n + i.bytes, 0), size: '', license: p.model.license, source: p.model.source, runtime: rtMissing ? { tag: RELEASE.tag, key: p.key, license: RELEASE.license } : null };
    info.size = formatBytes(info.bytes);
    let yes = items.every((i) => consent.has(i));
    if (opt.consent === true) yes = true;
    else if (typeof opt.consent === 'function') yes = (await opt.consent(info)) === true;
    if (!yes) throw new VisionError('needs_consent', `screen vision needs a download of ${info.size} first`, { info });
    for (const i of items) consent.grant(i, 'card');
    const ctrl = new AbortController();
    if (opt.signal) opt.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
    const job = { id: p.model.id, ctrl, progress: { phase: rtMissing ? 'runtime' : 'model', received: 0, total: info.bytes } };
    const report = (phase, base) => (pr) => {
      job.progress = { phase, received: base + (pr.received || 0), total: info.bytes, bps: pr.bps || 0 };
      opt.onProgress?.(job.progress);
      o.bus?.live?.('vision.download', { id: p.model.id, ...job.progress });
    };
    job.promise = (async () => {
      let base = 0;
      if (rtMissing) {
        await (o.installBuildImpl || installBuild)(home, p.key, { consented: true, fetchImpl: o.fetchImpl, onProgress: report('runtime', 0), signal: ctrl.signal });
        base = runtimeItem(p.key).bytes;
      }
      if (mMissing) {
        await (o.downloadImpl || downloadModel)({ id: `vision:${p.model.id}`, name: p.model.name, bytes: modelBytes(p.model), files: p.model.files.map((f) => ({ file: f.file, bytes: f.bytes, sha256: f.sha256, url: f.url })) },
          { home, dir: visionDir(home), fetchImpl: o.fetchImpl, onProgress: report('model', base), signal: ctrl.signal });
      }
      o.bus?.live?.('vision.download', { id: p.model.id, received: info.bytes, total: info.bytes, done: true });
      log(`vision: ${p.model.name} installed`);
    })();
    installing = job;
    try { await job.promise; } catch (err) {
      o.bus?.live?.('vision.download', { id: p.model.id, error: String(err.message || err), code: err.code || 'failed', ...(err.hint ? { hint: err.hint } : {}) });
      throw err;
    } finally {
      installing = null;
    }
  }

  function cancelInstall() {
    if (!installing) return false;
    installing.ctrl.abort();
    return true;
  }

  /**
   * One question about one or more images.
   * @param {{ images: Array<Buffer | string>, prompt: string, system?: string, schema?: object, maxTokens?: number, temperature?: number, signal?: AbortSignal, onToken?: (s: string) => void }} q
   * @returns {Promise<{ text: string, json?: any }>}
   */
  async function ask(q) {
    await detect();
    const p = plan();
    const rt = runtime(p);
    if (!rt || !modelReady(p.model)) throw new VisionError('needs_download', 'the vision model is not installed yet');
    const list = Array.isArray(q.images) ? q.images : [];
    if (!list.length) throw new VisionError('bad_request', 'ask needs at least one image');
    const urls = list.slice(0, 256).map(toDataUrl);
    const fit = Math.min(MAX_IMAGES, imagesThatFit(p.image.ctx, p.image.maxTokens));
    const images = spread(urls, fit);
    const files = modelFiles(p.model);
    const dir = visionDir(home);
    const want = { binary: rt.server, model: path.join(dir, files.model.file), mmproj: path.join(dir, files.mmproj.file), gpu: p.device === 'gpu', ctx: p.image.ctx };
    if (!server || !server.same(want)) {
      server?.stop();
      server = new VisionServer({ ...want, imageMaxTokens: p.image.maxTokens, idleMs: o.idleMs, spawnImpl: o.spawnImpl, fetchImpl: o.fetchImpl, log });
    }
    const messages = [];
    if (q.system) messages.push({ role: 'system', content: String(q.system) });
    messages.push({ role: 'user', content: [...images.map((url) => ({ type: 'image_url', image_url: { url } })), { type: 'text', text: String(q.prompt || '') }] });
    const text = await server.chat({ messages, schema: q.schema, maxTokens: q.maxTokens, temperature: q.temperature, signal: q.signal, onToken: q.onToken });
    const out = { text };
    if (q.schema) { const json = parseJson(text); if (json !== undefined) out.json = json; }
    return out;
  }

  // Start the hardware probe now so the first status has it.
  detect();

  return {
    status, ensure, ask, select, detect, cancelInstall,
    /** Stops llama-server now (frees its memory); the next question starts it again. */
    stop() { server?.stop(); },
    get server() { return server; },
    close() { server?.stop(); server = null; installing?.ctrl.abort(); }
  };
}
