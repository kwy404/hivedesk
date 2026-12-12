#!/usr/bin/env node
// A stand in for the stable-diffusion.cpp program in the tests: reads the same arguments, prints loading
// and sampling bars the way sd does (rewritten with "\r"), and writes a small PNG to -o.
//   FAKE_SD_STEP_MS  time per step (default 5)
//   FAKE_SD_FAIL     print an error line and exit 1
//   FAKE_SD_OOM_GPU  the same, unless the run keeps the weights in RAM (--offload-to-cpu)
//   FAKE_SD_LOG      append the arguments (JSON, one line per run) to this file
import fs from 'node:fs';
import { encodePng } from '../../src/image/png.js';

const args = process.argv.slice(2);
const get = (flag, d) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : d; };
if (process.env.FAKE_SD_LOG) fs.appendFileSync(process.env.FAKE_SD_LOG, JSON.stringify(args) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stepMs = Number(process.env.FAKE_SD_STEP_MS || 5);
const out = get('-o');
const mode = get('-M', 'img_gen');

process.stderr.write("[I] loading model from 'fake.gguf' --- model.cpp:120\n");
for (let i = 1; i <= 4; i++) process.stdout.write(`  |${'='.repeat(i * 10)}>${' '.repeat(40 - i * 10)}| ${i}/4 - 900.00MB/s\r`);
process.stdout.write('\n');
if (process.env.FAKE_SD_FAIL || (process.env.FAKE_SD_OOM_GPU && !process.argv.includes('--offload-to-cpu'))) {
  process.stderr.write('[E] fake failure: could not allocate the buffer --- ggml.c:1\n');
  process.exit(1);
}
let width = Number(get('-W', 64));
let height = Number(get('-H', 64));
if (mode === 'upscale') {
  process.stderr.write('[I] upscaling from (64 x 64) to (256 x 256) --- upscaler.cpp:40\n');
  for (let i = 1; i <= 3; i++) { await sleep(stepMs); process.stdout.write(`  |${'='.repeat(i * 15)}>| ${i}/3 - 0.20s/it\r`); }
  width = 256;
  height = 256;
} else {
  const steps = Number(get('--steps', 4));
  process.stderr.write('[I] sampling using euler method --- denoiser.hpp:10\n');
  for (let i = 1; i <= steps; i++) { await sleep(stepMs); process.stdout.write(`  |${'='.repeat(Math.round((i / steps) * 50))}| ${i}/${steps} - 0.50s/it\r`); }
  process.stdout.write('\n');
  process.stderr.write('[I] decoding 1 latents --- stable-diffusion.cpp:900\n');
}
const w = Math.min(width, 64);
const h = Math.min(height, 64);
const data = Buffer.alloc(w * h * 4, 200);
if (out) fs.writeFileSync(out, encodePng({ width: w, height: h, data }));
process.stderr.write(`[I] save result image to '${out}' --- main.cpp:500\n`);
process.exit(0);
