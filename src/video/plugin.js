// The video plug-in of the engine. It needs the picture engine (src/image/plugin.js returns it) and uses
// the local voice for narration (the voice plug-in's engine, or one made here from the same home).
//
// Commands (local user only):
//   video.status  {}                                   ffmpeg installed?, AI clips available here (and why not), sizes, queue
//   video.install { what: 'ffmpeg' | 'ai', yes? }       without yes: size, source and license of what would download
//   video.make    { scenes: [{ prompt? | imageId?, caption?, seconds? }], narration?, voice?, size?, ai? }
//                 -> { jobId, videoId, estimate } or { refused, rule, message, key } or { needsInstall, what }
//   video.plan    { text, context? }                      a short request as scenes, captions and narration (chat model or rules)
//   video.cancel  { jobId? }
//   video.list    {}
//   video.remove  { id }
// Route: GET /api/video/file?id=<vid_...>[&download=1]   the MP4 (Range requests supported for seeking)
// Live frames: video.progress, video.done, video.error, video.download
import fs from 'node:fs';
import { createVideoEngine, VideoError, VID_RE } from './engine.js';
import { planVideo } from './plan.js';
import { schedulerTurn } from '../image/enhance.js';

const PASS = ['bad_request', 'not_found', 'conflict', 'forbidden', 'timeout', 'unavailable'];

export function registerVideo({ server, engine, CommandErr = VideoError, turn = null }) {
  const wrap = (fn) => async (d) => {
    if (d && typeof d === 'object' && d.as) throw new CommandErr('forbidden', 'videos are made for the person at this computer');
    try {
      const r = await fn(d || {});
      if (r && typeof r === 'object' && 'promise' in r) { const { promise, ...rest } = r; void promise; return rest; }
      return r;
    } catch (err) {
      if (err.code === 'needs_install') return { needsInstall: true, what: err.what || 'ffmpeg', message: String(err.message || err) };
      const e = new CommandErr(PASS.includes(err.code) ? err.code : 'internal', String(err.message || err));
      if (err.reason) e.reason = err.reason;
      throw e;
    }
  };
  server.command('video.status', wrap(() => engine.status()));
  server.command('video.install', wrap((d) => engine.install(d)));
  server.command('video.make', wrap((d) => engine.make(d)));
  server.command('video.plan', wrap((d) => planVideo({ text: d.text, context: d.context, narration: !!d.narration, turn })));
  server.command('video.cancel', wrap((d) => engine.cancel(d)));
  server.command('video.list', wrap(() => engine.list()));
  server.command('video.remove', wrap((d) => engine.remove(d.id)));

  server.route('GET', '/api/video/file', (req, res, url) => {
    const id = url.searchParams.get('id') || '';
    const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    const fail = (st, code) => { res.writeHead(st, { 'content-type': 'application/json', ...head }); res.end(JSON.stringify({ error: { code } })); };
    if (!VID_RE.test(id)) return fail(400, 'bad_request');
    const file = engine.filePath(id);
    if (!file) return fail(404, 'not_found');
    const size = fs.statSync(file).size;
    const disp = url.searchParams.get('download') === '1' ? { 'content-disposition': `attachment; filename="${id}.mp4"` } : {};
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers?.range || '');
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : size - Number(m[2]);
      let end = m[1] && m[2] ? Number(m[2]) : size - 1;
      start = Math.max(0, start); end = Math.min(size - 1, end);
      if (start > end) { res.writeHead(416, { 'content-range': `bytes */${size}`, ...head }); return res.end(); }
      res.writeHead(206, { 'content-type': 'video/mp4', 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', ...head, ...disp });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': size, 'accept-ranges': 'bytes', ...head, ...disp });
    fs.createReadStream(file).pipe(res);
  });
}

/**
 * The plug-in entry. `image` is the picture engine imagePlugin returned; `voice` the voice engine voicePlugin
 * returned (optional: without it a voice engine is made for narration only, from the same home).
 */
export default async function videoPlugin({ bus, scheduler, server, config = {}, image, voice }) {
  if (!config.home || !image) return null;
  let v = voice;
  const speak = async (d) => {
    if (!v) v = (await import('../voice/index.js')).createVoiceEngine({ home: config.home, bus });
    return v.speak(d);
  };
  const engine = createVideoEngine({ home: config.home, bus, image, speak });
  registerVideo({ server, engine, turn: schedulerTurn(scheduler) });
  return engine;
}
