// Music studio ("Estudio de musica"): make music from words, record from the microphone, import audio files, and
// edit them on simple tracks: cut, move, fade in and out, volume and mute per track, loop, metronome, then save as
// WAV or MP3. The engine keeps the project and does every edit (src/music/plugin.js, music.edit) so what is saved is
// what was heard; this page plays it with the browser's audio. Reached from the chat tools and Ctrl K in Chat mode,
// and as a window on the Dev desk. Song analysis, remakes, songs by name, piano roll, step sequencer, mixer and
// the MIDI keyboard live in ui/music/pro.js.
import { h, clear, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale } from '../js/i18n.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { createPro } from './pro.js';

const LENGTHS = [15, 30, 60, 120];
const S = { project: null, projects: [], sel: null, playhead: 0, playing: null, pxs: 40, peaks: new Map(), buffers: new Map(), rec: null, busy: '', prompt: '', seconds: 30, snap: true };
const listeners = new Set();
const changed = () => { for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } } };

const round = (x) => Math.round(x * 1000) / 1000;
const fmt = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); const r = s - m * 60; return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`; };
const duration = (p) => (p ? p.tracks.reduce((e, tr) => Math.max(e, ...tr.clips.map((c) => c.start + c.length)), 0) : 0);
const findClip = (id) => { for (const tr of S.project?.tracks || []) for (const c of tr.clips) if (c.id === id) return { tr, c }; return null; };
const beat = () => 60 / (S.project?.bpm || 100);
const snap = (x) => (S.snap ? Math.round(x / (beat() / 4)) * (beat() / 4) : x);

/* ---------- engine calls ---------- */

async function edit(ops, { quiet = false } = {}) {
  if (!S.project) return null;
  const r = await call('music.edit', { id: S.project.id, ops }, { quiet });
  if (r?.project) { S.project = r.project; changed(); }
  return r;
}

async function loadProject(id) {
  const r = await call('music.project.get', { id });
  if (!r?.project) return;
  stop();
  S.project = r.project;
  S.sel = null;
  S.playhead = 0;
  await Promise.all(r.project.tracks.flatMap((tr) => tr.clips.map((c) => peaksOf(c.audio))));
  changed();
}

async function refreshList() {
  const r = await call('music.project.list', {}, { quiet: true });
  S.projects = r?.projects || [];
  changed();
}

async function peaksOf(id) {
  if (S.peaks.has(id)) return S.peaks.get(id);
  const r = await call('music.audio', { id }, { quiet: true });
  if (r) S.peaks.set(id, r);
  return r;
}

/** ffmpeg (for MP3 and for files that are not WAV): the same yes as the video maker, then wait for the download. */
async function ensureFfmpeg() {
  const info = await call('music.install', { yes: false });
  if (!info) return false;
  if (info.installed) return true;
  const it = info.items?.[0] || {};
  const yes = await ask({ title: t('music.ffmpeg.title'), text: t('music.ffmpeg.text', { size: info.size || it.size || '', license: it.license || '' }), yes: t('music.ffmpeg.yes') });
  if (!yes) return false;
  const r = await call('music.install', { yes: true });
  if (!r) return false;
  S.busy = 'ffmpeg';
  changed();
  for (let i = 0; i < 600; i++) {
    const st = await call('music.status', {}, { quiet: true });
    if (st?.ffmpeg?.installed) { S.busy = ''; changed(); return true; }
    await new Promise((res) => setTimeout(res, 2000));
  }
  S.busy = '';
  changed();
  return false;
}

async function upload(blob, name) {
  const send = () => fetch(net.withToken(`/api/music/upload?name=${encodeURIComponent(name)}`), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: blob }).then((r) => r.json());
  let r = await send();
  if (r?.needsInstall) { if (!(await ensureFfmpeg())) return null; r = await send(); }
  if (r?.error || !r?.audioId) { notify({ title: t('music.importFailed'), body: r?.error?.code || '', tone: 'bad' }); return null; }
  S.peaks.set(r.audioId, r);
  return r;
}

async function ensureProject() {
  if (S.project) return S.project;
  const p = await call('music.project.new', { name: t('music.untitled') });
  if (p) { S.project = p; changed(); refreshList(); }
  return S.project;
}

/** Adds an audio source as a new track at `start`. */
async function addTrack(a, name, start = 0) {
  if (!(await ensureProject())) return;
  await edit([{ op: 'addTrack', name: String(name || '').slice(0, 40), audio: a.audioId, length: a.seconds, start: round(start) }]);
  refreshList();
}

export async function generate({ prompt, seconds } = {}) {
  const text = String(prompt ?? S.prompt).trim();
  if (!text) return null;
  // a song by name first: public domain notes open as they are, a modern song shows the three choices
  if ((await getPro().fromPrompt(text)) === 'done') return { handled: true };
  S.busy = 'compose';
  changed();
  const r = await call('music.generate', { prompt: text, seconds: seconds || undefined }, { timeout: 180000 });
  S.busy = '';
  if (r?.refused) { notify({ title: t(r.key), tone: 'bad' }); changed(); return r; }
  if (r?.projectId) { await loadProject(r.projectId); refreshList(); }
  changed();
  return r;
}

async function importFile(file) {
  S.busy = 'import';
  changed();
  const a = await upload(file, file.name || 'audio');
  S.busy = '';
  if (a) await addTrack(a, (file.name || '').replace(/\.[^.]+$/, ''), 0);
  changed();
}

async function exportAs(format) {
  if (!S.project) return;
  const send = () => call('music.export', { id: S.project.id, format, range: S.project.loop?.on ? 'loop' : 'all' }, { timeout: 300000 });
  S.busy = 'export';
  changed();
  let r = await send();
  if (r?.needsInstall) r = (await ensureFfmpeg()) ? await send() : null;
  S.busy = '';
  changed();
  if (!r?.fileId) return;
  const a = h('a', { href: net.withToken(`/api/music/file?id=${encodeURIComponent(r.fileId)}&download=1`), download: r.name });
  document.body.append(a);
  a.click();
  a.remove();
  notify({ title: t('music.saved', { name: r.name }), tone: 'ok', timeout: 5000 });
}

/* ---------- playback (Web Audio) ---------- */

let actx = null;
const audio = () => (actx ||= new (window.AudioContext || window.webkitAudioContext)());

async function bufferOf(id) {
  if (S.buffers.has(id)) return S.buffers.get(id);
  const r = await fetch(net.withToken(`/api/music/audio?id=${encodeURIComponent(id)}`));
  const b = await audio().decodeAudioData(await r.arrayBuffer());
  S.buffers.set(id, b);
  return b;
}

function click(c, when, accent) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.frequency.value = accent ? 1500 : 1000;
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(0.4, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
  o.connect(g).connect(c.destination);
  o.start(when);
  o.stop(when + 0.06);
  return o;
}

/** Projects with instruments or effects play the engine's render (the same sound the export writes). */
async function playRendered(p, c) {
  const key = `${p.id}:${p.updated}`;
  if (S.rendered?.key !== key) {
    S.busy = 'render';
    changed();
    const r = await call('music.render', { id: p.id }, { timeout: 600000 });
    S.busy = '';
    if (!r?.audioId) { changed(); return; }
    S.rendered = { key, audioId: r.audioId };
  }
  let b;
  try { b = await bufferOf(S.rendered.audioId); } catch (err) { notify({ title: t('music.playFailed'), body: String(err.message || err), tone: 'bad' }); return; }
  const loop = p.loop?.on && p.loop.end > p.loop.start;
  let from = S.playhead;
  const end = loop ? p.loop.end : b.duration;
  if (loop && (from < p.loop.start || from >= p.loop.end)) from = p.loop.start;
  if (from >= end) from = 0;
  const src = c.createBufferSource();
  src.buffer = b;
  src.connect(c.destination);
  const t0 = c.currentTime + 0.05;
  src.start(t0, from, Math.max(0.01, end - from));
  const run = { t0, from, end, nodes: [src], loop };
  S.playing = run;
  const tick = () => {
    if (S.playing !== run) return;
    S.playhead = run.from + (c.currentTime - run.t0);
    if (S.playhead >= run.end) { stop(); if (run.loop) { S.playhead = p.loop.start; play(); return; } S.playhead = 0; }
    movePlayhead();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  changed();
}

export async function play() {
  const p = S.project;
  if (!p || S.playing) return;
  const c = audio();
  await c.resume?.();
  if (!S.rec && getPro().studio()) return playRendered(p, c);
  const loop = p.loop?.on && p.loop.end > p.loop.start;
  let from = S.playhead;
  const end = loop ? p.loop.end : Math.max(duration(p), S.rec ? from + 3600 : 0);
  if (loop && (from < p.loop.start || from >= p.loop.end)) from = p.loop.start;
  if (from >= end && !S.rec) from = 0;
  const ids = [...new Set(p.tracks.flatMap((tr) => tr.clips.map((x) => x.audio)))];
  try { await Promise.all(ids.map(bufferOf)); } catch (err) { notify({ title: t('music.playFailed'), body: String(err.message || err), tone: 'bad' }); return; }
  const t0 = c.currentTime + 0.06;
  const nodes = [];
  for (const tr of p.tracks) {
    if (tr.mute || !tr.volume) continue;
    for (const cl of tr.clips) {
      const a = Math.max(cl.start, from);
      const b = Math.min(cl.start + cl.length, end);
      if (b <= a) continue;
      const src = c.createBufferSource();
      src.buffer = S.buffers.get(cl.audio);
      const g = c.createGain();
      const gainAt = (x) => { let v = (cl.gain ?? 1) * tr.volume; if (cl.fadeIn > 0 && x < cl.fadeIn) v *= x / cl.fadeIn; if (cl.fadeOut > 0 && x > cl.length - cl.fadeOut) v *= Math.max(0, (cl.length - x) / cl.fadeOut); return v; };
      const x0 = a - cl.start;
      const at = (x) => t0 + (cl.start + x - from);
      g.gain.setValueAtTime(gainAt(x0), at(x0));
      for (const x of [cl.fadeIn, cl.length - cl.fadeOut, cl.length]) if (x > x0 && x <= b - cl.start) g.gain.linearRampToValueAtTime(gainAt(x), at(x));
      src.connect(g).connect(c.destination);
      src.start(at(x0), cl.offset + x0, b - a);
      nodes.push(src);
    }
  }
  if (p.metronome) for (let k = Math.ceil(from / beat()); k * beat() < Math.min(end, from + 600); k++) nodes.push(click(c, t0 + k * beat() - from, k % 4 === 0));
  const run = { t0, from, end, nodes, loop };
  S.playing = run;
  const tick = () => {
    if (S.playing !== run) return;
    S.playhead = run.from + (c.currentTime - run.t0);
    if (S.playhead >= run.end) {
      stop();
      if (run.loop && !S.rec) { S.playhead = p.loop.start; play(); return; }
      S.playhead = run.loop ? p.loop.start : 0;
    }
    movePlayhead();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  changed();
}

export function stop() {
  const run = S.playing;
  if (!run) return;
  S.playing = null;
  for (const n of run.nodes) { try { n.stop(); } catch { /* ended */ } }
  changed();
}

/* ---------- recording ---------- */

function wav16(samples, rate) {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const tag = (o, s) => { for (let i = 0; i < 4; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  tag(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, rate, true);
  out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); tag(36, 'data'); out.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i])); out.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([out.buffer], { type: 'audio/wav' });
}

export async function record() {
  if (S.rec) return;
  if (!(await ensureProject())) return;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch (err) {
    notify({ title: t('music.noMic'), body: String(err.message || err), tone: 'bad' });
    return;
  }
  const c = audio();
  await c.resume?.();
  const src = c.createMediaStreamSource(stream);
  const proc = c.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  proc.onaudioprocess = (e) => { if (S.rec) chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  const mute = c.createGain();
  mute.gain.value = 0;
  src.connect(proc).connect(mute).connect(c.destination);
  S.rec = { stream, proc, src, chunks, start: S.playhead, rate: c.sampleRate };
  await play(); // the other tracks and the metronome play while recording
  changed();
}

export async function stopRecording() {
  const r = S.rec;
  if (!r) return;
  S.rec = null;
  stop();
  try { r.proc.disconnect(); r.src.disconnect(); } catch { /* gone */ }
  for (const tr of r.stream.getTracks()) tr.stop();
  let n = 0;
  for (const ch of r.chunks) n += ch.length;
  if (n < r.rate * 0.2) { changed(); return; }
  const all = new Float32Array(n);
  let o = 0;
  for (const ch of r.chunks) { all.set(ch, o); o += ch.length; }
  S.busy = 'import';
  changed();
  const a = await upload(wav16(all, r.rate), 'recording.wav');
  S.busy = '';
  if (a) await addTrack(a, t('music.recording'), r.start);
  changed();
}

let pro = null;
const getPro = () => (pro ||= createPro({ S, audio: () => audio(), edit, loadProject, upload, changed, refreshList, stop, wav16 }));

/* ---------- the page ---------- */

let playheadEls = [];
function movePlayhead() {
  for (const el of playheadEls) el.style.transform = `translateX(${S.playhead * S.pxs}px)`;
  const tm = document.querySelectorAll('.ms-time');
  for (const el of tm) el.textContent = fmt(S.playhead);
}

function drawClip(canvas, c) {
  const pk = S.peaks.get(c.audio);
  const w = canvas.width = Math.max(4, Math.round(c.length * S.pxs));
  const hgt = canvas.height = 48;
  const g = canvas.getContext?.('2d');
  if (!g) return;
  const css = getComputedStyle(canvas);
  g.clearRect(0, 0, w, hgt);
  g.fillStyle = css.color || '#888';
  if (pk?.peaks?.length && pk.seconds) {
    const per = pk.peaks.length / pk.seconds;
    for (let x = 0; x < w; x++) {
      const s = c.offset + x / S.pxs;
      const p = pk.peaks[Math.min(pk.peaks.length - 1, Math.floor(s * per))] || [0, 0];
      let gain = 1;
      const local = x / S.pxs;
      if (c.fadeIn > 0 && local < c.fadeIn) gain = local / c.fadeIn;
      if (c.fadeOut > 0 && local > c.length - c.fadeOut) gain = Math.min(gain, (c.length - local) / c.fadeOut);
      const y0 = hgt / 2 - p[1] * gain * hgt / 2;
      const y1 = hgt / 2 - p[0] * gain * hgt / 2;
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
  }
  // fade lines
  g.strokeStyle = css.borderTopColor || css.color;
  g.beginPath();
  if (c.fadeIn > 0) { g.moveTo(0, hgt); g.lineTo(c.fadeIn * S.pxs, 0); }
  if (c.fadeOut > 0) { g.moveTo((c.length - c.fadeOut) * S.pxs, 0); g.lineTo(w, hgt); }
  g.stroke();
}

function clipEl(tr, c) {
  const el = h('div', { class: `ms-clip${S.sel === c.id ? ' on' : ''}`, role: 'button', tabindex: 0, 'aria-pressed': S.sel === c.id ? 'true' : 'false',
    'aria-label': t('music.clipLabel', { track: tr.name, start: fmt(c.start), length: fmt(c.length) }), style: { left: `${c.start * S.pxs}px`, width: `${Math.max(4, c.length * S.pxs)}px` } });
  const cv = h('canvas', { class: 'ms-wave', 'aria-hidden': 'true' });
  el.append(cv);
  requestAnimationFrame(() => drawClip(cv, c));
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    S.sel = c.id;
    drag = { x: e.clientX, start: c.start, moved: false };
    el.setPointerCapture?.(e.pointerId);
    for (const o of document.querySelectorAll('.ms-clip.on')) if (o !== el) o.classList.remove('on');
    el.classList.add('on');
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 3) drag.moved = true;
    if (drag.moved) el.style.left = `${Math.max(0, snap(drag.start + dx / S.pxs)) * S.pxs}px`;
  });
  el.addEventListener('pointerup', async (e) => {
    const d = drag;
    drag = null;
    if (d?.moved) await edit([{ op: 'move', clip: c.id, start: round(Math.max(0, snap(d.start + (e.clientX - d.x) / S.pxs))) }]);
    else changed();
  });
  el.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? beat() : beat() / 4;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); S.sel = c.id; edit([{ op: 'move', clip: c.id, start: round(Math.max(0, c.start + (e.key === 'ArrowLeft' ? -step : step))) }]); }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); S.sel = null; edit([{ op: 'removeClip', clip: c.id }]); }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); S.sel = c.id; changed(); }
  });
  return el;
}

function timeline() {
  const p = S.project;
  const total = Math.max(duration(p) + 4, 16);
  const width = Math.ceil(total * S.pxs);
  playheadEls = [];
  const ph = () => { const el = h('div', { class: 'ms-ph', 'aria-hidden': 'true', style: { transform: `translateX(${S.playhead * S.pxs}px)` } }); playheadEls.push(el); return el; };
  const ruler = h('div', { class: 'ms-ruler', style: { width: `${width}px` }, role: 'slider', tabindex: 0, 'aria-label': t('music.position'), 'aria-valuemin': 0, 'aria-valuemax': Math.round(total), 'aria-valuenow': Math.round(S.playhead),
    on: {
      pointerdown: (e) => { const r = e.currentTarget.getBoundingClientRect(); S.playhead = Math.max(0, (e.clientX - r.left) / S.pxs); if (S.playing) { stop(); play(); } movePlayhead(); },
      keydown: (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); S.playhead = Math.max(0, S.playhead + (e.key === 'ArrowLeft' ? -1 : 1)); movePlayhead(); } }
    } });
  const step = S.pxs >= 30 ? 1 : S.pxs >= 10 ? 5 : 15;
  for (let s = 0; s <= total; s += step) ruler.append(h('span', { class: 'ms-tick', style: { left: `${s * S.pxs}px` }, text: fmt(s).replace(/\.0$/, '') }));
  if (p.loop?.on && p.loop.end > p.loop.start) ruler.append(h('span', { class: 'ms-loop', style: { left: `${p.loop.start * S.pxs}px`, width: `${(p.loop.end - p.loop.start) * S.pxs}px` } }));
  ruler.append(ph());
  const rows = p.tracks.map((tr) => h('div', { class: 'ms-track' },
    h('div', { class: 'ms-head' },
      h('input', { class: 'wp-in ms-name', value: tr.name, 'aria-label': t('music.trackName'), on: { change: (e) => edit([{ op: 'rename', track: tr.id, name: e.target.value }], { quiet: true }) } }),
      h('div', { class: 'ms-head-row' },
        h('button', { type: 'button', class: `btn btn-xs${tr.mute ? ' on' : ''}`, 'aria-pressed': tr.mute ? 'true' : 'false', tx: 'music.mute', on: { click: () => edit([{ op: 'mute', track: tr.id, value: !tr.mute }]) } }),
        h('input', { type: 'range', class: 'ms-vol', min: 0, max: 2, step: 0.05, value: tr.volume, 'aria-label': t('music.volume'), on: { change: (e) => edit([{ op: 'volume', track: tr.id, value: Number(e.target.value) }]) } }),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', ta: 'music.removeTrack', on: { click: () => edit([{ op: 'removeTrack', track: tr.id }]) } }, icon('trash')))),
    h('div', { class: 'ms-lane', style: { width: `${width}px` } }, ...tr.clips.map((c) => clipEl(tr, c)), ph())));
  return h('div', { class: 'ms-scroll' }, h('div', { class: 'ms-grid' }, h('div', { class: 'ms-corner' }), ruler, ...rows));
}

function clipTools() {
  const f = S.sel && findClip(S.sel);
  if (!f) return h('p', { class: 'wp-muted ms-hint', tx: S.project?.tracks?.length ? 'music.selectHint' : 'music.emptyHint' });
  const { c } = f;
  const fade = (key, op) => h('label', { class: 'ms-fade' }, h('span', { tx: key }),
    h('input', { type: 'range', min: 0, max: Math.min(10, c.length), step: 0.1, value: op === 'in' ? c.fadeIn : c.fadeOut, on: { change: (e) => edit([{ op: 'fade', clip: c.id, [op]: Number(e.target.value) }]) } }));
  const inside = S.playhead > c.start + 0.02 && S.playhead < c.start + c.length - 0.02;
  return h('div', { class: 'wp-row ms-tools', role: 'toolbar', 'aria-label': t('music.clipTools') },
    h('button', { type: 'button', class: 'btn btn-sm', disabled: !inside, title: inside ? null : t('music.cutHint'), on: { click: () => edit([{ op: 'cut', clip: c.id, at: round(S.playhead) }]) } }, icon('scissors'), h('span', { tx: 'music.cut' })),
    fade('music.fadeIn', 'in'), fade('music.fadeOut', 'out'),
    h('button', { type: 'button', class: 'btn btn-sm', tx: 'music.duplicate', on: { click: () => edit([{ op: 'duplicate', clip: c.id }]) } }),
    h('button', { type: 'button', class: 'btn btn-sm', tx: 'music.loopClip', on: { click: () => edit([{ op: 'loop', on: true, start: c.start, end: round(c.start + c.length) }]) } }),
    h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'music.delete', on: { click: () => { S.sel = null; edit([{ op: 'removeClip', clip: c.id }]); } } }));
}

function build(host, ctx) {
  const body = h('div', { class: 'wp wp-music' });
  const file = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.m4a,.ogg,.flac,.opus', hidden: true, on: { change: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f); } } });
  function paint() {
    const p = S.project;
    const prompt = h('textarea', { class: 'wp-in ms-prompt', rows: 2, tp: 'music.promptPh', 'aria-label': t('music.promptLabel'), value: S.prompt, on: { input: (e) => { S.prompt = e.target.value; } } });
    const len = h('select', { class: 'wp-sel', 'aria-label': t('music.length'), on: { change: (e) => { S.seconds = Number(e.target.value); } } },
      ...LENGTHS.map((s) => h('option', { value: s, selected: s === S.seconds, text: s < 60 ? t('music.seconds', { n: s }) : t('music.minutes', { n: s / 60 }) })));
    const make = h('button', { type: 'button', class: 'btn btn-primary', disabled: !!S.busy, on: { click: () => generate({ prompt: S.prompt, seconds: /\d/.test(S.prompt) ? 0 : S.seconds }) } }, icon('music'), h('span', { tx: S.busy === 'compose' ? 'music.making' : 'music.make' }));
    const busy = S.busy ? h('p', { class: 'ms-busy', role: 'status', tx: `music.busy.${S.busy}` }) : null;
    const pick = h('select', { class: 'wp-sel ms-pick', 'aria-label': t('music.project'), on: { change: (e) => (e.target.value ? loadProject(e.target.value) : null) } },
      h('option', { value: '', text: t('music.pickProject') }),
      ...S.projects.map((x) => h('option', { value: x.id, selected: x.id === p?.id, text: `${x.name || t('music.untitled')} (${fmt(x.seconds)})` })));
    const transport = h('div', { class: 'wp-row ms-transport', role: 'toolbar', 'aria-label': t('music.transport') },
      h('button', { type: 'button', class: 'btn btn-sm', disabled: !p, ta: S.playing ? 'music.stop' : 'music.play', on: { click: () => (S.playing ? stop() : play()) } }, icon(S.playing ? 'stop' : 'play')),
      h('span', { class: 'ms-time', 'aria-live': 'off', text: fmt(S.playhead) }),
      h('button', { type: 'button', class: `btn btn-sm${S.rec ? ' ms-recording' : ''}`, on: { click: () => (S.rec ? stopRecording() : record()) } }, icon('mic'), h('span', { tx: S.rec ? 'music.stopRec' : 'music.record' })),
      h('button', { type: 'button', class: 'btn btn-sm', disabled: !!S.busy, on: { click: () => file.click() } }, icon('upload'), h('span', { tx: 'music.import' })),
      p ? h('button', { type: 'button', class: `btn btn-sm${p.loop?.on ? ' on' : ''}`, 'aria-pressed': p.loop?.on ? 'true' : 'false', on: { click: () => edit([{ op: 'loop', on: !p.loop?.on, ...(p.loop?.end > p.loop?.start ? {} : { start: 0, end: round(Math.min(duration(p) || 8, 8)) }) }]) } }, icon('loop'), h('span', { tx: 'music.loop' })) : null,
      p ? h('button', { type: 'button', class: `btn btn-sm${p.metronome ? ' on' : ''}`, 'aria-pressed': p.metronome ? 'true' : 'false', on: { click: () => edit([{ op: 'metronome', value: !p.metronome }]) } }, icon('metronome'), h('span', { tx: 'music.metronome' })) : null,
      p ? h('label', { class: 'ms-bpm' }, h('span', { tx: 'music.bpm' }), h('input', { type: 'number', class: 'wp-in', min: 40, max: 240, value: p.bpm, on: { change: (e) => edit([{ op: 'bpm', value: Number(e.target.value) }]) } })) : null,
      h('label', { class: 'ms-zoom' }, h('span', { tx: 'music.zoom' }), h('input', { type: 'range', min: 5, max: 160, value: S.pxs, on: { change: (e) => { S.pxs = Number(e.target.value); changed(); } } })));
    const pr = getPro();
    const exportRow = p ? h('div', { class: 'wp-row ms-export' },
      h('button', { type: 'button', class: 'btn', disabled: !!S.busy || !duration(p), on: { click: () => exportAs('wav') } }, icon('download'), h('span', { tx: 'music.saveWav' })),
      h('button', { type: 'button', class: 'btn', disabled: !!S.busy || !duration(p), on: { click: () => exportAs('mp3') } }, icon('download'), h('span', { tx: 'music.saveMp3' })),
      h('button', { type: 'button', class: 'btn', disabled: !!S.busy || !duration(p), on: { click: () => pr.download('music.export.stems', { id: p.id }) } }, icon('download'), h('span', { tx: 'music.pro.saveStems' })),
      p.tracks.some((x) => x.kind === 'notes') ? h('button', { type: 'button', class: 'btn', disabled: !!S.busy, on: { click: () => pr.download('music.midi.export', { id: p.id }) } }, icon('download'), h('span', { tx: 'music.pro.saveMidi' })) : null,
      p.loop?.on ? h('span', { class: 'wp-muted', tx: 'music.exportLoop' }) : null) : null;
    clear(body).append(...[
      h('section', { class: 'ms-make' },
        h('h3', { class: 'ms-h', tx: 'music.makeTitle' }), prompt,
        h('div', { class: 'wp-row' }, len, make),
        h('p', { class: 'wp-muted small', tx: 'music.honest' })),
      pr.songCard(),
      busy,
      h('div', { class: 'wp-row ms-projects' }, pick,
        h('button', { type: 'button', class: 'btn btn-sm', tx: 'music.new', on: { click: async () => { stop(); S.project = null; S.sel = null; S.playhead = 0; await ensureProject(); } } })),
      transport,
      pr.tabs(),
      ...(S.tab === 'tracks' || !S.tab
        ? [p ? timeline() : h('p', { class: 'wp-muted ms-hint', tx: 'music.start' }), p ? clipTools() : null]
        : [pr.view()]),
      exportRow, file].filter(Boolean));
  }
  paint();
  host.append(body);
  const fn = () => paint();
  listeners.add(fn);
  const offL = onLocale(() => paint());
  if (!S.projects.length) refreshList();
  ctx?.onDispose?.(() => { listeners.delete(fn); offL(); });
}

definePanel({ id: 'music', titleKey: 'music.title', icon: 'music', size: [900, 680], min: [320, 420], css: '/music/music.css', build });

/** Opens the studio, with a project when given. */
export function open({ projectId } = {}) {
  const r = openPanel('music');
  if (projectId && projectId !== S.project?.id) loadProject(projectId);
  return r;
}

/** From the chat: makes a piece from the words, says so in the chat with the file, and opens it in the studio. */
async function fromChat({ prompt, text, chat } = {}) {
  const words = String(prompt || text || '').trim();
  if (!words) { open(); return; }
  chat?.toast?.(t('music.chat.making'));
  const r = await generate({ prompt: words });
  if (r?.handled) {
    if (S.song) await chat?.addAssistant?.({ content: `${t('music.pro.named', { name: S.song.name })} ${t('music.pro.namedHelp')}` });
    open({ projectId: S.project?.id });
    return;
  }
  if (!r || r.refused || !r.audioId) { if (r?.refused) chat?.addAssistant?.({ content: t(r.key) }); return; }
  const name = `${words.slice(0, 40).replace(/[\\/:*?"<>|]+/g, '').trim() || 'music'}.wav`;
  await chat?.addAssistant?.({ content: t('music.chat.done', { seconds: r.seconds, bpm: r.spec.bpm }), files: [{ name, mime: 'audio/wav', url: net.withToken(`/api/music/audio?id=${r.audioId}`) }] });
  open({ projectId: r.projectId });
}

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('music.group'), label: t('music.title'), icon: 'music', chat: true, run: () => open() },
  ]);
  globalThis.hivedeskChat?.addFeatures?.({ music: (o) => (o?.prompt ? fromChat(o) : open()) });
  globalThis.hivedeskMusic = { open, generate, fromChat, play, stop, record, stopRecording, state: () => S, analyzeFile: (f) => getPro().analyzeFile(f), remake: (text) => getPro().remake(text) };
}
