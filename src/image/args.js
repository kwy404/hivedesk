// The command line of stable-diffusion.cpp for every mode (pure, unit tested):
//   txt2img     prompt to picture
//   img2img     a picture plus a prompt, --strength says how much may change
//   inpaint     img2img inside a mask (white = repaint); the inpainting model when it is installed
//   outpaint    inpaint on a bigger canvas (the engine builds the canvas and the mask, see png.js)
//   variations  img2img with a low strength and a new seed
//   instruct    an instruction editor (Qwen-Image-Edit, FLUX.2 klein): the pictures go in as references (-r),
//               the prompt says what to change, everything else stays (also: a new picture from references)
//   upscale     -M upscale with an ESRGAN model
//   video       -M vid_gen with Wan2.1 (src/video uses it on capable GPUs)

export const MODES = ['txt2img', 'img2img', 'inpaint', 'outpaint', 'variations', 'instruct', 'upscale', 'video'];
export const MAX_REFS = 4;
/** Families whose text encoder is a language model (--llm) next to a split diffusion model and VAE. */
export const LLM_FAMILIES = ['zimage', 'qwen', 'qwen-edit', 'flux2'];
export const MAX_PROMPT = 2000;

/** The file of a role in a resolved model ({ role -> path }). */
const need = (paths, role) => {
  if (!paths[role]) throw Object.assign(new Error(`the model has no ${role} file`), { code: 'bad_model' });
  return paths[role];
};

const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const clampNum = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** The prompt sent to sd: the LoRA tag the model needs in front, control characters removed. */
export function promptFor(model, prompt) {
  const clean = String(prompt || '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').slice(0, MAX_PROMPT).trim();
  const lora = model?.defaults?.lora;
  return lora ? `<lora:${lora}:1> ${clean}`.trim() : clean;
}

/**
 * @param {{
 *   mode: string, model: object, paths: Record<string,string>, output: string,
 *   prompt?: string, negative?: string, width?: number, height?: number, steps?: number, cfg?: number, seed?: number,
 *   sampler?: string, scheduler?: string, init?: string, mask?: string, strength?: number,
 *   upscaler?: string, threads?: number, loraDir?: string, vaeTiling?: boolean, frames?: number, fps?: number,
 *   refs?: string[], offload?: boolean
 * }} o
 * @returns {string[]}
 */
export function buildSdArgs(o) {
  if (!MODES.includes(o.mode)) throw Object.assign(new Error(`unknown mode ${o.mode}`), { code: 'bad_request' });
  const args = [];
  if (o.mode === 'upscale') {
    if (!o.init) throw Object.assign(new Error('upscale needs an input picture'), { code: 'bad_request' });
    args.push('-M', 'upscale', '--upscale-model', o.upscaler || need(o.paths || {}, 'upscaler'), '-i', o.init, '-o', o.output);
    if (o.threads) args.push('-t', String(clampInt(o.threads, 1, 256, 4)));
    return args;
  }
  const m = o.model;
  const d = m.defaults || {};
  const p = o.paths || {};
  if (o.mode === 'video') args.push('-M', 'vid_gen');
  // the model files, by family
  if (m.family === 'flux' || m.family === 'flux-kontext') {
    args.push('--diffusion-model', need(p, 'diffusion'), '--vae', need(p, 'vae'), '--clip_l', need(p, 'clip_l'), '--t5xxl', need(p, 't5xxl'));
  } else if (LLM_FAMILIES.includes(m.family)) {
    args.push('--diffusion-model', need(p, 'diffusion'), '--vae', need(p, 'vae'), '--llm', need(p, 'llm'));
    if (p.llm_vision) args.push('--llm_vision', p.llm_vision);
  } else if (m.family === 'wan') {
    args.push('--diffusion-model', need(p, 'diffusion'), '--vae', need(p, 'vae'), '--t5xxl', need(p, 't5xxl'));
  } else {
    args.push('-m', need(p, 'model'));
    if (p.vae) args.push('--vae', p.vae);
  }
  if (d.lora) args.push('--lora-model-dir', o.loraDir || need({ loraDir: p.loraDir }, 'loraDir'));
  args.push('-p', promptFor(m, o.prompt));
  const neg = String(o.negative ?? d.negative ?? '').slice(0, MAX_PROMPT).trim();
  // a distilled model at CFG 1 ignores the negative prompt: leave it out
  const cfg = clampNum(o.cfg, 0, 30, d.cfg ?? 7);
  if (neg && cfg > 1) args.push('-n', neg);
  args.push('--cfg-scale', String(cfg));
  args.push('--steps', String(clampInt(o.steps, 1, 150, d.steps ?? 20)));
  const sampler = o.sampler || d.sampler;
  if (sampler) args.push('--sampling-method', sampler);
  const scheduler = o.scheduler || d.scheduler;
  if (scheduler) args.push('--scheduler', scheduler);
  if (d.flowShift) args.push('--flow-shift', String(d.flowShift));
  if (d.modelArgs) args.push('--model-args', String(d.modelArgs));
  args.push('-W', String(clampInt(o.width, 64, 2048, 512)), '-H', String(clampInt(o.height, 64, 2048, 512)));
  args.push('-s', String(clampInt(o.seed, 0, 2 ** 31 - 1, 42)));
  if (o.mode === 'img2img' || o.mode === 'variations' || o.mode === 'inpaint' || o.mode === 'outpaint') {
    if (!o.init) throw Object.assign(new Error(`${o.mode} needs an input picture`), { code: 'bad_request' });
    args.push('-i', o.init);
    const def = o.mode === 'variations' ? 0.35 : o.mode === 'inpaint' || o.mode === 'outpaint' ? (m.defaults?.strength ?? 0.75) : (d.strength ?? 0.6);
    args.push('--strength', String(clampNum(o.strength, 0.05, 1, def)));
  }
  if (o.mode === 'inpaint' || o.mode === 'outpaint') {
    if (!o.mask) throw Object.assign(new Error(`${o.mode} needs a mask`), { code: 'bad_request' });
    args.push('--mask', o.mask);
  }
  if (o.mode === 'instruct') {
    const refs = Array.isArray(o.refs) ? o.refs.filter(Boolean) : [];
    if (!refs.length) throw Object.assign(new Error('instruct needs at least one reference picture'), { code: 'bad_request' });
    if (!m.maxRefs) throw Object.assign(new Error(`${m.name} does not take reference pictures`), { code: 'bad_request' });
    for (const r of refs.slice(0, Math.min(MAX_REFS, m.maxRefs))) args.push('-r', r);
  }
  if (o.mode === 'video') {
    args.push('--video-frames', String(clampInt(o.frames, 5, 161, 33)), '--fps', String(clampInt(o.fps, 4, 30, 16)));
  }
  if (o.vaeTiling) args.push('--vae-tiling');
  if (o.offload ?? d.offload) args.push('--offload-to-cpu');
  if (o.threads) args.push('-t', String(clampInt(o.threads, 1, 256, 4)));
  args.push('-o', o.output);
  return args;
}
