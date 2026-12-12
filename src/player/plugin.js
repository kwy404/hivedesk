// The video player's engine side: seek preview sprite sheets, chapters from scene changes, the audio tracks and
// subtitles a file holds, a copy with another audio track, subtitles as WebVTT, a transcript from the local
// speech model and a short summary from the chat model. Videos are found by the URL the window plays (the video
// editor's media and exports, the video maker's videos, GIF studio files) or by a path on this computer.
// Everything is made once with the same small ffmpeg the video tools download, then kept in <home>/player/cache.
//
// Commands (local user only):
//   player.info { src } -> { duration, width, height, audio: [], subs: [], ffmpeg }
//   player.sprite { src } -> { plan, url } | { needsInstall }
//   player.chapters { src } -> { chapters: [{ s, e, title }] }
//   player.audio { src, track } -> { url }          player.subs { src, n } -> { url, cues }
//   player.transcript { src, lang? } -> { cues, text } | { needsInstall, what: 'voice' }
//   player.summary { text, lang? } -> { summary }
//   player.local { path } -> { src } (a video file on this computer, for the player)
// Routes: GET /api/player/file?key= (Range), GET /api/player/lib/sprite.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ffmpegInstalled } from '../video/ffmpeg.js';
import { parseProbe } from '../video/studio/probe.js';
import { spreadWords, cuesFromWords } from '../video/studio/captions.js';
import { checkContent } from '../policy/content.js';
import { spritePlan, spriteArgs, sceneArgs, parseScenes, chaptersFromScenes, parseStreams, toVtt, parseCues } from './sprite.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|3gp|gif|ogv)$/i;

export class PlayerError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; if (extra) Object.assign(this, extra); }
}

/**
 * @param {{ home: string, bus?: object, ffmpeg?: string, resolvers?: Array<(url: URL) => string|null>, voice?: object, turn?: Function, spawnImpl?: Function }} o
 */
export function createPlayerEngine(o) {
  const cache = path.join(o.home, 'player', 'cache');
  const resolvers = [...(o.resolvers || [])];
  const locals = new Map(); // key -> absolute path picked on this computer
  const busy = new Map();
  const bin = () => o.ffmpeg || ffmpegInstalled(o.home);
  const mk = (d) => fs.mkdirSync(d, { recursive: true });

  function run(args, { keepStdout = false } = {}) {
    const b = bin();
    if (!b) throw new PlayerError('needs_install', 'the video tool (ffmpeg) is not installed yet', { what: 'ffmpeg' });
    mk(cache);
    return new Promise((resolve, reject) => {
      const c = (o.spawnImpl || spawn)(b, args, { cwd: cache, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const out = [];
      let err = '';
      c.stdout?.on('data', (d) => { if (keepStdout) out.push(d); });
      c.stderr?.on('data', (d) => { err = (err + d).slice(-400000); });
      c.on('error', (e) => reject(new PlayerError('failed', e.message)));
      c.on('close', (code) => resolve({ code, stdout: Buffer.concat(out), stderr: err }));
    });
  }

  /** The local file behind a URL the window plays (or a path picked here), or throws not_found. */
  function resolve(src) {
    const s = String(src || '');
    const lk = /^\/api\/player\/file\?key=(loc_[a-f0-9]{16})/.exec(s);
    if (lk && locals.has(lk[1])) return locals.get(lk[1]);
    if (/^https?:\/\//i.test(s) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(s)) return s; // ffmpeg reads the network address itself
    let url;
    try { url = new URL(s, 'http://local'); } catch { throw new PlayerError('bad_request', 'not a video address'); }
    for (const k of ['t', 'token']) url.searchParams.delete(k);
    for (const r of resolvers) {
      try { const f = r(url); if (f && (fs.existsSync(f))) return f; } catch { /* the next one */ }
    }
    throw new PlayerError('not_found', 'this video is not one the app can read');
  }

  const keyOf = (file, what) => {
    let stamp = '';
    try { const st = fs.statSync(file); stamp = `${st.size}:${st.mtimeMs}`; } catch { stamp = 'net'; }
    return crypto.createHash('sha1').update(`${file}|${stamp}|${what}`).digest('hex').slice(0, 24);
  };
  const urlOf = (name) => `/api/player/file?key=${name}`;

  /** Runs one job per key at a time (two windows asking for the same sheet share the work). */
  function once(key, fn) {
    if (busy.has(key)) return busy.get(key);
    const p = Promise.resolve().then(fn).finally(() => busy.delete(key));
    busy.set(key, p);
    return p;
  }

  async function probe(file) {
    const r = await run(['-hide_banner', '-nostdin', '-i', file]);
    return { ...parseProbe(r.stderr), ...parseStreams(r.stderr) };
  }

  async function info(d = {}) {
    const file = resolve(d.src);
    if (!bin()) return { ffmpeg: false };
    const p = await probe(file);
    return { ffmpeg: true, duration: p.duration, width: p.width || null, height: p.height || null, audio: p.audio, subs: p.subs };
  }

  async function sprite(d = {}) {
    const file = resolve(d.src);
    const key = keyOf(file, 'sprite');
    const meta = path.join(cache, `${key}.json`);
    if (fs.existsSync(meta) && fs.existsSync(path.join(cache, `${key}.jpg`))) return { ...JSON.parse(fs.readFileSync(meta, 'utf8')), url: urlOf(`${key}.jpg`) };
    return once(key, async () => {
      const p = await probe(file);
      if (!p.hasVideo || !p.duration) throw new PlayerError('bad_request', 'this file has no moving picture');
      const plan = spritePlan(p.duration, { aspect: p.width && p.height ? p.width / p.height : 16 / 9 });
      const tmp = path.join(cache, `${key}.tmp.jpg`);
      const r = await run(spriteArgs(file, plan, tmp));
      if (r.code !== 0 || !fs.existsSync(tmp)) throw new PlayerError('failed', 'the preview pictures could not be made');
      fs.renameSync(tmp, path.join(cache, `${key}.jpg`));
      fs.writeFileSync(meta, JSON.stringify({ plan }));
      return { plan, url: urlOf(`${key}.jpg`) };
    });
  }

  async function chapters(d = {}) {
    const file = resolve(d.src);
    const key = keyOf(file, 'chapters-t25'); // the scene threshold in the key: chapters found with an older one are found again
    const f = path.join(cache, `${key}.chapters.json`);
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    return once(key, async () => {
      const p = await probe(file);
      const r = await run(sceneArgs(file));
      const out = { chapters: p.duration ? chaptersFromScenes(parseScenes(r.stderr), p.duration) : [], source: 'scenes' };
      fs.writeFileSync(f, JSON.stringify(out));
      return out;
    });
  }

  async function audioTrack(d = {}) {
    const file = resolve(d.src);
    const n = Math.max(0, Math.min(32, Number(d.track) || 0));
    const key = keyOf(file, `audio${n}`);
    const ext = /\.webm$/i.test(file) ? 'webm' : 'mp4';
    const name = `${key}.${ext}`;
    if (fs.existsSync(path.join(cache, name))) return { url: urlOf(name) };
    return once(key, async () => {
      const tmp = path.join(cache, `${key}.tmp.${ext}`);
      const r = await run(['-hide_banner', '-nostdin', '-y', '-i', file, '-map', '0:v:0?', '-map', `0:a:${n}`, '-c', 'copy', ...(ext === 'mp4' ? ['-movflags', '+faststart'] : []), tmp]);
      if (r.code !== 0) {
        // the sound's codec does not fit the container: the picture copied, the sound made AAC
        const r2 = await run(['-hide_banner', '-nostdin', '-y', '-i', file, '-map', '0:v:0?', '-map', `0:a:${n}`, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', tmp]);
        if (r2.code !== 0) throw new PlayerError('failed', 'that audio track could not be read');
      }
      fs.renameSync(tmp, path.join(cache, name));
      return { url: urlOf(name) };
    });
  }

  async function subs(d = {}) {
    const file = resolve(d.src);
    const n = Math.max(0, Math.min(64, Number(d.n) || 0));
    const key = keyOf(file, `subs${n}`);
    const name = `${key}.vtt`;
    const f = path.join(cache, name);
    if (!fs.existsSync(f)) {
      await once(key, async () => {
        const r = await run(['-hide_banner', '-nostdin', '-y', '-i', file, '-map', `0:s:${n}`, '-f', 'webvtt', f]);
        if (r.code !== 0 || !fs.existsSync(f)) throw new PlayerError('failed', 'those subtitles are pictures or could not be read');
      });
    }
    return { url: urlOf(name), cues: parseCues(fs.readFileSync(f, 'utf8')) };
  }

  async function transcript(d = {}) {
    const file = resolve(d.src);
    if (!o.voice?.transcribe) return { needsInstall: true, what: 'voice', message: 'speech recognition is not available' };
    const key = keyOf(file, `tr:${d.lang || 'auto'}`);
    const f = path.join(cache, `${key}.transcript.json`);
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    return once(key, async () => {
      const p = await probe(file);
      if (!p.hasAudio || !p.duration) return { cues: [], text: '' };
      const words = [];
      const step = 15;
      for (let s = 0; s < p.duration; s += step) {
        const len = Math.min(step, p.duration - s);
        const r = await run(['-hide_banner', '-nostdin', '-ss', String(s), '-t', String(len), '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'], { keepStdout: true });
        if (r.code !== 0) continue;
        let text = '';
        try { text = (await o.voice.transcribe(r.stdout, d.lang || 'auto'))?.text || ''; } catch (err) {
          if (err.code === 'needs_download') return { needsInstall: true, what: 'voice', message: 'the local speech model is not installed' };
          throw err;
        }
        words.push(...spreadWords(String(text).replace(/\[[^\]]*\]|\([^)]*\)/g, ' '), s, s + len));
        o.bus?.live?.('player.progress', { src: d.src, kind: 'transcript', fraction: Math.min(1, (s + len) / p.duration) });
      }
      const cues = cuesFromWords(words, { maxWords: 12, maxChars: 80 }).map(({ s, e, text }) => ({ s, e, text }));
      const out = { cues, text: cues.map((c) => c.text).join(' ') };
      fs.writeFileSync(f, JSON.stringify(out));
      return out;
    });
  }

  async function summary(d = {}) {
    const text = String(d.text || '').trim().slice(0, 24000);
    if (!text) throw new PlayerError('bad_request', 'there is no transcript to summarize');
    const c = checkContent(text, { kind: 'text' });
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message };
    if (!o.turn) throw new PlayerError('unavailable', 'no chat model is loaded');
    const lang = String(d.lang || 'en').slice(0, 10);
    const r = await o.turn({
      messages: [
        { role: 'system', content: `Summarize this video transcript in 3 to 6 short bullet points, in the language with code ${lang}. Plain text, one point per line starting with "- ". Only what the transcript says.` },
        { role: 'user', content: text }
      ],
      options: { maxTokens: 400, temperature: 0.2 }
    });
    return { summary: String(r?.text || '').trim() };
  }

  function local(d = {}) {
    const p = path.resolve(String(d.path || ''));
    if (!VIDEO_EXT.test(p) || !fs.existsSync(p) || !fs.statSync(p).isFile()) throw new PlayerError('bad_request', 'pick a video file');
    const key = `loc_${crypto.createHash('sha1').update(p).digest('hex').slice(0, 16)}`;
    locals.set(key, p);
    return { src: urlOf(key), name: path.basename(p) };
  }

  /** The file a /api/player/file key names: a cache file or a picked local video. */
  function fileOf(key) {
    if (/^loc_[a-f0-9]{16}$/.test(key)) return locals.get(key) || null;
    if (!/^[a-f0-9]{24}\.(jpg|mp4|webm|vtt)$/.test(key)) return null;
    const f = path.join(cache, key);
    return fs.existsSync(f) ? f : null;
  }

  return { info, sprite, chapters, audioTrack, subs, transcript, summary, local, fileOf, resolve, addResolver: (fn) => resolvers.push(fn) };
}

/** Resolvers for the app's own video URLs, from the engines that own them (each optional). */
export function appResolvers({ studio, video, gif, home } = {}) {
  const out = [];
  if (studio) {
    out.push((u) => (u.pathname === '/api/studio/media' ? studio.mediaFile(u.searchParams.get('id') || '', ['proxy', 'thumb', 'strip'].includes(u.searchParams.get('v')) ? u.searchParams.get('v') : 'orig') : null));
    out.push((u) => (u.pathname === '/api/studio/export' ? studio.exportFile(u.searchParams.get('id') || '')?.file || null : null));
  }
  if (video?.filePath) out.push((u) => (u.pathname === '/api/video/file' ? video.filePath(u.searchParams.get('id') || '') : null));
  if (gif?.filePath) out.push((u) => (u.pathname === '/api/gif/file' ? gif.filePath(u.searchParams.get('id') || '') : null));
  if (home) out.push((u) => { const id = u.searchParams.get('id') || ''; return u.pathname === '/api/screen/recording' && /^rec_[a-z0-9]+$/.test(id) ? path.join(home, 'vision', 'recordings', `${id}.mp4`) : null; });
  return out;
}

const TYPES = { jpg: 'image/jpeg', mp4: 'video/mp4', webm: 'video/webm', vtt: 'text/vtt; charset=utf-8', mov: 'video/quicktime', mkv: 'video/x-matroska', m4v: 'video/mp4', gif: 'image/gif', avi: 'video/x-msvideo', '3gp': 'video/3gpp', ogv: 'video/ogg' };

function sendFile(req, res, file) {
  const type = TYPES[(/\.([a-z0-9]+)$/i.exec(file)?.[1] || '').toLowerCase()] || 'application/octet-stream';
  const size = fs.statSync(file).size;
  const head = { 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers?.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}` });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...head, 'content-type': type, 'content-length': size });
  return fs.createReadStream(file).pipe(res);
}

/** The plug-in entry: studio, video and gif are the engines whose files the player can open. */
export default function playerPlugin({ bus, server, config = {}, studio, video, gif, voice, turn }) {
  if (!config.home) return null;
  const engine = createPlayerEngine({ home: config.home, bus, voice, turn, resolvers: appResolvers({ studio, video, gif, home: config.home }) });
  const PASS = ['bad_request', 'not_found', 'unavailable', 'forbidden'];
  const wrap = (fn) => async (d) => {
    if (d && typeof d === 'object' && d.as) throw new PlayerError('forbidden', 'the player tools are for the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      if (err.code === 'needs_install') return { needsInstall: true, what: err.what || 'ffmpeg', message: String(err.message || err) };
      throw Object.assign(new Error(String(err.message || err)), { code: PASS.includes(err.code) ? err.code : 'internal' });
    }
  };
  for (const [name, fn] of Object.entries({ info: engine.info, sprite: engine.sprite, chapters: engine.chapters, audio: engine.audioTrack, subs: engine.subs, transcript: engine.transcript, summary: engine.summary, local: engine.local })) {
    server.command(`player.${name}`, wrap(fn));
  }
  server.route('GET', '/api/player/file', (req, res, url) => {
    const f = engine.fileOf(url.searchParams.get('key') || '');
    if (!f) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":{"code":"not_found"}}'); }
    return sendFile(req, res, f);
  });
  server.route('GET', '/api/player/lib/sprite.js', (req, res) => {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(path.join(HERE, 'sprite.js')));
  });
  return engine;
}
