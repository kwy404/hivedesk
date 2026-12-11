// The picture models (models.json) and the choices that depend on the machine: which model fits the
// hardware, which sizes it makes, its defaults, and an honest time estimate.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CATALOG = JSON.parse(fs.readFileSync(path.join(HERE, 'models.json'), 'utf8'));
export const MODELS = CATALOG.models;
export const INPAINT = CATALOG.inpaint;
export const UPSCALERS = CATALOG.upscalers;
/** Instruction editors: "change only this" edits and generation from reference pictures (sd -r). */
export const EDITORS = CATALOG.editors || [];
/** Strong models whose license does not allow an automatic download: the user adds their files by hand. */
export const MANUAL = CATALOG.manual || [];
export const ALL = [...MODELS, ...INPAINT, ...UPSCALERS, ...EDITORS];

export const ASPECTS = ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'];

export const byId = (id) => ALL.find((m) => m.id === id) || null;
export const totalBytes = (m) => m.files.reduce((n, f) => n + f.bytes, 0);

/**
 * The GPU memory the picture engine can count on: dedicated VRAM, or the GPU share of unified memory on
 * Apple Silicon (hardware.js already reports that share). 0 for a CPU only machine.
 */
export function gpuMemory(hw) {
  const g = hw?.gpu;
  if (!g || !g.backend || g.backend === 'cpu') return 0;
  return Number(g.vramBytes) || 0;
}

/** True when the machine holds the model: GPU memory for a GPU model (none needed for a CPU model) and RAM. */
export function fitsMachine(m, hw = {}) {
  const vram = gpuMemory(hw);
  const ram = Number(hw.ramBytes) || 0;
  if (ram && ram < m.minRamBytes) return false;
  return m.minVramBytes ? vram >= m.minVramBytes : true;
}

const REASON = { top: 'top_gpu', strong: 'strong_gpu', mid: 'mid_gpu' };

/**
 * The model for this machine: the highest ranked one that fits. Qwen-Image with 16 GB or more of GPU memory
 * and 32 GB of RAM, Z-Image Turbo with 6 GB, SDXL Lightning with 6 GB and less RAM, the 4 step SD 1.5
 * everywhere else (CPU and small GPUs).
 * @returns {{ model: object, reason: 'top_gpu' | 'strong_gpu' | 'mid_gpu' | 'small_gpu' | 'cpu' }}
 */
export function chooseImageModel(hw = {}) {
  const vram = gpuMemory(hw);
  const ranked = [...MODELS].sort((a, b) => (b.rank || 0) - (a.rank || 0));
  const light = MODELS.find((m) => m.tier === 'light');
  const best = vram ? ranked.find((m) => m.tier !== 'light' && fitsMachine(m, hw)) : null;
  if (best) return { model: best, reason: REASON[best.tier] || 'mid_gpu' };
  return { model: light, reason: vram ? 'small_gpu' : 'cpu' };
}

/**
 * The instruction editor for this machine, or null when none fits (then "change only this" edits fall back
 * to img2img and the window says so).
 * @returns {{ model: object, reason: string } | null}
 */
export function chooseEditor(hw = {}) {
  const vram = gpuMemory(hw);
  if (!vram) return null;
  const m = [...EDITORS].sort((a, b) => (b.rank || 0) - (a.rank || 0)).find((x) => fitsMachine(x, hw));
  return m ? { model: m, reason: REASON[m.tier] || 'mid_gpu' } : null;
}

/**
 * Width and height for a size (the long side for a non square aspect) and an aspect ratio, multiples of 64.
 * @param {number} size 512, 768 or 1024
 * @param {string} aspect one of ASPECTS
 */
export function dimensions(size, aspect = '1:1') {
  const s = [512, 768, 1024].includes(Number(size)) ? Number(size) : 512;
  const [a, b] = (ASPECTS.includes(aspect) ? aspect : '1:1').split(':').map(Number);
  const r64 = (v) => Math.max(256, Math.round(v / 64) * 64);
  if (a === b) return { width: s, height: s };
  // keep about the same number of pixels as the square size, so the time stays close to the square one
  const area = s * s;
  const w = Math.sqrt((area * a) / b);
  return { width: r64(w), height: r64((w * b) / a) };
}

/** How fast this machine is compared with the reference (a mid range CUDA card): a time multiplier. */
export function speedFactor(hw = {}) {
  const g = hw.gpu;
  if (g && g.backend && g.backend !== 'cpu') {
    const vram = Number(g.vramBytes) || 0;
    if (g.backend === 'cuda') return vram >= 16e9 ? 0.5 : vram >= 10e9 ? 0.8 : 1;
    if (g.backend === 'metal') return vram >= 20e9 ? 1.6 : 2.6;
    return 1.8; // Vulkan on AMD or Intel
  }
  const threads = Math.max(1, Number(hw.cpus) || Number(hw.cpu?.threads) || 4);
  const avx = hw.cpu?.avx512 ? 0.8 : hw.cpu?.avx2 === false ? 1.6 : 1;
  // CPU sampling is about 30 to 40 times slower than a mid range GPU on 8 threads
  return 35 * Math.pow(8 / Math.min(threads, 32), 0.75) * avx;
}

/**
 * An honest estimate in seconds, as a range, for one picture. A measured speed of this machine (seconds per
 * step per base pixel count, saved after real runs) replaces the table guess when there is one.
 * @param {object} model
 * @param {object} hw
 * @param {{ width: number, height: number, steps?: number, measured?: { stepSeconds?: number, loadSeconds?: number } | null }} o
 * @returns {{ seconds: number, low: number, high: number, measured: boolean }}
 */
export function estimateSeconds(model, hw, o) {
  const px = (o.width * o.height) / (model.cost.basePixels || 262144);
  const steps = o.steps || model.defaults?.steps || 20;
  const m = o.measured;
  let seconds;
  if (m && m.stepSeconds) {
    seconds = (m.loadSeconds || 0) + steps * m.stepSeconds * px;
  } else {
    const f = speedFactor(hw);
    const step = model.cost.stepSeconds ?? model.cost.tileSeconds ?? 0.1;
    // loading weights does not scale like sampling: disk and memory bound, a few times slower on CPU at most
    seconds = model.cost.loadSeconds * Math.min(f, 3) + steps * step * px * f;
  }
  seconds = Math.max(1, Math.round(seconds));
  const spread = m && m.stepSeconds ? 0.25 : 0.5;
  return { seconds, low: Math.max(1, Math.round(seconds * (1 - spread))), high: Math.round(seconds * (1 + spread)), measured: !!(m && m.stepSeconds) };
}

/** Upscale estimate: tiles of 128 px through ESRGAN. */
export function estimateUpscale(up, hw, { width, height }) {
  const tiles = Math.ceil(width / 128) * Math.ceil(height / 128);
  return estimateSeconds({ ...up, cost: { stepSeconds: up.cost.tileSeconds, loadSeconds: up.cost.loadSeconds, basePixels: 1 } }, hw, { width: 1, height: 1, steps: tiles });
}
