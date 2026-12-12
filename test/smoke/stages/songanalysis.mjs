// Smoke stage "songanalysis": song analysis and remakes in the music studio of the packaged app. Everything runs on
// the CPU with the engine the app ships (no model download):
// 1. a piece the composer makes at a known tempo and key (120 BPM, E minor) is analysed back: tempo within 1.5 BPM,
//    the key E minor, at least two sections, four stems saved and a project with a muted note track per part;
// 2. a melody synthesized here (the first 15 notes of Ode to Joy) is imported as a WAV and transcribed to MIDI notes:
//    the note sequence matches at least 90 percent;
// 3. a piano roll edit (a note added) and a mixer effect (distortion on that track) each change the exported WAV
//    measurably (sample difference energy above -40 dB of the signal);
// 4. the "make an original in its mood" button on the analysed song gives a new WAV of the asked length, and the
//    remake by words ("replace the drums with trap") adds a drum track and exports.
// The WAV parser and the signal here are independent of the app's own code on purpose.
import fs from 'node:fs';
import path from 'node:path';
import { readWav, loudness } from './music.mjs';

const ODE = [64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 64, 62, 62];

/** A mono 16 bit WAV of a plain melody: a few harmonics, short attack and release, 0.35 s per note. */
function melodyWav(notes, rate = 44100) {
  const step = 0.35, dur = 0.32, lead = 0.25;
  const n = Math.ceil((lead + notes.length * step + 0.5) * rate);
  const x = new Float32Array(n);
  notes.forEach((m, k) => {
    const f = 440 * 2 ** ((m - 69) / 12);
    const a = Math.round((lead + k * step) * rate), len = Math.round(dur * rate);
    for (let i = 0; i < len && a + i < n; i++) {
      const t = i / rate;
      const env = Math.min(1, t / 0.01) * Math.min(1, (dur - t) / 0.03);
      x[a + i] += 0.4 * env * (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t) + 0.2 * Math.sin(6 * Math.PI * f * t));
    }
  });
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'latin1'); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8, 'latin1');
  buf.write('fmt ', 12, 'latin1'); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'latin1'); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return buf;
}

/** Longest common subsequence length of two arrays. */
function lcs(a, b) {
  const d = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = a[i - 1] === b[j - 1] ? d[i - 1][j - 1] + 1 : Math.max(d[i - 1][j], d[i][j - 1]);
  return d[a.length][b.length];
}

/** Energy of the difference of two WAVs (over the shorter length) relative to the first, in dB. */
function diffDb(a, b) {
  const n = Math.min(a.frames, b.frames);
  let s = 0, d = 0;
  for (let c = 0; c < Math.min(a.ch.length, b.ch.length); c++) for (let i = 0; i < n; i++) { s += a.ch[c][i] ** 2; d += (a.ch[c][i] - b.ch[c][i]) ** 2; }
  return Math.round(10 * Math.log10((d + 1e-12) / (s + 1e-12)) * 10) / 10;
}

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : Object.assign(new Error(msg), { detail }); };
  const dir = path.join(out, 'songanalysis');
  fs.mkdirSync(dir, { recursive: true });
  const cmd = (type, data, ms = 600000) => client.command(type, data, { timeoutMs: ms });
  const wavOf = async (url, name) => { const bytes = (await client.getBytes(url)).bytes; fs.writeFileSync(path.join(dir, name), bytes); const w = readWav(bytes); if (w.error) fail(`${name} is not a WAV: ${w.error}`); return w; };
  const detail = { os: `${process.platform}-${process.arch}` };
  let t0;

  // 1. a piece of known tempo and key, analysed back
  t0 = Date.now();
  const g = await cmd('music.generate', { prompt: 'energetic rock song in E minor', seconds: 40, bpm: 120, seed: 1, project: false });
  if (g.refused || !g.audioId) fail('music.generate gave no piece', g);
  detail.generateMs = Date.now() - t0;
  t0 = Date.now();
  const a = await cmd('music.analyze', { audioId: g.audioId });
  detail.analyzeMs = Date.now() - t0;
  if (!a.projectId || !a.analysis) fail('music.analyze gave no project', a);
  const an = a.analysis;
  detail.analysis = { bpm: an.bpm, key: an.key?.name, sections: (an.sections || []).map((s) => `${s.label}@${s.s}`), chords: (an.chords || []).length, stems: (a.stems || []).map((s) => s.part), method: a.stemMethod };
  if (Math.abs(an.bpm - 120) > 1.5) fail(`the analysis says ${an.bpm} BPM for a 120 BPM piece`, detail.analysis);
  if (an.key?.name !== 'Em') fail(`the analysis says the key is ${an.key?.name}, the piece is in E minor`, detail.analysis);
  if ((an.sections || []).length < 2) fail('the analysis found no section change', detail.analysis);
  if ((a.stems || []).length !== 4) fail('the analysis did not save four stems', detail.analysis);
  const { project: ap } = await cmd('music.project.get', { id: a.projectId });
  const roles = ap.tracks.map((t) => t.role).filter(Boolean);
  for (const r of ['vocals', 'drums', 'bass', 'other', 'melody']) if (!roles.includes(r)) fail(`the analysed project has no ${r} track`, roles);

  // 2. a known melody transcribed to MIDI notes
  const wav = melodyWav(ODE);
  fs.writeFileSync(path.join(dir, 'melody.wav'), wav);
  const imp = await cmd('music.import', { name: 'melody.wav', base64: wav.toString('base64') });
  if (!imp.audioId) fail('music.import did not take the melody WAV', imp);
  t0 = Date.now();
  const tr = await cmd('music.transcribe', { audioId: imp.audioId, style: 'piano' });
  detail.transcribeMs = Date.now() - t0;
  if (!tr.projectId || !tr.notes?.length) fail('music.transcribe found no notes', tr);
  const got = tr.notes.map((n) => n.m ?? n.midi);
  const match = lcs(ODE, got) / Math.max(ODE.length, got.length);
  detail.transcription = { truth: ODE.length, got: got.length, match: Math.round(match * 100) / 100, notes: got };
  if (match < 0.9) fail(`the transcription matches ${Math.round(match * 100)} percent of the melody`, detail.transcription);

  // 3. a piano roll edit and a mixer effect change the exported WAV
  let { project: p } = await cmd('music.project.get', { id: tr.projectId });
  const mel = p.tracks.find((t) => t.kind === 'notes' && !t.kit && (t.notes || []).length);
  if (!mel) fail('the transcribed project has no note track', p.tracks.map((t) => t.name));
  const exp = async (name) => { const e = await cmd('music.export', { id: p.id, format: 'wav' }); if (e.mime !== 'audio/wav') fail('music.export gave no WAV', e); return wavOf(e.url, name); };
  t0 = Date.now();
  const w0 = await exp('roll-before.wav');
  detail.renderMs = Date.now() - t0;
  const L0 = loudness(w0);
  if (L0.rmsDb < -40) fail(`the rendered project is too quiet (${L0.rmsDb} dBFS)`, L0);
  p = (await cmd('music.edit', { id: p.id, ops: [{ op: 'addNote', track: mel.id, b: 1, d: 2, m: 79, v: 1 }] })).project;
  const w1 = await exp('roll-after.wav');
  const rollDb = diffDb(w0, w1);
  p = (await cmd('music.edit', { id: p.id, ops: [{ op: 'fx', track: mel.id, fx: [{ type: 'distortion', drive: 0.9, mix: 1 }] }] })).project;
  const w2 = await exp('fx-after.wav');
  const fxDb = diffDb(w1, w2);
  detail.edits = { before: L0, pianoRollDiffDb: rollDb, effectDiffDb: fxDb };
  if (rollDb < -40) fail(`the piano roll edit changed the WAV by only ${rollDb} dB`, detail.edits);
  if (fxDb < -40) fail(`the distortion changed the WAV by only ${fxDb} dB`, detail.edits);

  // 4. the remake buttons: an original in the song's mood, and a remake by words
  t0 = Date.now();
  const o = await cmd('music.original', { projectId: a.projectId, seconds: 12 });
  detail.originalMs = Date.now() - t0;
  if (o.refused || !o.audioId || o.audioId === g.audioId) fail('the original in the mood of the song gave no new piece', o);
  const ow = await wavOf(`/api/music/audio?id=${encodeURIComponent(o.audioId)}`, 'original.wav');
  const OL = loudness(ow);
  detail.original = { seconds: ow.seconds, bpm: o.spec?.bpm, reference: o.reference, ...OL };
  if (Math.abs(ow.seconds - 12) > 0.05) fail(`the original lasts ${ow.seconds} s, not 12 s`, detail.original);
  if (OL.rmsDb < -35 || OL.longestSilence > 2.5) fail('the original is too quiet or silent in places', detail.original);
  if (Math.abs((o.spec?.bpm || 0) - Math.round(an.bpm)) > 1) fail(`the original is at ${o.spec?.bpm} BPM, the song at ${an.bpm}`, detail.original);
  t0 = Date.now();
  const rm = await cmd('music.remake', { id: a.projectId, prompt: 'replace the drums with trap' });
  detail.remakeMs = Date.now() - t0;
  if (!rm.understood || !rm.project.tracks.some((t) => t.kit === '808')) fail('the remake by words did not add trap drums', { ops: rm.ops, changed: rm.changed });
  t0 = Date.now();
  const re = await cmd('music.export', { id: a.projectId, format: 'wav' });
  const rw = await wavOf(re.url, 'remake-trap.wav');
  detail.remake = { ops: rm.ops, changed: rm.changed, exportMs: Date.now() - t0, seconds: rw.seconds, ...loudness(rw) };
  if (rw.seconds < 35) fail(`the remake export lasts ${rw.seconds} s`, detail.remake);
  log(`songanalysis: ${an.bpm} BPM ${an.key?.name} in ${detail.analyzeMs} ms, melody ${Math.round(match * 100)}%, roll ${rollDb} dB, fx ${fxDb} dB, original ${ow.seconds} s, trap remake ${rw.seconds} s`);
  return { ok: true, detail };
}
