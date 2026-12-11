// The vision model catalog (models.json) and the choice by hardware: a small model for weak machines,
// a 4B class model for a mid GPU or a strong CPU, an 8B class model when a GPU has enough memory.
// On a machine without a usable GPU the images are made smaller and the answers are slower (said in the UI).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CATALOG = JSON.parse(fs.readFileSync(path.join(HERE, 'models.json'), 'utf8'));
export const VISION_MODELS = CATALOG.models;

/** @param {string} id */
export function visionModelById(id) {
  return VISION_MODELS.find((m) => m.id === id) || null;
}

/** Total bytes of a model (weights plus the image projector). */
export function modelBytes(m) {
  return m.files.reduce((n, f) => n + f.bytes, 0);
}

/** The language model file and the image projector file (mmproj) of a catalog entry. */
export function modelFiles(m) {
  return { model: m.files.find((f) => f.role === 'model'), mmproj: m.files.find((f) => f.role === 'mmproj') };
}

/** Image settings by device class: longest side in pixels (the UI scales down to it) and the image token cap. */
export const IMAGE = Object.freeze({
  weak: { maxSide: 768, maxTokens: 256, ctx: 8192 },
  cpu: { maxSide: 1024, maxTokens: 512, ctx: 12288 },
  gpu: { maxSide: 1536, maxTokens: 1024, ctx: 16384 }
});

const GPU_BACKENDS = new Set(['cuda', 'metal', 'vulkan', 'rocm', 'hip']);

/**
 * The vision model for this machine.
 * @param {{ gpu?: { vramBytes?: number, backend?: string, unified?: boolean } | null, ramBytes?: number, cpus?: number }} hw
 * @returns {{ model: object, device: 'gpu' | 'cpu', weak: boolean, slow: boolean, image: { maxSide: number, maxTokens: number, ctx: number }, reason: string }}
 */
export function chooseVisionModel(hw = {}) {
  const gpu = hw.gpu && GPU_BACKENDS.has(String(hw.gpu.backend || '').toLowerCase()) ? hw.gpu : null;
  const vram = gpu ? Number(gpu.vramBytes) || 0 : 0;
  const ram = Number(hw.ramBytes) || 0;
  const cpus = Number(hw.cpus) || 0;
  const pick = (id, device, weak, reason) => ({
    model: visionModelById(id),
    device,
    weak,
    slow: device === 'cpu',
    image: weak ? IMAGE.weak : device === 'gpu' ? IMAGE.gpu : IMAGE.cpu,
    reason
  });
  if (vram >= 8e9) return pick('qwen3vl-8b', 'gpu', false, 'gpu_large');
  if (vram >= 4.5e9) return pick('qwen3vl-4b', 'gpu', false, 'gpu_medium');
  if (ram >= 12e9 && cpus >= 6) return pick('qwen3vl-4b', 'cpu', false, 'cpu_strong');
  const weak = ram < 8e9 || (cpus > 0 && cpus <= 4);
  return pick('smolvlm2-2b', 'cpu', weak, weak ? 'cpu_weak' : 'cpu');
}

/**
 * At most `max` images, evenly spread, the first and the last always kept (a long recording on a small context).
 * @template T
 * @param {T[]} list
 * @param {number} max
 * @returns {T[]}
 */
export function spread(list, max) {
  if (list.length <= max) return list.slice();
  if (max <= 1) return list.slice(0, Math.max(0, max));
  const out = [];
  for (let i = 0; i < max; i++) out.push(list[Math.round((i * (list.length - 1)) / (max - 1))]);
  return out;
}

/** How many images fit the context next to the text (about 1500 tokens for the prompt and 1024 for the answer). */
export function imagesThatFit(ctx, perImage, reserve = 2600) {
  return Math.max(1, Math.floor((ctx - reserve) / Math.max(1, perImage)));
}
