// The GIF studio's engine side. The window edits frames itself (src/gif/codec.js and frames.js run in the
// browser); the engine makes what needs ffmpeg or a model, and keeps the finished files:
//   gif.status {} -> { ffmpeg, image, targets }
//   gif.fromVideo { src, start?, duration?, fps?, width?, crop?, speed?, reverse?, boomerang?, colors?, dither? }
//     -> { file }  a GIF of a clip of any video the app plays (the player's addresses) or a recording
//   gif.fromPrompt { prompt, count?, aspect? } -> { jobId, pending } then live gif.done { jobId, images: [url] }
//   gif.convert { id, format: webp|apng|mp4, loop?, quality? } -> { file }
//   gif.list {} -> { items }   gif.remove { id }   gif.rename { id, name }
// Routes: POST /api/gif/upload?name=&format=gif (a GIF the window made) -> { file }; GET /api/gif/file?id=[&download=1];
// GET /api/gif/lib/codec.js, /api/gif/lib/frames.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { ffmpegInstalled } from '../video/ffmpeg.js';
import { checkContent, refusalKey } from '../policy/content.js';
import { videoToGifArgs, convertArgs, TARGETS, FORMATS } from './frames.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID_RE = /^gif_[a-z0-9]{6,24}$/;
const MAX_UPLOAD = 200 * 1024 * 1024;
const TYPES = { gif: 'image/gif', webp: 'image/webp', apng: 'image/apng', mp4: 'video/mp4' };
const EXT = { gif: 'gif', webp: 'webp', apng: 'png', mp4: 'mp4' };
const MOTION = ['', 'a moment later', 'slightly moved', 'a moment later, slightly moved', 'mid motion', 'motion continues', 'nearly back', 'back to the start'];

export class GifError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; if (extra) Object.assign(this, extra); }
}

/**
 * @param {{ home: string, bus?: object, ffmpeg?: string, player?: { resolve: Function }, image?: object }} o
 */
export function createGifEngine(o) {
  const dir = path.join(o.home, 'gif', 'files');
  const tmpDir = path.join(o.home, 'gif', 'tmp');
  const bin = () => o.ffmpeg || ffmpegInstalled(o.home);
  const mk = (d) => fs.mkdirSync(d, { recursive: true });
  const newId = () => `gif_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  const metaPath = (id) => path.join(dir, `${id}.json`);
  const readMeta = (id) => { if (!ID_RE.test(String(id || ''))) return null; try { return JSON.parse(fs.readFileSync(metaPath(id), 'utf8')); } catch { return null; } };
  const pub = (m) => m && ({ ...m, url: `/api/gif/file?id=${m.id}`, downloadUrl: `/api/gif/file?id=${m.id}&download=1` });
  const jobs = new Map();

  function run(args) {
    const b = bin();
    if (!b) throw new GifError('needs_install', 'the video tool (ffmpeg) is not installed yet', { what: 'ffmpeg' });
    return new Promise((resolve) => {
      const c = spawn(b, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      c.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
      c.on('error', (e) => resolve({ code: -1, stderr: e.message }));
      c.on('close', (code) => resolve({ code, stderr: err }));
    });
  }

  /** Width and height of a GIF, PNG or WebP header (the window shows them; mp4 keeps what was asked). */
  function sizeOf(file) {
    try {
      const b = Buffer.alloc(40);
      const fd = fs.openSync(file, 'r'); fs.readSync(fd, b, 0, 40, 0); fs.closeSync(fd);
      if (b.toString('latin1', 0, 3) === 'GIF') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
      if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
      if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 12, 16) === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    } catch { /* unknown */ }
    return {};
  }

  /** Files a made file under an id, with its record. */
  function adopt(tmp, { format, name, source, extra = {} }) {
    mk(dir);
    const id = newId();
    const file = `${id}.${EXT[format]}`;
    fs.renameSync(tmp, path.join(dir, file));
    const meta = { id, file, format, name: String(name || 'animation').replace(/[^\w .()-]+/g, '').trim().slice(0, 80) || 'animation', source, bytes: fs.statSync(path.join(dir, file)).size, ...sizeOf(path.join(dir, file)), createdAt: new Date().toISOString(), ...extra };
    fs.writeFileSync(metaPath(id), JSON.stringify(meta));
    o.bus?.live?.('gif.saved', pub(meta));
    return pub(meta);
  }
  const tmpFile = (ext) => { mk(tmpDir); return path.join(tmpDir, `${crypto.randomBytes(8).toString('hex')}.${ext}`); };

  async function status() {
    let image = false;
    try { image = !!(o.image && (await o.image.status())?.ready); } catch { image = false; }
    return { ffmpeg: !!bin(), image, targets: TARGETS, formats: FORMATS };
  }

  async function fromVideo(d = {}) {
    if (!d.src) throw new GifError('bad_request', 'pick a video first');
    let input;
    try { input = o.player?.resolve ? o.player.resolve(d.src) : null; } catch (err) { throw new GifError(err.code || 'not_found', err.message); }
    if (!input) throw new GifError('not_found', 'this video is not one the app can read');
    const out = tmpFile('gif');
    const r = await run(videoToGifArgs({ ...d, input, output: out }));
    if (r.code !== 0 || !fs.existsSync(out) || !fs.statSync(out).size) {
      fs.rmSync(out, { force: true });
      throw new GifError('failed', `the GIF could not be made: ${String(r.stderr).split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 200)}`);
    }
    return { file: adopt(out, { format: 'gif', name: d.name || 'clip', source: 'video', extra: { from: { start: d.start || 0, duration: d.duration || null } } }) };
  }

  async function fromPrompt(d = {}) {
    const prompt = String(d.prompt || '').trim().slice(0, 600);
    if (!prompt) throw new GifError('bad_request', 'describe the animation first');
    const c = checkContent(prompt, { kind: 'image' });
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) };
    if (!o.image) throw new GifError('needs_install', 'the picture engine is not available', { what: 'image' });
    const st = await o.image.status();
    if (!st?.ready) return { needsInstall: true, what: 'image', message: 'the picture engine is not installed yet' };
    const count = Math.max(2, Math.min(8, Math.round(Number(d.count) || 4)));
    const jobId = `gj_${crypto.randomBytes(5).toString('hex')}`;
    const seed = crypto.randomInt(0, 2 ** 31 - 1);
    jobs.set(jobId, { state: 'running' });
    (async () => {
      const urls = [];
      for (let i = 0; i < count; i++) {
        // the same seed keeps the picture close from frame to frame; the words move it a little
        const g = await o.image.generateAndWait({ prompt: `${prompt}${MOTION[i % MOTION.length] ? `, ${MOTION[i % MOTION.length]}` : ''}, animation frame ${i + 1} of ${count}`, aspect: d.aspect || '1:1', count: 1, seed });
        if (g.refused) throw new GifError('refused', g.message);
        urls.push(`/api/image/file?id=${g.images[0].id}`);
        o.bus?.live?.('gif.progress', { jobId, done: i + 1, count });
      }
      return urls;
    })().then((images) => { jobs.set(jobId, { state: 'done', images }); o.bus?.live?.('gif.done', { jobId, images }); })
      .catch((err) => { jobs.set(jobId, { state: 'error' }); o.bus?.live?.('gif.error', { jobId, code: err.code || 'failed', message: String(err.message || err) }); })
      .finally(() => setTimeout(() => jobs.delete(jobId), 30 * 60000).unref?.());
    return { jobId, pending: true, count };
  }

  const job = (d = {}) => jobs.get(String(d.jobId || '')) || { state: 'unknown' };

  async function convert(d = {}) {
    const m = readMeta(d.id);
    if (!m) throw new GifError('not_found', 'that GIF is gone');
    if (!['webp', 'apng', 'mp4'].includes(d.format)) throw new GifError('bad_request', 'pick WebP, APNG or MP4');
    const out = tmpFile(EXT[d.format]);
    const r = await run(convertArgs(path.join(dir, m.file), out, d.format, { loop: d.loop ?? 0, quality: d.quality ?? 80 }));
    if (r.code !== 0 || !fs.existsSync(out)) { fs.rmSync(out, { force: true }); throw new GifError('failed', 'the file could not be made'); }
    return { file: adopt(out, { format: d.format, name: m.name, source: 'convert', extra: { parent: m.id } }) };
  }

  async function upload(req, { name, format = 'gif' } = {}) {
    if (format !== 'gif') throw new GifError('bad_request', 'send a GIF');
    const tmp = tmpFile('gif');
    let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_UPLOAD) req.destroy(new GifError('bad_request', 'the file is too big')); });
    try { await pipeline(req, fs.createWriteStream(tmp)); } catch (err) { fs.rmSync(tmp, { force: true }); throw err.code ? err : new GifError('failed', err.message); }
    const head = Buffer.alloc(6);
    const fd = fs.openSync(tmp, 'r'); fs.readSync(fd, head, 0, 6, 0); fs.closeSync(fd);
    if (!/^GIF8[79]a$/.test(head.toString('latin1'))) { fs.rmSync(tmp, { force: true }); throw new GifError('bad_request', 'that is not a GIF'); }
    return adopt(tmp, { format: 'gif', name, source: 'studio' });
  }

  function list() {
    let names = [];
    try { names = fs.readdirSync(dir).filter((x) => /^gif_[a-z0-9]+\.json$/.test(x)); } catch { return { items: [] }; }
    return { items: names.map((x) => pub(readMeta(x.slice(0, -5)))).filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 300) };
  }
  function remove(d = {}) {
    const m = readMeta(d.id);
    if (!m) return { removed: false };
    fs.rmSync(path.join(dir, m.file), { force: true });
    fs.rmSync(metaPath(m.id), { force: true });
    return { removed: true };
  }
  function rename(d = {}) {
    const m = readMeta(d.id);
    if (!m) throw new GifError('not_found', 'that GIF is gone');
    m.name = String(d.name || '').replace(/[^\w .()-]+/g, '').trim().slice(0, 80) || m.name;
    fs.writeFileSync(metaPath(m.id), JSON.stringify(m));
    return pub(m);
  }
  /** The file of an id (format given: the same id only, kept for the player's resolver). */
  function filePath(id) {
    const m = readMeta(id);
    const f = m ? path.join(dir, m.file) : null;
    return f && fs.existsSync(f) ? f : null;
  }

  return { status, fromVideo, fromPrompt, job, convert, upload, list, remove, rename, filePath, meta: (id) => pub(readMeta(id)) };
}

export default function gifPlugin({ bus, server, config = {}, player, image }) {
  if (!config.home) return null;
  const engine = createGifEngine({ home: config.home, bus, player, image });
  // the player (and so a GIF of a GIF's clip) reads the studio's files by their address
  player?.addResolver?.((u) => (u.pathname === '/api/gif/file' ? engine.filePath(u.searchParams.get('id') || '') : null));
  const PASS = ['bad_request', 'not_found', 'unavailable', 'forbidden', 'refused'];
  const wrap = (fn) => async (d) => {
    if (d && typeof d === 'object' && d.as) throw Object.assign(new Error('the GIF studio is for the person at this computer'), { code: 'forbidden' });
    try { return await fn(d || {}); } catch (err) {
      if (err.code === 'needs_install') return { needsInstall: true, what: err.what || 'ffmpeg', message: String(err.message || err) };
      throw Object.assign(new Error(String(err.message || err)), { code: PASS.includes(err.code) ? err.code : 'internal' });
    }
  };
  for (const [name, fn] of Object.entries({ status: engine.status, fromVideo: engine.fromVideo, fromPrompt: engine.fromPrompt, job: engine.job, convert: engine.convert, list: engine.list, remove: engine.remove, rename: engine.rename })) {
    server.command(`gif.${name}`, wrap(fn));
  }
  const fail = (res, status, code, message = '') => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { code, message } })); };
  server.route('POST', '/api/gif/upload', async (req, res, url) => {
    try {
      const file = await engine.upload(req, { name: url.searchParams.get('name') || '', format: url.searchParams.get('format') || 'gif' });
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, file }));
    } catch (err) { fail(res, err.code === 'bad_request' ? 400 : 500, err.code === 'bad_request' ? 'bad_request' : 'internal', String(err.message || err)); }
  });
  server.route('GET', '/api/gif/file', (req, res, url) => {
    const m = engine.meta(url.searchParams.get('id') || '');
    const f = m && engine.filePath(m.id);
    if (!f) return fail(res, 404, 'not_found');
    const head = { 'content-type': TYPES[m.format] || 'application/octet-stream', 'content-length': fs.statSync(f).size, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes' };
    if (url.searchParams.get('download') === '1') head['content-disposition'] = `attachment; filename="${(m.name || m.id).replace(/[^\w.-]+/g, '_')}.${EXT[m.format]}"`;
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers?.range || '');
    if (range) {
      const size = head['content-length'];
      const start = Number(range[1]), end = range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
      if (start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { ...head, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}` });
      return fs.createReadStream(f, { start, end }).pipe(res);
    }
    res.writeHead(200, head);
    fs.createReadStream(f).pipe(res);
  });
  for (const name of ['codec', 'frames']) {
    server.route('GET', `/api/gif/lib/${name}.js`, (req, res) => {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(path.join(HERE, `${name}.js`)));
    });
  }
  return engine;
}
