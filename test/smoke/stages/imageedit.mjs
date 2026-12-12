// Smoke stage "imageedit": the picture editor engine of the PACKAGED app (src/image/engine.js edit and upscale,
// the same commands the Imagine editor sends) on a real picture with the real sd.cpp runtime:
//   1. inpaint with a mask (a white square in the middle): the result has the size of the input and the masked
//      area changed clearly more than the rest (mean absolute pixel difference inside vs outside the mask);
//   2. img2img at strength 0.25 and 0.8 from the same seed: both keep the size, the stronger one changed more;
//   3. outpaint 64 px to the right: the result is 64 px wider and the old part still looks like the input;
//   4. upscale with Real-ESRGAN x4 (67 MB, downloaded here when missing): four times larger.
// It reuses the picture model the image stage installed in the same home (and its runtime); when there is none
// it skips (run it with the image stage). A Mac runner skips on the virtual_gpu answer, as the image stage does.
// The pictures are kept in <out>/ for a look by hand.
import fs from 'node:fs';
import path from 'node:path';
import { tools, appFile } from '../lib/stage.mjs';
import { checkPng } from '../lib/validate.mjs';

const SIDE = 256;

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const { decodePng, encodePng } = await import(appFile(ctx, 'src/image/png.js'));
  const detail = {};
  const st = await cmd('image.status');
  if (!st.available) return { skipped: true, detail: { reason: `no picture engine build for this platform (${st.platform})` } };
  const have = (st.models || []).filter((m) => m.installed);
  const model = have.find((m) => m.id === st.model) || have.sort((a, b) => a.bytes - b.bytes)[0];
  if (!st.runtime?.installed || !model) return { skipped: true, detail: { reason: 'no installed picture runtime and model in this home (the image stage installs them)', runtime: !!st.runtime?.installed } };
  await cmd('image.select', { id: model.id });
  detail.model = model.id;
  const steps = model.defaults?.steps || 4;
  const virtual = (err) => /virtual_gpu/.test(`${err.code || ''} ${err.engineMessage || ''} ${err.message}`);

  /** Runs one edit or upscale command and returns { png, img, res } of its first picture. */
  async function run(label, type, data, ms = 900000) {
    const t = Date.now();
    const res = await cmd(type, data, 120000);
    if (res.needsInstall) fail(`${label}: ${type} says something is not installed: ${res.message}`, { res });
    if (res.refused) fail(`${label}: refused a harmless edit (${res.rule})`, { res });
    if (!res.jobId) fail(`${label}: no job id`, { res });
    const images = await ctx.client.waitFor({
      label, ms,
      test: (ty, d) => {
        if (d.jobId !== res.jobId) return null;
        if (ty === 'image.error') throw Object.assign(new Error(`${label}: ${d.code} ${d.message}`), { code: d.code });
        return ty === 'image.done' ? d.images : null;
      },
      poll: async () => {
        const s = await cmd('image.status');
        const busy = s.queue?.running?.jobId === res.jobId || (s.queue?.waiting || []).some((j) => j.jobId === res.jobId);
        if (busy) return null;
        const list = await cmd('image.list', { limit: 5 });
        const fresh = (list.items || []).filter((x) => Date.parse(x.createdAt) >= t - 2000 && x.mode === (type === 'image.upscale' ? 'upscale' : type === 'image.generate' ? 'txt2img' : data.mode));
        if (fresh.length) return fresh;
        throw new Error(`${label}: the job ended without a picture and without an error frame`);
      },
      pollMs: 20000
    });
    const id = images?.[0]?.id;
    if (!id) fail(`${label}: done without a picture id`, { images });
    const png = (await ctx.client.getBytes(`/api/image/file?id=${encodeURIComponent(id)}`)).bytes;
    fs.writeFileSync(path.join(ctx.out, `${label}.png`), png);
    const v = checkPng(png, { width: res.width, height: res.height });
    if (!v.ok) fail(`${label}: not a valid PNG of ${res.width}x${res.height}: ${v.error}`, { res, v });
    ctx.log(`${label}: ${v.width}x${v.height} in ${Math.round((Date.now() - t) / 1000)} s`);
    return { id, png, img: decodePng(png), res, seconds: Math.round((Date.now() - t) / 1000) };
  }

  /* ---------- the input: a generated picture of the gallery, else one made here ---------- */
  const list = (await cmd('image.list', { limit: 50 })).items || [];
  let src = list.find((x) => x.mode === 'txt2img' && x.width === SIDE && x.height === SIDE);
  let input;
  try {
    if (!src) {
      const g = await run('source', 'image.generate', { prompt: 'a white ceramic cup on a wooden table, soft daylight, photo', width: SIDE, height: SIDE, steps, seed: 7 });
      src = { id: g.id };
      input = g.img;
    } else {
      input = decodePng((await ctx.client.getBytes(`/api/image/file?id=${encodeURIComponent(src.id)}`)).bytes);
    }
  } catch (err) {
    if (virtual(err)) return { skipped: true, detail: { ...detail, reason: 'virtual Mac GPU: the app shows its plain message', message: err.message } };
    throw err;
  }
  if (input.width !== SIDE || input.height !== SIDE) fail(`the input picture is ${input.width}x${input.height}, not ${SIDE}x${SIDE}`);
  detail.source = src.id;

  // pixel helpers on RGBA (decodePng gives 4 channels)
  const ch = (img) => img.data.length / (img.width * img.height);
  const diff = (a, b, inside) => {
    let si = 0, ni = 0, so = 0, no = 0;
    const ca = ch(a), cb = ch(b);
    for (let y = 0; y < a.height; y++) {
      for (let x = 0; x < a.width; x++) {
        const pa = (y * a.width + x) * ca, pb = (y * b.width + x) * cb;
        const d = (Math.abs(a.data[pa] - b.data[pb]) + Math.abs(a.data[pa + 1] - b.data[pb + 1]) + Math.abs(a.data[pa + 2] - b.data[pb + 2])) / 3;
        if (inside(x, y)) { si += d; ni++; } else { so += d; no++; }
      }
    }
    return { inside: ni ? si / ni : 0, outside: no ? so / no : 0 };
  };
  const r2 = (v) => Math.round(v * 100) / 100;
  const problems = [];

  /* ---------- 1. inpaint with a mask ---------- */
  const m0 = SIDE / 4, m1 = (SIDE * 3) / 4;
  const inMask = (x, y) => x >= m0 && x < m1 && y >= m0 && y < m1;
  const mask = Buffer.alloc(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) { const p = (y * SIDE + x) * 4; const v = inMask(x, y) ? 255 : 0; mask[p] = v; mask[p + 1] = v; mask[p + 2] = v; mask[p + 3] = 255; }
  const maskUrl = `data:image/png;base64,${Buffer.from(encodePng({ width: SIDE, height: SIDE, data: mask, channels: 4 })).toString('base64')}`;
  fs.writeFileSync(path.join(ctx.out, 'mask.png'), Buffer.from(maskUrl.split(',')[1], 'base64'));
  let inp;
  try {
    inp = await run('inpaint', 'image.edit', { mode: 'inpaint', imageId: src.id, mask: maskUrl, prompt: 'a bright red apple', strength: 0.9, steps, seed: 11 });
  } catch (err) {
    if (virtual(err)) return { skipped: true, detail: { ...detail, reason: 'virtual Mac GPU: the app shows its plain message', message: err.message } };
    throw err;
  }
  if (inp.img.width !== SIDE || inp.img.height !== SIDE) problems.push(`inpaint: ${inp.img.width}x${inp.img.height}, not ${SIDE}x${SIDE}`);
  else {
    const d = diff(input, inp.img, inMask);
    detail.inpaint = { seconds: inp.seconds, model: inp.res.model, insideDiff: r2(d.inside), outsideDiff: r2(d.outside) };
    if (!(d.inside > 12)) problems.push(`inpaint: the masked area barely changed (mean ${r2(d.inside)})`);
    if (!(d.inside > d.outside * 1.5)) problems.push(`inpaint: the masked area changed ${r2(d.inside)}, the rest ${r2(d.outside)}: not clearly more`);
  }

  /* ---------- 2. img2img strength ---------- */
  const all = () => true;
  const low = await run('img2img-0.25', 'image.edit', { mode: 'img2img', imageId: src.id, prompt: 'a cup in watercolor', strength: 0.25, steps, seed: 21 });
  const high = await run('img2img-0.8', 'image.edit', { mode: 'img2img', imageId: src.id, prompt: 'a cup in watercolor', strength: 0.8, steps, seed: 21 });
  for (const [k, r] of [['low', low], ['high', high]]) if (r.img.width !== SIDE || r.img.height !== SIDE) problems.push(`img2img ${k}: ${r.img.width}x${r.img.height}`);
  if (low.img.width === SIDE && high.img.width === SIDE) {
    const dl = diff(input, low.img, all).inside, dh = diff(input, high.img, all).inside;
    detail.img2img = { lowDiff: r2(dl), highDiff: r2(dh), seconds: low.seconds + high.seconds };
    if (!(dh > dl)) problems.push(`img2img: strength 0.8 changed ${r2(dh)}, strength 0.25 changed ${r2(dl)}: the stronger edit must change more`);
  }

  /* ---------- 3. outpaint ---------- */
  const out = await run('outpaint', 'image.edit', { mode: 'outpaint', imageId: src.id, grow: { right: 64 }, prompt: 'the rest of the wooden table', steps, seed: 31 });
  detail.outpaint = { width: out.img.width, height: out.img.height, seconds: out.seconds };
  if (out.img.width !== SIDE + 64 || out.img.height !== SIDE) problems.push(`outpaint: ${out.img.width}x${out.img.height}, not ${SIDE + 64}x${SIDE}`);
  else {
    // the kept part (left of the new strip, away from the feathered seam) stays close to the input
    const crop = { width: SIDE, height: SIDE, data: Buffer.alloc(SIDE * SIDE * 4) };
    const whole = Buffer.from(out.img.data.buffer, out.img.data.byteOffset, out.img.data.length);
    for (let y = 0; y < SIDE; y++) whole.copy(crop.data, y * SIDE * 4, y * out.img.width * 4, y * out.img.width * 4 + SIDE * 4);
    const kept = diff(input, crop, (x) => x < SIDE - 32).inside;
    detail.outpaint.keptDiff = r2(kept);
    if (!(kept < 40)) problems.push(`outpaint: the original part changed by ${r2(kept)} (mean), it should stay`);
  }

  /* ---------- 4. upscale ---------- */
  const up = (st.upscalers || []).sort((a, b) => a.bytes - b.bytes)[0];
  if (!up) problems.push('image.status lists no upscaler');
  else {
    if (!up.installed) {
      const t = Date.now();
      const inst = await cmd('image.install', { id: up.id, yes: true });
      if (!inst.installed) {
        await ctx.client.waitFor({
          label: 'upscaler install', ms: 600000,
          test: (ty, d) => {
            if (ty !== 'image.download' || d.id !== up.id) return null;
            if (d.error) throw new Error(`the upscaler download failed: ${d.code} ${d.error}`);
            return d.done ? true : null;
          },
          poll: async () => ((await cmd('image.status')).upscalers || []).find((x) => x.id === up.id)?.installed || null,
          pollMs: 10000
        });
      }
      detail.upscalerInstallSeconds = Math.round((Date.now() - t) / 1000);
    }
    const u = await run('upscale', 'image.upscale', { imageId: src.id });
    detail.upscale = { model: up.id, width: u.img.width, height: u.img.height, seconds: u.seconds };
    if (u.img.width !== SIDE * 4 || u.img.height !== SIDE * 4) problems.push(`upscale: ${u.img.width}x${u.img.height}, not ${SIDE * 4}x${SIDE * 4}`);
  }

  if (problems.length) fail(`${problems.length} picture editor problems: ${problems.join(' | ')}`, { ...detail, problems });
  return { ok: true, detail };
}
