// Music studio, the producer side: song analysis and remakes, songs by name (public domain notes, or the three
// choices for a modern song), piano roll, step sequencer, mixer with inserts and automation, mastering, MIDI
// keyboard (Web MIDI) and a live synth on the audio thread (AudioWorklet, ui/music/synth-worklet.js).
// The engine does every edit and the render (src/music/pro.js, music.edit); this file only draws and asks.
import { h, clear, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';
import { call } from '../js/panel.js';
import { notify } from '../js/notify.js';

export const SYNTHS = ['piano', 'epiano', 'bell', 'pluck', 'drive', 'bass', 'sawbass', 'subpad', 'pad', 'strings', 'lead', 'saw'];
export const KITS = ['studio', '808', 'lofi', 'acoustic'];
export const ROWS = ['kick', 'snare', 'clap', 'hat', 'open', 'crash'];
export const FX = { eq: { low: [-18, 18, 0.5], mid: [-18, 18, 0.5], high: [-18, 18, 0.5] }, compressor: { threshold: [-60, 0, 1], ratio: [1, 20, 0.5] }, reverb: { mix: [0, 1, 0.05], size: [0, 1, 0.05] },
  delay: { time: [0.05, 1.5, 0.01], feedback: [0, 0.9, 0.05], mix: [0, 1, 0.05] }, distortion: { drive: [0, 1, 0.05], mix: [0, 1, 0.05] }, filter: { cutoff: [40, 18000, 10], q: [0.1, 12, 0.1] }, limiter: { ceiling: [-12, 0, 0.5] } };
const FX_NEW = { eq: { low: 0, mid: 0, high: 0, midFreq: 1000 }, compressor: { threshold: -18, ratio: 4, attack: 0.01, release: 0.15, makeup: 0 }, reverb: { mix: 0.25, size: 0.6 },
  delay: { time: 0.375, feedback: 0.35, mix: 0.25 }, distortion: { drive: 0.5, mix: 1 }, filter: { mode: 'lowpass', cutoff: 8000, q: 0.7 }, limiter: { ceiling: -1 } };
/** The owner's remake examples, offered as one tap chips. */
export const REMAKE_CHIPS = ['music.pro.chip.trap', 'music.pro.chip.slowSad', 'music.pro.chip.keyDm', 'music.pro.chip.acoustic', 'music.pro.chip.noVoice'];
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const noteName = (m) => `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
const fmt = (s) => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); const r = Math.round(s - m * 60); return `${m}:${r < 10 ? '0' : ''}${r}`; };

/* ---------- live synth (AudioWorklet) and the MIDI keyboard ---------- */

let synthNode = null;
let synthPending = null;
/** The worklet synth (or a plain oscillator stand-in where the browser has no AudioWorklet). */
export async function liveSynth(actx) {
  if (synthNode) return synthNode;
  if (synthPending) return synthPending;
  synthPending = (async () => {
    if (actx?.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await actx.audioWorklet.addModule('/music/synth-worklet.js');
        const node = new AudioWorkletNode(actx, 'hivedesk-studio-synth', { outputChannelCount: [2] });
        node.connect(actx.destination);
        synthNode = { on: (m, v = 0.8) => node.port.postMessage({ type: 'on', m, v }), off: (m) => node.port.postMessage({ type: 'off', m }), wave: (w) => node.port.postMessage({ type: 'wave', value: w }), allOff: () => node.port.postMessage({ type: 'all-off' }), worklet: true };
        return synthNode;
      } catch { /* below */ }
    }
    const held = new Map();
    synthNode = {
      worklet: false,
      on: (m, v = 0.8) => { if (!actx) return; const o = actx.createOscillator(); const g = actx.createGain(); o.frequency.value = 440 * 2 ** ((m - 69) / 12); g.gain.value = 0.15 * v; o.connect(g).connect(actx.destination); o.start(); held.set(m, o); },
      off: (m) => { const o = held.get(m); if (o) { try { o.stop(); } catch { /* ended */ } held.delete(m); } },
      wave: () => {}, allOff: () => { for (const m of [...held.keys()]) synthNode.off(m); },
    };
    return synthNode;
  })();
  return synthPending;
}

/* ---------- the views ---------- */

/**
 * @param {{ S: object, audio: () => AudioContext, edit: Function, loadProject: Function, upload: Function, changed: Function,
 *   refreshList: Function, stop: Function }} api
 */
export function createPro(api) {
  const { S } = api;
  S.tab ||= 'tracks';
  S.rollLen ||= 1;
  S.cursor ||= { step: 0, m: 60 };
  const project = () => S.project;
  const tracks = (pred) => (project()?.tracks || []).filter(pred);
  const noteTracks = () => tracks((x) => x.kind === 'notes' && !x.kit);
  const kitTracks = () => tracks((x) => x.kind === 'notes' && x.kit);
  const pickTrack = (list, id) => list.find((x) => x.id === id) || list[0] || null;
  const busy = (k) => { S.busy = k; api.changed(); };
  const done = () => { S.busy = ''; api.changed(); };

  async function open(id) { if (id) { await api.loadProject(id); api.refreshList(); } }

  /** Analysis of an audio source (a file, a recording or a clip of the project): stems, notes and the rest. */
  async function analyzeAudio(audioId) {
    busy('analyze');
    const r = await call('music.analyze', { audioId }, { timeout: 15 * 60000 });
    done();
    if (!r?.projectId) return null;
    S.tab = 'song';
    S.tab_ = r.tab || '';
    await open(r.projectId);
    notify({ title: t('music.pro.analyzed', { bpm: Math.round(r.analysis.bpm), key: r.analysis.key?.name || '?' }), tone: 'ok', timeout: 6000 });
    return r;
  }
  async function analyzeFile(file) {
    busy('import');
    const a = await api.upload(file, file.name || 'song');
    done();
    if (a) await analyzeAudio(a.audioId);
  }

  /** The prompt of the "make music" box: a song by name first, then words to music. */
  async function fromPrompt(text) {
    const r = await call('music.song', { prompt: text }, { timeout: 120000 });
    if (r?.refused) { notify({ title: t(r.key), tone: 'bad' }); return 'done'; }
    if (r?.kind === 'pd') { S.song = null; S.tab = 'roll'; await open(r.projectId); notify({ title: t('music.pro.pdOpened', { title: r.piece.title }), body: `${r.piece.composer} · ${r.piece.license}`, tone: 'ok', timeout: 7000 }); return 'done'; }
    if (r?.kind === 'named') { S.song = { name: r.name, artist: r.artist }; api.changed(); return 'done'; }
    return 'none';
  }

  async function original(name, extra = {}) {
    busy('compose');
    const r = await call('music.original', { name, ...extra, seconds: S.seconds || 30 }, { timeout: 300000 });
    done();
    if (r?.refused) { notify({ title: t(r.key), tone: 'bad' }); return; }
    if (r?.projectId) { S.song = null; await open(r.projectId); notify({ title: t('music.pro.originalMade', { bpm: r.reference?.bpm || r.spec?.bpm }), tone: 'ok', timeout: 6000 }); }
  }

  /** Hum or play: a microphone take goes through music.transcribe; a MIDI keyboard take through music.arrange. */
  async function hum() {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (err) { notify({ title: t('music.noMic'), body: String(err.message || err), tone: 'bad' }); return; }
    const c = api.audio();
    await c.resume?.();
    const src = c.createMediaStreamSource(stream);
    const proc = c.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    proc.onaudioprocess = (e) => { if (S.humming) chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
    const mute = c.createGain();
    mute.gain.value = 0;
    src.connect(proc).connect(mute).connect(c.destination);
    S.humming = { stop: async () => {
      S.humming = null;
      try { proc.disconnect(); src.disconnect(); } catch { /* gone */ }
      for (const tr of stream.getTracks()) tr.stop();
      let n = 0;
      for (const ch of chunks) n += ch.length;
      if (n < c.sampleRate * 0.5) { api.changed(); return; }
      const all = new Float32Array(n);
      let o = 0;
      for (const ch of chunks) { all.set(ch, o); o += ch.length; }
      busy('analyze');
      const a = await api.upload(api.wav16(all, c.sampleRate), 'melody.wav');
      const r = a ? await call('music.transcribe', { audioId: a.audioId, style: S.humStyle || 'piano' }, { timeout: 600000 }) : null;
      done();
      if (r?.empty) notify({ title: t('music.pro.noNotes'), tone: 'bad' });
      if (r?.projectId) { S.song = null; S.tab = 'roll'; await open(r.projectId); }
    } };
    api.changed();
  }

  async function remake(text) {
    if (!project() || !String(text || '').trim()) return;
    busy('remake');
    const r = await call('music.remake', { id: project().id, prompt: text }, { timeout: 15 * 60000 });
    done();
    if (!r) return;
    if (!r.understood) { notify({ title: t('music.pro.notUnderstood'), tone: 'bad' }); return; }
    S.project = r.project;
    S.buffers?.clear?.();
    api.changed();
    notify({ title: t('music.pro.remade'), body: r.changed.join(', '), tone: 'ok', timeout: 6000 });
  }

  async function download(cmd, data, timeout = 600000) {
    busy('export');
    const r = await call(cmd, data, { timeout });
    done();
    const list = r?.files || (r?.fileId ? [r] : []);
    for (const f of list) {
      const a = h('a', { href: net.withToken(`/api/music/file?id=${encodeURIComponent(f.fileId)}&download=1`), download: f.name });
      document.body.append(a);
      a.click();
      a.remove();
    }
    return r;
  }

  /* ----- the three choices for a modern song ----- */
  function songCard() {
    const s = S.song;
    if (!s) return null;
    const file = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.m4a,.ogg,.flac', hidden: true, on: { change: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) analyzeFile(f); } } });
    return h('section', { class: 'ms-song', role: 'region', 'aria-label': t('music.pro.songTitle') },
      h('p', { class: 'ms-song-line', text: t('music.pro.named', { name: s.name }) }),
      h('div', { class: 'wp-row ms-choices' },
        h('button', { type: 'button', class: 'btn', on: { click: () => file.click() } }, icon('upload'), h('span', { tx: 'music.pro.choice.import' })),
        h('button', { type: 'button', class: `btn${S.humming ? ' ms-recording' : ''}`, on: { click: () => (S.humming ? S.humming.stop() : hum()) } }, icon('mic'), h('span', { tx: S.humming ? 'music.pro.choice.humStop' : 'music.pro.choice.hum' })),
        h('button', { type: 'button', class: 'btn btn-primary', disabled: !!S.busy, on: { click: () => original(s.name) } }, icon('sparkle'), h('span', { tx: 'music.pro.choice.original' }))),
      h('p', { class: 'wp-muted small', tx: 'music.pro.namedHelp' }),
      file);
  }

  /* ----- song tab: analysis, remake, tabs, MIDI ----- */
  function lane(items, total, cls, label) {
    return h('div', { class: `ms-lane2 ${cls}`, role: 'list', 'aria-label': label },
      ...items.map((x) => h('span', { role: 'listitem', class: 'ms-seg', title: `${x.name || t(`music.pro.section.${x.label}`)} ${fmt(x.s)}`, style: { left: `${(x.s / total) * 100}%`, width: `${Math.max(0.5, ((x.e - x.s) / total) * 100)}%` }, text: x.name || t(`music.pro.section.${x.label}`) })));
  }
  function songView() {
    const p = project();
    const a = p?.analysis;
    const file = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.m4a,.ogg,.flac', hidden: true, on: { change: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) analyzeFile(f); } } });
    const midiIn = h('input', { type: 'file', accept: '.mid,.midi,audio/midi', hidden: true, on: { change: async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
      const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, '')); r.readAsDataURL(f); });
      const r = await call('music.midi.import', { name: f.name, base64: b64 });
      if (r?.projectId) { S.tab = 'roll'; await open(r.projectId); }
    } } });
    const clipAudio = p?.tracks.find((x) => x.role === 'original')?.clips[0]?.audio || p?.tracks.flatMap((x) => x.clips || []).find((c) => c.id === S.sel)?.audio;
    const top = h('div', { class: 'wp-row ms-analyze' },
      h('button', { type: 'button', class: 'btn btn-primary', disabled: !!S.busy, on: { click: () => file.click() } }, icon('upload'), h('span', { tx: 'music.pro.analyzeFile' })),
      clipAudio && !a?.stemMethod ? h('button', { type: 'button', class: 'btn', disabled: !!S.busy, on: { click: () => analyzeAudio(clipAudio) } }, icon('search'), h('span', { tx: 'music.pro.analyzeClip' })) : null,
      h('button', { type: 'button', class: 'btn', on: { click: () => midiIn.click() } }, icon('upload'), h('span', { tx: 'music.pro.importMidi' })),
      file, midiIn);
    if (!a) return h('div', { class: 'ms-songview' }, top, h('p', { class: 'wp-muted', tx: 'music.pro.analyzeHint' }), h('p', { class: 'wp-muted small', tx: 'music.pro.analyzeHonest' }));
    const total = Math.max(1, a.seconds || (p.tracks.flatMap((x) => x.clips || []).reduce((m, c) => Math.max(m, c.start + c.length), 0)));
    const remakeBox = h('textarea', { class: 'wp-in ms-prompt', rows: 2, tp: 'music.pro.remakePh', 'aria-label': t('music.pro.remakeLabel'), value: S.remakeText || '', on: { input: (e) => { S.remakeText = e.target.value; } } });
    return h('div', { class: 'ms-songview' }, top,
      h('dl', { class: 'ms-facts' },
        h('dt', { tx: 'music.pro.tempo' }), h('dd', { text: `${Math.round(a.bpm * 10) / 10} BPM${a.tempoConfidence != null ? ` (${Math.round(a.tempoConfidence * 100)}%)` : ''}` }),
        h('dt', { tx: 'music.pro.key' }), h('dd', { text: a.key?.name || '?' }),
        a.counts ? h('dt', { tx: 'music.pro.notes' }) : null, a.counts ? h('dd', { text: t('music.pro.counts', a.counts) }) : null,
        a.stemMethod ? h('dt', { tx: 'music.pro.stems' }) : null, a.stemMethod ? h('dd', { tx: 'music.pro.stemsHonest' }) : null,
        a.source?.title ? h('dt', { tx: 'music.pro.source' }) : null, a.source?.title ? h('dd', { text: `${a.source.title} · ${a.source.composer} · ${a.source.license}` }) : null),
      a.sections?.length ? h('div', { class: 'ms-lanes' }, h('span', { class: 'ms-lane-name', tx: 'music.pro.sections' }), lane(a.sections, total, 'ms-sections', t('music.pro.sections'))) : null,
      a.chords?.length ? h('div', { class: 'ms-lanes' }, h('span', { class: 'ms-lane-name', tx: 'music.pro.chords' }), lane(a.chords.slice(0, 400), total, 'ms-chords', t('music.pro.chords'))) : null,
      h('section', { class: 'ms-make' },
        h('h3', { class: 'ms-h', tx: 'music.pro.remakeTitle' }), remakeBox,
        h('div', { class: 'wp-row ms-chips' }, ...REMAKE_CHIPS.map((k) => h('button', { type: 'button', class: 'btn btn-xs', tx: k, on: { click: () => { S.remakeText = t(k); remake(S.remakeText); } } }))),
        h('div', { class: 'wp-row' },
          h('button', { type: 'button', class: 'btn btn-primary', disabled: !!S.busy, on: { click: () => remake(S.remakeText) } }, icon('wand'), h('span', { tx: 'music.pro.remake' })),
          h('button', { type: 'button', class: 'btn', disabled: !!S.busy, on: { click: () => original('', { projectId: p.id }) } }, icon('sparkle'), h('span', { tx: 'music.pro.choice.original' })))),
      h('div', { class: 'wp-row ms-export' },
        h('button', { type: 'button', class: 'btn', on: { click: () => download('music.midi.export', { id: p.id }) } }, icon('download'), h('span', { tx: 'music.pro.saveMidi' })),
        h('button', { type: 'button', class: 'btn', on: { click: async () => { const r = await call('music.tabs', { id: p.id }); S.tab_ = r?.text || ''; api.changed(); } } }, icon('list'), h('span', { tx: 'music.pro.showTab' }))),
      S.tab_ ? h('pre', { class: 'ms-tab', 'aria-label': t('music.pro.tabLabel'), text: S.tab_ }) : null);
  }

  /* ----- instruments: add a note track or a drum track ----- */
  function addRow() {
    const p = project();
    if (!p) return null;
    return h('div', { class: 'wp-row ms-add' },
      h('label', { class: 'ms-fade' }, h('span', { tx: 'music.pro.addSynth' }),
        h('select', { class: 'wp-sel', on: { change: async (e) => { const v = e.target.value; e.target.value = ''; if (!v) return; const r = await api.edit([{ op: 'addNotesTrack', name: t(`music.pro.synth.${v}`), instrument: v }]); S.noteTrack = r?.results?.[0]?.track; S.tab = 'roll'; api.changed(); } } },
          h('option', { value: '', text: '…' }), ...SYNTHS.map((s) => h('option', { value: s, text: t(`music.pro.synth.${s}`) })))),
      h('label', { class: 'ms-fade' }, h('span', { tx: 'music.pro.addKit' }),
        h('select', { class: 'wp-sel', on: { change: async (e) => { const v = e.target.value; e.target.value = ''; if (!v) return; const r = await api.edit([{ op: 'addNotesTrack', name: t(`music.pro.kit.${v}`), kit: v }]); S.kitTrack = r?.results?.[0]?.track; S.tab = 'steps'; api.changed(); } } },
          h('option', { value: '', text: '…' }), ...KITS.map((s) => h('option', { value: s, text: t(`music.pro.kit.${s}`) })))));
  }

  /* ----- piano roll ----- */
  function rollView() {
    const list = noteTracks();
    const tr = pickTrack(list, S.noteTrack);
    if (!tr) return h('div', {}, h('p', { class: 'wp-muted', tx: 'music.pro.noNoteTrack' }), addRow());
    S.noteTrack = tr.id;
    const bpm = project().bpm;
    const notes = tr.notes || [];
    const lo = Math.max(21, Math.min(S.cursor.m, ...notes.map((n) => n.m)) - 3);
    const hi = Math.min(108, Math.max(S.cursor.m, lo + 24, ...notes.map((n) => n.m)) + 3);
    const steps = Math.max(32, Math.ceil(Math.max(0, ...notes.map((n) => (n.b + n.d) * 4)) / 16) * 16 + 16);
    const CW = 14, RH = 12;
    const cv = h('canvas', { class: 'ms-roll-cv', width: steps * CW, height: (hi - lo + 1) * RH, role: 'grid', tabindex: 0, 'aria-label': t('music.pro.rollLabel', { name: tr.name }),
      'aria-describedby': 'ms-roll-help' });
    const draw = () => {
      const g = cv.getContext?.('2d');
      if (!g) return;
      const css = getComputedStyle(cv);
      const ink = css.color || '#888';
      g.clearRect(0, 0, cv.width, cv.height);
      for (let m = lo; m <= hi; m++) { const y = (hi - m) * RH; if ([1, 3, 6, 8, 10].includes(m % 12)) { g.globalAlpha = 0.08; g.fillStyle = ink; g.fillRect(0, y, cv.width, RH); } }
      g.globalAlpha = 0.25; g.fillStyle = ink;
      for (let s = 0; s <= steps; s++) g.fillRect(s * CW, 0, s % 16 === 0 ? 2 : s % 4 === 0 ? 1 : 0.4, cv.height);
      g.globalAlpha = 1;
      g.fillStyle = css.borderTopColor || ink;
      for (const n of notes) { const x = n.b * 4 * CW, y = (hi - n.m) * RH; g.fillRect(x + 1, y + 1, Math.max(3, n.d * 4 * CW - 2), RH - 2); }
      g.strokeStyle = ink; g.lineWidth = 2;
      g.strokeRect(S.cursor.step * CW, (hi - S.cursor.m) * RH, CW, RH);
    };
    requestAnimationFrame(draw);
    const at = (step, m) => notes.find((n) => n.m === m && step / 4 >= n.b - 1e-6 && step / 4 < n.b + n.d - 1e-6);
    const toggle = async (step, m) => {
      const hit = at(step, m);
      if (hit) await api.edit([{ op: 'removeNote', track: tr.id, note: hit.id }]);
      else { preview(m); await api.edit([{ op: 'addNote', track: tr.id, b: step / 4, d: S.rollLen, m, v: 0.8 }]); }
    };
    cv.addEventListener('pointerdown', (e) => {
      const r = cv.getBoundingClientRect();
      const step = Math.floor((e.clientX - r.left) / CW), m = hi - Math.floor((e.clientY - r.top) / RH);
      S.cursor = { step, m };
      toggle(step, m);
    });
    cv.addEventListener('keydown', (e) => {
      const k = e.key;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) {
        e.preventDefault();
        S.cursor = { step: Math.max(0, S.cursor.step + (k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0)), m: Math.max(21, Math.min(108, S.cursor.m + (k === 'ArrowUp' ? 1 : k === 'ArrowDown' ? -1 : 0))) };
        cv.setAttribute('aria-valuetext', `${noteName(S.cursor.m)} ${S.cursor.step + 1}`);
        status.textContent = t('music.pro.cursor', { note: noteName(S.cursor.m), step: S.cursor.step + 1, on: at(S.cursor.step, S.cursor.m) ? t('music.pro.hasNote') : '' });
        draw();
      }
      if (k === 'Enter') { e.preventDefault(); toggle(S.cursor.step, S.cursor.m); }
      if (k === ' ') { e.preventDefault(); preview(S.cursor.m); }
    });
    const status = h('p', { class: 'wp-muted small', id: 'ms-roll-help', 'aria-live': 'polite', tx: 'music.pro.rollHelp' });
    const head = h('div', { class: 'wp-row ms-roll-head' },
      h('select', { class: 'wp-sel', 'aria-label': t('music.pro.track'), on: { change: (e) => { S.noteTrack = e.target.value; api.changed(); } } }, ...list.map((x) => h('option', { value: x.id, selected: x.id === tr.id, text: x.name }))),
      h('select', { class: 'wp-sel', 'aria-label': t('music.pro.instrument'), on: { change: (e) => api.edit([{ op: 'instrument', track: tr.id, value: e.target.value }]) } }, ...SYNTHS.map((s) => h('option', { value: s, selected: s === tr.instrument, text: t(`music.pro.synth.${s}`) }))),
      h('select', { class: 'wp-sel', 'aria-label': t('music.pro.noteLength'), on: { change: (e) => { S.rollLen = Number(e.target.value); } } }, ...[[0.25, '1/16'], [0.5, '1/8'], [1, '1/4'], [2, '1/2'], [4, '1']].map(([v, l]) => h('option', { value: v, selected: v === S.rollLen, text: l }))),
      h('button', { type: 'button', class: 'btn btn-xs', ta: 'music.pro.down', on: { click: () => api.edit([{ op: 'transpose', track: tr.id, semitones: -1 }]) } }, '-1'),
      h('button', { type: 'button', class: 'btn btn-xs', ta: 'music.pro.up', on: { click: () => api.edit([{ op: 'transpose', track: tr.id, semitones: 1 }]) } }, '+1'),
      h('span', { class: 'wp-muted small', text: `${notes.length} · ${bpm} BPM` }));
    return h('div', { class: 'ms-roll' }, head, midiRow(tr), h('div', { class: 'ms-scroll ms-roll-scroll' }, cv), status, addRow());
  }

  /* ----- MIDI keyboard (Web MIDI) and recording into the piano roll ----- */
  async function preview(m) { const s = await liveSynth(api.audio()); s.on(m, 0.8); setTimeout(() => s.off(m), 250); }
  async function connectMidi() {
    if (!navigator.requestMIDIAccess) { notify({ title: t('music.pro.noMidi'), tone: 'bad' }); return; }
    let access;
    try { access = await navigator.requestMIDIAccess(); } catch (err) { notify({ title: t('music.pro.noMidi'), body: String(err.message || err), tone: 'bad' }); return; }
    const c = api.audio();
    await c.resume?.();
    const s = await liveSynth(c);
    const onMsg = (e) => {
      const [st, m, v] = e.data;
      const kind = st & 0xf0;
      if (kind === 0x90 && v > 0) { s.on(m, v / 127); if (S.midi?.rec) S.midi.rec.open.set(m, { t: c.currentTime, v: v / 127 }); }
      else if (kind === 0x80 || (kind === 0x90 && v === 0)) {
        s.off(m);
        const o = S.midi?.rec?.open.get(m);
        if (o) { S.midi.rec.open.delete(m); S.midi.rec.notes.push({ t: o.t - S.midi.rec.t0, dur: c.currentTime - o.t, m, v: o.v }); }
      }
    };
    const inputs = [...access.inputs.values()];
    for (const i of inputs) i.onmidimessage = onMsg;
    S.midi = { on: true, names: inputs.map((i) => i.name).filter(Boolean), rec: null, access };
    api.changed();
  }
  function startRec() { const c = api.audio(); S.midi.rec = { t0: c.currentTime, open: new Map(), notes: [] }; api.changed(); }
  async function stopRec(tr) {
    const r = S.midi?.rec;
    if (!r) return;
    S.midi.rec = null;
    const beat = 60 / project().bpm;
    const q = (x) => Math.round(x / beat * 4) / 4; // to sixteenths
    const ops = r.notes.map((n) => ({ op: 'addNote', track: tr.id, b: Math.max(0, q(n.t)), d: Math.max(0.25, q(n.dur)), m: n.m, v: Math.round(n.v * 100) / 100 }));
    if (ops.length) await api.edit(ops);
    else api.changed();
  }
  function midiRow(tr) {
    if (!S.midi?.on) return h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm', on: { click: connectMidi } }, icon('music'), h('span', { tx: 'music.pro.midiConnect' })));
    return h('div', { class: 'wp-row' },
      h('span', { class: 'wp-muted small', text: S.midi.names.length ? S.midi.names.join(', ') : t('music.pro.midiNone') }),
      h('button', { type: 'button', class: `btn btn-sm${S.midi.rec ? ' ms-recording' : ''}`, on: { click: () => (S.midi.rec ? stopRec(tr) : startRec()) } }, icon('mic'), h('span', { tx: S.midi.rec ? 'music.pro.midiStop' : 'music.pro.midiRec' })),
      S.midi.rec ? null : h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => { const n = tr.notes || []; if (!n.length) return; const r = await call('music.arrange', { notes: n, bpm: project().bpm, style: S.humStyle || 'piano' }); if (r?.projectId) await open(r.projectId); } } }, icon('wand'), h('span', { tx: 'music.pro.arrange' })));
  }

  /* ----- step sequencer ----- */
  function stepView() {
    const list = kitTracks();
    const tr = pickTrack(list, S.kitTrack);
    if (!tr) return h('div', {}, h('p', { class: 'wp-muted', tx: 'music.pro.noKitTrack' }), addRow());
    S.kitTrack = tr.id;
    const pt = tr.pattern || { steps: 16, rows: {}, from: 0, bars: 4 };
    const grid = h('div', { class: 'ms-steps', role: 'grid', 'aria-label': t('music.pro.stepsLabel'), style: { gridTemplateColumns: `minmax(56px, 80px) repeat(${pt.steps}, minmax(14px, 1fr))` } },
      ...ROWS.flatMap((row) => [h('span', { class: 'ms-row-name', role: 'rowheader', tx: `music.pro.drum.${row}` }),
        ...Array.from({ length: pt.steps }, (_, i) => {
          const v = pt.rows[row]?.[i] || 0;
          return h('button', { type: 'button', class: `ms-step${v ? ' on' : ''}${i % (pt.steps / 4) === 0 ? ' beat' : ''}`, 'aria-pressed': v ? 'true' : 'false', 'aria-label': t('music.pro.stepLabel', { drum: t(`music.pro.drum.${row}`), n: i + 1 }),
            on: { click: () => api.edit([{ op: 'step', track: tr.id, row, step: i, value: v ? 0 : 0.9 }]) } });
        })]));
    return h('div', { class: 'ms-stepview' },
      h('div', { class: 'wp-row' },
        h('select', { class: 'wp-sel', 'aria-label': t('music.pro.track'), on: { change: (e) => { S.kitTrack = e.target.value; api.changed(); } } }, ...list.map((x) => h('option', { value: x.id, selected: x.id === tr.id, text: x.name }))),
        h('select', { class: 'wp-sel', 'aria-label': t('music.pro.kit'), on: { change: (e) => api.edit([{ op: 'instrument', track: tr.id, kit: e.target.value }]) } }, ...KITS.map((k) => h('option', { value: k, selected: k === tr.kit, text: t(`music.pro.kit.${k}`) }))),
        h('label', { class: 'ms-bpm' }, h('span', { tx: 'music.pro.bars' }), h('input', { type: 'number', class: 'wp-in', min: 0, max: 512, value: pt.bars, on: { change: (e) => api.edit([{ op: 'pattern', track: tr.id, pattern: { ...pt, bars: Number(e.target.value) } }]) } })),
        h('label', { class: 'ms-bpm' }, h('span', { tx: 'music.pro.fromBar' }), h('input', { type: 'number', class: 'wp-in', min: 0, max: 4096, value: pt.from + 1, on: { change: (e) => api.edit([{ op: 'pattern', track: tr.id, pattern: { ...pt, from: Math.max(0, Number(e.target.value) - 1) } }]) } }))),
      h('div', { class: 'ms-scroll' }, grid), addRow());
  }

  /* ----- mixer ----- */
  function fxEditor(target, list) {
    const set = (next) => api.edit([{ op: 'fx', track: target, fx: next }]);
    return h('div', { class: 'ms-fx' },
      ...list.map((f, i) => h('div', { class: 'ms-fx-item' },
        h('div', { class: 'ms-head-row' },
          h('strong', { class: 'small', tx: `music.pro.fx.${f.type}` }),
          h('button', { type: 'button', class: `btn btn-xs${f.on === false ? '' : ' on'}`, 'aria-pressed': f.on === false ? 'false' : 'true', tx: 'music.pro.on', on: { click: () => set(list.map((x, j) => (j === i ? { ...x, on: x.on === false } : x))) } }),
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', ta: 'music.pro.removeFx', on: { click: () => set(list.filter((_, j) => j !== i)) } }, icon('trash'))),
        ...Object.entries(FX[f.type] || {}).map(([k, [lo, hi, st]]) => h('label', { class: 'ms-fade' }, h('span', { tx: `music.pro.param.${k}` }),
          h('input', { type: 'range', min: lo, max: hi, step: st, value: f[k], on: { change: (e) => set(list.map((x, j) => (j === i ? { ...x, [k]: Number(e.target.value) } : x))) } }))))),
      list.length < 8 ? h('select', { class: 'wp-sel', 'aria-label': t('music.pro.addFx'), on: { change: (e) => { const v = e.target.value; e.target.value = ''; if (v) set([...list, { type: v, on: true, ...FX_NEW[v] }]); } } },
        h('option', { value: '', text: t('music.pro.addFx') }), ...Object.keys(FX).map((k) => h('option', { value: k, text: t(`music.pro.fx.${k}`) }))) : null);
  }
  function autoEditor(tr) {
    const param = S.autoParam || 'volume';
    const pts = tr.auto?.[param] || [];
    const set = (points) => api.edit([{ op: 'automation', track: tr.id, param, points }]);
    const range = { volume: [0, 2, 0.05, 1], pan: [-1, 1, 0.05, 0], cutoff: [40, 18000, 10, 8000] }[param];
    return h('details', { class: 'ms-auto' }, h('summary', { tx: 'music.pro.automation' }),
      h('select', { class: 'wp-sel', 'aria-label': t('music.pro.autoParam'), on: { change: (e) => { S.autoParam = e.target.value; api.changed(); } } }, ...['volume', 'pan', 'cutoff'].map((k) => h('option', { value: k, selected: k === param, text: t(`music.pro.param.${k}`) }))),
      ...pts.map((pnt, i) => h('div', { class: 'ms-head-row' },
        h('label', { class: 'ms-fade' }, h('span', { tx: 'music.pro.atBar' }), h('input', { type: 'number', class: 'wp-in ms-num', min: 1, step: 0.25, value: pnt.b / 4 + 1, on: { change: (e) => set(pts.map((x, j) => (j === i ? { ...x, b: (Number(e.target.value) - 1) * 4 } : x))) } })),
        h('input', { type: 'range', min: range[0], max: range[1], step: range[2], value: pnt.v, 'aria-label': t(`music.pro.param.${param}`), on: { change: (e) => set(pts.map((x, j) => (j === i ? { ...x, v: Number(e.target.value) } : x))) } }),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', ta: 'music.pro.removePoint', on: { click: () => set(pts.filter((_, j) => j !== i)) } }, icon('trash')))),
      h('button', { type: 'button', class: 'btn btn-xs', on: { click: () => set([...pts, { b: pts.length ? pts[pts.length - 1].b + 4 : 0, v: range[3] }]) } }, icon('plus'), h('span', { tx: 'music.pro.addPoint' })));
  }
  function mixerView() {
    const p = project();
    if (!p) return h('p', { class: 'wp-muted', tx: 'music.start' });
    const strip = (tr) => h('div', { class: 'ms-strip', role: 'group', 'aria-label': tr.name },
      h('strong', { class: 'ms-strip-name', text: tr.name }),
      h('div', { class: 'ms-head-row' },
        h('button', { type: 'button', class: `btn btn-xs${tr.mute ? ' on' : ''}`, 'aria-pressed': tr.mute ? 'true' : 'false', tx: 'music.mute', on: { click: () => api.edit([{ op: 'mute', track: tr.id, value: !tr.mute }]) } }),
        h('button', { type: 'button', class: `btn btn-xs${tr.solo ? ' on' : ''}`, 'aria-pressed': tr.solo ? 'true' : 'false', tx: 'music.pro.solo', on: { click: () => api.edit([{ op: 'solo', track: tr.id, value: !tr.solo }]) } })),
      h('label', { class: 'ms-fade' }, h('span', { tx: 'music.volume' }), h('input', { type: 'range', min: 0, max: 2, step: 0.05, value: tr.volume, on: { change: (e) => api.edit([{ op: 'volume', track: tr.id, value: Number(e.target.value) }]) } })),
      h('label', { class: 'ms-fade' }, h('span', { tx: 'music.pro.pan' }), h('input', { type: 'range', min: -1, max: 1, step: 0.05, value: tr.pan || 0, on: { change: (e) => api.edit([{ op: 'pan', track: tr.id, value: Number(e.target.value) }]) } })),
      fxEditor(tr.id, tr.fx || []), autoEditor(tr));
    const master = h('div', { class: 'ms-strip ms-master', role: 'group', 'aria-label': t('music.pro.master') },
      h('strong', { class: 'ms-strip-name', tx: 'music.pro.master' }),
      fxEditor('master', p.master?.fx || []),
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', disabled: !!S.busy, on: { click: async () => { const r = await download('music.master', { id: p.id, target: -14 }); if (r?.after) { S.masterReport = r; api.changed(); } } } }, icon('wand'), h('span', { tx: 'music.pro.masterIt' })),
      S.masterReport ? h('p', { class: 'wp-muted small', text: t('music.pro.masterReport', { before: S.masterReport.before.lufs, after: S.masterReport.after.lufs, peak: S.masterReport.after.peak }) }) : null);
    return h('div', { class: 'ms-mixer' }, ...p.tracks.map(strip), master);
  }

  /** The tab bar and the current tab (the plain tracks view stays in index.js). */
  function tabs() {
    const list = ['tracks', 'song', 'roll', 'steps', 'mixer'];
    return h('div', { class: 'ms-tabs', role: 'tablist', 'aria-label': t('music.pro.views') },
      ...list.map((k) => h('button', { type: 'button', role: 'tab', class: `ms-tabbtn${S.tab === k ? ' on' : ''}`, 'aria-selected': S.tab === k ? 'true' : 'false', on: { click: () => { S.tab = k; api.changed(); } } }, h('span', { tx: `music.pro.tab.${k}` }))));
  }
  function view() {
    if (S.tab === 'song') return songView();
    if (S.tab === 'roll') return rollView();
    if (S.tab === 'steps') return stepView();
    if (S.tab === 'mixer') return mixerView();
    return null;
  }
  const studio = () => !!project() && (project().tracks.some((x) => x.kind === 'notes' || x.fx?.length || x.pan || x.solo || (x.auto && Object.keys(x.auto).length)) || !!project().master?.fx?.length);

  return { tabs, view, songCard, fromPrompt, analyzeAudio, analyzeFile, remake, original, hum, studio, download, connectMidi };
}
