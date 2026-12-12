// Picks, installs, downloads and loads the brain with no questions asked (FIRST-RUN.md), and reports every step as events.
import fs from 'node:fs';
import path from 'node:path';
import { detectHardware, formatBytes, diskFree } from './hardware.js';
import { MODELS, modelById, isCached, modelPath, modelParts, downloadModel, DownloadError, modelsDir } from './models.js';
import { loadRuntime, findRuntime, RUNTIME_PACKAGE } from './runtime.js';
import { createLocalBrain, fileSize } from './local.js';
import { createTuneService } from './tune/service.js';
import { localOptions, calibrationFrom } from './tune/tuner.js';
import { planModel } from './tune/plan.js';
import { createCloudBrain, PROVIDERS, listModels, testConnection } from './cloud.js';
import { KeyStore } from './keys.js';
import { createOllamaBrain, createOpenAIBrain, probeOllama, probeLmStudio, pickServerModel, OLLAMA_URL, LMSTUDIO_URL } from './http.js';
import { resolvePick, pick as catalogPick, allPicks } from './catalog/index.js';
import { recommend, explainText } from './catalog/recommend.js';
import { ConsentStore, downloadGate } from './catalog/consent.js';
import { RouterSettings, ModelPool, createAutoBrain } from './rotation.js';
import { route as routeTurn } from './catalog/router.js';

/** A legacy MODELS entry (Q4_K_M) as its catalog pick, so ids, files and checksums are the same everywhere. */
export function asPick(m) {
  if (!m) return null;
  if (m.quant && Array.isArray(m.files)) return m;
  return resolvePick(`${m.id}:Q4_K_M`) || m;
}

/** The free disk now (it shrinks as models download), never more than the hardware probe saw. */
function freshFree(dir, probed) {
  const now = diskFree(fs.existsSync(dir) ? dir : path.dirname(dir));
  if (now == null) return probed ?? null;
  return probed == null ? now : Math.min(now, probed);
}

/** The numbers a translated download error shows (HTTP status, seconds to wait, space needed and free). */
function dlFacts(e) {
  const out = {};
  for (const k of ['status', 'retryAfter', 'need', 'free']) if (e?.[k] != null) out[k] = e[k];
  return out;
}

/** What the UI and the log show about a pick before a download. */
export function pickInfo(m) {
  return {
    model: m.name, id: m.id, file: m.file, url: m.url, bytes: m.bytes, source: m.source,
    ...(m.license ? { license: { id: m.license.id, name: m.license.name, url: m.license.url || null, notes: m.license.notes || null, commercial: m.license.commercial ?? null } } : {}),
    ...(m.files?.length > 1 ? { parts: m.files.length } : {})
  };
}

/** The next smaller entry of the same family on the GPU: a cached one first, else the next size down at Q4_K_M. */
export function smallerPick(p, isCachedFn = () => false) {
  const fam = allPicks().filter((x) => x.family === p.family && x.bytes < p.bytes && x.params < p.params);
  if (!fam.length) return null;
  const cached = fam.filter((x) => isCachedFn(x)).sort((a, b) => b.bytes - a.bytes)[0];
  if (cached) return cached;
  return fam.filter((x) => x.quant === 'Q4_K_M').sort((a, b) => b.bytes - a.bytes)[0] || null;
}

export class BrainManager {
  /**
   * @param {{
   *   bus: import('../bus.js').EventBus, scheduler: import('../crew/scheduler.js').Scheduler, home: string,
   *   flags?: { brain?: string, model?: string, url?: string, key?: string, noDownload?: boolean, gpu?: boolean, ctx?: number, gpuLayers?: 'max' },
   *   log?: (line: string) => void, progress?: (text: string | null) => void,
   *   fetchImpl?: typeof fetch, loadRuntimeImpl?: typeof loadRuntime, createLocalImpl?: typeof createLocalBrain, hardware?: any,
   *   isCachedImpl?: typeof isCached
   * }} opts
   */
  constructor(opts) {
    this.bus = opts.bus;
    this.scheduler = opts.scheduler;
    this.home = opts.home;
    this.flags = { ...(opts.flags || {}) };
    // Smoke hooks (briefs/contracts.md "smoke hooks"): a CI run or a power user points the engine at a model
    // without the first launch dialog. A flag on the command line wins over the environment.
    this.smoke = smokeFlags(opts.env || process.env, this.flags);
    Object.assign(this.flags, this.smoke.flags);
    this.log = opts.log || (() => {});
    this.progress = opts.progress || (() => {});
    this.fetch = opts.fetchImpl || fetch;
    this.loadRuntime = opts.loadRuntimeImpl || loadRuntime;
    this.createLocal = opts.createLocalImpl || createLocalBrain;
    this.hardware = opts.hardware || null;
    this.isCached = opts.isCachedImpl || isCached;
    this.brain = null;
    this.running = null;
    this.key = this.flags.key || process.env.HIVEDESK_API_KEY || '';
    this.keys = opts.keyStore || new KeyStore(opts.home);
    /** brainId -> brain, for workers that use another brain than the main one */
    this.workerBrains = new Map();
    this.downloadCtrl = null;
    this.consent = opts.consentStore || new ConsentStore(opts.home);
    /** Picks named on the command line or chosen in the wizard ("Download it now?"): an explicit yes. */
    this.cliConsent = new Set();
    for (const spec of [this.flags.modelId, this.flags.model]) {
      const p = spec ? asPick(modelById(spec)) || resolvePick(spec) : null;
      if (p) this.cliConsent.add(p.id);
    }
    /** The pick waiting for a yes (shown by the consent card and the first launch dialog). */
    this.pending = null;
    this.currentPick = null;
    /** Automatic rotation (on by default): pins per role, overrides per task, how many models stay loaded. */
    this.router = opts.routerSettings || new RouterSettings(opts.home);
    this.pool = null;
    /** The local model in use, for the speed test: { runtime, file, name, gpu, model }. */
    this.loaded = null;
    /** Model files downloaded in this run: their first load is followed by an automatic speed test. */
    this.fresh = new Set();
    this.autoTune = (opts.env || process.env).HIVEDESK_TUNE !== '0';
    this.tuner = createTuneService({
      home: this.home,
      target: async () => this._tuneTarget(),
      suspend: (why) => this._suspendForTune(why),
      resume: () => this._resumeAfterTune(),
      load: (o) => this._loadForTune(o),
      live: (type, data) => this.bus.live(type, data),
      log: (line) => this.log(line)
    });
    // The automatic test after a download gives way as soon as the person asks something.
    this.bus.onLive?.((type) => {
      if (type === 'assist.status' && this.tuner.running && this.tuner.reason === 'first') this.tuner.cancel();
    });
  }

  status(state, data = {}) {
    const d = { state, backend: data.backend || this.bus.state.brain?.backend || 'none', ...data };
    this.bus.emit('brain.status', d);
    const line = { none: 'no model yet', needs_download: 'model download needed', downloading: 'downloading the model', loading: 'loading the model', ready: 'model ready', error: 'model error' }[state];
    this.log(`${line}${d.model ? ': ' + d.model : ''}${d.detail ? ' (' + d.detail + ')' : ''}`);
    if (d.hint) this.log(`  ${d.hint}`);
  }

  /** Runs the whole pipeline once; concurrent calls share it. */
  start(override) {
    if (override) this.flags = { ...this.flags, ...override };
    if (!this.running) {
      this.running = this._start().catch((err) => {
        this.status('error', { detail: String(err.message || err), hint: err.hint });
      }).finally(() => { this.running = null; });
    }
    return this.running;
  }

  async _detach() {
    if (this.brain) {
      this.scheduler.removeBrain(this.brain.id, 'switched');
      this.brain = null;
    }
  }

  attach(brain, data) {
    this.brain = brain;
    this.scheduler.addBrain(brain);
    this.status('ready', data);
  }

  async hw() {
    if (!this.hardware) this.hardware = await detectHardware({ dir: this.home, home: this.home });
    if (!this._hwShown) {
      this._hwShown = true;
      const h = this.hardware;
      this.bus.emit('hardware.detected', h);
      this.log(`hardware: ${h.cpus} CPU threads, ${formatBytes(h.ramBytes)} RAM, ${h.gpu ? `${h.gpu.name} with ${formatBytes(h.gpu.vramBytes)} VRAM` : 'no GPU found'}, ${formatBytes(h.diskFreeBytes)} free disk`);
    }
    return this.hardware;
  }

  async _start() {
    const f = this.flags;
    await this._detach();
    if (f.brain === 'ollama') return this._ollama(f.url || OLLAMA_URL, f.model, true);
    if (f.brain === 'lmstudio') return this._lmstudio(f.url || LMSTUDIO_URL, f.model, true);
    if (f.brain === 'openai' && (f.url || this.key)) return this._openai();
    if (PROVIDERS[f.brain]) return this._cloud(f.brain, f.model);
    if (f.modelUrl && (!f.brain || f.brain === 'local') && !f.model && !f.modelId) return this._localFromUrl(f.modelUrl, f.modelSha256);
    if (f.model && (!f.brain || f.brain === 'local')) return this._localFromFlag(f.model);
    if (f.modelId) return this._localAuto(asPick(modelById(f.modelId)) || resolvePick(f.modelId) || undefined);
    // Auto: a running model server first.
    if (f.brain !== 'local') {
      if (await this._ollama(OLLAMA_URL, undefined, false)) return;
      if (await this._lmstudio(LMSTUDIO_URL, undefined, false)) return;
    }
    return this._localAuto();
  }

  async _ollama(url, model, required) {
    const models = await probeOllama(url, this.fetch);
    if (!models || !models.length) {
      if (required) this.status('error', { backend: 'ollama', detail: models ? 'Ollama has no models' : `Ollama is not running at ${url}`, hint: models ? 'Run "ollama pull qwen2.5-coder:7b" and try again.' : 'Start Ollama, or run hivedesk without --brain to use the built in local model.' });
      return false;
    }
    const name = model && models.includes(model) ? model : pickServerModel(models);
    this.log(`using Ollama at ${url} with ${name}`);
    this.attach(createOllamaBrain({ url, model: name, id: 'ollama', fetchImpl: this.fetch }), { backend: 'ollama', model: name, detail: url });
    return true;
  }

  async _lmstudio(url, model, required) {
    const models = await probeLmStudio(url, this.fetch);
    if (!models || !models.length) {
      if (required) this.status('error', { backend: 'lmstudio', detail: models ? 'LM Studio has no model loaded' : `LM Studio is not running at ${url}`, hint: 'Start the LM Studio server and load a model, or run hivedesk without --brain.' });
      return false;
    }
    const name = model && models.includes(model) ? model : pickServerModel(models);
    this.log(`using LM Studio at ${url} with ${name}`);
    this.attach(createOpenAIBrain({ url, model: name, id: 'lmstudio', backend: 'lmstudio', fetchImpl: this.fetch }), { backend: 'lmstudio', model: name, detail: url });
    return true;
  }

  async _openai() {
    const url = this.flags.url;
    const model = this.flags.model;
    if (!url || !model) {
      this.status('error', { backend: 'openai', detail: 'an endpoint needs a URL and a model name', hint: 'Use --brain openai --url <base url> --model <name> and put the key in HIVEDESK_API_KEY.' });
      return false;
    }
    this.attach(createOpenAIBrain({ url, model, key: this.key, id: 'openai', backend: 'openai', fetchImpl: this.fetch }), { backend: 'openai', model, detail: url });
    return true;
  }

  async _localFromFlag(spec) {
    // --model 7b, 3b, 1.5b, 0.5b or 14b: that catalog model, downloaded when needed.
    // 7b, 3b (Q4_K_M), or a catalog entry such as qwen2.5-coder-7b:Q3_K_M.
    const short = asPick(modelById(spec)) || (/^[\w.-]+[:@][\w]+$/.test(spec) ? resolvePick(spec) : null);
    if (short) return this._localAuto(short);
    if (/^(hf:|https?:)/i.test(spec)) {
      const known = resolvePick(spec);
      if (known) { this.cliConsent.add(known.id); return this._localAuto(known); }
      this.status('error', { backend: 'local', detail: `only GGUF files listed in the catalog can be downloaded by URI: ${spec}`, hint: 'Download the file yourself and pass its path to --model.' });
      return;
    }
    const p = path.resolve(spec);
    if (!fs.existsSync(p)) {
      this.status('error', { backend: 'local', detail: `model file not found: ${p}`, hint: 'Check the path given to --model.' });
      return;
    }
    const runtime = await this._runtime();
    if (!runtime) return;
    await this._load(runtime, p, path.basename(p), this.flags.gpu !== false && !(await this._virtualGpu()), null);
  }

  /**
   * HIVEDESK_MODEL_URL: a GGUF by URL. A catalog file is downloaded as its pick (pinned SHA-256); any other URL
   * needs HIVEDESK_MODEL_SHA256, so nothing unverified is ever loaded. The download reports the same events.
   */
  async _localFromUrl(url, sha256) {
    const known = resolvePick(url) || allPicks().find((p) => modelParts(p).some((x) => x.url === url));
    if (known) { this.cliConsent.add(known.id); return this._localAuto(known); }
    if (!/^[0-9a-f]{64}$/i.test(String(sha256 || ''))) {
      this.status('error', { backend: 'local', code: 'no_checksum', detail: `HIVEDESK_MODEL_URL is not a catalog file and HIVEDESK_MODEL_SHA256 is missing: ${url}`, hint: 'Set HIVEDESK_MODEL_SHA256 to the SHA-256 of the file, or use HIVEDESK_MODEL_PATH with a file you have.' });
      return;
    }
    let bytes = 0;
    try {
      const head = await this.fetch(url, { method: 'HEAD', redirect: 'follow' });
      bytes = Number(head.headers?.get?.('content-length')) || 0;
    } catch { /* the download below names the network error */ }
    const file = decodeURIComponent(String(url).split(/[?#]/)[0].split('/').pop() || 'model.gguf').replace(/[^\w.-]+/g, '_');
    const pick = { id: `url:${file}`, name: file.replace(/\.gguf$/i, ''), file, bytes, source: (() => { try { return new URL(url).host; } catch { return 'url'; } })(), files: [{ file, bytes, sha256: String(sha256).toLowerCase(), url }] };
    if (!bytes) {
      this.status('error', { backend: 'local', code: 'no_network', detail: `could not read the size of ${url}`, hint: 'Check the URL and the connection, then press Retry.', actions: [{ id: 'retry' }] });
      return;
    }
    this.cliConsent.add(pick.id);
    const target = path.join(modelsDir(this.home), file);
    const have = (() => { try { return fs.statSync(target).size === bytes; } catch { return false; } })();
    const out = have ? target : await this._ensureModel(pick, 'user');
    if (!out) return;
    const runtime = await this._runtime();
    if (!runtime) return;
    await this._load(runtime, out, pick.name, this.flags.gpu !== false && !!(await this.hw()).gpu && !(await this._virtualGpu()), null);
  }

  /** The catalog picks already in the cache. */
  installedPicks() {
    return allPicks().filter((p) => this.isCached(this.home, p) || (p.quant === 'Q4_K_M' && MODELS.some((m) => p.modelId === m.id && this.isCached(this.home, m))));
  }

  /** The recommendation for this machine (Settings, Models, the first launch dialog). */
  async analyze(opts = {}) {
    const hw = await this.hw();
    const installed = this.installedPicks().map((p) => p.id);
    const ctx = Number(opts.ctx) || this.flags.ctx || contextFor(hw, null, !!hw.gpu && this.flags.gpu !== false);
    const r = recommend(hw, { ctx, task: opts.task || 'coding', installed, current: this.currentPick?.id || null, gpu: this.flags.gpu });
    const calibration = this.speedCalibration();
    let bigger = [];
    try { bigger = this.biggerModels(hw, { ctx, calibration, installed, disk: this.tuner.store.all()[this.loaded ? this._profileKey(this.loaded.file) : '']?.disk }); } catch (err) { this.log(`bigger models: ${err.message}`); }
    if (calibration) {
      // Each option also gets the speed predicted from this computer's own measurement.
      const byId = new Map(allPicks().map((p) => [p.id, p]));
      for (const o of r.options || []) {
        const p = byId.get(o.id);
        if (p && !o.measured) { try { o.predictedTps = this.predictSpeed(p, hw, { ctx, calibration }).tps; } catch { /* estimate only */ } }
      }
    }
    return { ...r, installed, calibration, bigger, selected: this.consent.data.selected || null, current: r.current, firstLaunch: this.consent.firstLaunch, pending: this.pending ? pickInfo(this.pending) : null, brain: { state: this.bus.state.brain?.state || 'none', backend: this.bus.state.brain?.backend || null }, queue: this.queueState(), disk: this.disk() };
  }

  /** Auto pick by hardware (or the forced pick), download only with consent, load. */
  async _localAuto(forced) {
    const hw = await this.hw();
    const cachedIds = new Set(this.installedPicks().map((p) => p.id));
    let model = forced ? asPick(forced) : null;
    let reason;
    let onGpu;
    let warning = null;
    if (model) {
      onGpu = this.flags.gpu !== false && !!hw.gpu && (hw.gpu.vramBytes || 0) >= 3.8e9;
      reason = `${model.name} chosen with --model or in Settings, ${onGpu ? 'on the GPU' : 'on the CPU'}.`;
    } else {
      const ctx = this.flags.ctx || contextFor(hw, null, !!hw.gpu && this.flags.gpu !== false);
      const r = recommend(hw, { ctx, task: 'coding', installed: [...cachedIds], gpu: this.flags.gpu });
      const ok = r.options.filter((o) => o.runnable);
      const sel = this.consent.data.selected;
      // The user's last choice, else the best model already downloaded, else the recommendation (which needs a yes).
      const best = (sel && cachedIds.has(sel) && ok.find((o) => o.id === sel)) || ok.find((o) => cachedIds.has(o.id)) || r.recommended;
      if (!best) {
        this.status('error', { backend: 'local', detail: 'no model in the catalog fits this machine', hint: 'Free some disk or RAM, use --model with a GGUF file, or use Ollama, LM Studio or a cloud key.' });
        return;
      }
      model = catalogPick(best.modelId, best.quant);
      onGpu = best.where === 'gpu' || best.where === 'partial';
      const gpuName = hw.gpu?.name && onGpu ? `${hw.gpu.name} (${(hw.gpu.vramBytes / 1e9).toFixed(1)} GB VRAM) found` : hw.gpu ? `${hw.gpu.name || 'The GPU'} is too small for it` : 'No usable GPU';
      const shown = best.id === r.recommended?.id ? r.recommended : { ...best, why: [{ k: 'installed' }, { k: best.measured ? 'measured' : 'estimated', tps: best.tps }] };
      reason = `${gpuName}: using ${explainText(shown)}.`;
      if (best.quality < 30) warning = 'Results with this small model will be basic. For better work, use Ollama, LM Studio or an endpoint with a key (--brain).';
    }
    this.bus.emit('brain.choice', {
      model: model.name, id: model.id, file: model.file, bytes: model.bytes, source: model.source, license: model.license?.id || null,
      gpu: onGpu, reason, ...(warning ? { warning } : {})
    });
    this.log(reason);
    if (warning) this.log(warning);
    // Model first (it may wait for a yes), then the runtime.
    const file = await this._ensureModel(model, forced ? 'user' : 'auto');
    if (!file) return;
    const runtime = await this._runtime();
    if (!runtime) return;
    await this._load(runtime, file, model.name, onGpu, model);
  }

  async _runtime() {
    try {
      const had = await findRuntime(this.home);
      if (!had) this.bus.emit('brain.runtime', { state: 'installing', package: RUNTIME_PACKAGE });
      const r = await this.loadRuntime(this.home, {
        onInstall: () => this.log(`installing the local runtime (${RUNTIME_PACKAGE}) into ${path.join(this.home, 'runtime')}`),
        onLine: (line) => this.bus.live('brain.runtime.progress', { line })
      });
      if (!r) throw new Error('runtime not available');
      this.bus.emit('brain.runtime', { state: 'ready', package: RUNTIME_PACKAGE, version: r.version, path: r.entry });
      return r;
    } catch (err) {
      const code = `runtime_${err.code || 'install_failed'}`;
      this.bus.emit('brain.runtime', { state: 'failed', package: RUNTIME_PACKAGE, message: String(err.message), hint: err.hint, code });
      this.status('error', { backend: 'local', code, detail: String(err.message), hint: err.hint || 'Run hivedesk --doctor, or use --brain ollama or --brain lmstudio.', actions: [{ id: 'retry' }, { id: 'models' }] });
      return null;
    }
  }

  /** Returns the model path, downloading it when needed and allowed; null when it is not available. */
  async _ensureModel(model, trigger = 'user') {
    model = asPick(model);
    const target = modelPath(this.home, model);
    if (this.isCached(this.home, model)) return target;
    // The legacy entry for the same file (MODELS) counts as cached.
    const legacy = MODELS.find((m) => m.file === model.file && (model.files?.length || 1) === 1);
    if (legacy && this.isCached(this.home, legacy)) return modelPath(this.home, legacy);
    const info = pickInfo(model);
    this.bus.emit('brain.download.required', info);
    const gate = downloadGate(model, { store: this.consent, cli: this.cliConsent, noDownload: this.flags.noDownload });
    if (!gate.ok) {
      this.pending = model;
      const hint = gate.reason === 'no_download'
        ? 'Started with --no-download: press Download in Settings, or use --model, or Ollama or LM Studio.'
        : 'Nothing is downloaded without your yes: answer in the app (it shows the size, the source and the license), or start with --model <name>.';
      // trigger: 'auto' (the start picked it), 'user' (chosen in Settings or Models), 'fallback' (a step down).
      this.bus.emit('models.consent.required', { ...info, reason: gate.reason, trigger });
      this.status('needs_download', { backend: 'local', model: model.name, detail: `${formatBytes(model.bytes)} from ${model.source}${model.license ? `, ${model.license.name}` : ''}`, hint, consent: gate.reason === 'needs_consent' });
      return null;
    }
    this.pending = null;
    this.status('downloading', { backend: 'local', model: model.name, detail: `${formatBytes(model.bytes)} from ${model.source}` });
    this.bus.emit('brain.download.started', { ...info, path: target });
    this.log(`downloading ${model.name}, ${formatBytes(model.bytes)}, from ${model.source}${model.license ? ` (${model.license.name})` : ''}`);
    const started = Date.now();
    this.downloadCtrl = new AbortController();
    try {
      const out = await downloadModel(model, {
        home: this.home,
        fetchImpl: this.fetch,
        freeBytes: freshFree(modelsDir(this.home), this.hardware?.diskFreeBytes),
        signal: this.downloadCtrl.signal,
        // A dropped or stalled connection resumes by itself three times before the chat shows an error.
        netRetries: 3,
        onRetry: (r) => this.bus.live('brain.download.retry', { model: model.name, id: model.id, ...r }),
        onProgress: ({ received, total, bps, part, parts }) => {
          this.bus.live('brain.download.progress', { model: model.name, id: model.id, received, total, bps, ...(parts ? { part, parts } : {}) });
          this.progress(bar(model.name, received, total, bps));
        }
      });
      this.progress(null);
      this.bus.emit('brain.download.finished', { model: model.name, id: model.id, path: out, bytes: model.bytes, ms: Date.now() - started });
      this.fresh.add(out);
      return out;
    } catch (err) {
      this.progress(null);
      const e = err instanceof DownloadError ? err : new DownloadError('io', String(err.message || err), 'Press Retry.');
      if (e.code === 'checksum' && !this._retriedChecksum) {
        this._retriedChecksum = true;
        this.log('checksum mismatch, downloading again');
        return this._ensureModel(model, trigger);
      }
      const facts = dlFacts(e);
      this.bus.emit('brain.download.failed', { model: model.name, id: model.id, code: e.code, message: e.message, hint: e.hint, ...facts });
      this.status('error', { backend: 'local', model: model.name, code: e.code, detail: e.message, hint: e.hint, ...facts, actions: this.fixActions(e.code, model) });
      return null;
    } finally {
      this.downloadCtrl = null;
    }
  }

  async _load(runtime, file, name, gpu, model) {
    this.status('loading', { backend: 'local', model: name, detail: gpu ? 'GPU' : 'CPU' });
    const known = model ? asPick(model) : resolvePick(String(file).split(/[\\/]/).pop());
    // The context size and the model pool read the hardware: a model given by path (--model, the smoke test)
    // reached here before it was measured and the pool failed on a null. Measure first, never wait forever.
    if (!this.hardware) await Promise.race([this.hw().catch(() => null), new Promise((r) => setTimeout(r, 20000).unref?.())]);
    // The speed profile the speed test saved for this file on this hardware (none: the defaults).
    const profile = this._tuning || this.flags.gpuLayers ? null : this._profile(file);
    const tuned = profile ? localOptions(profile.best) : {};
    const onGpu = tuned.gpu === false ? false : gpu;
    try {
      this.currentPick = known;
      let lastPct = -1;
      const brain = await this.createLocal({
        mod: runtime.mod, modelPath: file, name, contextSize: this.flags.ctx || contextFor(this.hardware, file, onGpu), id: 'local', cpuCores: this.hardware?.cpu?.cores || null,
        // n-gram prompt lookup for code and edits when no draft model is set (src/fastcode/flags.js); HIVEDESK_PROMPT_LOOKUP=0 turns it off
        promptLookup: process.env.HIVEDESK_PROMPT_LOOKUP !== '0',
        unified: !!(onGpu && this.hardware?.gpu?.unified),
        ...(this.flags.gpuLayers ? { gpuLayers: this.flags.gpuLayers } : {}),
        ...tuned, gpu: onGpu, ...(profile ? { tuned: true } : {}),
        // The load of a big model takes a while on a slow disk: the chat shows "carregando o modelo 40%".
        onLoadProgress: (p) => {
          const pct = Math.max(0, Math.min(100, Math.round(Number(p) * 100)));
          if (pct === lastPct) return;
          lastPct = pct;
          this.bus.live('brain.load.progress', { model: name, pct });
        }
      });
      const info = brain.info?.() || {};
      const usesGpu = info.gpu && info.gpu !== 'cpu' && info.gpu !== false;
      const layers = info.totalLayers ? `${info.gpuLayers} of ${info.totalLayers}` : `${info.gpuLayers}`;
      this.runtimeMod = runtime.mod;
      this.loaded = { runtime, file, name, gpu, model };
      this.rawLocal = brain;
      const speed = profile ? { tps: profile.tps, best: profile.best, at: profile.at } : null;
      this.attach(this._rotating(brain, onGpu, info.contextSize), { backend: 'local', model: name, detail: usesGpu ? `${info.gpu}, ${layers} layers on the GPU` : 'CPU', ctx: info.contextSize, auto: this.router.data.auto, ...(speed ? { tuned: speed } : {}) });
      if (profile) this.log(`speed profile: ${JSON.stringify(profile.best)} (${profile.tps} tokens/s measured)`);
      // First load of a model downloaded just now: measure the speed once, in the background.
      if (!profile && this.fresh.has(file) && this.autoTune && !this._tuning) {
        this.fresh.delete(file);
        const t = setTimeout(() => { this.tuner.run({ reason: 'first' }).catch(() => {}); }, 4000);
        t.unref?.();
      }
      return true;
    } catch (err) {
      if (profile && !this._droppedProfile?.has(file)) {
        // A saved profile that no longer loads (a driver update, less free memory): forget it, load the defaults.
        (this._droppedProfile ||= new Set()).add(file);
        this.tuner.store.remove(this._profileKey(file));
        this.log(`the saved speed profile did not load (${err.message}); using the defaults`);
        return this._load(runtime, file, name, gpu, model);
      }
      const code = err.code || (onGpu ? 'no_gpu' : 'load_failed');
      if (code === 'bad_file') {
        // A damaged or cut file: download it again once (resume is off for it: the file is deleted first).
        this._dropFile(known);
        if (known && !this._redownloaded?.has(known.id)) {
          (this._redownloaded ||= new Set()).add(known.id);
          this.log(`${name} is damaged (${err.message}); downloading it again`);
          const again = await this._ensureModel(known, 'user');
          if (again) return this._load(runtime, again, name, gpu, known);
          return false;
        }
        this.status('error', { backend: 'local', model: name, code: 'bad_file', detail: `the model file is damaged: ${err.message}`, hint: 'Download the model again, or choose another model.', actions: this.fixActions('bad_file', known) });
        return false;
      }
      if (!onGpu || code === 'no_memory') {
        const hint = code === 'no_memory' ? (err.hint || 'Close some apps and press Retry, or choose a smaller model.') : code === 'runtime_broken' ? 'Install the local runtime again, or use Ollama or LM Studio.' : code === 'unsupported' ? 'This model needs a newer runtime: choose another model.' : (err.hint || 'Try a smaller model, close other apps to free memory, or use Ollama or LM Studio.');
        this.status('error', { backend: 'local', model: name, code, detail: `could not load the model: ${err.message}`, hint, actions: this.fixActions(code, known) });
        return false;
      }
      // The GPU works but the model does not fit in its VRAM: the next smaller model, still on the GPU.
      const vramFull = code === 'vram' || /VRAM|layers fit|too large/i.test(String(err.message));
      if (vramFull) {
        // Only one already downloaded: a download nobody chose would stop the chat behind a consent card.
        const smaller = known ? smallerPick(known, (p) => this.isCached(this.home, p)) : null;
        if (smaller && smaller.bytes >= 1e9 && this.installedPicks().some((x) => x.id === smaller.id)) {
          this.bus.emit('brain.fallback', {
            from: { backend: 'local', model: name, gpu: true },
            to: { backend: 'local', model: smaller.name, gpu: true },
            reason: `the model does not fit in the GPU memory: ${String(err.message).slice(0, 200)}`
          });
          this.log(`${name} does not fit in the GPU memory (${err.message}); trying ${smaller.name} on the GPU`);
          const f3 = await this._ensureModel(smaller, 'fallback');
          if (!f3) return false;
          return this._load(runtime, f3, smaller.name, true, smaller);
        }
      }
      // The GPU build did not start or refused the model: the same file on the CPU. It used to switch to another
      // model (the 1.5B coder) that was not downloaded, so the chat asked for a download nobody chose.
      this.bus.emit('brain.fallback', {
        from: { backend: 'local', model: name, gpu: true },
        to: { backend: 'local', model: name, gpu: false },
        reason: `the GPU could not load the model: ${String(err.message).slice(0, 200)}`
      });
      this.log(`GPU failed (${err.message}); trying ${name} on the CPU`);
      return this._load(runtime, file, name, false, model);
    }
  }

  /**
   * A Mac virtual machine ("Apple M1 (Virtual)", the CI Macs) has a paravirtual Metal GPU that is many times
   * slower than its own CPU cores and garbles answers: a model given by path runs on the CPU there too.
   */
  async _virtualGpu() {
    const hw = await Promise.race([this.hw().catch(() => null), new Promise((r) => { const t = setTimeout(() => r(null), 20000); t.unref?.(); })]);
    return !!hw?.virtualGpu;
  }

  _profileKey(file) {
    return `${path.basename(String(file))}:${fileSize(file)}`;
  }

  /** The saved speed profile of a model file on this hardware, or null. */
  _profile(file) {
    if (!this.hardware || !file) return null;
    try { return this.tuner.store.get(this._profileKey(file), this.hardware); } catch { return null; }
  }

  /** The model the speed test measures: the local model in use. */
  async _tuneTarget() {
    const L = this.loaded;
    if (!L || !this.runtimeMod) return null;
    const hw = this.hardware || await this.hw();
    return { file: L.file, name: L.name, bytes: fileSize(L.file), gpu: L.gpu, unified: !!(L.gpu && hw?.gpu?.unified), hw };
  }

  /** Takes the model in use out of the scheduler and frees it, so the tries have the memory. */
  async _suspendForTune(why) {
    this._tuning = true;
    const raw = this.rawLocal;
    const L = this.loaded;
    await this._detach();
    this.pool = null;
    try { await raw?.close?.(); } catch { /* already closed by the scheduler */ }
    this.rawLocal = null;
    this.status('loading', { backend: 'local', model: L?.name, detail: why });
  }

  /** Loads the model in use again: the new profile applies. */
  async _resumeAfterTune() {
    this._tuning = false;
    const L = this.loaded;
    if (!L) return false;
    return this._load(L.runtime, L.file, L.name, L.gpu, L.model);
  }

  /** One try of the speed test: the model in use with the options of a configuration. */
  async _loadForTune(o = {}) {
    const L = this.loaded;
    const gpu = o.gpu === false ? false : L.gpu;
    const hw = this.hardware || {};
    return this.createLocal({
      mod: L.runtime.mod, modelPath: L.file, name: L.name, id: 'local:tune', contextSize: this.flags.ctx || contextFor(hw, L.file, gpu), cpuCores: hw.cpu?.cores || null,
      unified: !!(gpu && hw.gpu?.unified), ...o, gpu
    });
  }

  /**
   * How far the planner's estimate is from what this computer measured: the ratio of the newest speed test
   * (measured tokens per second over the planner's estimate for that model). Other models' estimates are
   * scaled by it, so the speed shown before a download rests on a real measurement here.
   * @returns {{ factor: number, tps: number, plannedTps: number, model: string|null, at: string|null } | null}
   */
  speedCalibration() {
    return calibrationFrom(this.tuner.store, this.hardware);
  }

  /**
   * The speed this computer would have with a catalog pick, from the planner (MoE active parameters, weights
   * streamed from the disk) scaled by the speed test. In-process runtime only: no MoE expert split.
   */
  predictSpeed(p, hw, o = {}) {
    const plan = planModel({ name: p.name || p.modelId, bytes: p.bytes, params: p.params || null, activeParams: p.activeParams || null }, hw, { ctx: o.ctx || 4096, disk: o.disk, noMoeSplit: true });
    const cal = o.calibration;
    const tps = Math.round(plan.tps * (cal ? cal.factor : 1) * 10) / 10;
    return { tps, basis: cal ? 'measured' : 'estimated', verdict: tps >= 15 ? 'fast' : tps >= 6 ? 'good' : tps >= 2 ? 'slow' : 'too_slow', where: plan.where, ramBytes: plan.ramBytes, vramBytes: plan.vramBytes, streamBytes: plan.streamBytes, moe: plan.moe, activeParams: plan.activeParams, warnings: plan.warnings };
  }

  /**
   * Bigger models this computer can still run: Mixture-of-Experts models (few active parameters) and low-bit
   * imatrix quantizations (IQ2, IQ3, IQ4) larger than the model in use, with an honest speed and warnings.
   */
  biggerModels(hw, o = {}) {
    const cur = this.loaded ? fileSize(this.loaded.file) : 0;
    const floor = Math.max(cur, o.minBytes || 0, 1.5e9);
    const disk = hw.diskFreeBytes;
    const installed = new Set(o.installed || []);
    const rows = [];
    for (const p of allPicks()) {
      if (p.bytes <= floor) continue;
      const lowBit = /^(IQ[1-4]|Q2_K|Q3_K)/i.test(p.quant || '');
      const moe = !!(p.activeParams && p.params && p.activeParams < p.params * 0.6);
      if (!lowBit && !moe) continue;
      const fitsDisk = installed.has(p.id) || disk == null || p.bytes + 0.5e9 <= disk;
      if (!fitsDisk) continue;
      const s = this.predictSpeed(p, hw, o);
      if (s.verdict === 'too_slow') continue;
      rows.push({ id: p.id, modelId: p.modelId, name: p.name, quant: p.quant, bytes: p.bytes, params: p.params || null, activeParams: p.activeParams || null, license: p.license?.id || null, installed: installed.has(p.id), lowBit, ...s, moe: moe || s.moe });
    }
    // Most parameters first (what "bigger" means), then the faster; one quantization per model.
    rows.sort((a, b) => (b.params || 0) - (a.params || 0) || b.tps - a.tps);
    const seen = new Set();
    return rows.filter((r) => (seen.has(r.modelId) ? false : (seen.add(r.modelId), true))).slice(0, o.limit || 8);
  }

  /** Deletes the files of a pick (a damaged download), so the next download starts clean. */
  _dropFile(p) {
    if (!p) return;
    for (const part of modelParts(p)) {
      for (const f of [path.join(modelsDir(this.home), part.file), path.join(modelsDir(this.home), part.file + '.part')]) {
        try { fs.rmSync(f, { force: true }); } catch { /* not there */ }
      }
    }
  }

  /**
   * The buttons that fix a failure, in the order the chat shows them. Each is { id, model? }:
   *   retry       start again (after closing apps, or when the network is back)
   *   redownload  delete the file and download it again
   *   smaller     the next smaller model of the same family (model: its catalog id)
   *   cpu         the same model on the CPU (the GPU build failed)
   *   models      open the model list
   */
  fixActions(code, p = this.currentPick) {
    const out = [];
    const smaller = p?.family ? smallerPick(p, (x) => this.isCached(this.home, x)) : null;
    const add = (id, extra) => { if (!out.some((a) => a.id === id)) out.push({ id, ...(extra || {}) }); };
    // The smaller model with its name and size: the button says what it downloads ("0.9 GB").
    const small = smaller ? { model: smaller.id, name: smaller.name, bytes: smaller.bytes, installed: !!this.isCached(this.home, smaller) } : null;
    if (['bad_file', 'checksum'].includes(code)) add('redownload', p ? { model: p.id, name: p.name, bytes: p.bytes } : undefined);
    if (['no_memory', 'vram', 'no_disk'].includes(code) && small) add('smaller', small);
    if (['no_gpu', 'vram'].includes(code) && this.flags.gpu !== false) add('cpu');
    add('retry');
    if (['load_failed', 'unsupported', 'no_memory', 'runtime_broken'].includes(code) && small) add('smaller', small);
    add('models');
    return out;
  }

  /**
   * The command models.fix: runs one of the fixActions. { action: 'retry'|'redownload'|'smaller'|'cpu', model? }
   * @returns {{ ok: boolean, action: string }}
   */
  fix(d = {}) {
    const action = String(d.action || 'retry');
    const p = d.model ? resolvePick(String(d.model)) : this.currentPick || (this.flags.modelId ? resolvePick(this.flags.modelId) : null);
    if (action === 'cpu') {
      this.flags = { ...this.flags, gpu: false };
    } else if (action === 'redownload') {
      if (!p) throw Object.assign(new Error('no model to download again'), { code: 'not_found' });
      this._dropFile(p);
      this._retriedChecksum = false;
      this.consent.grant(p, 'card');
      this.flags = { ...this.flags, brain: 'local', modelId: p.id, model: undefined, noDownload: false };
    } else if (action === 'smaller') {
      if (!p) throw Object.assign(new Error('no smaller model'), { code: 'not_found' });
      // The id given is the smaller model itself (from fixActions); without one, the next size down.
      const next = d.model ? p : smallerPick(p, (x) => this.isCached(this.home, x));
      if (!next) throw Object.assign(new Error('no smaller model'), { code: 'not_found' });
      this.consent.grant(next, 'card');
      this.consent.select(next.id);
      this.flags = { ...this.flags, brain: 'local', modelId: next.id, model: undefined, noDownload: false };
    } else if (action !== 'retry') {
      throw Object.assign(new Error('unknown action'), { code: 'bad_request' });
    } else {
      this._retriedChecksum = false;
      this._redownloaded = null;
    }
    this.start();
    return { ok: true, action };
  }

  /** A cloud provider as the main brain, with the key from the key store (or --key / HIVEDESK_API_KEY). */
  async _cloud(provider, model) {
    const saved = this.keys.get(provider) || {};
    const key = saved.key || (this.flags.brain === provider ? this.key : '');
    if (!key && provider !== 'compatible') {
      this.status('error', { backend: provider, detail: `no API key for ${PROVIDERS[provider].label}`, hint: 'Add the key in Settings, Providers, or choose a local model.' });
      return false;
    }
    const m = model || saved.model || PROVIDERS[provider].models[0];
    if (!m) {
      this.status('error', { backend: provider, detail: 'no model name', hint: 'Pick a model in Settings, Providers.' });
      return false;
    }
    const brain = createCloudBrain(provider, { key, model: m, baseUrl: saved.baseUrl, fetchImpl: this.fetch, id: 'main' });
    this.log(`using ${PROVIDERS[provider].label} with ${m}: prompts and file contents sent to it leave this machine and are billed to your account`);
    this.attach(brain, { backend: provider, model: m, detail: 'cloud' });
    return true;
  }

  /** Providers as the UI may see them (never the keys). */
  providers() {
    return this.keys.publicView();
  }

  setProvider(provider, data) {
    const view = this.keys.set(provider, data);
    this.bus.emit('providers.changed', { providers: this.providers() });
    return view;
  }

  removeProvider(provider) {
    const had = this.keys.remove(provider);
    for (const [id, b] of this.workerBrains) if (b.provider === provider) { this.scheduler.removeBrain(id, 'key removed'); this.workerBrains.delete(id); }
    this.bus.emit('providers.changed', { providers: this.providers() });
    return had;
  }

  async testProvider(provider, model) {
    const s = this.keys.get(provider) || {};
    if (!s.key && provider !== 'compatible') return { ok: false, code: 'auth', error: 'no key saved for this provider' };
    return testConnection(provider, { key: s.key, model: model || s.model, baseUrl: s.baseUrl, fetchImpl: this.fetch });
  }

  async providerModels(provider) {
    const s = this.keys.get(provider) || {};
    return listModels(provider, { key: s.key, baseUrl: s.baseUrl, fetchImpl: this.fetch });
  }

  /**
   * Per worker brains: { mel: '<provider id>', dev: 'default' }. Each provider named gets one extra brain that only
   * serves the workers that chose it; everyone else keeps the main brain.
   */
  applyWorkerBrains(map = {}) {
    const wanted = new Map(); // provider -> Set(workers)
    for (const [workerId, choice] of Object.entries(map || {})) {
      if (!choice || choice === 'default' || !PROVIDERS[choice]) { this.scheduler.setPreference(workerId, null); continue; }
      if (!wanted.has(choice)) wanted.set(choice, new Set());
      wanted.get(choice).add(workerId);
    }
    for (const [id, b] of this.workerBrains) {
      if (!wanted.has(b.provider)) { this.scheduler.removeBrain(id, 'not used'); this.workerBrains.delete(id); }
    }
    const problems = [];
    for (const [provider, workers] of wanted) {
      const id = `cloud:${provider}`;
      let brain = this.workerBrains.get(id);
      if (!brain) {
        const s = this.keys.get(provider) || {};
        if (!s.key && provider !== 'compatible') { problems.push(`${PROVIDERS[provider].label} has no key`); for (const w of workers) this.scheduler.setPreference(w, null); continue; }
        brain = createCloudBrain(provider, { key: s.key, model: s.model || PROVIDERS[provider].models[0], baseUrl: s.baseUrl, fetchImpl: this.fetch, id });
        this.workerBrains.set(id, brain);
        this.scheduler.addBrain(brain);
      }
      brain.only = workers;
      for (const w of workers) this.scheduler.setPreference(w, id);
    }
    return { problems };
  }

  /** The command `brain.select`. */
  select(choice = {}) {
    const backend = choice.backend;
    if (!['local', 'ollama', 'lmstudio', 'openai', 'fake', ...Object.keys(PROVIDERS)].includes(backend)) throw Object.assign(new Error('unknown backend'), { code: 'bad_request' });
    if (backend === 'fake') throw Object.assign(new Error('the fake brain is only for --demo and tests'), { code: 'bad_request' });
    if (typeof choice.key === 'string' && choice.key) this.key = choice.key;
    const shown = { backend };
    if (choice.model) shown.model = choice.model;
    if (choice.url) shown.url = choice.url;
    if (this.key && backend === 'openai') shown.key = 'set';
    this.bus.emit('settings.changed', { brain: shown });
    const next = { brain: backend, model: undefined, modelId: undefined, url: choice.url };
    if (backend === 'local' && choice.model) {
      const m = asPick(modelById(choice.model) || MODELS.find((x) => x.name === choice.model)) || resolvePick(choice.model);
      if (m) next.modelId = m.id;
      else next.model = choice.model;
    } else if (choice.model) {
      next.model = choice.model;
    }
    this.flags = { ...this.flags, ...next };
    this.start();
    return this.bus.state.brain;
  }

  /**
   * The command `brain.download`: start or retry the download. Without a yes for that file it only opens the
   * consent card (models.consent.required); the yes is `models.consent`.
   */
  download(modelId) {
    this.flags.noDownload = false;
    const m = modelId ? asPick(modelById(modelId) || MODELS.find((x) => x.name === modelId)) || resolvePick(modelId) || allPicks().find((x) => x.name === modelId) : null;
    if (m) this.flags = { ...this.flags, brain: 'local', modelId: m.id, model: undefined };
    this.start();
  }

  /**
   * The command `models.consent`: the user said yes to this file (the dialog showed its size, source and
   * license). Remembers the yes and the choice, then downloads (with resume and SHA-256) and loads it.
   * @param {{ id: string, via?: 'dialog' | 'models' | 'card', answer?: string }} d
   */
  consentTo(d = {}) {
    const p = resolvePick(String(d.id || ''));
    if (!p) throw Object.assign(new Error('no such model in the catalog'), { code: 'not_found' });
    const via = ['dialog', 'models', 'card'].includes(d.via) ? d.via : 'models';
    this.consent.grant(p, via);
    if (d.answer && d.answer !== 'later') this.consent.answerFirstLaunch(d.answer);
    this.consent.select(p.id);
    this.bus.emit('models.consent.given', { id: p.id, via, license: p.license?.id || null, bytes: p.bytes });
    this.flags = { ...this.flags, brain: 'local', modelId: p.id, model: undefined, noDownload: false };
    this.start();
    return { id: p.id };
  }

  /** "Agora não": nothing downloads, the dialog does not open by itself again; Settings, Models still offers it. */
  later() {
    this.consent.answerFirstLaunch('later');
    this.bus.emit('models.consent.declined', { id: this.pending?.id || null });
    return { firstLaunch: this.consent.firstLaunch };
  }

  cancelDownload(id) {
    if (id && this.installing?.id === id) { this.installing.ctrl.abort(); return { cancelled: true }; }
    if (id && this.installQueue?.some((q) => q.id === id)) {
      this.installQueue = this.installQueue.filter((q) => q.id !== id);
      this.bus.emit('models.install.cancelled', { id });
      return { cancelled: true };
    }
    const had = !!this.downloadCtrl;
    this.downloadCtrl?.abort();
    return { cancelled: had };
  }

  /**
   * The command models.install: the yes for one file, then a download in the background queue, one at a
   * time, without switching the model in use (the Models window installs several).
   */
  install(id) {
    const p = resolvePick(String(id || ''));
    if (!p) throw Object.assign(new Error('no such model in the catalog'), { code: 'not_found' });
    this.consent.grant(p, 'models');
    this.installQueue ||= [];
    if (this.isCached(this.home, p)) return { id: p.id, installed: true };
    if (this.installing?.id === p.id || this.installQueue.some((q) => q.id === p.id)) return { id: p.id, queued: true };
    this.installQueue.push({ id: p.id, at: Date.now() });
    this.bus.emit('models.install.queued', { id: p.id, model: p.name, bytes: p.bytes, position: this.installQueue.length });
    this._pumpInstalls();
    return { id: p.id, queued: true, position: this.installQueue.length };
  }

  async _pumpInstalls() {
    if (this.installing || !this.installQueue?.length) return;
    const next = this.installQueue.shift();
    const p = resolvePick(next.id);
    if (!p || this.flags.noDownload) return this._pumpInstalls();
    const ctrl = new AbortController();
    this.installing = { id: p.id, ctrl, received: 0, total: p.bytes };
    this.bus.emit('models.install.started', { id: p.id, model: p.name, bytes: p.bytes, source: p.source });
    const started = Date.now();
    try {
      await downloadModel(p, {
        home: this.home, fetchImpl: this.fetch, signal: ctrl.signal, netRetries: 3,
        onProgress: ({ received, total, bps, part, parts }) => {
          Object.assign(this.installing, { received, total, bps });
          this.bus.live('models.install.progress', { id: p.id, received, total, bps, ...(parts ? { part, parts } : {}) });
        }
      });
      this._installedCache = null;
      this.fresh.add(modelPath(this.home, p));
      this.bus.emit('models.install.finished', { id: p.id, model: p.name, bytes: p.bytes, ms: Date.now() - started });
    } catch (err) {
      this.bus.emit(ctrl.signal.aborted ? 'models.install.cancelled' : 'models.install.failed', { id: p.id, model: p.name, code: err.code || 'io', message: String(err.message || err).slice(0, 300), hint: err.hint, ...dlFacts(err) });
    } finally {
      this.installing = null;
      this._pumpInstalls();
    }
  }

  queueState() {
    return {
      current: this.installing ? { id: this.installing.id, received: this.installing.received, total: this.installing.total } : null,
      waiting: (this.installQueue || []).map((q) => q.id)
    };
  }

  /** Disk use of the model folder: every installed file, the total, and the free space. */
  disk() {
    const dir = modelsDir(this.home);
    let total = 0;
    const files = [];
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!/\.gguf(\.part)?$/i.test(name)) continue;
        const bytes = fs.statSync(path.join(dir, name)).size;
        total += bytes;
        files.push({ file: name, bytes, partial: name.endsWith('.part') });
      }
    } catch { /* no folder yet */ }
    return { dir, total, files, free: diskFree(fs.existsSync(dir) ? dir : this.home) };
  }

  /** Switch to an installed model (or ask for the yes when it is not downloaded). */
  switchTo(id) {
    const p = resolvePick(String(id || ''));
    if (!p) throw Object.assign(new Error('no such model in the catalog'), { code: 'not_found' });
    if (this.isCached(this.home, p)) this.consent.select(p.id);
    this.flags = { ...this.flags, brain: 'local', modelId: p.id, model: undefined };
    this.start();
    return { id: p.id, installed: this.isCached(this.home, p) };
  }

  /**
   * Loads a GGUF file downloaded into the models folder (a Hugging Face download, the first part of a split
   * model): only files under <home>/models, never any path a window sends.
   */
  useFile(file) {
    const root = path.resolve(modelsDir(this.home));
    const p = path.resolve(String(file || ''));
    if (!p.startsWith(root + path.sep) || !/\.gguf$/i.test(p)) throw Object.assign(new Error('only a model file inside the models folder can be used'), { code: 'bad_request' });
    if (!fs.existsSync(p)) throw Object.assign(new Error('the model file is not there'), { code: 'not_found' });
    // A model downloaded from Hugging Face gets its speed test on its first load, like a catalog download.
    if (!this._profile(p)) this.fresh.add(p);
    this.flags = { ...this.flags, brain: 'local', model: p, modelId: undefined, modelUrl: undefined };
    this.start();
    return { path: p, name: path.basename(p) };
  }

  /** Deletes the files of a downloaded model (and any partial download). Not the one in use. */
  async deleteModel(id) {
    const p = resolvePick(String(id || ''));
    if (!p) throw Object.assign(new Error('no such model in the catalog'), { code: 'not_found' });
    const loaded = this.pool?.resident.get(p.id);
    if (loaded?.busy || (!this.pool && this.currentPick?.id === p.id && this.brain)) throw Object.assign(new Error('this model is in use: switch to another one first'), { code: 'conflict' });
    if (loaded) {
      if (this.pool.resident.size <= 1) throw Object.assign(new Error('this is the only loaded model: switch to another one first'), { code: 'conflict' });
      await this.pool._unload(p.id, 'deleted');
    }
    let freed = 0;
    for (const part of modelParts(p)) {
      for (const f of [path.join(modelsDir(this.home), part.file), path.join(modelsDir(this.home), part.file + '.part')]) {
        try { freed += fs.statSync(f).size; fs.rmSync(f, { force: true }); } catch { /* not there */ }
      }
    }
    this.consent.revoke(p.id);
    if (this.consent.data.selected === p.id) this.consent.select(null);
    this.bus.emit('models.deleted', { id: p.id, freed });
    return { id: p.id, freed };
  }

  /** The command `brain.probe`. */
  async probe() {
    const hw = await this.hw();
    const [ollama, lms] = await Promise.all([probeOllama(OLLAMA_URL, this.fetch), probeLmStudio(LMSTUDIO_URL, this.fetch)]);
    const a = await this.analyze();
    const rec = a.recommended;
    const runtime = await findRuntime(this.home);
    const installed = new Set(a.installed);
    const local = [...MODELS.map((m) => asPick(m))];
    for (const id of [rec?.id, ...a.installed]) if (id && !local.some((p) => p.id === id)) local.push(resolvePick(id));
    const options = [
      ...local.filter(Boolean).sort((x, y) => x.bytes - y.bytes).map((m) => ({
        backend: 'local', label: m.name, model: m.id, available: true, bytes: m.bytes, recommended: m.id === rec?.id, license: m.license?.id,
        reason: `${installed.has(m.id) ? 'downloaded' : formatBytes(m.bytes) + ' download'}${runtime ? '' : ', runtime install needed'}`
      })),
      { backend: 'ollama', label: 'Ollama', url: OLLAMA_URL, model: pickServerModel(ollama || []) || undefined, available: !!(ollama && ollama.length), reason: ollama ? (ollama.length ? `${ollama.length} models` : 'no models') : 'not running' },
      { backend: 'lmstudio', label: 'LM Studio', url: LMSTUDIO_URL, model: pickServerModel(lms || []) || undefined, available: !!(lms && lms.length), reason: lms ? (lms.length ? `${lms.length} models` : 'no model loaded') : 'not running' },
      { backend: 'openai', label: 'OpenAI compatible endpoint', available: true, reason: 'needs a URL, a model name and a key' }
    ];
    return { hardware: hw, options, recommended: rec ? { backend: 'local', model: rec.id, label: rec.name, reason: explainText(rec), gpu: rec.where === 'gpu' || rec.where === 'partial', ...(a.warning === 'basic' ? { warning: 'Results with this small model will be basic.' } : {}) } : null };
  }

  cachedModels() {
    const dir = modelsDir(this.home);
    try { return fs.readdirSync(dir).filter((f) => f.endsWith('.gguf')); } catch { return []; }
  }

  /**
   * With automatic rotation on, the loaded model goes into a pool and the scheduler gets the automatic
   * brain, which picks a model per turn by role and task (src/brain/rotation.js). Off: the model itself.
   */
  _rotating(brain, gpu, ctx) {
    if (!this.router.data.auto || !this.currentPick?.quant) { this.pool = null; return brain; }
    const pool = new ModelPool({
      hw: this.hardware || {}, bus: this.bus, log: this.log, maxResident: () => this.router.data.maxResident,
      load: (p, o) => this._loadPick(p, o)
    });
    pool.adopt(this.currentPick, brain, { where: gpu ? 'gpu' : 'cpu', ctx: ctx || this.flags.ctx || contextFor(this.hardware, null, gpu) });
    this.pool = pool;
    let cache = null;
    let cacheAt = 0;
    return createAutoBrain({
      pool, settings: this.router, bus: this.bus, hw: this.hardware || {}, log: this.log,
      defaultCtx: this.flags.ctx || contextFor(this.hardware, null, gpu),
      installed: () => {
        if (!cache || Date.now() - cacheAt > 5000) { cache = this.installedPicks().map((p) => p.id); cacheAt = Date.now(); }
        // A model already loaded can always serve, also when its file lives outside the models folder (a model
        // chosen by path): without this the router saw nothing installed and every answer failed with no_model.
        return [...new Set([...cache, ...pool.resident.keys()])];
      },
      fallback: () => this.consent.data.selected || this.currentPick?.id || null,
      worker: (id) => (this.bus.state.crew || []).find((w) => w.id === id) || null,
      peek: () => this.scheduler.queueState?.().waiting?.[0] || null
    });
  }

  /** Loads one more installed model for the pool (never downloads: the router only picks installed models). */
  async _loadPick(p, { gpu, ctx }) {
    const legacy = MODELS.find((m) => m.file === p.file && (p.files?.length || 1) === 1);
    // A model chosen by path (--model, a file outside the models folder) is not in the cache: reloading it with
    // a longer context read "not downloaded", the pool ended empty and every later turn failed.
    const byPath = this.loaded?.file && this.currentPick?.id === p.id && fs.existsSync(this.loaded.file) ? this.loaded.file : null;
    const file = this.isCached(this.home, p) ? modelPath(this.home, p) : legacy && this.isCached(this.home, legacy) ? modelPath(this.home, legacy) : byPath;
    if (!file) throw Object.assign(new Error(`${p.name} is not downloaded`), { code: 'not_installed' });
    const mod = this.runtimeMod || (await this._runtime())?.mod;
    if (!mod) throw new Error('the local runtime is not available');
    const profile = this._profile(file);
    const tuned = profile ? localOptions(profile.best) : {};
    return this.createLocal({ mod, modelPath: file, name: p.name, contextSize: ctx, id: `local:${p.id}`, cpuCores: this.hardware?.cpu?.cores || null, ...tuned, gpu: tuned.gpu === false ? false : gpu, ...(profile ? { tuned: true } : {}) });
  }

  /** The command models.router.set: automatic on or off, pins per role, overrides per task, models kept loaded. */
  setRouter(patch = {}) {
    const before = this.router.data.auto;
    const data = this.router.set(patch);
    this.bus.emit('models.router.changed', data);
    // Switching automatic on or off swaps the brain the scheduler sees: reload once.
    if (before !== data.auto && this.brain && this.brain.kind === 'local') this.start();
    return data;
  }

  routerState() {
    return { ...this.router.data, resident: this.pool ? this.pool.list() : [], failures: this.brain?.failures || {}, preview: this.routerPreview() };
  }

  /** What each crew member would use now, and why (the Models window shows it). */
  routerPreview() {
    if (!this.brain?.decide) {
      // No local model is loaded yet: what the router would pick among the installed models.
      if (!this.hardware) return [];
      const installed = this.installedPicks().map((p) => p.id);
      if (!installed.length) return [];
      const ctx = this.flags.ctx || contextFor(this.hardware, null, !!this.hardware.gpu);
      const crew = [['mel', 'Mel', 'plan'], ['dev', 'Dev', 'code'], ['designer', 'Designer', 'design'], ['qa', 'QA', 'review'], ['writer', 'Writer', 'write'], ['chat', 'Chat', 'chat']];
      return crew.map(([workerId, name, profile]) => {
        const d = routeTurn({ profile, ctx, hw: this.hardware, installed, pin: this.router.data.pins[workerId] || null, worker: name });
        return { workerId, name, id: d.choice?.id || null, model: d.choice?.name || null, where: d.choice?.where || null, reason: d.reason, why: d.why };
      });
    }
    const crew = (this.bus.state.crew || []).length ? this.bus.state.crew : [{ id: 'mel' }, { id: 'dev' }, { id: 'designer' }, { id: 'qa' }, { id: 'writer' }];
    const rows = crew.map((w) => {
      const d = this.brain.decide({ workerId: w.id, kind: 'job' }, [], { maxTokens: 1024 });
      return { workerId: w.id, name: w.name || w.id, id: d.choice?.id || null, model: d.choice?.name || null, where: d.choice?.where || null, reason: d.reason, why: d.why };
    });
    const chat = this.brain.decide({ workerId: 'mel' }, [], { maxTokens: 600 });
    rows.push({ workerId: 'chat', name: 'Chat', id: chat.choice?.id || null, model: chat.choice?.name || null, where: chat.choice?.where || null, reason: chat.reason, why: chat.why });
    return rows;
  }

  async close() {
    this.downloadCtrl?.abort();
  }
}

/**
 * The smoke hooks read from the environment (never over a flag given on the command line):
 *   HIVEDESK_MODEL_PATH    a GGUF file to load at once (no download, no dialog)
 *   HIVEDESK_MODEL_ID      a catalog pick (qwen2.5-0.5b:Q4_K_M) downloaded with its pinned SHA-256, no dialog
 *   HIVEDESK_MODEL_URL     a GGUF URL; a catalog file, or any file with HIVEDESK_MODEL_SHA256
 *   HIVEDESK_GPU=0         the CPU only;  HIVEDESK_CTX=<tokens> the context size
 * @returns {{ flags: object, source: string | null }}
 */
export function smokeFlags(env = {}, flags = {}) {
  const out = {};
  let source = null;
  const explicit = flags.model || flags.modelId || (flags.brain && flags.brain !== 'local');
  if (!explicit) {
    if (env.HIVEDESK_MODEL_PATH) { out.model = String(env.HIVEDESK_MODEL_PATH); source = 'HIVEDESK_MODEL_PATH'; }
    else if (env.HIVEDESK_MODEL_ID) { out.modelId = String(env.HIVEDESK_MODEL_ID); source = 'HIVEDESK_MODEL_ID'; }
    else if (env.HIVEDESK_MODEL_URL) { out.modelUrl = String(env.HIVEDESK_MODEL_URL); out.modelSha256 = env.HIVEDESK_MODEL_SHA256 || ''; source = 'HIVEDESK_MODEL_URL'; }
    if (source) out.brain = 'local';
  }
  if (flags.gpu === undefined && /^(0|false|off|no|cpu)$/i.test(String(env.HIVEDESK_GPU || ''))) out.gpu = false;
  if (!flags.ctx && Number(env.HIVEDESK_CTX) >= 512) out.ctx = Math.min(131072, Math.floor(Number(env.HIVEDESK_CTX)));
  return { flags: out, source };
}

/**
 * Context size for the local model. A whole source file (a page with its styles, a React component) does
 * not fit next to the prompt in 4096 tokens, so the context grows when the memory allows it:
 *   GPU: 16384 from 22 GB of VRAM, 12288 from 15 GB, 8192 from 7.5 GB, else 4096. On a 6 GB card a 7B model
 *        only fits fully on the GPU with 4096 (with 8192 some layers stay on the CPU and generation drops from
 *        about 11 to under 2 tokens per second, measured on a GTX 1060 6GB).
 *   CPU: 16384 with 31 GB of RAM or more, 8192 with 15 GB or more, else 4096. The KV cache of a 7B model at
 *        8192 tokens is about 0.5 GB and is only used as far as a turn fills it.
 */
export function contextFor(hw, file, gpu) {
  const vram = hw?.gpu?.vramBytes || 0;
  const ram = hw?.ramBytes || 0;
  if (gpu && vram) {
    if (vram >= 22e9) return 16384;
    if (vram >= 15e9) return 12288;
    if (vram >= 7.5e9) return 8192;
    return 4096;
  }
  if (ram >= 31e9) return 16384;
  if (ram >= 15e9) return 8192;
  return 4096;
}

export function bar(name, received, total, bps) {
  const pct = total ? Math.min(100, (received / total) * 100) : 0;
  const width = 24;
  const fill = Math.round((pct / 100) * width);
  const eta = bps > 0 ? Math.round((total - received) / bps) : null;
  const etaText = eta == null ? '' : eta > 90 ? ` ${Math.round(eta / 60)} min left` : ` ${eta} s left`;
  return `${name} [${'#'.repeat(fill)}${'.'.repeat(width - fill)}] ${pct.toFixed(1)}% ${formatBytes(received)} of ${formatBytes(total)}${bps ? ' at ' + formatBytes(bps) + '/s' : ''}${etaText}`;
}
