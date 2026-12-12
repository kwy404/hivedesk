// Local brain: node-llama-cpp with a GGUF file. Every schema becomes a grammar, so even small models
// always answer with a valid tool call.
import fs from 'node:fs';
import os from 'node:os';
import { simplifySchema, validate, extractJson } from './schema.js';
import { availableMemory } from './hardware.js';

/** Size of a GGUF file, adding the other parts of a split model (name-00001-of-00003.gguf). */
export function fileSize(file) {
  let total = 0;
  try { total = fs.statSync(file).size; } catch { return 0; }
  const m = file.match(/^(.*-)(\d{5})-of-(\d{5})\.gguf$/i);
  if (m) {
    total = 0;
    for (let i = 1; i <= Number(m[3]); i++) {
      try { total += fs.statSync(`${m[1]}${String(i).padStart(5, '0')}-of-${m[3]}.gguf`).size; } catch { /* missing part */ }
    }
  }
  return total;
}

/**
 * Available RAM needed before a load. On a discrete GPU the weights go to VRAM, so only the runtime and its
 * buffers stay in RAM; on the CPU (and on Apple unified memory) the weights, the KV cache of the context and
 * the runtime. The KV cache grows with the context and roughly with the size of the model (about 64 KB per
 * token for a 7B model in f16). The old rule asked for 4 GB free even for a 0.4 GB model and 2.5 GB with a
 * GPU, which most laptops with a browser open (and every Mac, whose os.freemem() is tiny) never had.
 * @param {number} fileBytes
 * @param {boolean} gpu
 * @param {{ ctx?: number, unified?: boolean }} [o]
 */
export function ramNeeded(fileBytes, gpu, o = {}) {
  const ctx = Number(o.ctx) || 4096;
  const kv = ctx * 65536 * Math.min(1.5, Math.max(0.15, (fileBytes || 0) / 4.5e9));
  if (gpu && !o.unified) return Math.round(0.6e9);
  return Math.round((fileBytes || 0) + kv + 0.4e9);
}

/**
 * The CPU threads of a model that runs on the CPU when no speed profile says otherwise. The runtime's own
 * default takes every logical CPU; with the window, the browser and the engine also wanting one, its threads
 * wait on each other (measured on 4 thread CI machines: 0.1 to 1.7 tokens per second with all 4, 12 to 44
 * with 3), so answers timed out and crew tasks failed. One logical CPU stays free, and no more threads than
 * physical cores (hyper threads do not add speed to the evaluation).
 * @param {{ logical?: number, cores?: number | null }} [o]
 */
export function cpuThreads(o = {}) {
  const logical = Math.max(1, Math.floor(Number(o.logical) || os.cpus().length || 1));
  if (logical <= 2) return logical;
  const cores = Math.floor(Number(o.cores) || 0);
  return Math.max(1, Math.min(logical - 1, cores > 0 ? Math.max(cores, Math.min(logical - 1, 3)) : logical - 1));
}

/** The reply limit when the caller gives none: half the context, between 1024 and 8192 tokens. */
export function defaultMaxTokens(contextSize = 4096) {
  return Math.max(1024, Math.min(8192, Math.floor((contextSize || 4096) / 2)));
}

export class MemoryError extends Error {
  constructor(message, hint) {
    super(message);
    this.code = 'no_memory';
    this.hint = hint;
  }
}

/**
 * GPU first: as many layers on the GPU as fit next to the context (fitContext), weights memory mapped,
 * and a free RAM check before anything is loaded, so a model never pushes the machine into swap.
 * @param {{
 *   mod: any,                      the imported node-llama-cpp module
 *   modelPath: string,
 *   gpu?: boolean,                 false forces the CPU
 *   contextSize?: number,          default 4096
 *   gpuLayers?: 'max' | number,    every layer on the GPU, or an exact count, instead of the fitted count
 *   id?: string, name?: string,
 *   minGpuShare?: number,          fail (so the caller can fall back) when fewer layers than this share fit on the GPU; default 0.5
 *   freeMem?: () => number,
 *   onLoadProgress?: (p: number) => void,
 *   sequences?: number,            KV cache slots: 1 shares one cache; 2 or more keep the crew in slot 0 and give
 *                                  each chat (options.cacheKey) its own slot, so the prefix of a conversation is
 *                                  reused across its turns instead of evaluated again
 *   flashAttention?: boolean,      default on where supported; the context is created again without it when it fails
 *   draftModelPath?: string,       a small model of the same family for speculative decoding
 *   promptLookup?: boolean,        n-gram speculation from the prompt when there is no draft model (code and edits)
 *   kvCacheType?: 'f16'|'q8_0'|'q4_0'  KV cache type (src/brain/tune picks it), f16 by default
 *   threads?: number,              CPU threads of the evaluation (the auto-tuner's measured best); on the CPU cpuThreads() by default
 *   cpuCores?: number | null,      physical cores (src/brain/hardware.js), for that default
 *   mmap?: boolean,                memory map the weights (the auto-tuner may turn it off); default as described below
 *   tuned?: boolean                the options come from a saved speed profile (reported by info())
 * }} opts
 */
export async function createLocalBrain(opts) {
  const { getLlama, LlamaChat, LlamaLogLevel } = opts.mod;
  const gpuWanted = opts.gpu !== false;
  const ctxSize = opts.contextSize || 4096;
  const fileBytes = fileSize(opts.modelPath);
  const free = (opts.freeMem || availableMemory)();
  const need = ramNeeded(fileBytes, gpuWanted, { ctx: ctxSize, unified: !!opts.unified });
  if (free < need) {
    throw new MemoryError(`Not enough free RAM to load the model: ${(free / 1e9).toFixed(1)} GB free, ${(need / 1e9).toFixed(1)} GB needed.`,
      'Close some apps and press Retry, or use a smaller model, or Ollama or LM Studio.');
  }
  // Prebuilt binaries only (build: 'never'): building llama.cpp from source needs a compiler and CMake that a
  // normal PC does not have, and it used to run for many minutes before failing while the chat waited.
  let llama;
  try {
    try {
      llama = await getLlama({ gpu: gpuWanted ? 'auto' : false, logLevel: LlamaLogLevel?.error ?? 'error', build: 'never' });
    } catch (err) {
      // macOS ships only the Metal build (no CPU-only binary): CPU then means that build with 0 GPU layers.
      if (gpuWanted || !/NoBinaryFound/i.test(`${err?.name} ${err?.message}`)) throw err;
      llama = await getLlama({ gpu: 'auto', logLevel: LlamaLogLevel?.error ?? 'error', build: 'never' });
    }
  } catch (err) {
    throw Object.assign(new Error(`${gpuWanted ? 'the GPU build' : 'the CPU build'} of the local runtime did not start: ${String(err?.message || err).slice(0, 300)}`),
      { code: gpuWanted ? 'no_gpu' : 'runtime_broken' });
  }
  if (gpuWanted && !llama.gpu) {
    await llama.dispose?.();
    throw Object.assign(new Error('no GPU backend (CUDA, Vulkan or Metal) could be loaded'), { code: 'no_gpu' });
  }
  const nSeq = Math.max(1, Math.min(8, Math.floor(Number(opts.sequences) || 1)));
  const exactLayers = Number.isInteger(opts.gpuLayers) && opts.gpuLayers >= 0 ? opts.gpuLayers : null;
  let model;
  try {
    model = await llama.loadModel({
      modelPath: opts.modelPath,
      // 'max' puts every layer on the GPU (a small model on a 6 GB card); the default fits them next to the context.
      // A number is the count the auto-tuner measured as fastest on this machine.
      gpuLayers: gpuWanted ? (opts.gpuLayers === 'max' ? 'max' : exactLayers ?? { fitContext: { contextSize: ctxSize, ...(nSeq > 1 ? { sequences: nSeq } : {}) } }) : 0,
      // On the GPU the weights are read once and uploaded, so nothing stays in RAM (measured: 0.45 GB resident
      // for the 3B, against 2.4 GB with a memory map that keeps the file pages). On the CPU they are memory
      // mapped, not copied. Apple unified memory maps the file too.
      useMmap: typeof opts.mmap === 'boolean' ? opts.mmap : !gpuWanted || !!opts.unified,
      onLoadProgress: opts.onLoadProgress
    });
  } catch (err) {
    await llama.dispose?.();
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), { code: loadErrorCode(err, gpuWanted) });
  }
  const totalLayers = (model.fileInfo?.architectureMetadata?.block_count ?? 0) + 1;
  if (gpuWanted && exactLayers == null && totalLayers > 1 && model.gpuLayers < totalLayers * (opts.minGpuShare ?? 0.5)) {
    const got = model.gpuLayers;
    await model.dispose();
    await llama.dispose?.();
    throw Object.assign(new Error(`only ${got} of ${totalLayers} layers fit on the GPU`), { code: 'vram' });
  }
  // A measured count (the speed test) wins; on the CPU the safe default above, on a GPU the runtime's choice.
  const onCpu = !gpuWanted || model.gpuLayers === 0;
  const threads = Number.isInteger(opts.threads) && opts.threads > 0 ? opts.threads : onCpu ? cpuThreads({ cores: opts.cpuCores }) : undefined;
  const { context, flash, kvCacheType } = await createContextWithFallback(model, { contextSize: ctxSize, sequences: nSeq, flashAttention: opts.flashAttention !== false, kvCacheType: opts.kvCacheType, threads });
  const draft = await loadDraft(llama, opts, { contextSize: ctxSize, sequences: nSeq, gpu: gpuWanted });
  const slots = [];
  for (let i = 0; i < nSeq; i++) {
    let tokenPredictor;
    if (draft && opts.mod.DraftSequenceTokenPredictor) {
      try { tokenPredictor = new opts.mod.DraftSequenceTokenPredictor(draft.context.getSequence(), { minTokens: 0, maxTokens: 16, minConfidence: 0.6 }); } catch { tokenPredictor = undefined; }
    }
    // prompt lookup (n-gram) speculation when there is no draft model: an edit repeats much of the file in
    // the prompt, so the next tokens are often found there (src/fastcode/flags.js turns it on for code)
    if (!tokenPredictor && opts.promptLookup && opts.mod.InputLookupTokenPredictor) {
      try { tokenPredictor = new opts.mod.InputLookupTokenPredictor({ patternLength: { min: 2 }, predictionLength: { max: 12 } }); } catch { tokenPredictor = undefined; }
    }
    slots.push({ seq: context.getSequence(tokenPredictor ? { tokenPredictor } : undefined), key: i === 0 ? '' : null, used: 0 });
  }
  const sequence = slots[0].seq;
  const grammars = new Map();
  const backend = llama.gpu || 'cpu';
  const name = opts.name || opts.modelPath.split(/[\\/]/).pop();

  async function grammarFor(schema) {
    const key = JSON.stringify(schema);
    if (!grammars.has(key)) grammars.set(key, await llama.createGrammarForJsonSchema(simplifySchema(schema)));
    return grammars.get(key);
  }

  function toHistory(messages) {
    const history = [];
    for (const m of messages) {
      if (m.role === 'system') history.push({ type: 'system', text: m.content });
      else if (m.role === 'user') history.push({ type: 'user', text: m.content });
      else history.push({ type: 'model', response: [m.content] });
    }
    history.push({ type: 'model', response: [] });
    return history;
  }

  /** The KV slot of a cache key (the chat id): its own slot when it had one, else the least recently used. */
  function slotFor(key) {
    const k = String(key || '');
    if (slots.length === 1 || !k) return slots[0];
    let s = slots.find((x) => x.key === k);
    if (!s) {
      s = slots.slice(1).sort((a, b) => a.used - b.used)[0];
      s.key = k;
    }
    s.used = Date.now();
    return s;
  }

  let busy = false;
  const brain = {
    id: opts.id || 'local',
    label: `Local: ${name}`,
    kind: 'local',
    info: () => ({
      backend: 'local', model: name, gpu: backend, gpuLayers: model.gpuLayers, totalLayers, contextSize: context.contextSize,
      fileBytes, sequences: nSeq, flashAttention: flash, kvCacheType, draft: draft ? draft.name : null, promptLookup: !draft && !!opts.promptLookup && !!opts.mod.InputLookupTokenPredictor,
      threads: brain.threads(), mmap: model.useMmap ?? (typeof opts.mmap === 'boolean' ? opts.mmap : !gpuWanted || !!opts.unified), tuned: !!opts.tuned,
      ...(Number.isFinite(context.memoryUsage?.vram) ? { contextVram: context.memoryUsage.vram } : {})
    }),
    async chat(messages, options = {}) {
      if (busy) throw new Error('the local brain is busy');
      busy = true;
      const started = Date.now();
      const slot = slotFor(options.cacheKey);
      const seq = slot.seq;
      const cachedBefore = Array.isArray(seq.contextTokens) ? seq.contextTokens.length : null;
      const meter = seq.tokenMeter?.getState?.() || { usedInputTokens: 0, usedOutputTokens: 0 };
      const chat = new LlamaChat({ contextSequence: seq, autoDisposeSequence: false });
      const clock = streamClock(started);
      let thought = '';
      try {
        const grammar = options.schema ? await grammarFor(options.schema) : undefined;
        // The reply budget: what the caller asked for, else half the context (a whole file fits; 1024 tokens
        // used to cut a page or a component in the middle).
        const maxTokens = options.maxTokens ?? defaultMaxTokens(context.contextSize || ctxSize);
        const res = await chat.generateResponse(toHistory(messages), {
          grammar,
          maxTokens,
          temperature: options.temperature ?? 0.2,
          signal: options.signal,
          stopOnAbortSignal: !!options.keepPartial,
          ...thinkingBudget(options),
          onTextChunk: (t) => { clock.tick(); options.onToken?.(t); },
          onResponseChunk: (chunk) => {
            if (chunk?.type !== 'segment' || chunk.segmentType !== 'thought' || !chunk.text) return;
            clock.tick();
            thought += chunk.text;
            options.onThought?.(chunk.text);
          }
        });
        const text = res.response;
        const after = seq.tokenMeter?.getState?.() || meter;
        const completionTokens = after.usedOutputTokens - meter.usedOutputTokens;
        const out = {
          text,
          promptTokens: after.usedInputTokens - meter.usedInputTokens,
          completionTokens,
          ms: Date.now() - started,
          model: name,
          ...clock.stats(completionTokens),
          ...(thought ? { thought } : {}),
          ...(cachedBefore != null ? { cachedTokens: cachedBefore } : {}),
          ...(res.metadata?.stopReason === 'abort' ? { stopped: true } : {})
        };
        if (options.schema) {
          let json;
          try { json = grammar.parse(text); } catch { json = extractJson(text); }
          const cut = out.completionTokens >= maxTokens || res.metadata?.stopReason === 'maxTokens';
          const errors = json === undefined ? [cut ? `the answer was cut off at the reply limit of ${maxTokens} tokens` : 'not JSON'] : validate(options.schema, json);
          if (errors.length) {
            const err = new Error(`the model answer did not match the schema: ${errors[0]}`);
            err.code = 'invalid_json';
            // The text so far: the worker saves a file that was cut off and lets the model continue it.
            err.text = text;
            if (cut || json === undefined) err.truncated = true;
            throw err;
          }
          out.json = json;
        }
        return out;
      } finally {
        chat.dispose({ disposeSequence: false });
        busy = false;
      }
    },
    /**
     * Evaluates the start of a conversation (the system prompt and the turns so far) into its KV slot while the
     * person types, so the answer starts sooner. Best effort: false when the runtime cannot or the brain is busy.
     */
    async warm(messages, options = {}) {
      if (busy || !Array.isArray(messages) || !messages.length) return false;
      busy = true;
      const seq = slotFor(options.cacheKey).seq;
      const chat = new LlamaChat({ contextSequence: seq, autoDisposeSequence: false });
      try {
        if (typeof chat.loadChatAndCompleteUserMessage !== 'function') return false;
        const history = toHistory(messages).slice(0, -1);
        await chat.loadChatAndCompleteUserMessage(history, { initialUserPrompt: '', maxTokens: 0 });
        return true;
      } catch {
        return false;
      } finally {
        chat.dispose({ disposeSequence: false });
        busy = false;
      }
    },
    /** The runtime's own VRAM numbers (src/compute/probe.js uses them when nothing else measured free VRAM). */
    async vramState() {
      try { return await llama.getVramState(); } catch { return null; }
    },
    /** Threads the evaluation uses now, when the runtime reports it. */
    threads() {
      const t = context.currentThreads ?? context.idealThreads;
      return Number.isFinite(t) && t > 0 ? t : null;
    },
    /**
     * Caps the threads of every evaluation (a CPU job of a peer, src/compute/worker.js) and returns the
     * function that restores the previous cap. Null when this runtime has no thread cap.
     */
    limitThreads(n) {
      if (!('maxThreads' in llama)) return null;
      const before = llama.maxThreads;
      try { llama.maxThreads = Math.max(1, Math.floor(n)); } catch { return null; }
      return () => { try { llama.maxThreads = before; } catch { /* disposed */ } };
    },
    async close() {
      try { await context.dispose(); } catch { /* ignore */ }
      if (draft) {
        try { await draft.context.dispose(); } catch { /* ignore */ }
        try { await draft.model.dispose(); } catch { /* ignore */ }
      }
      try { await model.dispose(); } catch { /* ignore */ }
      try { await llama.dispose(); } catch { /* ignore */ }
    }
  };
  brain.backend = backend;
  return brain;
}

/**
 * What a failed model load means for the person: the file is damaged (download it again), the memory ran
 * out (a smaller model), or the GPU refused it (the same model on the CPU).
 */
export function loadErrorCode(err, gpu) {
  const m = String(err?.message || err);
  if (err?.code === 'no_memory' || /out of memory|failed to allocate|cudaMalloc|ErrorOutOfDeviceMemory|ENOMEM|too large for the available/i.test(m)) return gpu ? 'vram' : 'no_memory';
  if (/unknown (model )?architecture/i.test(m)) return 'unsupported';
  if (/magic|invalid (gguf|file)|not a gguf|tensor .* (data|size)|corrupt|unexpected end|truncat|failed to read/i.test(m)) return 'bad_file';
  return gpu ? 'no_gpu' : 'load_failed';
}

/**
 * The thinking budget of a turn for the runtime: reasoning off gives thinking models no thought tokens,
 * reasoning on caps them at the plan's budget; left out, the model does what its template says.
 * @param {{ reasoning?: boolean, budget?: number }} options
 */
export function thinkingBudget(options = {}) {
  if (options.reasoning === false) return { budgets: { thoughtTokens: 0 } };
  if (options.reasoning === true) return { budgets: { thoughtTokens: Math.max(1, Math.floor(Number(options.budget) || 2048)) } };
  return {};
}

/**
 * Time to the first token and tokens per second of one streamed answer.
 * @param {number} started epoch ms when the turn began
 * @param {() => number} [now]
 */
export function streamClock(started, now = Date.now) {
  let first = 0;
  return {
    tick() { if (!first) first = now(); },
    stats(tokens) {
      const end = now();
      const ttftMs = first ? first - started : null;
      const gen = first ? Math.max(1, end - first) : 0;
      const tps = first && tokens > 1 ? Math.round(((tokens - 1) / (gen / 1000)) * 10) / 10 : null;
      return { ttftMs, tps };
    }
  };
}

/** KV cache types the runtime takes, by the llama.cpp names the tuner uses. */
export const KV_TYPES = { f16: 'F16', q8_0: 'Q8_0', q4_0: 'Q4_0' };

/**
 * A context with flash attention, created again without it when the model or the backend refuses it.
 * kvCacheType 'q8_0' or 'q4_0' quantizes the KV cache (half or a quarter of the memory); it is only asked for
 * when the auto-tuner verified it on this machine (the runtime marks it experimental), and a refusal falls back
 * to the default f16 cache.
 */
export async function createContextWithFallback(model, { contextSize, sequences = 1, flashAttention = true, kvCacheType = 'f16', threads }) {
  const base = { contextSize, ...(sequences > 1 ? { sequences } : {}), ...(threads ? { threads } : {}) };
  const kv = KV_TYPES[kvCacheType] && kvCacheType !== 'f16' ? { experimentalKvCacheKeyType: KV_TYPES[kvCacheType], experimentalKvCacheValueType: KV_TYPES[kvCacheType] } : null;
  const tries = [];
  // A quantized V cache needs flash attention, so the quantized try always has it on.
  if (kv) tries.push({ opts: { ...base, ...kv, flashAttention: true }, flash: true, kv: kvCacheType });
  // 'auto': on where the model and the backend support it (node-llama-cpp ignores it elsewhere).
  if (flashAttention) tries.push({ opts: { ...base, flashAttention: 'auto' }, flash: 'auto', kv: 'f16' });
  for (const t of tries) {
    try {
      const context = await model.createContext(t.opts);
      return { context, flash: context.flashAttention ?? t.flash, kvCacheType: t.kv };
    } catch { /* the next, simpler try */ }
  }
  return { context: await model.createContext(base), flash: false, kvCacheType: 'f16' };
}

/** The draft model for speculative decoding, or null when none is set or it does not load (never fatal). */
async function loadDraft(llama, opts, { contextSize, sequences, gpu }) {
  if (!opts.draftModelPath || !opts.mod?.DraftSequenceTokenPredictor) return null;
  try {
    const model = await llama.loadModel({ modelPath: opts.draftModelPath, gpuLayers: gpu ? 'max' : 0, useMmap: !gpu });
    const context = await model.createContext({ contextSize, ...(sequences > 1 ? { sequences } : {}) });
    return { model, context, name: opts.draftModelPath.split(/[\\/]/).pop() };
  } catch {
    return null;
  }
}
