// The studio's analysis, remake and production commands (registered by src/music/plugin.js on the same engine).
//
//   music.analyze   { audioId, stems?: true }       tempo, beat grid, key, chords, sections, melody, bass and drums as
//                   notes, and four stems; opens as a project: stems as audio tracks, notes muted on instruments
//                   -> { projectId, analysis, stems: [{ part, audioId }], ms }
//   music.transcribe { audioId, style? }            a hummed or played melody (mic or file) to notes with chords, bass
//                   and drums around it -> { projectId, notes, key, chords }
//   music.arrange   { notes (beats), bpm, style? }  the same from notes (a MIDI keyboard take)
//   music.song      { prompt }                      a song by name: a public domain piece opens with its real notes
//                   and the asked arrangement; a modern song answers with the three choices -> { kind, ... }
//   music.original  { name? | prompt? | projectId?, seconds? }  a new original piece in the mood of a reference
//   music.remake    { id, prompt }                  words to edits of a project (tempo, key, mood, drums, acoustic, voice)
//   music.midi.export { id } -> { fileId, url }      music.midi.import { name, base64 } -> { projectId }
//   music.tabs      { id, track? } -> { text }       music.master { id, target?, style? } -> { before, after, fileId, url }
//   music.render    { id } -> { audioId, seconds }   (the mixed project, effects included, for playback)
//   music.export.stems { id } -> { files: [{ track, name, fileId, url }] }
//   music.pd.list {} -> { items }   music.pd.search { q } -> { items }   music.pd.fetch { url } -> { projectId }
// Live: music.progress { phase, fraction }
import fs from 'node:fs';
import { checkContent, refusalKey } from '../policy/content.js';
import { newProject, applyEdit, sanitize, duration, cleanNotes, RATE } from './project.js';
import { writeMidi, readMidi, tabFromNotes, GM_DRUMS } from './midi.js';
import { classifySongPrompt, loadPiece, pdPack, styleOf, parseMutopia, MUTOPIA_SEARCH, isMutopiaMidi } from './library.js';
import { planRemake, parseRemake, drumTrack, changeMode, tracksFromMidi, toBeats, arrange, STYLE_INSTRUMENTS, DRUM_STYLES } from './remake.js';
import { detectKey } from './analyze.js';
import { NOTE_NAMES } from './dsp.js';

/** A job in a worker thread; progress frames go to onProgress. */
export async function runJob(job, data, onProgress = () => {}) {
  const { Worker } = await import('node:worker_threads');
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { workerData: { job, data }, resourceLimits: { maxOldGenerationSizeMb: 900 } });
    w.on('message', (m) => {
      if (m.progress) { onProgress(m.progress); return; }
      if (m.ok) resolve(m.r); else reject(Object.assign(new Error(m.message), { code: 'internal' }));
      w.terminate();
    });
    w.once('error', (e) => reject(Object.assign(new Error(String(e.message || e)), { code: 'internal' })));
  });
}

const r3 = (x) => Math.round(x * 1000) / 1000;
const HITS = { kick: GM_DRUMS.kick, snare: GM_DRUMS.snare, hat: GM_DRUMS.hat, open: GM_DRUMS.open, crash: GM_DRUMS.crash, clap: GM_DRUMS.clap };
const keyText = (root, minor) => `${NOTE_NAMES[root]}${minor ? 'm' : ''}`;

/**
 * @param {{ server, store, source: Function, importBytes: Function, generate: Function, MusicError: any,
 *   turn?: Function|null, live?: Function, job?: typeof runJob, fetchImpl?: typeof fetch }} o
 */
export function registerPro(o) {
  const { server, store, MusicError } = o;
  const live = o.live || (() => {});
  const job = o.job || runJob;
  const fetchImpl = o.fetchImpl || globalThis.fetch;
  const progress = (extra) => (p) => live('music.progress', { ...extra, ...p });
  const cmd = o.cmd;
  const project = (id) => { const p = store.getProject(id); if (!p) throw new MusicError('not_found', 'no such project'); return p; };
  const files = (p) => { const f = {}; for (const t of p.tracks) for (const c of t.clips || []) { const a = store.audioPath(c.audio); if (a && fs.existsSync(a)) f[c.audio] = a; } return f; };
  const saveWav = (bytes, meta) => store.saveAudio(Buffer.from(bytes.buffer ? bytes : bytes), meta);
  const fresh = (name, bpm) => newProject({ name: String(name || '').slice(0, 100), bpm });
  const add = (p, track) => {
    const r = applyEdit(p, { op: 'addNotesTrack', ...track }).result;
    const t = p.tracks.find((x) => x.id === r.track);
    if (track.mute) t.mute = true;
    if (track.volume != null) t.volume = track.volume;
    return t;
  };
  const save = (p) => store.saveProject(sanitize(p, { audioOk: (id) => store.hasAudio(id) }));

  /** Analysis to a project: stems on audio tracks, the notes on muted instrument tracks. */
  function projectFromAnalysis(a, { name, audioId, stems }) {
    const bpm = Math.max(40, Math.min(240, Math.round(a.bpm) || 100));
    const p = fresh(name, bpm);
    const len = a.seconds;
    const orig = applyEdit(p, { op: 'addTrack', name: 'original', role: 'original', audio: audioId, length: len }).result;
    if (stems.length) p.tracks.find((t) => t.id === orig.track).mute = true;
    for (const s of stems) applyEdit(p, { op: 'addTrack', name: s.part, role: s.part, audio: s.audioId, length: len });
    if (a.melody?.length) add(p, { name: 'melody (notes)', role: 'melody', instrument: 'lead', notes: toBeats(a.melody, bpm), mute: true });
    if (a.bass?.length) add(p, { name: 'bass (notes)', role: 'bass', instrument: 'bass', notes: toBeats(a.bass, bpm), mute: true });
    if (a.chords?.length) {
      const notes = [];
      for (const c of a.chords) for (const iv of [0, c.quality === 'min' ? 3 : 4, 7]) notes.push({ t: c.s, dur: Math.max(0.1, c.e - c.s), midi: 48 + c.root + iv + (48 + c.root + iv < 52 ? 12 : 0), vel: 0.55 });
      add(p, { name: 'chords (notes)', role: 'chords', instrument: 'pad', notes: toBeats(notes, bpm), mute: true });
    }
    if (a.drums?.length) add(p, { name: 'drums (notes)', role: 'drums', kit: 'studio', notes: a.drums.map((h) => ({ b: r3(h.t * bpm / 60), d: 0.25, m: HITS[h.kind] || 38, v: h.vel })), mute: true });
    p.analysis = summary(a);
    return p;
  }
  const summary = (a) => ({
    seconds: a.seconds, bpm: a.bpm, tempoConfidence: a.tempoConfidence, key: a.key, chords: a.chords, sections: a.sections, tempoCurve: a.tempoCurve,
    beats: (a.beats || []).slice(0, 4000), counts: { melody: a.melody?.length || 0, bass: a.bass?.length || 0, drums: a.drums?.length || 0 }, ms: a.ms,
  });

  cmd('music.analyze', async (d) => {
    const audioId = String(d.audioId || '');
    const file = store.audioPath(audioId);
    if (!file || !fs.existsSync(file)) throw new MusicError('not_found', 'no such audio');
    const t0 = Date.now();
    const withStems = d.stems !== false;
    const r = await job('analyze', { file, stems: withStems }, progress({ audioId }));
    const meta = store.audioMeta(audioId) || {};
    const name = meta.name || 'song';
    const stems = Object.entries(r.stems || {}).map(([part, bytes]) => ({ part, audioId: store.saveAudio(Buffer.from(bytes), { name: `${name} (${part})`, kind: 'stem', part, method: r.stemMethod }) }));
    const p = projectFromAnalysis(r.analysis, { name, audioId, stems });
    p.analysis.stemMethod = r.stemMethod;
    save(p);
    const melodyNotes = p.tracks.find((t) => t.role === 'melody')?.notes || [];
    const tab = tabFromNotes(melodyNotes.slice(0, 400).map((n) => ({ t: n.b * 60 / p.bpm, midi: n.m })), { bpm: p.bpm });
    live('music.progress', { audioId, phase: 'done', fraction: 1 });
    return { projectId: p.id, analysis: p.analysis, stems, stemMethod: r.stemMethod, tab: tab.text.slice(0, 20000), ms: Date.now() - t0 };
  });

  async function arrangedProject(notes, bpm, style, name) {
    const a = arrange(notes, { style });
    const p = fresh(name, bpm);
    for (const t of a.tracks) add(p, t);
    p.analysis = { bpm, key: a.key, chords: a.chords.map((c) => ({ s: r3(c.bar * 4 * 60 / bpm), e: r3((c.bar + 1) * 4 * 60 / bpm), name: c.name })) };
    save(p);
    return { projectId: p.id, notes, key: a.key, chords: a.chords };
  }

  cmd('music.transcribe', async (d) => {
    const file = store.audioPath(String(d.audioId || ''));
    if (!file || !fs.existsSync(file)) throw new MusicError('not_found', 'no such audio');
    const r = await job('analyze', { file, stems: false }, progress({ audioId: d.audioId }));
    const a = r.analysis;
    if (!a.melody?.length) return { empty: true, projectId: null };
    // a hum has no reliable beat: keep its own timing at the detected tempo, or 100 when there is none
    const bpm = a.tempoConfidence > 0.5 && a.bpm >= 60 && a.bpm <= 180 ? Math.round(a.bpm) : 100;
    const style = DRUM_STYLES[d.style] || STYLE_INSTRUMENTS[d.style] ? d.style : 'piano';
    return arrangedProject(toBeats(a.melody, bpm), bpm, style, d.name || 'melody');
  });

  cmd('music.arrange', async (d) => {
    const notes = cleanNotes(d.notes);
    if (!notes.length) throw new MusicError('bad_request', 'no notes');
    const bpm = Math.max(40, Math.min(240, Math.round(Number(d.bpm) || 100)));
    const style = DRUM_STYLES[d.style] || STYLE_INSTRUMENTS[d.style] ? d.style : 'piano';
    return arrangedProject(notes, bpm, style, d.name || 'melody');
  });

  /** A MIDI file to a project (tracks on instruments); the arrangement words of `prompt` applied. */
  async function projectFromMidi(midi, { name, prompt = '', piece = null }) {
    const bpm = Math.max(40, Math.min(240, Math.round(midi.bpm) || 100));
    const p = fresh(name, bpm);
    for (const t of tracksFromMidi(midi)) add(p, t);
    if (!p.tracks.length) throw new MusicError('bad_request', 'this MIDI file has no notes');
    const all = p.tracks.filter((t) => !t.kit).flatMap((t) => t.notes);
    const hist = new Float32Array(12);
    for (const n of all) hist[n.m % 12] += n.d;
    p.analysis = { bpm, key: detectKey(hist), source: piece ? { title: piece.title, composer: piece.composer, license: piece.license, url: piece.source } : null };
    let ops = [];
    if (prompt) { ops = parseRemake(prompt); await applyOps(p, ops); }
    save(p);
    return { project: p, ops };
  }

  cmd('music.song', async (d) => {
    const prompt = String(d.prompt || '').trim().slice(0, 600);
    if (!prompt) throw new MusicError('bad_request', 'name a song');
    const c = checkContent(prompt);
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) };
    const k = classifySongPrompt(prompt);
    if (k.kind === 'pd') {
      const piece = loadPiece(k.piece.id);
      const { project: p, ops } = await projectFromMidi(piece.midi, { name: piece.title, prompt, piece });
      return { kind: 'pd', projectId: p.id, piece: { id: piece.id, title: piece.title, composer: piece.composer, license: piece.license, source: piece.source }, ops };
    }
    if (k.kind === 'named') return { kind: 'named', name: k.name, artist: k.artist, choices: ['import', 'hum', 'original'] };
    return { kind: 'none' };
  });

  cmd('music.original', async (d) => {
    const ref = String(d.name || d.prompt || '').trim().slice(0, 300);
    const c = checkContent(ref);
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) };
    let st;
    if (d.projectId) {
      // from an analysed song: its tempo, key and mode, the mood from the mode and the tempo
      const p = project(d.projectId);
      const a = p.analysis || {};
      const minor = a.key?.mode === 'minor';
      st = { bpm: Math.round(a.bpm || p.bpm), minor, root: a.key?.root, mood: minor ? (a.bpm > 115 ? 'energetic' : 'sad') : (a.bpm > 110 ? 'happy' : 'calm'), style: p.tracks.some((t) => t.role === 'drums') ? (a.bpm > 115 ? 'rock' : 'lofi') : 'piano', source: 'analysis' };
    } else {
      if (!ref) throw new MusicError('bad_request', 'name a song or pick an analysed project');
      st = await styleOf(ref, { turn: o.turn });
    }
    const root = Number.isInteger(st.root) ? st.root : null;
    const words = `${st.mood} ${st.style} ${st.bpm} bpm${root != null ? ` in ${NOTE_NAMES[root].replace('Eb', 'd#').replace('Ab', 'g#').replace('Bb', 'a#').toLowerCase()} ${st.minor ? 'minor' : 'major'}` : st.minor ? ' minor' : ''}`;
    const seconds = Math.max(8, Math.min(300, Number(d.seconds) || 30));
    const g = await o.generate(words, { seconds, bpm: st.bpm, mood: st.mood, style: st.style, seed: Number.isInteger(d.seed) ? d.seed : undefined });
    return { ...g, reference: st, original: true };
  });

  /** Applies remake edits; audio stems are stretched or pitch shifted in the worker. Returns what changed. */
  async function applyOps(p, ops) {
    const changed = [];
    const curKey = () => {
      if (p.analysis?.key?.root != null) return { root: p.analysis.key.root, minor: p.analysis.key.mode === 'minor' };
      const hist = new Float32Array(12);
      for (const t of p.tracks) if (t.kind === 'notes' && !t.kit) for (const n of t.notes) hist[n.m % 12] += n.d;
      const k = detectKey(hist);
      return { root: k.root, minor: k.mode === 'minor' };
    };
    const setKey = (root, minor) => { p.analysis = { ...(p.analysis || {}), key: { ...(p.analysis?.key || {}), root, mode: minor ? 'minor' : 'major', name: keyText(root, minor) } }; };
    let speed = 1, semis = 0;
    const roleTracks = (role) => p.tracks.filter((t) => t.role === role || (role === 'drums' && t.kit));
    const has = (op) => ops.some((x) => x.op === op);
    for (const op of ops) {
      if (op.op === 'bpm') speed *= op.value / p.bpm;
      if (op.op === 'tempo') speed *= op.factor;
      if (op.op === 'mood') {
        const k = curKey();
        if (!has('tempo') && !has('bpm')) speed *= op.mood === 'sad' ? 0.9 : 1.08;
        for (const t of p.tracks) if (t.kind === 'notes' && !t.kit) t.notes = cleanNotes(changeMode(t.notes, k.root, op.mood === 'sad'));
        setKey(k.root, op.mood === 'sad');
        const fx = (p.master?.fx || []).filter((f) => f.type !== 'reverb' && f.type !== 'eq');
        fx.push(op.mood === 'sad' ? { type: 'eq', low: 1, mid: 0, high: -3, midFreq: 1000 } : { type: 'eq', low: 0, mid: 0, high: 2, midFreq: 1000 }, { type: 'reverb', mix: op.mood === 'sad' ? 0.3 : 0.15, size: 0.6 });
        applyEdit(p, { op: 'fx', track: 'master', fx });
        changed.push(`mood:${op.mood}`);
      }
      if (op.op === 'key') {
        const k = curKey();
        let shift = ((op.root - k.root) % 12 + 12) % 12;
        if (shift > 6) shift -= 12;
        semis += shift;
        for (const t of p.tracks) if (t.kind === 'notes' && !t.kit) {
          let notes = t.notes.map((n) => ({ ...n, m: n.m + shift }));
          if (op.minor !== k.minor) notes = changeMode(notes, op.root, op.minor);
          t.notes = cleanNotes(notes);
        }
        setKey(op.root, op.minor);
        changed.push(`key:${keyText(op.root, op.minor)}`);
      }
      if (op.op === 'drums' || (op.op === 'style' && DRUM_STYLES[op.style])) {
        for (const t of roleTracks('drums')) t.mute = true;
        p.tracks = p.tracks.filter((t) => t.role !== 'remake-drums');
        const bars = Math.max(1, Math.ceil(duration(p) / (240 / p.bpm)));
        const tr = drumTrack(op.style, bars, `drums (${op.style})`);
        add(p, { ...tr, role: 'remake-drums' });
        changed.push(`drums:${op.style}`);
      }
      if (op.op === 'style' || op.op === 'acoustic') {
        const style = op.op === 'acoustic' ? 'acoustic' : op.style;
        const ins = STYLE_INSTRUMENTS[style];
        if (ins) for (const t of p.tracks) if (t.kind === 'notes' && !t.kit) { t.instrument = ins[t.role] || ins.chords; }
        if (op.op === 'acoustic') {
          for (const t of p.tracks) {
            if (t.kind !== 'notes' && ['drums', 'other', 'bass'].includes(t.role)) t.mute = true;
            if (t.kind === 'notes' && ['chords', 'bass'].includes(t.role)) t.mute = false;
            if (t.kit) t.mute = true;
          }
          p.tracks = p.tracks.filter((t) => t.role !== 'remake-drums');
          add(p, { ...drumTrack('acoustic', Math.max(1, Math.ceil(duration(p) / (240 / p.bpm))), 'drums (acoustic)'), role: 'remake-drums', volume: 0.7 });
        }
        changed.push(`style:${style}`);
      }
      if (op.op === 'mute') { for (const t of roleTracks(op.role)) t.mute = true; changed.push(`mute:${op.role}`); }
      if (op.op === 'only') { for (const t of p.tracks) t.mute = !(t.role === op.role && t.kind !== 'notes'); changed.push(`only:${op.role}`); }
    }
    // recorded audio follows tempo and key changes (drums keep their pitch)
    if (Math.abs(speed - 1) > 0.005 || semis) {
      const done = new Map();
      for (const t of p.tracks) {
        if (t.kind === 'notes') continue;
        const st = t.role === 'drums' ? 0 : semis;
        for (const c of t.clips) {
          const keyId = `${c.audio}|${st}`;
          if (!done.has(keyId)) {
            const f = store.audioPath(c.audio);
            const r = await job('stretch', { file: f, speed, semitones: st }, progress({ phase: 'stretch' }));
            done.set(keyId, store.saveAudio(Buffer.from(r.wav), { name: `${store.audioMeta(c.audio)?.name || 'audio'} (remake)`, kind: 'remake' }));
          }
          c.audio = done.get(keyId);
          c.start = r3(c.start / speed); c.offset = r3(c.offset / speed); c.length = r3(c.length / speed);
          c.fadeIn = r3(c.fadeIn / speed); c.fadeOut = r3(c.fadeOut / speed);
        }
      }
      if (Math.abs(speed - 1) > 0.005) {
        const old = p.bpm;
        p.bpm = Math.max(40, Math.min(240, Math.round(old * speed)));
        // notes are in beats: they follow the new tempo; the loop region and analysis times scale like the audio
        p.loop = { ...p.loop, start: r3(p.loop.start / speed), end: r3(p.loop.end / speed) };
        if (p.analysis) p.analysis = { ...p.analysis, bpm: Math.round((p.analysis.bpm || old) * speed * 10) / 10, sections: (p.analysis.sections || []).map((s) => ({ ...s, s: r3(s.s / speed), e: r3(s.e / speed) })), chords: (p.analysis.chords || []).map((s) => ({ ...s, s: r3(s.s / speed), e: r3(s.e / speed) })), beats: (p.analysis.beats || []).map((b) => r3(b / speed)) };
        changed.unshift(`tempo:${p.bpm}`);
      }
    }
    return changed;
  }

  cmd('music.remake', async (d) => {
    const p = project(d.id);
    const text = String(d.prompt || '').trim().slice(0, 600);
    const plan = Array.isArray(d.ops) ? { ops: d.ops, source: 'given' } : await planRemake(text, { turn: o.turn });
    if (!plan.ops.length) return { project: p, ops: [], changed: [], understood: false };
    const changed = await applyOps(p, plan.ops);
    const saved = save(p);
    return { project: saved, ops: plan.ops, changed, source: plan.source, understood: true };
  });

  cmd('music.midi.export', (d) => {
    const p = project(d.id);
    const beat = 60 / p.bpm;
    const tracks = p.tracks.filter((t) => t.kind === 'notes' && !t.mute).map((t) => (t.kit
      ? { name: t.name, drums: true, notes: [...(t.notes || []).map((n) => ({ t: n.b * beat, dur: n.d * beat, midi: n.m, vel: n.v })), ...patternNotes(t, p.bpm)] }
      : { name: t.name, program: { piano: 0, epiano: 4, bell: 14, pluck: 25, drive: 30, bass: 33, sawbass: 38, subpad: 89, pad: 89, strings: 48, lead: 80, saw: 81 }[t.instrument] ?? 0, notes: t.notes.map((n) => ({ t: n.b * beat, dur: n.d * beat, midi: n.m, vel: n.v })) }));
    if (!tracks.length) throw new MusicError('bad_request', 'the project has no note tracks playing');
    const bytes = writeMidi({ bpm: p.bpm, tracks });
    const { id, file } = store.newExport('mid');
    fs.writeFileSync(file, bytes);
    return { fileId: id, name: `${(p.name || 'music').replace(/[^\p{L}\p{N}._ -]+/gu, '_').slice(0, 60) || 'music'}.mid`, mime: 'audio/midi', bytes: bytes.length, url: `/api/music/file?id=${id}`, tracks: tracks.length };
  });
  const patternNotes = (t, bpm) => {
    const out = [];
    const pt = t.pattern;
    if (!pt?.rows) return out;
    const step = 60 / bpm * 4 / pt.steps;
    for (let bar = pt.from; bar < pt.from + pt.bars; bar++) for (const [row, vals] of Object.entries(pt.rows)) vals.forEach((v, s) => { if (v > 0) out.push({ t: bar * step * pt.steps + s * step, dur: step, midi: HITS[row] || 38, vel: v }); });
    return out;
  };

  cmd('music.midi.import', async (d) => {
    const b64 = String(d.base64 || '').replace(/^data:[^,]*,/, '');
    if (!b64) throw new MusicError('bad_request', 'no file');
    let midi;
    try { midi = readMidi(Buffer.from(b64, 'base64')); } catch (err) { throw new MusicError('bad_request', String(err.message || err)); }
    const { project: p } = await projectFromMidi(midi, { name: String(d.name || 'MIDI').replace(/\.midi?$/i, '') });
    return { projectId: p.id, tracks: p.tracks.length, bpm: p.bpm };
  });

  cmd('music.tabs', (d) => {
    const p = project(d.id);
    const t = (d.track ? p.tracks.find((x) => x.id === d.track) : null) || p.tracks.find((x) => x.kind === 'notes' && !x.kit && (x.role === 'melody' || !x.role)) || p.tracks.find((x) => x.kind === 'notes' && !x.kit);
    if (!t) throw new MusicError('bad_request', 'no note track for a tab');
    const r = tabFromNotes(t.notes.slice(0, 2000).map((n) => ({ t: n.b * 60 / p.bpm, midi: n.m })), { bpm: p.bpm });
    return { track: t.id, name: t.name, text: r.text };
  });

  const render = async (p, extra = {}) => {
    if (!duration(p)) throw new MusicError('bad_request', 'the project has no sound yet');
    return job('render', { project: p, files: files(p), ...extra }, progress({ phase: 'render' }));
  };

  cmd('music.render', async (d) => {
    const p = project(d.id);
    const r = await render(p);
    const audioId = store.saveAudio(Buffer.from(r.wav), { name: `${p.name || 'music'} (mix)`, kind: 'render', project: p.id });
    return { audioId, seconds: r3(r.seconds) };
  });

  cmd('music.master', async (d) => {
    const p = project(d.id);
    const target = Math.max(-24, Math.min(-6, Number(d.target) || -14));
    const r = await render(p, { master: { target, ceiling: -1, style: ['warm', 'bright', 'balanced'].includes(d.style) ? d.style : 'balanced' } });
    const { id, file } = store.newExport('wav');
    fs.writeFileSync(file, Buffer.from(r.wav));
    return { fileId: id, name: `${(p.name || 'music').slice(0, 60)} (master).wav`, mime: 'audio/wav', url: `/api/music/file?id=${id}`, bytes: r.wav.length, seconds: r3(r.seconds), ...r.report };
  });

  cmd('music.export.stems', async (d) => {
    const p = project(d.id);
    const out = [];
    for (const t of p.tracks.filter((x) => !x.mute).slice(0, 16)) {
      const r = await render(p, { solo: t.id, end: duration(p) });
      const { id, file } = store.newExport('wav');
      fs.writeFileSync(file, Buffer.from(r.wav));
      out.push({ track: t.id, name: `${t.name || 'track'}.wav`, fileId: id, url: `/api/music/file?id=${id}`, bytes: r.wav.length });
    }
    return { files: out };
  });

  cmd('music.pd.list', () => ({ items: pdPack().map(({ id, title, composer, license, source }) => ({ id, title, composer, license, source })) }));
  cmd('music.pd.open', async (d) => {
    const piece = loadPiece(String(d.id || ''));
    if (!piece) throw new MusicError('not_found', 'no such piece');
    const { project: p, ops } = await projectFromMidi(piece.midi, { name: piece.title, prompt: String(d.prompt || ''), piece });
    return { projectId: p.id, ops };
  });
  cmd('music.pd.search', async (d) => {
    const q = String(d.q || '').trim();
    if (!q) throw new MusicError('bad_request', 'what to search');
    if (!fetchImpl) throw new MusicError('unavailable', 'no network here');
    const res = await fetchImpl(MUTOPIA_SEARCH(q), { signal: AbortSignal.timeout?.(20000) });
    if (!res.ok) throw new MusicError('unavailable', `the sheet music library answered ${res.status}`);
    return { items: parseMutopia(await res.text()), source: 'mutopiaproject.org' };
  });
  cmd('music.pd.fetch', async (d) => {
    if (!isMutopiaMidi(d.url)) throw new MusicError('bad_request', 'only MIDI files of the Mutopia Project');
    const res = await fetchImpl(d.url, { signal: AbortSignal.timeout?.(30000) });
    if (!res.ok) throw new MusicError('unavailable', `the sheet music library answered ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 2 * 1024 * 1024) throw new MusicError('too_large', 'this file is too large');
    let midi;
    try { midi = readMidi(buf); } catch (err) { throw new MusicError('bad_request', String(err.message || err)); }
    const { project: p, ops } = await projectFromMidi(midi, { name: String(d.title || d.url.split('/').pop().replace(/\.mid$/, '')).slice(0, 100), prompt: String(d.prompt || ''), piece: { title: d.title || '', composer: d.composer || '', license: d.license || 'see mutopiaproject.org', source: d.url } });
    return { projectId: p.id, ops };
  });

  return { applyOps, projectFromAnalysis, render };
}

export { RATE };
