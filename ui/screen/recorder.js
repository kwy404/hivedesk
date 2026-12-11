// "See my screen", the recording path: record the screen for up to a few minutes with a clear red
// indicator and a timer, optionally narrate (written down by the local speech to text), keep the key
// moments (sampler.js), then ask about them all or about one moment. Nothing leaves this computer.
import { h } from '../js/dom.js';
import { openDialog } from '../js/dialog.js';
import { t, locale } from '../js/i18n.js';
import { token } from '../js/net.js';
import { createMic } from '../js/voice/mic.js';
import { encodeWav, STT_RATE } from '../js/voice/audio.js';
import { askVision, canShare, canvasBlob, engineCapture, loadImage, maxSide, reasonOf, scaledCanvas, uploadFrame } from './client.js';
import { createSampler, toGray, DEFAULTS } from './sampler.js';
import { clock } from './geometry.js';
import { answerBox, ensureCss, fill, frameStrip, modePicker, questionBox } from './parts.js';
import { ensureReady } from './setup.js';

const SEGMENT_SECONDS = 25;

/** Speech to text of one narration segment on this computer; '' when it is not installed. */
async function sttSegment(samples) {
  const r = await fetch(`/api/voice/stt?lang=${encodeURIComponent(locale())}`, {
    method: 'POST',
    headers: { 'content-type': 'audio/wav', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: encodeWav(samples)
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error?.message || `stt ${r.status}`), { code: body.error?.code || 'stt_failed' });
  return body.text || '';
}

/** Collects microphone samples and writes them down in segments while the recording runs. */
function narration() {
  let chunks = [];
  let size = 0;
  const jobs = [];
  let failed = null;
  const flush = () => {
    if (!size) return;
    const all = new Float32Array(size);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    chunks = [];
    size = 0;
    jobs.push(sttSegment(all).catch((err) => { failed ||= err; return ''; }));
  };
  const mic = createMic({ onFrame: (s) => { chunks.push(s); size += s.length; if (size >= SEGMENT_SECONDS * STT_RATE) flush(); } });
  return {
    start: () => mic.start(),
    async finish() { mic.stop(); flush(); const parts = await Promise.all(jobs); return { text: parts.filter(Boolean).join(' ').trim(), failed }; },
    stop() { mic.stop(); }
  };
}

/** The red recording bar: a dot, a timer, Stop and Cancel. */
function recordingBar({ maxMs, onStop, onCancel }) {
  const time = h('span', { class: 'sc-rec-time' });
  const msg = h('span', { class: 'sc-rec-msg', tx: 'screen.rec.on' });
  const stop = h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'screen.rec.stop', on: { click: onStop } });
  const cancel = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'screen.rec.cancel', on: { click: onCancel } });
  const el = h('div', { class: 'sc-rec', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'sc-rec-dot', 'aria-hidden': 'true' }), msg, time, stop, cancel);
  document.body.append(el);
  const title = document.title;
  document.title = `${t('screen.rec.on')}: ${title}`;
  return {
    tick(ms) { time.textContent = t('screen.rec.timer', { elapsed: clock(ms), max: clock(maxMs) }); },
    busy(key) { msg.dataset.tx = key; msg.textContent = t(key); stop.disabled = true; el.classList.add('sc-rec-busy'); },
    remove() { el.remove(); document.title = title; }
  };
}

/**
 * Opens the recorder.
 * @param {{ onAnalyze?: (q: { frames: string[], thumbs: Array<{ id: string, url: string, t: number }>, transcript: string, question: string, mode: string }) => void,
 *   maxMs?: number, maxFrames?: number, mode?: string }} [o]
 *   onAnalyze: the chat takes the frame ids (for vision.ask frames), the thumbnails (for frameStrip), the narration and the question.
 *   Without onAnalyze the answer streams inside the review dialog.
 * @returns {{ close: () => void }}
 */
export function openScreenRecorder(o = {}) {
  ensureCss();
  const maxMs = o.maxMs || 3 * 60_000;
  const body = h('div', { class: 'sc' });
  let dlg = openDialog({ titleKey: 'screen.rec.title', body, cls: 'sc-dlg' });
  let closed = false;

  (async () => {
    if (!(await ensureReady(body))) { dlg.close(); return; }
    const mic = h('input', { type: 'checkbox' });
    const modes = modePicker(o.mode || 'summarize_lesson');
    const q = questionBox();
    const err = h('p', { class: 'sc-err', role: 'alert', hidden: true });
    const startBtn = h('button', { type: 'button', class: 'btn btn-primary', tx: 'screen.rec.start' });
    fill(body,
      h('p', { tx: 'screen.rec.lead', txArgs: { minutes: Math.round(maxMs / 60_000) } }),
      canShare() ? null : h('p', { class: 'sc-note', tx: 'screen.rec.engine' }),
      h('label', { class: 'sc-check' }, mic, h('span', null, h('span', { tx: 'screen.rec.mic' }), h('small', { class: 'sc-muted', tx: 'screen.rec.micHelp' }))),
      modes.el, q, err,
      h('div', { class: 'sc-actions' }, h('p', { class: 'sc-privacy', tx: 'screen.privacy' }), startBtn));
    startBtn.addEventListener('click', async () => {
      startBtn.disabled = true;
      err.hidden = true;
      try {
        await record({ withMic: mic.checked, mode: modes.value, question: q.value.trim() });
      } catch (e) {
        if (closed) return;
        if (started) { reviewError(reasonOf(e)); return; }
        err.textContent = reasonOf(e);
        err.hidden = false;
        startBtn.disabled = false;
      }
    });
  })();

  let started = false;
  async function record({ withMic, mode, question }) {
    let stream = null;
    if (canShare()) {
      try { stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false }); } catch (e) {
        if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') throw e;
        stream = null;
      }
    }
    let voice = null;
    let micNote = null;
    if (withMic) {
      voice = narration();
      try { await voice.start(); } catch { voice = null; micNote = 'screen.rec.micDenied'; }
    }
    const side = await maxSide();
    started = true;
    dlg.close();
    const sampler = createSampler({ max: o.maxFrames || 16 });
    const small = document.createElement('canvas');
    small.width = DEFAULTS.gridW;
    small.height = DEFAULTS.gridH;
    const sctx = small.getContext('2d', { willReadFrequently: true });
    let video = null;
    if (stream) {
      video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      try { await video.play(); } catch (e) { stream.getTracks().forEach((tr) => tr.stop()); voice?.stop(); throw e; }
    }
    const t0 = performance.now();
    let busy = false;
    let finished = false;
    /** Draws one source frame, decides, and encodes the full picture when it may be kept. */
    const take = (src, flags) => {
      sctx.drawImage(src, 0, 0, small.width, small.height);
      const gray = toGray(sctx.getImageData(0, 0, small.width, small.height).data, small.width, small.height);
      const f = { t: Math.round(performance.now() - t0), gray };
      const d = sampler.push(f, flags);
      if (d.keep || d.pending) f.blobP = canvasBlob(scaledCanvas(src, side), 'image/jpeg', 0.8);
    };
    const grab = async (flags = {}) => {
      if (busy && !flags.last) return;
      busy = true;
      try {
        if (video && video.videoWidth) take(video, flags);
        else if (!video) take(await loadImage((await engineCapture({ keep: false })).dataUrl), flags);
      } catch { /* one missed frame */ } finally { busy = false; }
    };
    let end = () => {};
    const done = new Promise((resolve) => { end = (how) => { if (finished) return; finished = true; resolve(how); }; });
    const bar = recordingBar({ maxMs, onStop: () => end('stop'), onCancel: () => end('cancel') });
    stream?.getVideoTracks()[0]?.addEventListener('ended', () => end('stop'));
    const timer = setInterval(grab, video ? 500 : 2000);
    const clockTimer = setInterval(() => { const ms = performance.now() - t0; bar.tick(ms); if (ms >= maxMs) end('stop'); }, 250);
    bar.tick(0);
    grab();
    const how = await done;
    clearInterval(timer);
    clearInterval(clockTimer);
    if (how === 'cancel') {
      stream?.getTracks().forEach((tr) => tr.stop());
      voice?.stop();
      bar.remove();
      return;
    }
    while (busy) await new Promise((r) => setTimeout(r, 50));
    await grab({ last: true });
    stream?.getTracks().forEach((tr) => tr.stop());
    bar.busy('screen.rec.preparing');
    const said = voice ? await voice.finish() : { text: '', failed: null };
    const kept = sampler.result();
    const frames = [];
    try {
      for (const f of kept) {
        if (!f.blobP) continue;
        const blob = await f.blobP;
        const id = await uploadFrame(blob);
        frames.push({ id, url: URL.createObjectURL(blob), t: f.t });
      }
    } catch (e) {
      bar.remove();
      reviewError(reasonOf(e));
      return;
    }
    bar.remove();
    const note = micNote || (said.failed ? (said.failed.code === 'needs_download' || said.failed.code === 'conflict' ? 'screen.rec.sttMissing' : null) : null);
    review(frames, { transcript: said.text, mode, question, note });
  }

  function reviewError(text) {
    const b = h('div', { class: 'sc' }, h('p', { class: 'sc-err', text }));
    dlg = openDialog({ titleKey: 'screen.rec.title', body: b, cls: 'sc-dlg' });
  }

  function review(frames, { transcript, mode, question, note }) {
    if (!frames.length) { reviewError(t('screen.rec.noFrames')); return; }
    const b = h('div', { class: 'sc' });
    dlg = openDialog({ titleKey: 'screen.rec.review', body: b, cls: 'sc-dlg', wide: true, onClose: () => { closed = true; } });
    const modes = modePicker(mode);
    const q = questionBox();
    q.value = question || '';
    const said = h('textarea', { class: 'sc-q', rows: 3, maxLength: 8000 });
    said.value = transcript || '';
    const answerHost = h('div');
    const analyze = async (list) => {
      const payload = { frames: list.map((f) => f.id), thumbs: list, transcript: said.value.trim(), question: q.value.trim(), mode: modes.value };
      if (o.onAnalyze) { dlg.close(); o.onAnalyze(payload); return; }
      const box = answerBox();
      answerHost.replaceChildren(box.el);
      const ctrl = new AbortController();
      box.stop.addEventListener('click', () => ctrl.abort());
      try {
        const r = await askVision({ frames: payload.frames, transcript: payload.transcript, question: payload.question, mode: payload.mode, onToken: box.token, signal: ctrl.signal });
        if (r.refused) box.fail(r.message); else box.done(r.text);
      } catch (e) { box.fail(reasonOf(e)); }
    };
    fill(b,
      frameStrip(frames, { onPick: (f) => analyze([f]) }),
      note ? h('p', { class: 'sc-note', tx: note }) : null,
      transcript || note === 'screen.rec.sttMissing' ? h('label', { class: 'sc-field' }, h('span', { class: 'sc-muted', tx: 'screen.rec.transcript' }), said) : null,
      modes.el, q,
      h('div', { class: 'sc-actions' }, h('p', { class: 'sc-privacy', tx: 'screen.privacy' }), h('button', { type: 'button', class: 'btn btn-primary', tx: 'screen.rec.analyze', on: { click: () => analyze(frames) } })),
      answerHost);
  }

  return { close: () => { closed = true; dlg.close(); } };
}
