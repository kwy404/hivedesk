// The music studio and the music maker in the engine ("Estudio de musica").
//
// Music from words is made by an algorithmic composer on this computer (src/music/compose.js): chords, melody,
// bass and drums from the mood, style, tempo, key and length in the request. No neural music model ships: the
// small open ones that run on a normal processor are not under a license that allows free use (see the status
// `neural` field). Each generated piece opens in the studio as one track per part.
//
// Files live in <home>/music: audio/<au_id>.wav (sources, 44.1 kHz stereo 16 bit), projects/<mp_id>.json and
// exports/<mx_id>.wav|mp3. MP3 uses the ffmpeg the video maker downloads after a yes (video.install).
//
// Commands (local user only):
//   music.status   {}                                  -> { composer, neural, ffmpeg, moods, styles }
//   music.install  { yes? }                            ffmpeg for MP3 and for importing MP3, M4A, OGG (same card as video)
//   music.generate { prompt, seconds?, bpm?, mood?, style?, seed?, project?: boolean }
//                  -> { audioId, projectId, spec, seconds, stems: [{ part, audioId }], ms } or { refused, rule, message, key }
//   music.import   { name, base64 }                    -> { audioId, seconds, peaks } or { needsInstall: true, what: 'ffmpeg' }
//   music.audio    { id }                              -> { id, seconds, peaks }
//   music.project.new { name?, bpm? }  music.project.get { id }  music.project.save { project }  music.project.list {}
//   music.project.remove { id }
//   music.edit     { id, ops: [op] }                   see applyEdit in src/music/project.js -> { project, results }
//   music.export   { id, format: 'wav'|'mp3', range?: 'all'|'loop', name? }
//                  -> { fileId, name, mime, bytes, seconds, url } or { needsInstall: true, what: 'ffmpeg' }
// Analysis, remakes, songs by name, MIDI, tabs, mastering and stems: src/music/pro.js (same engine).
// Routes: GET /api/music/audio?id=au_...   GET /api/music/file?id=mx_...[&download=1]
//         POST /api/music/upload?name=<file name>   raw bytes of an audio file -> same answer as music.import
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { checkContent, refusalKey } from '../policy/content.js';
import { decodeWav, encodeWav, conform, peaks as peakList } from './wav.js';
import { newProject, applyEdit, sanitize, mixdown, duration, RATE, EditError } from './project.js';
import { MOOD_NAMES, STYLE_NAMES } from './compose.js';
import { registerPro } from './pro.js';
import { ffmpegInstalled, ffmpegKey } from '../video/ffmpeg.js';

export class MusicError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

const AU = /^au_[a-z0-9]{6,40}$/;
const MP = /^mp_[a-z0-9]{6,40}$/;
const MX = /^mx_[a-z0-9]{6,40}$/;
const MAX_IMPORT = 512 * 1024 * 1024;
const newId = (p) => `${p}${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
const safeName = (n) => (String(n || '').normalize('NFC').replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/^\.+/, '').trim().slice(0, 80) || 'music');

/** Why no neural music model ships, said once for the status and the notes. */
export const NEURAL = Object.freeze({
  available: false,
  reason: 'no_permissive_cpu_model',
  checked: [
    { id: 'facebook/musicgen-small', license: 'CC-BY-NC-4.0', why: 'non commercial license' },
    { id: 'stabilityai/stable-audio-open-small', license: 'Stability AI Community License', why: 'not an open license, needs an account to download' },
  ],
});

export function createMusicStore(home) {
  const root = path.join(home, 'music');
  const dirs = { audio: path.join(root, 'audio'), projects: path.join(root, 'projects'), exports: path.join(root, 'exports') };
  const ensure = () => { for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true }); };
  const atomic = (file, data) => { fs.writeFileSync(`${file}.tmp`, data); fs.renameSync(`${file}.tmp`, file); };
  return {
    root, dirs, ensure,
    audioPath: (id) => (AU.test(id) ? path.join(dirs.audio, `${id}.wav`) : null),
    hasAudio: (id) => AU.test(id) && fs.existsSync(path.join(dirs.audio, `${id}.wav`)),
    saveAudio(bytes, meta = {}) {
      ensure();
      const id = newId('au_');
      atomic(path.join(dirs.audio, `${id}.wav`), bytes);
      atomic(path.join(dirs.audio, `${id}.json`), JSON.stringify({ id, created: Date.now(), ...meta }));
      return id;
    },
    audioMeta(id) { try { return JSON.parse(fs.readFileSync(path.join(dirs.audio, `${id}.json`), 'utf8')); } catch { return null; } },
    saveProject(p) { ensure(); atomic(path.join(dirs.projects, `${p.id}.json`), JSON.stringify(p)); return p; },
    getProject(id) {
      if (!MP.test(String(id || ''))) return null;
      try { return JSON.parse(fs.readFileSync(path.join(dirs.projects, `${id}.json`), 'utf8')); } catch { return null; }
    },
    listProjects() {
      let names = [];
      try { names = fs.readdirSync(dirs.projects).filter((f) => f.endsWith('.json')); } catch { return []; }
      return names.map((f) => this.getProject(f.slice(0, -5))).filter(Boolean).sort((a, b) => b.updated - a.updated);
    },
    removeProject(id) { if (!MP.test(String(id || ''))) return false; fs.rmSync(path.join(dirs.projects, `${id}.json`), { force: true }); return true; },
    exportPath(id) {
      if (!MX.test(String(id || ''))) return null;
      for (const ext of ['wav', 'mp3', 'mid']) { const f = path.join(dirs.exports, `${id}.${ext}`); if (fs.existsSync(f)) return f; }
      return null;
    },
    newExport(ext) { ensure(); const id = newId('mx_'); return { id, file: path.join(dirs.exports, `${id}.${ext}`) }; },
  };
}

/** ffmpeg with arguments; resolves when it exits 0. */
export function runFfmpeg(bin, args, { spawnImpl = spawn, timeoutMs = 10 * 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(bin, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr?.on('data', (d) => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(new MusicError('convert_failed', `ffmpeg could not start: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new MusicError('convert_failed', `ffmpeg failed${err ? `: ${err.split('\n').filter(Boolean).pop()}` : ''}`));
    });
  });
}

/** Generation in a worker thread, so the engine keeps answering while a long piece is made. */
async function generateInWorker(text, opts) {
  const { Worker } = await import('node:worker_threads');
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { workerData: { music: true, text, opts }, resourceLimits: { maxOldGenerationSizeMb: 768 } });
    w.once('message', (m) => { if (m.ok) resolve(m.r); else reject(new MusicError('internal', m.message)); w.terminate(); });
    w.once('error', (e) => reject(new MusicError('internal', String(e.message || e))));
  });
}

/**
 * @param {{ server: { command: Function, route?: Function }, store: ReturnType<typeof createMusicStore>, video?: any,
 *   ffmpeg?: () => string|null, generate?: Function, spawnImpl?: Function, live?: Function }} o
 */
export function registerMusic({ server, store, video = null, ffmpeg = () => null, generate = generateInWorker, spawnImpl = spawn, live = () => {}, turn = null, job = undefined, fetchImpl = undefined }) {
  const cache = new Map(); // audio id -> stereo Float32Array[] at RATE (a few recent ones)
  const source = (id) => {
    if (cache.has(id)) { const v = cache.get(id); cache.delete(id); cache.set(id, v); return v; }
    const f = store.audioPath(id);
    if (!f || !fs.existsSync(f)) return null;
    const w = decodeWav(fs.readFileSync(f));
    if (!w) return null;
    const ch = conform(w, RATE, 2);
    cache.set(id, ch);
    while (cache.size > 6) cache.delete(cache.keys().next().value);
    return ch;
  };
  const info = (id) => {
    const ch = source(id);
    if (!ch) throw new MusicError('not_found', 'no such audio');
    return { id, seconds: Math.round(ch[0].length / RATE * 1000) / 1000, peaks: peakList(ch, 400) };
  };
  const cmd = (name, fn) => server.command(name, async (d) => {
    if (d && typeof d === 'object' && d.as) throw new MusicError('forbidden', 'the music studio belongs to the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      if (err.code === 'needs_install') return { needsInstall: true, what: 'ffmpeg', available: !!ffmpegKey(), message: String(err.message || err) };
      if (err instanceof MusicError && ['bad_request', 'not_found', 'forbidden', 'unavailable', 'convert_failed', 'too_large'].includes(err.code)) throw err;
      if (err instanceof EditError) throw new MusicError(err.code, err.message);
      throw new MusicError(['bad_request', 'not_found', 'unavailable'].includes(err.code) ? err.code : 'internal', String(err.message || err));
    }
  });
  const project = (id) => {
    const p = store.getProject(id);
    if (!p) throw new MusicError('not_found', 'no such project');
    return p;
  };
  const needFfmpeg = () => {
    const bin = ffmpeg();
    if (!bin) throw Object.assign(new MusicError('needs_install', 'this needs ffmpeg'), { code: 'needs_install' });
    return bin;
  };

  /** Any audio file to a studio source: a WAV is read here; other files go through ffmpeg. */
  async function importBytes(buf, name) {
    if (buf.length > MAX_IMPORT) throw new MusicError('too_large', 'this file is too large');
    let w = decodeWav(buf);
    if (!w) {
      const bin = needFfmpeg();
      store.ensure();
      const tmpIn = path.join(store.dirs.audio, `in_${crypto.randomBytes(5).toString('hex')}_${safeName(name).replace(/\s+/g, '_')}`);
      const tmpOut = `${tmpIn}.wav`;
      fs.writeFileSync(tmpIn, buf);
      try {
        await runFfmpeg(bin, ['-i', tmpIn, '-vn', '-ac', '2', '-ar', String(RATE), '-c:a', 'pcm_s16le', tmpOut], { spawnImpl });
        w = decodeWav(fs.readFileSync(tmpOut));
      } finally { fs.rmSync(tmpIn, { force: true }); fs.rmSync(tmpOut, { force: true }); }
      if (!w) throw new MusicError('convert_failed', 'this file could not be read as audio');
    }
    const ch = conform(w, RATE, 2);
    if (!ch[0].length) throw new MusicError('bad_request', 'this file has no sound');
    const id = store.saveAudio(encodeWav(ch, RATE), { name: String(name || '').slice(0, 200), kind: 'import' });
    cache.set(id, ch);
    return { audioId: id, seconds: Math.round(ch[0].length / RATE * 1000) / 1000, peaks: peakList(ch, 400), name: String(name || '') };
  }

  cmd('music.status', () => ({
    composer: { kind: 'procedural', ready: true },
    neural: NEURAL,
    ffmpeg: { installed: !!ffmpeg(), available: !!ffmpegKey() },
    moods: MOOD_NAMES, styles: STYLE_NAMES,
  }));

  cmd('music.install', async (d) => {
    if (!video?.install) throw new MusicError('unavailable', 'ffmpeg cannot be installed here');
    return video.install({ what: 'ffmpeg', yes: d.yes === true });
  });

  /** Words to a piece: saved as a mix and one stem per part, opened as a project unless project === false. */
  async function makePiece(prompt, opts, { project: asProject = true } = {}) {
    live('music.progress', { phase: 'composing' });
    const t0 = Date.now();
    const r = await generate(prompt, opts);
    const title = prompt.slice(0, 60);
    const audioId = store.saveAudio(Buffer.from(r.mix), { name: title, kind: 'generated', spec: r.spec });
    const stems = Object.entries(r.stems).map(([part, bytes]) => ({ part, audioId: store.saveAudio(Buffer.from(bytes), { name: `${title} (${part})`, kind: 'stem', part }) }));
    let projectId = null;
    if (asProject) {
      const p = newProject({ name: title, bpm: r.spec.bpm });
      for (const s of stems) applyEdit(p, { op: 'addTrack', name: s.part, role: s.part, audio: s.audioId, length: r.spec.seconds });
      store.saveProject(p);
      projectId = p.id;
    }
    const out = { audioId, projectId, spec: r.spec, sections: r.sections, seconds: r.spec.seconds, stems, ms: Date.now() - t0, composer: 'procedural' };
    live('music.done', { audioId, projectId });
    return out;
  }

  cmd('music.generate', async (d) => {
    const prompt = String(d.prompt || '').trim().slice(0, 1000);
    if (!prompt) throw new MusicError('bad_request', 'say what music to make');
    const c = checkContent(prompt);
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) };
    const opts = {};
    for (const k of ['seconds', 'bpm']) if (Number.isFinite(Number(d[k])) && Number(d[k]) > 0) opts[k] = Number(d[k]);
    if (MOOD_NAMES.includes(d.mood)) opts.mood = d.mood;
    if (STYLE_NAMES.includes(d.style)) opts.style = d.style;
    if (Number.isInteger(d.seed)) opts.seed = d.seed;
    return makePiece(prompt, opts, { project: d.project !== false });
  });

  cmd('music.import', async (d) => {
    const b64 = String(d.base64 || '').replace(/^data:[^,]*,/, '');
    if (!b64) throw new MusicError('bad_request', 'no file');
    return importBytes(Buffer.from(b64, 'base64'), d.name);
  });

  cmd('music.audio', (d) => info(String(d.id || '')));

  cmd('music.project.new', (d) => store.saveProject(newProject({ name: d.name, bpm: d.bpm })));
  cmd('music.project.get', (d) => ({ project: project(d.id) }));
  cmd('music.project.save', (d) => {
    const p = sanitize(d.project, { audioOk: (id) => store.hasAudio(id) });
    if (!MP.test(p.id)) throw new MusicError('bad_request', 'bad project id');
    return { project: store.saveProject(p) };
  });
  cmd('music.project.list', () => ({ projects: store.listProjects().map((p) => ({ id: p.id, name: p.name, bpm: p.bpm, tracks: p.tracks.length, seconds: duration(p), updated: p.updated })) }));
  cmd('music.project.remove', (d) => ({ removed: store.removeProject(d.id) }));

  cmd('music.edit', (d) => {
    const p = project(d.id);
    const ops = Array.isArray(d.ops) ? d.ops : [d.op && typeof d.op === 'object' ? d.op : d];
    const results = [];
    for (const op of ops.slice(0, 200)) {
      if (op.op === 'addTrack' || op.op === 'addClip') { if (op.audio && !store.hasAudio(op.audio)) throw new MusicError('not_found', 'no such audio'); }
      if (op.op === 'trim' && op.end != null) { const { clip } = findClipSafe(p, op.clip); if (clip) op.sourceLength = source(clip.audio)?.[0].length / RATE; }
      results.push(applyEdit(p, op).result);
    }
    store.saveProject(p);
    return { project: p, results };
  });
  const findClipSafe = (p, id) => { for (const t of p.tracks) for (const c of t.clips) if (c.id === id) return { clip: c }; return {}; };

  cmd('music.export', async (d) => {
    const p = project(d.id);
    const format = d.format === 'mp3' ? 'mp3' : 'wav';
    const bin = format === 'mp3' ? needFfmpeg() : null;
    const range = d.range === 'loop' && p.loop.on && p.loop.end > p.loop.start ? { start: p.loop.start, end: p.loop.end } : {};
    const total = duration(p);
    if (!total) throw new MusicError('bad_request', 'the project has no sound yet');
    // the same render as the studio's effects, synths and automation; plain audio projects mix as before
    const studio = p.tracks.some((t) => t.kind === 'notes' || t.fx?.length || t.auto && Object.keys(t.auto).length || t.pan || t.solo) || p.master?.fx?.length;
    let wav, frames;
    if (studio) {
      const r = await pro.render(p, { start: range.start || 0, end: range.end ?? total });
      wav = Buffer.from(r.wav); frames = Math.round(r.seconds * (p.rate || RATE));
    } else {
      const mix = mixdown(p, source, range);
      wav = encodeWav(mix, p.rate || RATE); frames = mix[0].length;
    }
    const { id, file } = store.newExport(format);
    if (format === 'wav') fs.writeFileSync(file, wav);
    else {
      const tmp = `${file}.in.wav`;
      fs.writeFileSync(tmp, wav);
      try { await runFfmpeg(bin, ['-i', tmp, '-codec:a', 'libmp3lame', '-b:a', '192k', file], { spawnImpl }); } finally { fs.rmSync(tmp, { force: true }); }
      if (!fs.existsSync(file)) throw new MusicError('convert_failed', 'the MP3 was not written');
    }
    const name = `${safeName(d.name || p.name || 'music')}.${format}`;
    return { fileId: id, name, mime: format === 'mp3' ? 'audio/mpeg' : 'audio/wav', bytes: fs.statSync(file).size, seconds: Math.round(frames / (p.rate || RATE) * 1000) / 1000, url: `/api/music/file?id=${id}` };
  });

  const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  const fail = (res, st, code) => { res.writeHead(st, { 'content-type': 'application/json', ...head }); res.end(JSON.stringify({ error: { code } })); };
  const sendFile = (res, file, type, disp) => {
    const size = fs.statSync(file).size;
    res.writeHead(200, { 'content-type': type, 'content-length': size, ...head, ...(disp ? { 'content-disposition': `attachment; filename="${disp}"` } : {}) });
    fs.createReadStream(file).pipe(res);
  };
  server.route?.('GET', '/api/music/audio', (req, res, url) => {
    const f = store.audioPath(url.searchParams.get('id') || '');
    if (!f || !fs.existsSync(f)) return fail(res, 404, 'not_found');
    sendFile(res, f, 'audio/wav');
  });
  server.route?.('GET', '/api/music/file', (req, res, url) => {
    const id = url.searchParams.get('id') || '';
    const f = store.exportPath(id);
    if (!f) return fail(res, 404, 'not_found');
    const ext = path.extname(f).slice(1);
    sendFile(res, f, ext === 'mp3' ? 'audio/mpeg' : ext === 'mid' ? 'audio/midi' : 'audio/wav', url.searchParams.get('download') === '1' ? `${id}.${ext}` : '');
  });
  server.route?.('POST', '/api/music/upload', (req, res, url) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => { if (over) return; size += c.length; if (size > MAX_IMPORT) { over = true; fail(res, 413, 'too_large'); return; } chunks.push(c); });
    req.on('end', async () => {
      if (over) return;
      try {
        const r = await importBytes(Buffer.concat(chunks), url.searchParams.get('name') || 'audio');
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...head });
        res.end(JSON.stringify(r));
      } catch (err) {
        if (err.code === 'needs_install') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...head }); return res.end(JSON.stringify({ needsInstall: true, what: 'ffmpeg', available: !!ffmpegKey() })); }
        fail(res, err.code === 'too_large' ? 413 : 400, err.code || 'bad_request');
      }
    });
  });

  const pro = registerPro({ server, store, source, importBytes, generate: (prompt, opts) => makePiece(prompt, opts), MusicError, turn, live, cmd, ...(job ? { job } : {}), ...(fetchImpl ? { fetchImpl } : {}) });
  return { source, store, importBytes, makePiece, pro };
}

/** The plug-in entry (src/index.js). `video` is the video engine (its install command fetches ffmpeg); `turn` the chat model (style references and remake words). */
export default function musicPlugin({ bus, server, config = {}, video = null, turn = null }) {
  if (!config.home) return null;
  const home = config.home;
  return registerMusic({ server, store: createMusicStore(home), video, turn, ffmpeg: () => ffmpegInstalled(home), live: (type, data) => { try { bus?.live(type, data); } catch { /* no viewers */ } } });
}
