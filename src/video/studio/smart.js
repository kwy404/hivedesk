// The editor's analysis and editing by prompt, on this computer:
//   analyze       shots (ffmpeg scdet, or the scene select filter), silences (silencedetect), loudness every 0.1 s
//                 (ebur128), music beats (the music studio's beat tracker on the sound), who speaks (an estimate from
//                 the voice's spectrum, not a speaker model), filler words (from the local speech model's words),
//                 faces and objects per shot (only with the local vision model), best moments; put on the timeline
//                 as markers, optionally with captions.
//   editByPrompt  words -> plan (src/video/studio/plan.js) -> applied to the project; what needs a model that is
//                 missing is skipped with the reason.
//   styleRef      a reference video read only for pacing (shot length, cuts on the beat) and color; its pictures,
//                 sound and words are never used.
//   broll         a picture from the picture engine placed above the main video with a fade.
import fs from 'node:fs';
import path from 'node:path';
import { parseSceneCuts, shotsFrom, parseEbur128, findFillers, speechFrom, clusterSpeakers, highlights, pacingOf, colorStats, pacedCuts, beatSupport } from './analyze.js';
import { planEdit, applyPlan } from './plan.js';
import { normalizeProject, clipLength, clipEnd, addTrack, addClip, splitClip, projectDuration, MEDIA_RE } from './model.js';
import { beatsOf } from '../../music/analyze.js';
import { stft } from '../../music/dsp.js';
import { makeMusic } from '../../music/compose.js';
import { encodeWav } from '../../music/wav.js';

const r3 = (x) => Math.round(x * 1000) / 1000;
const MARK = { shot: 'shot', best: 'best' };
const CACHE_V = 1; // bump when the analysis changes

/** 16 bit little endian PCM to float. */
export function pcmToFloat(buf) {
  const n = Math.floor(buf.length / 2);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = buf.readInt16LE(i * 2) / 32768;
  return x;
}

/** A small spectral vector of a piece of speech: log energy in six bands, normalized. */
export function voiceVector(x, rate, s, e) {
  const a = Math.max(0, Math.floor(s * rate)), b = Math.min(x.length, Math.floor(e * rate));
  if (b - a < 2048) return null;
  const spec = stft(x.subarray(a, b), { size: 1024, hop: 512 });
  // bands of the voice: 100-250-500-1000-2000-4000-8000 Hz
  const edges = [100, 250, 500, 1000, 2000, 4000, 8000].map((hz) => Math.max(1, Math.round((hz * 1024) / rate)));
  const bands = new Array(6).fill(0);
  let n = 0;
  for (const m of spec.frames) {
    let tot = 0;
    for (let k = 1; k < m.length; k++) tot += m[k] * m[k];
    if (tot < 1e-6) continue;
    for (let j = 0; j < 6; j++) { let e2 = 0; for (let k = edges[j]; k < Math.min(m.length, edges[j + 1]); k++) e2 += m[k] * m[k]; bands[j] += Math.log10(1e-9 + e2 / tot); }
    n++;
  }
  return n ? bands.map((v) => v / n) : null;
}

/** The color of a plain background from the border of a tiny RGB frame, or null when the border is busy. */
export function borderColor(rgb, w, h) {
  const px = [];
  for (let x = 0; x < w; x++) { px.push(x, x + (h - 1) * w); }
  for (let y = 1; y < h - 1; y++) { px.push(y * w, y * w + w - 1); }
  const c = [0, 0, 0];
  for (const i of px) for (let k = 0; k < 3; k++) c[k] += rgb[i * 3 + k] / px.length;
  let dev = 0;
  for (const i of px) dev += Math.hypot(rgb[i * 3] - c[0], rgb[i * 3 + 1] - c[1], rgb[i * 3 + 2] - c[2]) / px.length;
  if (dev > 28) return null;
  return `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * @param {{ o: object, run: Function, caps: Function, mediaMeta: Function, dirs: object, projectOf: Function,
 *   detectSilences: Function, transcribeRange: Function, autoCaptions: Function, reframe: Function,
 *   generateImage: Function, adopt: Function, tmpPath: Function, bus: object, StudioError: any }} k
 */
export function createSmartTools(k) {
  const { o, run, StudioError } = k;
  const cachePath = (id) => path.join(k.dirs.media, `${id}.analysis.json`);

  /** The clip to work on: the one asked, else the longest video clip, else the longest audio clip. */
  function clipOf(p, clipId) {
    let c = clipId ? p.clips.find((x) => x.id === clipId) : null;
    if (clipId && !c) throw new StudioError('not_found', 'no such clip');
    if (!c) c = [...p.clips].filter((x) => x.kind === 'video').sort((a, b) => clipLength(b) - clipLength(a))[0] || [...p.clips].filter((x) => x.kind === 'audio').sort((a, b) => clipLength(b) - clipLength(a))[0];
    if (!c || (c.kind !== 'video' && c.kind !== 'audio')) throw new StudioError('bad_request', 'put a video on the timeline first');
    const m = k.mediaMeta(c.media);
    if (!m) throw new StudioError('not_found', 'the clip file is no longer in the bin');
    return { c, m, file: path.join(k.dirs.media, m.file) };
  }

  async function visionReady() {
    try { return !!(o.vision && (await o.vision.status?.())?.ready); } catch { return false; }
  }

  async function frameRgb(file, t, w = 32, h = 18) {
    const { stdout } = await run(['-hide_banner', '-nostdin', '-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h}`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { keepStdout: true });
    return stdout.length >= w * h * 3 ? stdout : null;
  }

  /**
   * Analysis of a media file's range (source seconds), cached per media and range.
   * @returns {{ from, to, shots, cuts, silences, loudness, integrated, beats, bpm, speakers, words, fillers, faces, highlights, keyColor, ms, notes }}
   */
  async function analyzeMedia(m, file, from, to, { transcript = false, lang, faces = true } = {}) {
    const key = `${r3(from)}-${r3(to)}`;
    const cached = (() => { try { return JSON.parse(fs.readFileSync(cachePath(m.id), 'utf8')); } catch { return null; } })();
    if (cached?.v === CACHE_V && cached.key === key && (!transcript || cached.words)) return cached.a;
    const t0 = Date.now();
    const len = Math.max(0.05, to - from);
    const notes = [];
    const caps = await k.caps();
    const a = { from: r3(from), to: r3(to) };
    const progress = (stage, fraction) => k.bus.live('studio.progress', { jobId: null, kind: 'analyze', stage, fraction });
    if (m.kind === 'video') {
      progress('shots', 0.05);
      const vf = caps.scdet !== false ? 'scale=160:-2,format=gbrp,scdet=t=10:s=1,metadata=print' : "scale=160:-2,select='gt(scene,0.3)',metadata=print";
      const { stderr } = await run(['-hide_banner', '-nostdin', '-ss', String(from), '-t', String(len), '-i', file, '-an', '-vf', vf, '-f', 'null', '-'], { maxErr: 4000000 });
      a.cuts = parseSceneCuts(stderr).map((c) => ({ t: r3(c.t + from), score: c.score }));
      a.shots = shotsFrom(a.cuts, from, to);
      const mid = await frameRgb(file, from + Math.min(len / 2, 1));
      a.keyColor = mid ? borderColor(mid, 32, 18) : null;
    } else { a.cuts = []; a.shots = [{ n: 1, s: r3(from), e: r3(to) }]; a.keyColor = null; }
    a.silences = []; a.loudness = []; a.beats = []; a.bpm = null; a.speakers = { voices: 0, pieces: [], estimated: true };
    if (m.hasAudio) {
      progress('sound', 0.3);
      a.silences = await k.detectSilences(file, from, to, { noise: -35, min: 0.4 });
      const { stderr } = await run(['-hide_banner', '-nostdin', '-loglevel', 'verbose', '-ss', String(from), '-t', String(len), '-i', file, '-vn', '-af', 'ebur128=framelog=verbose', '-f', 'null', '-'], { maxErr: 8000000 });
      const eb = parseEbur128(stderr);
      a.loudness = eb.points.filter((_, i) => i % 2 === 0).map((p) => ({ t: r3(p.t + from), m: p.m }));
      a.integrated = eb.integrated;
      progress('beats', 0.5);
      const { stdout } = await run(['-hide_banner', '-nostdin', '-ss', String(from), '-t', String(len), '-i', file, '-vn', '-ac', '1', '-ar', '22050', '-f', 's16le', 'pipe:1'], { keepStdout: true });
      const x = pcmToFloat(stdout);
      if (len >= 6) {
        const b = beatsOf(x, 22050);
        // a beat counts only when most beats land on clear onsets (a tone or plain speech gives a tempo from a
        // few edges, but its beats land on nothing)
        a.beatSupport = beatSupport(b.beats, b.env, 22050 / (b.spec?.hop || 512));
        if (b.confidence >= 0.3 && b.beats.length >= 4 && a.beatSupport >= 0.6) { a.beats = b.beats.map((t) => r3(t + from)); a.bpm = b.bpm; } else notes.push('no_steady_beat');
      }
      const pieces = speechFrom(a.silences, from, to, { minLen: 0.8 }).slice(0, 200).map((p) => ({ ...p, v: voiceVector(x, 22050, p.s - from, p.e - from) }));
      a.speakers = clusterSpeakers(pieces);
    }
    a.words = null; a.fillers = null;
    if (transcript && m.hasAudio) {
      if (!o.voice?.transcribe) notes.push('no_speech_model');
      else {
        progress('words', 0.6);
        try { a.words = await k.transcribeRange(file, from, to, lang); a.fillers = findFillers(a.words); } catch (err) { if (err.code === 'needs_install') notes.push('no_speech_model'); else throw err; }
      }
    }
    a.faces = null;
    if (faces && m.kind === 'video') {
      if (!(await visionReady())) notes.push('no_vision_model');
      else {
        progress('faces', 0.8);
        a.faces = [];
        for (const sh of a.shots.slice(0, 8)) {
          const t = (sh.s + sh.e) / 2;
          const { stdout } = await run(['-hide_banner', '-nostdin', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=512:-2', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'], { keepStdout: true });
          try {
            const r = await o.vision.ask({ images: [stdout], prompt: 'List the people\'s faces (boxes, 0..1000 of the picture) and up to 5 main objects in this frame.', schema: { type: 'object', properties: { faces: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } } } }, objects: { type: 'array', items: { type: 'string' } } } }, maxTokens: 300 });
            const j = r.json || {};
            a.faces.push({ shot: sh.n, t: r3(t), faces: (Array.isArray(j.faces) ? j.faces : []).slice(0, 8), objects: (Array.isArray(j.objects) ? j.objects : []).map(String).slice(0, 5) });
          } catch { a.faces.push({ shot: sh.n, t: r3(t), faces: [], objects: [], failed: true }); }
        }
      }
    }
    a.highlights = highlights({ from, to, loudness: a.loudness, silences: a.silences, cuts: a.cuts.map((c) => c.t), beats: a.beats });
    a.notes = notes;
    a.ms = Date.now() - t0;
    try { fs.writeFileSync(cachePath(m.id), JSON.stringify({ v: CACHE_V, key, words: !!a.words, a })); } catch { /* cache only */ }
    progress('done', 1);
    return a;
  }

  /** Source seconds of a clip to timeline seconds. */
  const timeline = (c) => (s) => r3(c.start + (s - c.in) / (c.speed || 1));

  /**
   * Analyse a clip and put shots and best moments on the timeline as markers: { project|id, clipId?, transcript?, captions?, lang? }
   * @returns {{ project, clipId, analysis, timeline: { shots, beats, highlights, silences } }}
   */
  async function analyze(d = {}) {
    let p = k.projectOf(d);
    const { c, m, file } = clipOf(p, d.clipId);
    const a = await analyzeMedia(m, file, c.in, c.out, { transcript: !!d.transcript || !!d.captions, lang: d.lang });
    const T = timeline(c);
    const view = {
      shots: a.shots.map((s) => ({ n: s.n, s: T(s.s), e: T(s.e) })), beats: a.beats.map(T), silences: a.silences.map((s) => ({ s: T(s.s), e: T(s.e) })),
      highlights: a.highlights.slice(0, 5).map((h) => ({ s: T(h.s), e: T(h.e), score: h.score })), fillers: (a.fillers || []).map((f) => ({ w: f.w, s: T(f.s), e: T(f.e) })),
      speakers: { voices: a.speakers.voices, pieces: a.speakers.pieces.map((x) => ({ s: T(x.s), e: T(x.e), voice: x.voice })), estimated: true },
    };
    const ours = new Set(Object.values(MARK));
    p.markers = [
      ...(p.markers || []).filter((x) => !ours.has(String(x.label).split(' ')[0])),
      ...view.shots.slice(1).map((s) => ({ t: s.s, label: `${MARK.shot} ${s.n}` })),
      ...view.highlights.slice(0, 3).map((h, i) => ({ t: h.s, label: `${MARK.best} ${i + 1}` })),
    ].slice(0, 500);
    p = normalizeProject(p);
    if (d.captions && a.words?.length) p = (await k.autoCaptions({ project: p, clipId: c.id, style: d.style || 'words', lang: d.lang })).project;
    return { project: p, clipId: c.id, analysis: { ...a, words: a.words ? a.words.length : null }, timeline: view };
  }

  /** Reference video read for its style only: pacing, cuts on the beat, color. { mediaId } */
  async function styleRef(d = {}) {
    const m = k.mediaMeta(d.mediaId);
    if (!m || m.kind !== 'video') throw new StudioError('bad_request', 'pick a video of the bin as the reference');
    const file = path.join(k.dirs.media, m.file);
    const a = await analyzeMedia(m, file, 0, m.duration, { faces: false });
    const frames = [];
    for (let i = 1; i <= 5; i++) { const f = await frameRgb(file, (m.duration * i) / 6); if (f) frames.push(f); }
    return { mediaId: m.id, pacing: pacingOf(a.shots, a.beats), bpm: a.bpm, color: colorStats(frames), captions: null };
  }

  /** A picture from the picture engine above the main video: { project, prompt, at?, seconds? } */
  async function broll(d = {}) {
    let p = k.projectOf(d);
    const prompt = String(d.prompt || '').trim();
    if (!prompt) throw new StudioError('bad_request', 'describe the picture first');
    const aspect = p.width / p.height > 1.2 ? '16:9' : p.width / p.height < 0.8 ? '9:16' : '1:1';
    const g = await k.generateImage({ prompt, aspect });
    if (g.refused) return g;
    const total = projectDuration(p) || 3;
    const best = (p.markers || []).find((x) => String(x.label).startsWith(MARK.best));
    const seconds = Math.min(Math.max(1, Number(d.seconds) || 3), Math.max(1, total));
    const at = Math.max(0, Math.min(total - Math.min(seconds, total), Number.isFinite(Number(d.at)) ? Number(d.at) : best ? best.t : total * 0.3));
    p = addTrack(p, 'video');
    const track = p.tracks[0].id;
    p = addClip(p, { kind: 'image', track, media: g.media.id, start: r3(at), in: 0, out: seconds, name: prompt.slice(0, 60), transition: { type: 'fade', duration: 0.4 } });
    const clip = p.clips[p.clips.length - 1];
    return { project: normalizeProject(p), media: g.media, clipId: clip.id, at: r3(at), seconds };
  }

  /** A music bed from the music maker (procedural composer) in the bin and on an audio track, ducked under speech. */
  async function musicBed(p, mood) {
    const total = Math.max(4, Math.ceil(projectDuration(p)));
    const mus = makeMusic(`${mood} music`, { seconds: Math.min(300, total), mood });
    const tmp = k.tmpPath('wav');
    fs.writeFileSync(tmp, encodeWav(mus.mix, mus.rate));
    const media = await k.adopt(tmp, { name: `${mood} music.wav`, source: 'generated', extra: { music: mus.spec } });
    // its own audio track; `duck` lowers it under the other sound (speech) when exported
    let n = addTrack(p, 'audio');
    const track = n.tracks[n.tracks.length - 1];
    n = addClip(n, { kind: 'audio', track: track.id, media: media.id, start: 0, in: 0, out: Math.min(mus.spec.seconds, total), volume: 0.35, duck: true, fadeOut: 1.5, name: `${mood} music` });
    return { project: n, media };
  }

  /**
   * Edit by prompt: { project|id, clipId?, prompt, lang? } -> { project, plan, applied, skipped, source }
   */
  async function editByPrompt(d = {}) {
    const text = String(d.prompt || '').trim().slice(0, 1000);
    if (!text) throw new StudioError('bad_request', 'say how to edit');
    const chk = k.check ? k.check(text, { kind: 'text' }) : { blocked: false };
    if (chk.blocked) return { refused: true, rule: chk.rule, message: chk.message };
    let p = k.projectOf(d);
    const refs = (k.mediaList?.().items || []).filter((x) => x.kind === 'video').map((x) => ({ id: x.id, name: String(x.name || '').replace(/\.[a-z0-9]+$/i, ''), reference: !!x.reference }));
    const plan = await planEdit(text, { turn: o.turn, refs });
    if (!plan.ops.length) return { project: p, plan, applied: [], skipped: [], understood: false };
    const { c, m, file } = clipOf(p, d.clipId);
    const needWords = plan.ops.some((x) => x.op === 'removeFillers');
    const a = await analyzeMedia(m, file, c.in, c.out, { transcript: needWords, lang: d.lang, faces: plan.ops.some((x) => x.op === 'reframe' && x.follow === 'face') });
    const r = applyPlan(p, c.id, plan.ops, { ...a, fillers: a.fillers });
    if (needWords && !a.words) r.skipped = r.skipped.map((x) => (x.op === 'removeFillers' ? { ...x, reason: 'no_speech_model' } : x));
    p = r.project;
    // shot and best moment markers no longer match the cut material
    if (r.keep) p.markers = (p.markers || []).filter((x) => !Object.values(MARK).includes(String(x.label).split(' ')[0]));
    const applied = [...r.applied], skipped = [...r.skipped];
    const mainClips = () => p.clips.filter((x) => x.media === c.media && x.track === c.track);
    for (const op of r.pending) {
      try {
        if (op.op === 'captions') {
          if (!o.voice?.transcribe) { skipped.push({ op: op.op, reason: 'no_speech_model' }); continue; }
          for (const part of mainClips()) p = (await k.autoCaptions({ project: p, clipId: part.id, style: op.style, lang: d.lang })).project;
          applied.push(op);
        } else if (op.op === 'music') {
          p = (await musicBed(p, op.mood)).project;
          applied.push(op);
        } else if (op.op === 'reframe') {
          const rr = await k.reframe({ project: p, preset: op.preset });
          p = rr.project;
          if (op.follow === 'face') {
            const withFaces = (a.faces || []).filter((f) => f.faces.length);
            if (!withFaces.length) applied.push({ ...op, follow: 'center', reason: a.faces ? 'no_face_found' : 'no_vision_model' });
            else {
              const fx = withFaces.map((f) => { const b = f.faces[0]; return Math.max(0, Math.min(1, (Number(b.x) + Number(b.w || 0) / 2) / 1000)); });
              const avg = fx.reduce((s, v) => s + v, 0) / fx.length;
              for (const x of p.clips) if (x.media === c.media) x.transform = { ...x.transform, focusX: r3(avg) };
              applied.push({ ...op, focusX: r3(avg) });
            }
          } else applied.push(op);
        } else if (op.op === 'broll') {
          if (!op.prompt) { skipped.push({ op: op.op, reason: 'no_prompt' }); continue; }
          const b = await broll({ project: p, prompt: op.prompt });
          if (b.refused) { skipped.push({ op: op.op, reason: 'refused' }); continue; }
          p = b.project; applied.push(op);
        } else if (op.op === 'styleOf') {
          if (!op.mediaId || !MEDIA_RE.test(op.mediaId) || op.mediaId === c.media) { skipped.push({ op: op.op, reason: 'no_reference' }); continue; }
          const ref = await styleRef({ mediaId: op.mediaId });
          if (ref.pacing.avgShot) {
            const T = timeline;
            for (const part of mainClips()) {
              const bounds = [...a.shots.map((s) => s.s), ...a.silences.flatMap((s) => [s.s, s.e]), ...a.beats].map(T(part));
              for (const t of pacedCuts(part.start, clipEnd(part), ref.pacing.avgShot, bounds)) {
                const at = p.clips.find((x) => x.media === c.media && x.track === c.track && t > x.start + 0.05 && t < clipEnd(x) - 0.05);
                if (at) p = splitClip(p, at.id, t);
              }
            }
          }
          if (ref.color) for (const x of p.clips) if (x.kind === 'video' || x.kind === 'image') x.color = { ...x.color, ...ref.color.color };
          applied.push({ ...op, pacing: ref.pacing, color: ref.color && { brightness: ref.color.brightness, saturation: ref.color.saturation, warmth: ref.color.warmth } });
        }
      } catch (err) {
        if (err.code === 'needs_install') skipped.push({ op: op.op, reason: err.what === 'image' ? 'no_picture_model' : 'needs_install' });
        else throw err;
      }
    }
    return { project: normalizeProject(p), plan, applied, skipped, source: plan.source, understood: true, seconds: projectDuration(p) };
  }

  return { analyze, analyzeMedia, editByPrompt, styleRef, broll, musicBed };
}
