// The picture plug-in of the engine (same shape as src/voice/index.js voicePlugin).
//
// Commands (local user only):
//   image.status   {}                                        build, models, what is installed, estimates, the queue
//   image.install  { id?, yes? }                             without yes: what would download (size, source, license)
//   image.select   { id }                                    the generation model to use
//   image.generate { prompt, negative?, size?, aspect?, steps?, seed?, count? }   -> { jobId, estimate } or { refused, rule, message, key }
//   image.edit     { mode, imageId? | image?, mask?, prompt?, strength?, grow?, count?, seed? }
//   image.upscale  { imageId? | image? }
//   image.cancel   { jobId? }
//   image.list     { limit?, offset? }                       the gallery, newest first
//   image.remove   { id }
// Route: GET /api/image/file?id=<id>[&download=1]           the PNG (or its metadata with &meta=1)
// Live frames: image.progress { jobId, index, count, phase, step, steps, fraction }, image.done { jobId, images },
//              image.error { jobId, code, message }, image.download { id, received, total, bps, done?, error? }
import fs from 'node:fs';
import { createImageEngine, ImageError } from './engine.js';
import { validId } from './gallery.js';

const PASS = ['bad_request', 'not_found', 'conflict', 'forbidden', 'timeout', 'unavailable'];

/** Strips the in-process promise from a job answer before it goes to the window. */
const plain = (r) => {
  if (!r || typeof r !== 'object') return r;
  const { promise, ...rest } = r;
  void promise;
  return rest;
};

function localOnly(d) {
  if (d && typeof d === 'object' && d.as) throw new ImageError('forbidden', 'pictures are made for the person at this computer');
}

/** Registers the image commands and the file route on a server ({ command, route }). */
export function registerImage({ server, engine, CommandErr = ImageError }) {
  const wrap = (fn) => async (d) => {
    localOnly(d);
    try { return plain(await fn(d || {})); } catch (err) {
      // not installed yet is an answer the window acts on (it opens the install card), not a failure
      if (err.code === 'needs_install') return { needsInstall: true, message: String(err.message || err), ...(err.id ? { id: err.id } : {}) };
      const code = PASS.includes(err.code) ? err.code : 'internal';
      const e = new CommandErr(code, String(err.message || err));
      if (err.code) e.reason = err.code;
      throw e;
    }
  };
  server.command('image.status', wrap(() => engine.status()));
  server.command('image.install', wrap((d) => engine.install(d)));
  server.command('image.select', wrap((d) => engine.select(d)));
  server.command('image.generate', wrap((d) => engine.generate(d)));
  server.command('image.edit', wrap((d) => engine.edit(d)));
  server.command('image.upscale', wrap((d) => engine.upscale(d)));
  server.command('image.cancel', wrap((d) => engine.cancel(d)));
  server.command('image.list', wrap((d) => engine.list(d)));
  server.command('image.remove', wrap((d) => engine.remove(d.id)));

  server.route('GET', '/api/image/file', (req, res, url) => {
    const id = url.searchParams.get('id') || '';
    const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    if (!validId(id)) { res.writeHead(400, { 'content-type': 'application/json', ...head }); return res.end('{"error":{"code":"bad_request"}}'); }
    if (url.searchParams.get('meta') === '1') {
      const rec = engine.get(id);
      res.writeHead(rec ? 200 : 404, { 'content-type': 'application/json; charset=utf-8', ...head });
      return res.end(JSON.stringify(rec || { error: { code: 'not_found' } }));
    }
    const file = engine.filePath(id);
    if (!file) { res.writeHead(404, { 'content-type': 'application/json', ...head }); return res.end('{"error":{"code":"not_found"}}'); }
    const st = fs.statSync(file);
    res.writeHead(200, {
      'content-type': 'image/png', 'content-length': st.size, ...head,
      ...(url.searchParams.get('download') === '1' ? { 'content-disposition': `attachment; filename="${id}.png"` } : {})
    });
    fs.createReadStream(file).pipe(res);
  });
}

/** The plug-in entry: `(await import('./image/plugin.js')).default({ bus, server, config: { home } })`. */
export default function imagePlugin({ bus, server, config = {} }) {
  if (!config.home) return null;
  const engine = createImageEngine({ home: config.home, bus });
  registerImage({ server, engine });
  return engine;
}
