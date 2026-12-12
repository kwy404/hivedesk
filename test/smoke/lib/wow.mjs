// Helpers of the wow smoke stages (test/smoke/stages/wow-*.mjs), on top of lib/stage.mjs and lib/speech.mjs:
//   postRaw(ctx, path, bytes, type)  -> { status, json } a raw body POST with the engine token (uploads, recordings)
//   ensureVision(ctx, log)           -> { model } the picture reader, installed after the same yes the app asks for;
//                                       the smallest model (SmolVLM 256M, about 280 MB) when none is installed yet
//   ensureFfmpeg(ctx, log)           -> { installed } ffmpeg of the video tools, downloaded when missing
//   waitItem(ctx, get, o)            -> polls get() until the item is done or failed
import http from 'node:http';
import { engineToken } from './speech.mjs';

export function postRaw(ctx, p, body, type = 'application/octet-stream', timeoutMs = 600000) {
  return engineToken(ctx).then((token) => new Promise((resolve, reject) => {
    const base = new URL(ctx.baseUrl);
    const req = http.request({ host: base.hostname, port: base.port, path: p, method: 'POST', headers: { 'content-type': type, 'content-length': body.length, ...(token ? { authorization: `Bearer ${token}` } : {}) } }, (res) => {
      const c = [];
      res.on('data', (d) => c.push(d));
      res.on('end', () => {
        const buf = Buffer.concat(c);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch { json = null; }
        resolve({ status: res.statusCode, json, text: buf.toString('utf8').slice(0, 400) });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`POST ${p}: no answer after ${timeoutMs / 1000} s`)));
    req.end(body);
  }));
}

const cmdOf = (ctx) => (type, data = {}, ms = 120000) => ctx.client.command(type, data, { timeoutMs: ms });

export async function ensureVision(ctx, log = () => {}) {
  const cmd = cmdOf(ctx);
  let st = await cmd('vision.status', {});
  if (st.ready) return { model: st.model?.id || st.model, downloaded: false };
  await ctx.client.connect();
  const id = 'smolvlm-256m';
  await cmd('vision.select', { id }).catch(() => {});
  const t0 = Date.now();
  await cmd('vision.install', { yes: true, id });
  await ctx.client.waitFor({
    label: 'picture reader download', ms: 25 * 60 * 1000, pollMs: 5000,
    test: (type, d) => {
      if (type !== 'vision.download') return null;
      if (d.error) throw Object.assign(new Error(`the picture reader download failed: ${d.code || ''} ${d.error}`), { code: d.code });
      return null;
    },
    poll: async () => ((await cmd('vision.status', {})).ready ? true : null)
  });
  st = await cmd('vision.status', {});
  log(`picture reader ${st.model?.id || id} ready in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  return { model: st.model?.id || id, downloaded: true };
}

export async function ensureFfmpeg(ctx, log = () => {}) {
  const cmd = cmdOf(ctx);
  let st = await cmd('studio.status', {});
  if (st.ffmpeg?.installed) return { installed: true, downloaded: false };
  if (!st.ffmpeg?.available) return { installed: false, reason: `no ffmpeg build for ${process.platform}-${process.arch}` };
  await ctx.client.connect();
  const inst = await cmd('studio.install', { yes: true });
  if (!inst.installed) {
    await ctx.client.waitFor({
      label: 'ffmpeg download', ms: 20 * 60 * 1000, pollMs: 5000,
      test: (type, d) => {
        if (type !== 'video.download' || d.id !== 'ffmpeg') return null;
        if (d.error) throw new Error(`the ffmpeg download failed: ${d.code || ''} ${d.error}`);
        return d.done ? true : null;
      },
      poll: async () => ((await cmd('studio.status', {})).ffmpeg?.installed ? true : null)
    });
  }
  st = await cmd('studio.status', {});
  log('ffmpeg ready');
  return { installed: !!st.ffmpeg?.installed, downloaded: true };
}

/** Polls get() (an item with state) until it is 'done' or 'error'; returns the item. */
export async function waitItem(ctx, get, { ms = 30 * 60 * 1000, label = 'item', every = 4000, log = () => {} } = {}) {
  const end = Date.now() + ms;
  let last = '';
  for (;;) {
    const it = await get();
    const phase = it?.progress ? `${it.progress.phase} ${it.progress.done || 0}/${it.progress.total || 0}` : it?.state;
    if (phase !== last) { log(`${label}: ${phase}`); last = phase; }
    if (it?.state === 'done' || it?.state === 'error') return it;
    if (Date.now() > end) throw Object.assign(new Error(`${label}: not finished after ${Math.round(ms / 60000)} min (last: ${phase})`), { code: 'timeout' });
    await new Promise((r) => setTimeout(r, every));
  }
}
