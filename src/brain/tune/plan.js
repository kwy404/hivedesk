// Where a GGUF model would run on this machine and how fast, before it is downloaded or loaded: dense
// models split layers between the GPU and the CPU; Mixture-of-Experts models keep attention and the shared
// layers on the GPU and the expert tensors in RAM (llama.cpp --n-cpu-moe); a quantized KV cache makes long
// contexts fit; weights beyond RAM stream from the disk through mmap. Pure (no I/O) except the inputs.
//
// Speed is memory bound: every token reads the active weights once, so the time per token is the sum, per
// memory, of the bytes read there over its useful bandwidth (docs/dev/local-inference-research.md).
import { budgets, gpuBandwidth, cpuBandwidth, cpuComputeCap, cpuCores } from '../catalog/recommend.js';
import { GPU_EFF, CPU_EFF, RUNTIME_RESERVE } from '../catalog/estimate.js';
import { diskBandwidth } from './disk.js';

/** Share of quality kept per quantization (llama.cpp perplexity and KL divergence tables, rounded). */
export const QUANT_KEEP = {
  IQ1_S: 0.55, IQ1_M: 0.62, IQ2_XXS: 0.7, IQ2_XS: 0.74, IQ2_S: 0.76, IQ2_M: 0.78, Q2_K: 0.8, Q2_K_S: 0.79, Q2_K_L: 0.81,
  IQ3_XXS: 0.86, IQ3_XS: 0.89, IQ3_S: 0.9, IQ3_M: 0.91, Q3_K_S: 0.885, Q3_K_M: 0.92, Q3_K_L: 0.93,
  IQ4_XS: 0.96, IQ4_NL: 0.965, Q4_0: 0.955, Q4_1: 0.962, Q4_K_S: 0.96, Q4_K_M: 0.97, Q4_K_L: 0.972,
  Q5_0: 0.978, Q5_1: 0.98, Q5_K_S: 0.98, Q5_K_M: 0.985, Q5_K_L: 0.986, Q6_K: 0.995, Q6_K_L: 0.996, Q8_0: 1, BF16: 1, F16: 1, F32: 1
};

/** The quantization named in a file name ("Qwen3-30B-A3B-UD-IQ2_M.gguf" -> { quant: 'IQ2_M', dynamic: true }). */
export function quantOf(name) {
  const base = String(name || '').split('/').pop().replace(/-\d{5}-of-\d{5}\.gguf$/i, '').replace(/\.gguf$/i, '');
  const m = /(?:^|[-_.])(I?Q\d(?:_[0-9A-Z]+)*|BF16|F16|F32)(?:_XL)?$/i.exec(base) || /(?:^|[-_.])(I?Q\d(?:_[0-9A-Z]+)*|BF16|F16|F32)(?:[-_.]|$)/i.exec(base);
  if (!m) return { quant: null, dynamic: false };
  let quant = m[1].toUpperCase();
  const xl = /_XL$/i.test(base);
  // unsloth "Q4_K_XL" files are Q4_K_M with key tensors kept higher.
  if (quant.endsWith('_XL')) quant = quant.slice(0, -3);
  if (xl && /^Q\d_K$/.test(quant)) quant += '_M';
  return { quant, dynamic: /(^|[-_.])UD[-_.]/i.test(base) || xl };
}

/** Quality kept by a quantization, a little more for the "dynamic" imatrix files (UD, _XL) that keep key tensors higher. */
export function quantKeep(quant, dynamic = false) {
  const k = QUANT_KEEP[String(quant || '').toUpperCase()] ?? 0.9;
  return Math.min(1, k + (dynamic ? 0.012 : 0));
}

/** Parameters in billions from a name ("Qwen3-30B-A3B" -> { params: 30, active: 3 }). */
export function paramsFromName(name) {
  const s = String(name || '');
  const a = /(?:^|[-_.])A(\d+(?:\.\d+)?)B(?:[-_.]|$)/i.exec(s);
  const p = /(?:^|[-_.x])(\d+(?:\.\d+)?)B(?:[-_.]|$)/i.exec(s.replace(/(?:^|[-_.])A\d+(?:\.\d+)?B/i, ''));
  const e = /(\d+)x(\d+(?:\.\d+)?)B/i.exec(s);
  if (e) return { params: Number(e[1]) * Number(e[2]) * 0.8, active: a ? Number(a[1]) : null };
  return { params: p ? Number(p[1]) : null, active: a ? Number(a[1]) : null };
}

const KV_SCALE = { f16: 1, q8_0: 0.53, q4_0: 0.28 };
const KV_KEEP = { f16: 1, q8_0: 0.97, q4_0: 0.85 };
/** Of the active weights of an MoE model, the share that is attention, embeddings and shared experts (read every token). */
const MOE_SHARED = 0.45;
const COMPUTE = 0.45e9;
/** MoE tokens cost more than their bytes alone: routing and many small matrix products (about 0.6 of the dense rate). */
const MOE_EFF = 0.6;

export const VERDICTS = ['fast', 'good', 'slow', 'too_slow'];
export function verdictOf(tps) {
  return tps >= 15 ? 'fast' : tps >= 6 ? 'good' : tps >= 2 ? 'slow' : 'too_slow';
}

/**
 * The model as the planner sees it.
 * @param {{ name?: string, bytes: number, params?: number|null, activeParams?: number|null, shape?: any }} m
 */
export function modelFacts(m) {
  const fromName = paramsFromName(m.name);
  const shape = m.shape || {};
  // Bits per weight cannot be below 1 or above 32: guess params from the size when nothing names them.
  const params = m.params || fromName.params || m.bytes / 0.6e9;
  let active = m.activeParams || fromName.active || null;
  const moe = !!(shape.moe || (active && active < params * 0.6));
  // About 5% of an MoE model's weights are attention and embeddings; the rest are experts, of which expertsUsed run.
  if (moe && !active && shape.experts && shape.expertsUsed) active = params * (0.05 + 0.95 * shape.expertsUsed / shape.experts);
  if (!active) active = params;
  const kvPerToken = shape.kvBytesPerToken || Math.round(params * 16e3 + 20e3);
  return { params, active, moe, kvPerToken, layers: shape.layers || Math.max(16, Math.round(12 + params * 0.9)), bytes: m.bytes };
}

/**
 * Plans one file on this machine.
 * @param {{ name?: string, bytes: number, params?: number, activeParams?: number, shape?: any }} model
 * @param {any} hw detectHardware()
 * @param {{ ctx?: number, disk?: 'ssd'|'hdd'|'unknown', measuredTps?: number|null, kv?: 'f16'|'q8_0'|'q4_0'|null, useGpu?: boolean, noMoeSplit?: boolean }} [o]
 */
export function planModel(model, hw, o = {}) {
  const ctx = o.ctx || 8192;
  const f = modelFacts(model);
  const b = budgets({ ...hw, useGpu: o.useGpu === false ? false : hw.useGpu });
  const gpuBw = gpuBandwidth(b.gpu) * (b.gpu?.backend === 'vulkan' ? GPU_EFF * 0.7 : GPU_EFF);
  const cpuBw = cpuBandwidth(hw) * CPU_EFF;
  const diskBw = diskBandwidth(o.disk || 'unknown');
  const cap = cpuComputeCap(hw, f.active);
  const activeBytes = f.bytes * (f.active / f.params);
  const shared = f.moe ? Math.min(f.bytes, activeBytes * MOE_SHARED) : 0;
  const experts = f.bytes - shared;
  const activeExperts = Math.max(0, activeBytes - shared);
  const kvTypes = o.kv ? [o.kv] : ['f16', 'q8_0', 'q4_0'];
  const options = [];
  for (const kv of kvTypes) {
    const kvBytes = f.kvPerToken * ctx * KV_SCALE[kv];
    const overhead = kvBytes + COMPUTE + RUNTIME_RESERVE;
    if (b.gpu && !b.unified && b.vram > overhead + 0.3e9) {
      const room = b.vram - overhead;
      // noMoeSplit: the in-process runtime cannot keep experts in RAM apart from the layers (no tensor overrides).
      if (f.moe && room >= shared && !o.noMoeSplit) {
        // Shared layers on the GPU, then as many layers' experts as fit; the rest of the experts in RAM.
        const gpuExpertShare = Math.min(1, (room - shared) / Math.max(1, experts));
        const cpuBytes = experts * (1 - gpuExpertShare);
        const overflow = Math.max(0, cpuBytes - b.cpuRam);
        const cpuActive = activeExperts * (1 - gpuExpertShare);
        const t = (shared + activeExperts * gpuExpertShare) / gpuBw + (cpuActive * (1 - overflow / Math.max(1, cpuBytes))) / cpuBw + (cpuActive * (overflow / Math.max(1, cpuBytes))) / diskBw;
        const nCpuMoe = gpuExpertShare >= 1 ? 0 : Math.min(f.layers, Math.ceil(f.layers * (1 - gpuExpertShare)));
        options.push(option({ moe: f.moe, where: gpuExpertShare >= 1 ? 'gpu' : 'moe_split', kv, t, cap: gpuExpertShare >= 1 ? Infinity : cap / Math.max(0.05, 1 - gpuExpertShare), vram: shared + experts * gpuExpertShare + overhead, ram: Math.min(cpuBytes, b.cpuRam) + 0.6e9, overflow, config: { ngl: 'all', nCpuMoe, kv, flash: true, ctx } }));
      } else {
        const g = Math.max(0, Math.min(1, room / f.bytes));
        const cpuBytes = f.bytes * (1 - g);
        const overflow = Math.max(0, cpuBytes - b.cpuRam);
        const t = (f.bytes * g) / gpuBw + (cpuBytes - overflow) / cpuBw + overflow / diskBw;
        const ngl = Math.floor(f.layers * g);
        options.push(option({ moe: f.moe, where: g >= 1 ? 'gpu' : 'partial', kv, t: f.moe ? t * (f.active / f.params) : t, cap: g >= 1 ? Infinity : cap / Math.max(0.05, 1 - g), vram: f.bytes * g + overhead, ram: Math.min(cpuBytes, b.cpuRam) + 0.6e9, overflow, config: { ngl: g >= 1 ? 'all' : ngl, nCpuMoe: 0, kv, flash: true, ctx } }));
      }
    }
    // The CPU alone (or unified memory, where the GPU reads the same RAM).
    const pool = b.unified ? b.vram : b.cpuRam;
    const bw = b.unified ? gpuBw : cpuBw;
    const need = f.bytes + kvBytes + COMPUTE;
    const overflow = Math.max(0, need - pool);
    const readBytes = f.moe ? activeBytes : f.bytes;
    const t = (readBytes * (1 - overflow / need)) / bw + (readBytes * (overflow / need)) / diskBw;
    options.push(option({ moe: f.moe, where: b.unified ? 'gpu' : 'cpu', kv, t, cap: b.unified ? Infinity : cap, vram: b.unified ? Math.min(need, pool) : 0, ram: b.unified ? 0 : Math.min(need, pool), overflow, config: { ngl: b.unified ? 'all' : 0, nCpuMoe: 0, kv, flash: true, ctx } }));
  }
  // Best: no streaming from disk first, then the fastest, then the lightest KV cache type changes.
  // A quantized KV cache costs a little quality: it is taken only when it buys real speed or the fit.
  const score = (x) => x.tps * KV_KEEP[x.config.kv];
  options.sort((x, y) => (x.overflow > 0) - (y.overflow > 0) || score(y) - score(x) || KV_SCALE[y.config.kv] - KV_SCALE[x.config.kv]);
  const best = options[0];
  const tps = o.measuredTps > 0 ? o.measuredTps : best.tps;
  const warnings = [];
  if (best.overflow > 0) warnings.push(o.disk === 'hdd' ? 'hdd_stream' : 'streams_from_disk');
  else if (o.disk === 'hdd' && f.bytes > 4e9) warnings.push('hdd_load');
  if (verdictOf(tps) === 'too_slow') warnings.push('too_slow');
  if (f.moe && best.where === 'moe_split') warnings.push('moe_offload');
  if (best.config.kv !== 'f16') warnings.push('kv_quantized');
  return {
    where: best.where, tps: Math.round(tps * 10) / 10, measured: o.measuredTps > 0, verdict: verdictOf(tps),
    ramBytes: Math.round(best.ram), vramBytes: Math.round(best.vram), streamBytes: Math.round(best.overflow),
    moe: f.moe, params: Math.round(f.params * 10) / 10, activeParams: Math.round(f.active * 10) / 10,
    config: { ...best.config, threads: cpuCores(hw), mmap: true, engine: f.moe && best.where === 'moe_split' ? 'llama-server' : 'any' },
    warnings
  };
}

function option({ where, kv, t, cap, vram, ram, overflow, config, moe }) {
  const tps = Math.min(t > 0 ? (moe ? MOE_EFF : 1) / t : 0, cap);
  return { where, kv, tps: Math.round(tps * 10) / 10, vram, ram, overflow, config };
}

/**
 * Ranks the files of a repository for this machine: the best quality that still writes at a usable speed
 * without streaming from the disk, else the fastest. Measured speeds (the auto-tuner) replace estimates.
 * @param {{ name: string, bytes: number, quant?: string, dynamic?: boolean, shape?: any }[]} variants
 * @param {any} hw
 * @param {{ ctx?: number, disk?: string, measured?: Record<string, number>, minTps?: number, params?: number, activeParams?: number, noMoeSplit?: boolean }} [o]
 */
export function rankVariants(variants, hw, o = {}) {
  const minTps = o.minTps ?? 6;
  const rows = variants.map((v) => {
    const q = v.quant ? { quant: v.quant, dynamic: !!v.dynamic } : quantOf(v.name);
    const plan = planModel({ name: v.name, bytes: v.bytes, shape: v.shape, params: o.params, activeParams: o.activeParams }, hw, { ctx: o.ctx, disk: o.disk, measuredTps: o.measured?.[v.name], noMoeSplit: o.noMoeSplit });
    return { ...v, quant: q.quant, dynamic: q.dynamic, keep: quantKeep(q.quant, q.dynamic), plan };
  });
  const usable = (r) => r.plan.streamBytes === 0 && r.plan.tps >= minTps && r.keep >= 0.7;
  rows.sort((a, b) => usable(b) - usable(a) || (usable(a) ? b.keep - a.keep || b.plan.tps - a.plan.tps : b.plan.tps - a.plan.tps));
  return rows.map((r, i) => ({ ...r, recommended: i === 0 && (usable(r) || r.plan.verdict !== 'too_slow') }));
}
