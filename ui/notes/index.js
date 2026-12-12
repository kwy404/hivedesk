// Classes and meetings to notes: record a class or a meeting (the microphone, plus the computer's sound where the
// system allows it) or open an audio or video file, and get, all on this computer, the transcript with who spoke
// when (a guess from pauses and voice), a summary, decisions, tasks, key terms and flashcards. Flashcards go to the
// study deck; the notes save as DOCX, PDF or Markdown. Reached from the chat tools ("Classes and meetings") and Ctrl K
// in Chat mode, and as a window on the Dev desk.
import { h, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, fmtTime } from '../js/i18n.js';
import { definePanel, openPanel, call, saveText } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { systemAudioSupport, openSource, startCapture } from '../listen/capture.js';
import { LANG_CODES } from '../listen/text.js';

const PREFS = 'hivedesk.notes';
const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || 'null') }; } catch { return d; } };
const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
let prefs = load(PREFS, { kind: 'class', lang: 'auto', system: false });

/** The recording now: { id, capture, buf, timer, started } or null. */
let rec = null;
/** The note shown in the panel. */
let shown = null;
const listeners = new Set();
const changed = () => { for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } } };
const progress = new Map(); // id -> { phase, done, total }

const auth = () => (net.token ? { Authorization: `Bearer ${net.token}` } : {});
async function upload(id, body, mode, name = '') {
  const q = `id=${encodeURIComponent(id)}&mode=${mode}${name ? `&name=${encodeURIComponent(name)}` : ''}`;
  const r = await fetch(`/api/notes/upload?${q}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...auth() }, body });
  if (!r.ok) throw Object.assign(new Error(`upload failed (${r.status})`), { status: r.status });
  return r.json();
}

/** Text for the exports, in the app's language. */
const labels = () => ({
  untitled: t('notes.untitled'), summary: t('notes.summary'), decisions: t('notes.decisions'), tasks: t('notes.tasks'),
  terms: t('notes.terms'), flashcards: t('notes.cards'), front: t('notes.front'), back: t('notes.back.answer'),
  transcript: t('notes.transcript'), speaker: t('notes.speaker')
});

/* ---------- recording ---------- */

function toPcm(chunks) {
  let n = 0;
  for (const c of chunks) n += c.length;
  const out = new Int16Array(n);
  let o = 0;
  for (const c of chunks) { for (let i = 0; i < c.length; i++) { const v = Math.max(-1, Math.min(1, c[i])); out[o++] = v < 0 ? v * 0x8000 : v * 0x7fff; } }
  return out;
}

async function flush(r) {
  if (!r.buf.length) return;
  const pcm = toPcm(r.buf.splice(0));
  try { const out = await upload(r.id, pcm.buffer, 'append'); r.seconds = out.seconds; } catch (err) { r.failed = String(err.message || err); }
  changed();
}

export async function record() {
  if (rec) return rec;
  const created = await call('notes.create', { kind: prefs.kind, lang: prefs.lang === 'auto' ? '' : prefs.lang, title: '' });
  if (!created) return null;
  const streams = [];
  try { streams.push((await openSource('mic')).stream); } catch (err) {
    notify({ title: t('notes.noMic'), body: String(err.message || err), tone: 'bad' });
    await call('notes.remove', { id: created.id }, { quiet: true });
    return null;
  }
  if (prefs.system && systemAudioSupport() !== 'no') {
    try { streams.push((await openSource('system')).stream); } catch {
      notify({ title: t('notes.noSystem'), body: t('notes.noSystemBody'), tone: 'warn', timeout: 10000 });
    }
  }
  const r = { id: created.id, buf: [], seconds: 0, started: Date.now(), failed: '' };
  r.capture = await startCapture(streams, (s) => r.buf.push(s));
  r.capture.onEnded(() => { if (rec === r) stopRecording(); });
  r.timer = setInterval(() => flush(r), 4000);
  rec = r;
  shown = r.id;
  changed();
  return r;
}

export async function stopRecording({ process = true } = {}) {
  const r = rec;
  if (!r) return null;
  rec = null;
  clearInterval(r.timer);
  r.capture.stop();
  await flush(r);
  changed();
  if (process) await processNote(r.id);
  return r.id;
}

/* ---------- import, process ---------- */

export async function importFile(file) {
  if (!file) return null;
  const created = await call('notes.create', { kind: prefs.kind, lang: prefs.lang === 'auto' ? '' : prefs.lang });
  if (!created) return null;
  shown = created.id;
  progress.set(created.id, { phase: 'uploading', done: 0, total: 0 });
  changed();
  try { await upload(created.id, file, 'file', file.name || 'audio'); } catch (err) {
    progress.delete(created.id);
    notify({ title: t('notes.uploadFailed'), body: String(err.message || err), tone: 'bad' });
    changed();
    return null;
  }
  progress.delete(created.id);
  await processNote(created.id);
  return created.id;
}

async function processNote(id) {
  for (let i = 0; i < 3; i++) {
    const r = await call('notes.process', { id, lang: prefs.lang }, { timeout: 60000 });
    if (!r) return false;
    if (r.started) { progress.set(id, { phase: 'queued', done: 0, total: 0 }); changed(); return true; }
    if (r.needsInstall === 'stt') {
      notify({ title: t('notes.needStt'), body: t('notes.needSttBody'), tone: 'warn', sticky: true, key: 'notes-stt', actions: [{ label: t('notes.setup'), primary: true, run: () => import('../js/voice/index.js').then((m) => m.openSttConsent?.()).catch(() => {}) }, { label: t('notes.tryAgain'), run: () => processNote(id) }] });
      changed();
      return false;
    }
    if (r.needsInstall === 'ffmpeg') {
      if (r.available === false) { notify({ title: t('notes.noFfmpeg'), body: t('notes.noFfmpegBody'), tone: 'warn', timeout: 12000 }); return false; }
      const { ensureInstalled } = await import('../imagine/api.js');
      if (!(await ensureInstalled({ kind: 'video', what: 'ffmpeg' }))) return false;
      continue;
    }
    return false;
  }
  return false;
}

let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  net.on('live', (f) => {
    const type = f.type || '';
    const d = f.data || {};
    if (type === 'notes.progress') { progress.set(d.id, d); changed(); return; }
    if (type === 'notes.done' || type === 'notes.error') {
      progress.delete(d.id);
      if (type === 'notes.done') notify({ title: t('notes.ready'), tone: 'ok', timeout: 6000, actions: [{ label: t('notes.open'), run: () => { shown = d.id; open(); changed(); } }] });
      else notify({ title: t('notes.failed'), body: d.code === 'no_speech' ? t('notes.noSpeech') : String(d.message || d.code || ''), tone: 'bad' });
      changed();
    }
  });
}

/* ---------- the panel ---------- */

const phaseText = (p) => {
  if (!p) return '';
  if (p.phase === 'transcribing' && p.total) return t('notes.phase.transcribingN', { done: p.done, total: p.total });
  return t(`notes.phase.${['uploading', 'queued', 'converting', 'transcribing', 'writing'].includes(p.phase) ? p.phase : 'queued'}`);
};
const mins = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`;

function section(key, items) {
  if (!items?.length) return null;
  return h('section', { class: 'nt-sec' }, h('h4', { tx: key }), ...items);
}

async function exportAs(n, format) {
  const md = await call('notes.get', { id: n.id, format: 'md', labels: labels() });
  if (!md) return;
  if (format === 'md') { saveText(md.name, md.text, 'text/markdown'); return; }
  const f = await call('files.make', { format, name: md.name.replace(/\.md$/, `.${format}`), title: n.title || t('notes.untitled'), content: md.text }, { timeout: 120000 });
  if (!f?.url) return;
  const a = h('a', { href: net.withToken(f.url), download: f.name });
  document.body.append(a);
  a.click();
  a.remove();
}

async function toDeck(n) {
  const c = await call('notes.cards', { id: n.id });
  if (!c?.cards?.length) { notify({ title: t('notes.noCards'), tone: 'info', timeout: 5000 }); return; }
  const r = await call('study.cards.add', { cards: c.cards, subject: c.subject });
  if (r) notify({ title: t('notes.cardsAdded', { n: r.added ?? c.cards.length }), tone: 'ok', timeout: 6000 });
}

function noteView(n, back) {
  const N = n.notes || {};
  const p = progress.get(n.id) || (['queued', 'converting', 'transcribing', 'writing'].includes(n.state) ? n.progress : null);
  const title = h('input', { class: 'wp-in nt-title', value: n.title || '', ta: 'notes.titleLabel', placeholder: t('notes.untitled'),
    on: { change: (e) => call('notes.rename', { id: n.id, title: e.target.value }, { quiet: true }) } });
  const head = h('div', { class: 'wp-row nt-head' },
    h('button', { type: 'button', class: 'btn btn-quiet', tx: 'notes.back', on: { click: back } }), title);
  if (p) return [head, h('p', { class: 'nt-busy', role: 'status', text: phaseText(p) }), h('button', { type: 'button', class: 'btn', tx: 'notes.cancel', on: { click: () => call('notes.cancel', { id: n.id }) } })];
  if (n.state === 'error') return [head, h('p', { class: 'nt-err', role: 'alert', text: n.error?.code === 'no_speech' ? t('notes.noSpeech') : t('notes.failedBody', { msg: n.error?.message || n.error?.code || '' }) }), h('button', { type: 'button', class: 'btn', tx: 'notes.tryAgain', on: { click: () => processNote(n.id) } })];
  if (!N.summary && !n.transcript?.length) return [head, h('p', { class: 'wp-muted', tx: 'notes.empty' }), n.source ? h('button', { type: 'button', class: 'btn btn-primary', tx: 'notes.makeNotes', on: { click: () => processNote(n.id) } }) : null];
  const tools = h('div', { class: 'wp-row nt-tools' },
    h('button', { type: 'button', class: 'btn btn-primary', tx: 'notes.toDeck', disabled: !N.flashcards?.length, on: { click: () => toDeck(n) } }),
    h('button', { type: 'button', class: 'btn', tx: 'notes.docx', on: { click: () => exportAs(n, 'docx') } }),
    h('button', { type: 'button', class: 'btn', tx: 'notes.pdf', on: { click: () => exportAs(n, 'pdf') } }),
    h('button', { type: 'button', class: 'btn btn-quiet', tx: 'notes.md', on: { click: () => exportAs(n, 'md') } }));
  const by = N.by === 'rules' ? h('p', { class: 'nt-note', role: 'note', tx: 'notes.byRules' }) : null;
  return [head, tools, by,
    section('notes.summary', N.summary ? [h('p', { text: N.summary })] : []),
    section('notes.decisions', N.decisions?.length ? [h('ul', null, ...N.decisions.map((d) => h('li', { text: d })))] : []),
    section('notes.tasks', N.tasks?.length ? [h('ul', { class: 'nt-tasks' }, ...N.tasks.map((x) => h('li', null, h('span', { text: x.task }), x.who || x.when ? h('span', { class: 'wp-muted', text: ` (${[x.who, x.when].filter(Boolean).join(', ')})` }) : null)))] : []),
    section('notes.terms', N.terms?.length ? [h('dl', { class: 'nt-terms' }, ...N.terms.flatMap((x) => [h('dt', { text: x.term }), h('dd', { text: x.meaning || '' })]))] : []),
    section('notes.cards', N.flashcards?.length ? [h('ol', { class: 'nt-cards' }, ...N.flashcards.map((c) => h('li', null, h('b', { text: c.front }), h('details', null, h('summary', { tx: 'notes.showAnswer' }), h('p', { text: c.back })))))] : []),
    section('notes.transcript', n.transcript?.length ? [h('div', { class: 'nt-tr' }, ...n.transcript.map((l) => h('p', null, h('span', { class: 'nt-t', text: mins(l.t0) }), l.speaker ? h('b', { class: `nt-spk nt-spk${((l.spk || 1) - 1) % 4 + 1}`, text: `${l.speaker}: ` }) : null, h('span', { text: l.text }))))] : []),
    n.transcript?.some((l) => l.spk) ? h('p', { class: 'wp-muted small', tx: 'notes.speakersGuess' }) : null];
}

function build(host, ctx) {
  host.classList.add('wp', 'wp-notes');
  wire();
  const body = h('div', { class: 'nt-body' });
  let seq = 0;

  async function paint() {
    const my = ++seq;
    if (shown && !rec) {
      const r = await call('notes.get', { id: shown, labels: labels() }, { quiet: true });
      if (my !== seq) return;
      if (r?.note) { clear(body).append(...noteView(r.note, () => { shown = null; paint(); }).filter(Boolean)); return; }
      shown = null;
    }
    const list = rec ? [] : ((await call('notes.list', {}, { quiet: true }))?.notes || []);
    if (my !== seq) return;
    const kind = h('select', { class: 'wp-sel', id: 'nt-kind', disabled: !!rec, on: { change: (e) => { prefs.kind = e.target.value; keep(PREFS, prefs); } } },
      h('option', { value: 'class', text: t('notes.kind.class'), selected: prefs.kind === 'class' }),
      h('option', { value: 'meeting', text: t('notes.kind.meeting'), selected: prefs.kind === 'meeting' }));
    const lang = h('select', { class: 'wp-sel', id: 'nt-lang', disabled: !!rec, on: { change: (e) => { prefs.lang = e.target.value; keep(PREFS, prefs); } } },
      h('option', { value: 'auto', text: t('captions.auto'), selected: prefs.lang === 'auto' }),
      ...LANG_CODES.map((c) => h('option', { value: c, text: t(`captions.lang.${c}`), selected: prefs.lang === c })));
    const support = systemAudioSupport();
    const sys = h('input', { type: 'checkbox', id: 'nt-sys', checked: !!prefs.system, disabled: !!rec || support === 'no', on: { change: (e) => { prefs.system = e.target.checked; keep(PREFS, prefs); } } });
    const go = h('button', { type: 'button', class: `btn ${rec ? 'nt-stop' : 'btn-primary'}`, tx: rec ? 'notes.stop' : 'notes.record', on: { click: async () => { go.disabled = true; if (rec) await stopRecording(); else await record(); go.disabled = false; } } });
    const file = h('input', { type: 'file', accept: 'audio/*,video/*,.wav,.mp3,.m4a,.ogg,.opus,.webm,.mp4,.mkv,.mov', hidden: true, on: { change: (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f); } } });
    const pick = h('button', { type: 'button', class: 'btn', tx: 'notes.import', disabled: !!rec, on: { click: () => file.click() } });
    const recLine = rec ? h('p', { class: 'nt-rec', role: 'status' }, h('span', { class: 'nt-dot', 'aria-hidden': 'true' }), t('notes.recording', { time: mins((Date.now() - rec.started) / 1000) }), rec.failed ? h('span', { class: 'nt-err', text: ` ${rec.failed}` }) : null) : null;
    const items = list.map((n) => {
      const p = progress.get(n.id) || (['queued', 'converting', 'transcribing', 'writing'].includes(n.state) ? n.progress : null);
      return h('div', { class: 'nt-item' },
        h('button', { type: 'button', class: 'nt-open grow', on: { click: () => { shown = n.id; paint(); } } },
          h('b', { text: n.title || t('notes.untitled') }),
          h('span', { class: 'wp-muted', text: ` ${fmtTime(n.created)} · ${t(`notes.kind.${n.kind === 'meeting' ? 'meeting' : 'class'}`)}${n.duration ? ` · ${mins(n.duration)}` : ''}` }),
          h('span', { class: 'nt-state', text: p ? phaseText(p) : n.state === 'error' ? t('notes.failed') : n.state === 'done' ? t('notes.cardsN', { n: n.cards }) : '' })),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'notes.remove', on: { click: async () => { if (await call('notes.remove', { id: n.id })) paint(); } } }));
    });
    clear(body).append(
      h('p', { class: 'wp-muted', tx: 'notes.intro' }),
      h('div', { class: 'nt-grid' },
        h('label', { for: 'nt-kind', tx: 'notes.kind' }), kind,
        h('label', { for: 'nt-lang', tx: 'notes.spoken' }), lang),
      h('label', { class: 'nt-check' }, sys, h('span', { tx: 'notes.withSystem' })),
      h('p', { class: `nt-note ${support === 'yes' ? '' : 'nt-warn'}`, role: 'note', tx: support === 'yes' ? 'notes.sys.yes' : support === 'tab' ? 'notes.sys.tab' : 'notes.sys.no' }),
      h('div', { class: 'wp-row' }, go, pick, file),
      recLine,
      h('h3', { class: 'nt-h', tx: 'notes.past' }),
      ...(items.length ? items : [h('p', { class: 'wp-muted', tx: rec ? 'notes.recordingHint' : 'notes.none' })]),
      h('p', { class: 'wp-muted small', tx: 'notes.private' }));
  }
  paint();
  host.append(body);
  const fn = () => paint();
  listeners.add(fn);
  const tick = setInterval(() => { if (rec) paint(); }, 1000);
  const offL = onLocale(() => paint());
  ctx.onDispose?.(() => { listeners.delete(fn); clearInterval(tick); offL(); });
}

definePanel({ id: 'notes', titleKey: 'notes.title', icon: 'playbook', size: [620, 720], min: [320, 420], css: '/notes/notes.css', build });

/** Opens Classes and meetings. */
export const open = () => openPanel('notes');

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  wire();
  if (!document.querySelector('link[href="/notes/notes.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: '/notes/notes.css' }));
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('notes.group'), label: t('notes.title'), icon: 'playbook', chat: true, run: open },
    { group: t('notes.group'), label: t(rec ? 'notes.stop' : 'notes.recordNow'), icon: 'mic', chat: true, run: () => (rec ? stopRecording() : record().then(() => open())) }
  ]);
  globalThis.hivedeskChat?.addFeatures?.({ notes: () => open() });
  globalThis.hivedeskNotes = { open, record, stopRecording, importFile, recording: () => !!rec };
}
