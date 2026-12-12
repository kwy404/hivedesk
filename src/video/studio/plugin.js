// The video editor's plug-in: commands and file routes for the editor window (ui/video-studio) and the smoke test.
//
// Commands (local user only):
//   studio.status {}                                       ffmpeg, what it can write, presets with safe zones, tools available, queue
//   studio.install { yes? }                                ffmpeg through the video maker (size and license first without yes)
//   studio.media.add { name, bytes } | { path } | { imageId } | { videoId } | { generate: { kind: 'tone', seconds, frequency?, gaps? } }  -> media
//   studio.media.list {} -> { items }     studio.media.remove { id }
//   studio.project.new { preset?, name? } -> { project }   studio.project.save { project } -> { id }
//   studio.project.open { id } -> { project }               studio.project.list {} -> { projects }   studio.project.remove { id }
//   studio.export { project | id, preset?, format?: mp4|webm|mov, reframe?: crop|fit|blur, range? } -> { jobId, estimate, warnings, ... }
//   studio.exports {} -> { items }      studio.export.remove { id }      studio.export.probe { id } -> { duration, width, height, hasAudio }      studio.cancel { jobId? }      studio.reveal {}
//   studio.silences { project, clipId, noise?, min?, pad? } -> { project, removed, cuts }
//   studio.captions { project, clipId, lang?, style? } -> { project, cues, srt }
//   studio.transcript { project, clipId, lang? } -> { words, text }     studio.cut { project, clipId, keep } -> { project }
//   studio.reframe { project, preset } -> { project, focus }
//   studio.voiceover { text, lang?, voice? } -> { media }   studio.image { prompt, aspect? } -> { media }
//   studio.cover { project, t?, title?, preset? } -> export record (JPG)   studio.social { project, networks, lang? } -> { posts, source }
//   studio.probe { id } -> media
//   studio.analyze { project | id, clipId?, transcript?, captions?, lang? } -> { project (markers), clipId, analysis, timeline: { shots, beats, silences, highlights, fillers, speakers } }
//   studio.edit.prompt { project | id, clipId?, prompt, lang? } -> { project, plan, applied, skipped: [{ op, reason }], source }
//   studio.broll { project | id, prompt, at?, seconds? } -> { project, media, clipId } | { needsInstall, what: 'image' }
//   studio.style { mediaId } -> { pacing, bpm, color } (a reference read for its style only)
//   studio.gpu { fresh? } -> { listed, working, encoders } (GPU encoders listed by ffmpeg and those that really encode here)
//   studio.export also takes encoder: cpu|auto|nvenc|qsv|amf|videotoolbox|vaapi (CPU fallback) and loudness: a platform or LUFS
// Routes: GET /api/studio/media?id=&v=proxy|thumb|strip (Range), GET /api/studio/export?id=[&download=1] (Range),
//         POST /api/studio/upload?name= (raw body), GET /api/studio/lib/model.js, presets.js, render.js, captions.js, effects.js, edits.js, scopes.js, shortcuts.js (shared with the window)
// Live frames: studio.progress, studio.done, studio.error, studio.media
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioEngine, StudioError } from './engine.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PASS = ['bad_request', 'not_found', 'conflict', 'forbidden', 'timeout', 'unavailable'];
const TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', '3gp': 'video/3gpp',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac',
  ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', cube: 'text/plain' };

/** Sends a file with Range support (the video element seeks with Range requests). */
export function sendFile(req, res, file, { download = null } = {}) {
  const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  const type = TYPES[(/\.([a-z0-9]+)$/i.exec(file)?.[1] || '').toLowerCase()] || 'application/octet-stream';
  const size = fs.statSync(file).size;
  const disp = download ? { 'content-disposition': `attachment; filename="${String(download).replace(/[^\w.-]+/g, '_')}"` } : {};
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers?.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${size}`, ...head }); return res.end(); }
    res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', ...head, ...disp });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes', ...head, ...disp });
  return fs.createReadStream(file).pipe(res);
}

export function registerStudio({ server, engine, CommandErr = StudioError }) {
  const wrap = (fn) => async (d) => {
    if (d && typeof d === 'object' && d.as) throw new CommandErr('forbidden', 'the video editor is for the person at this computer');
    try {
      const r = await fn(d || {});
      if (r && typeof r === 'object' && 'promise' in r) { const { promise, ...rest } = r; void promise; return rest; }
      return r;
    } catch (err) {
      if (err.code === 'needs_install') return { needsInstall: true, what: err.what || 'ffmpeg', message: String(err.message || err) };
      const e = new CommandErr(PASS.includes(err.code) ? err.code : 'internal', String(err.message || err));
      throw e;
    }
  };
  const c = (name, fn) => server.command(name, wrap(fn));
  c('studio.status', () => engine.status());
  c('studio.install', (d) => engine.install(d));
  c('studio.media.add', (d) => engine.mediaAdd(d));
  c('studio.media.list', () => engine.mediaList());
  c('studio.media.remove', (d) => engine.mediaRemove(d.id));
  c('studio.probe', (d) => { const m = engine.mediaMeta(d.id); if (!m) throw new StudioError('not_found', 'no such file in the bin'); return m; });
  c('studio.project.new', (d) => engine.projectNew(d));
  c('studio.project.save', (d) => engine.projectSave(d));
  c('studio.project.open', (d) => engine.projectOpen(d.id));
  c('studio.project.list', () => engine.projectList());
  c('studio.project.remove', (d) => engine.projectRemove(d.id));
  c('studio.export', (d) => engine.exportStart(d));
  c('studio.exports', () => engine.exportList());
  c('studio.export.remove', (d) => engine.exportRemove(d.id));
  c('studio.export.probe', (d) => engine.exportProbe(d.id));
  c('studio.cancel', (d) => engine.cancel(d));
  c('studio.reveal', () => engine.reveal());
  c('studio.silences', (d) => engine.removeSilences(d));
  c('studio.captions', (d) => engine.autoCaptions(d));
  c('studio.transcript', (d) => engine.transcript(d));
  c('studio.cut', (d) => engine.cutTo(d));
  c('studio.reframe', (d) => engine.reframe(d));
  c('studio.voiceover', (d) => engine.voiceover(d));
  c('studio.image', (d) => engine.generateImage(d));
  c('studio.cover', (d) => engine.cover(d));
  c('studio.social', (d) => engine.social(d));
  c('studio.analyze', (d) => engine.analyze(d));
  c('studio.edit.prompt', (d) => engine.editByPrompt(d));
  c('studio.broll', (d) => engine.broll(d));
  c('studio.style', (d) => engine.styleRef(d));
  c('studio.gpu', (d) => engine.gpu(d));

  const fail = (res, st, code, message = code) => { res.writeHead(st, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify({ error: { code, message } })); };
  server.route('GET', '/api/studio/media', (req, res, url) => {
    const v = url.searchParams.get('v');
    const f = engine.mediaFile(url.searchParams.get('id') || '', v === 'proxy' || v === 'thumb' || v === 'strip' ? v : 'orig');
    if (!f) return fail(res, 404, 'not_found');
    return sendFile(req, res, f);
  });
  server.route('GET', '/api/studio/export', (req, res, url) => {
    const e = engine.exportFile(url.searchParams.get('id') || '');
    if (!e) return fail(res, 404, 'not_found');
    const base = (e.meta.name || e.meta.id).replace(/[^\w.-]+/g, '_').slice(0, 60) || e.meta.id;
    return sendFile(req, res, e.file, { download: url.searchParams.get('download') === '1' ? `${base}${e.meta.preset ? `-${e.meta.preset}` : ''}.${e.meta.format}` : null });
  });
  server.route('POST', '/api/studio/upload', async (req, res, url) => {
    try {
      const media = await engine.upload(req, url.searchParams.get('name') || '');
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, media }));
    } catch (err) {
      if (err.code === 'needs_install') return fail(res, 409, 'needs_install', err.message);
      fail(res, err.code === 'bad_request' ? 400 : 500, err.code === 'bad_request' ? 'bad_request' : 'internal', String(err.message || err));
    }
  });
  for (const name of ['model', 'presets', 'render', 'captions', 'effects', 'edits', 'scopes', 'shortcuts']) {
    server.route('GET', `/api/studio/lib/${name}.js`, (req, res) => {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(path.join(HERE, `${name}.js`)));
    });
  }
}

/**
 * The plug-in entry. image, voice, video and vision are the engines of those plug-ins (each optional); turn is the
 * chat model (for the post texts and for edits by prompt the rules do not understand).
 */
export default function studioPlugin({ bus, server, config = {}, image, voice, video, turn, vision }) {
  if (!config.home) return null;
  const engine = createStudioEngine({ home: config.home, bus, image, voice, video, turn, vision });
  registerStudio({ server, engine });
  return engine;
}
