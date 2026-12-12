// Runs the heavy music work off the engine's main thread: the music maker (a five minute piece takes seconds of
// CPU), song analysis with stems, project renders (synths, effects, mastering) and tempo or pitch changes of audio.
// Each job answers with 16 bit WAV files (transferred, not copied) and sends { progress } messages on the way.
import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { makeMusic } from './compose.js';
import { encodeWav, decodeWav, conform } from './wav.js';

const RATE = 44100;

export function generateWavs(text, opts) {
  const t0 = Date.now();
  const m = makeMusic(text, opts);
  const stems = {};
  for (const [part, ch] of Object.entries(m.stems)) stems[part] = encodeWav(ch, m.rate);
  return { spec: m.spec, sections: m.piece.sections, rate: m.rate, mix: encodeWav(m.mix, m.rate), stems, ms: Date.now() - t0 };
}

const readAudio = (file) => { const w = decodeWav(fs.readFileSync(file)); if (!w) throw new Error('not a WAV file'); return conform(w, RATE, 2); };

/** Analysis (and stems) of one audio file. */
export async function analyzeJob({ file, stems = true }, progress = () => {}) {
  const { analyzeAudio } = await import('./analyze.js');
  const { separate } = await import('./stems.js');
  const ch = readAudio(file);
  let sep = null;
  if (stems) sep = separate(ch, RATE, { onProgress: (p) => progress({ phase: 'stems', fraction: p.fraction * 0.5 }) });
  const analysis = analyzeAudio(ch, RATE, { melodySource: sep ? sep.stems.vocals : null, onProgress: (p) => progress({ phase: p.phase, fraction: (sep ? 0.5 : 0) + p.fraction * (sep ? 0.5 : 1) }) });
  const wavs = {};
  if (sep) for (const [k, v] of Object.entries(sep.stems)) wavs[k] = encodeWav(v, RATE);
  return { analysis, stems: wavs, stemMethod: sep?.method || null, stemMs: sep?.ms || 0 };
}

/** A project to stereo audio (WAV), optionally mastered, or one track alone. */
export async function renderJob({ project, files, start = 0, end = null, master = null, solo = null }) {
  const { renderProject } = await import('./seq.js');
  const cache = new Map();
  const source = (id) => { if (!files[id]) return null; if (!cache.has(id)) cache.set(id, readAudio(files[id])); return cache.get(id); };
  const p = solo ? { ...project, tracks: project.tracks.map((t) => ({ ...t, solo: t.id === solo, mute: t.id === solo ? false : t.mute })) } : project;
  let mix = renderProject(p, source, { start, end });
  let report = null;
  if (master) {
    const { master: doMaster } = await import('./fx.js');
    const m = doMaster(mix, RATE, master);
    mix = m.channels;
    report = { before: m.before, after: m.after, chain: m.chain };
  }
  return { wav: encodeWav(mix, RATE), seconds: mix[0].length / RATE, report };
}

/** Tempo (speed) and pitch (semitones) change of one audio file. */
export async function stretchJob({ file, speed = 1, semitones = 0 }) {
  const { timeStretch, pitchShift } = await import('./stretch.js');
  let ch = readAudio(file);
  if (semitones) ch = pitchShift(ch, semitones, RATE);
  if (Math.abs(speed - 1) > 1e-4) ch = timeStretch(ch, speed, RATE);
  return { wav: encodeWav(ch, RATE), seconds: ch[0].length / RATE };
}

const JOBS = { analyze: analyzeJob, render: renderJob, stretch: stretchJob };

if (parentPort && workerData?.music) {
  try {
    const r = generateWavs(workerData.text, workerData.opts);
    parentPort.postMessage({ ok: true, r }, [r.mix.buffer, ...Object.values(r.stems).map((b) => b.buffer)]);
  } catch (err) {
    parentPort.postMessage({ ok: false, message: String(err?.message || err) });
  }
} else if (parentPort && workerData?.job && JOBS[workerData.job]) {
  JOBS[workerData.job](workerData.data, (p) => parentPort.postMessage({ progress: p })).then((r) => {
    const transfer = [];
    if (r.wav) transfer.push(r.wav.buffer);
    for (const b of Object.values(r.stems || {})) transfer.push(b.buffer);
    parentPort.postMessage({ ok: true, r }, transfer);
  }).catch((err) => parentPort.postMessage({ ok: false, message: String(err?.message || err) }));
}
