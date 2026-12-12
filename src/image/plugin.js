// The picture plug-in of the engine (same shape as src/voice/index.js voicePlugin).
//
// Commands (local user only):
//   image.status   {}                                        build, models, what is installed, estimates, the queue
//   image.install  { id?, yes? }                             without yes: what would download (size, source, license)
//   image.select   { id }                                    the generation model to use
//   image.generate { prompt, negative?, size?, aspect?, steps?, seed?, count? }   -> { jobId, estimate } or { refused, rule, message, key }
//   image.edit     { mode, imageId? | image?, mask?, prompt?, strength?, grow?, region?, refs?, count?, seed? }
//                  mode 'words': a whole picture edit from plain words (src/image/wordedit.js), the editor when
//                  installed else a close redraw with an automatic mask; the answer has plan { route, kind, mode?, region? }
//   image.enhance  { text, context?, edit?, previous?, withPhoto? }  a sloppy request as a brief and a strong prompt
//                  (the chat model when loaded, else rules) -> { prompt, negative, aspect, brief, source } or { instruction, prompt }
//   image.addManual { id, files: { role: absolutePath } }   files for a model whose license forbids an automatic download
//   image.removeManual { id }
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
import { enhancePrompt, enhanceEdit, schedulerTurn } from './enhance.js';

const PASS = ['virtual_gpu', 'bad_request', 'not_found', 'conflict', 'forbidden', 'timeout', 'unavailable'];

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
export function registerImage({ server, engine, CommandErr = ImageError, turn = null }) {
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
  server.command('image.addManual', wrap((d) => engine.addManual(d)));
  server.command('image.removeManual', wrap((d) => engine.removeManual(d)));
  server.command('image.enhance', wrap((d) => (d.edit
    ? enhanceEdit({ text: d.text, previous: d.previous, withPhoto: !!d.withPhoto, turn })
    : enhancePrompt({ text: d.text, context: d.context, turn }))));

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

/**
 * The plug-in entry: `(await import('./image/plugin.js')).default({ bus, scheduler, server, config: { home } })`.
 * The scheduler is optional: with it the chat model writes the prompts (image.enhance), without it rules do.
 */
export default function imagePlugin({ bus, scheduler, server, config = {} }) {
  if (!config.home) return null;
  const engine = createImageEngine({ home: config.home, bus });
  registerImage({ server, engine, turn: schedulerTurn(scheduler) });
  return engine;
}
