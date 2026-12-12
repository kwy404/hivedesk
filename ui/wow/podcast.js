// Podcast from your files: pick PDFs, documents or saved class notes, choose the length, and two local voices talk
// about them (src/wow/podcast.js). The transcript shows who says what and which part of which file it comes from;
// a line that matches no file is marked. Stop and ask: press Ask (or just speak, with "Listen while it plays"),
// the answer comes from the same files in the host's voice, then the episode goes on. WAV and MP3 to keep.
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { LANG_CODES } from '../listen/text.js';
import { post, src, recordMic, errorView, tryCall, lang, phaseText, clock } from './common.js';
import { transcribeWav } from '../listen/capture.js';

const ID = 'wow-podcast';
let progress = new Map();
const repaint = new Set();
let wired = false;

function wire() {
  if (wired) return;
  wired = true;
  net.on('live', (f) => {
    if (!/^wow\.podcast\./.test(f.type || '')) return;
    const d = f.data || {};
    if (f.type === 'wow.podcast.progress') progress.set(d.id, d); else progress.delete(d.id);
    for (const fn of repaint) fn(f.type, d);
  });
}

function build(host, ctx, opts = {}) {
  wire();
  const S = { sources: [], minutes: 3, lang: LANG_CODES.includes(lang()) ? lang() : 'en', view: opts.id || null, notes: [] };
  const root = h('div', { class: 'wp wow' });
  host.append(root);
  const paint = () => (S.view ? player(S.view) : home());
  const onLive = (type, d) => { if (!S.view || type !== 'wow.podcast.progress') paint(); else if (d.id === S.view) paint(); };
  repaint.add(onLive);
  ctx.onDispose?.(() => repaint.delete(onLive));

  async function home() {
    const [list, notes] = await Promise.all([call('wow.podcast.list', {}, { quiet: true }), call('notes.list', {}, { quiet: true })]);
    S.notes = notes?.notes?.filter((n) => n.state === 'done') || [];
    clear(root);
    const fileIn = h('input', { type: 'file', multiple: true, hidden: true, accept: '.pdf,.docx,.txt,.md,.html,.htm,.srt,.vtt', on: { change: () => addFiles([...fileIn.files]) } });
    const chips = h('div', { class: 'wow-files' }, S.sources.map((s, i) => h('span', { class: 'wow-chip' }, s.name, h('button', { type: 'button', ta: 'wow.remove', on: { click: () => { S.sources.splice(i, 1); paint(); } } }, '×'))));
    const noteSel = S.notes.length ? h('select', { class: 'wp-sel', ta: 'wow.podcast.addNote', on: { change: (e) => { const n = S.notes.find((x) => x.id === e.target.value); if (n && !S.sources.some((s) => s.noteId === n.id)) S.sources.push({ noteId: n.id, name: n.title || t('wow.podcast.note') }); paint(); } } },
      h('option', { value: '', tx: 'wow.podcast.addNote' }), S.notes.map((n) => h('option', { value: n.id, text: n.title || n.id }))) : null;
    const mins = h('select', { class: 'wp-sel', ta: 'wow.podcast.length', on: { change: (e) => { S.minutes = Number(e.target.value); } } }, [1, 3, 5, 10, 20].map((m) => h('option', { value: m, selected: m === S.minutes, text: t('wow.minutes', { n: m }) })));
    const langSel = h('select', { class: 'wp-sel', ta: 'wow.language', on: { change: (e) => { S.lang = e.target.value; } } }, LANG_CODES.map((c) => h('option', { value: c, selected: c === S.lang, text: t(`captions.lang.${c}`) })));
    const err = h('div');
    const make = h('button', { type: 'button', class: 'btn btn-primary', disabled: !S.sources.length, on: { click: async () => {
      make.disabled = true;
      const r = await tryCall('wow.podcast.make', { sources: S.sources.map((s) => (s.sourceId ? { sourceId: s.sourceId } : { noteId: s.noteId })), minutes: S.minutes, lang: S.lang });
      if (!r.ok) { err.replaceChildren(errorView(r.err, { onDone: paint })); make.disabled = false; return; }
      if (r.data.refused) { err.replaceChildren(h('p', { class: 'wp-err', tx: r.data.key || 'wow.refused' })); make.disabled = false; return; }
      S.sources = [];
      S.view = r.data.id;
      paint();
    } } }, icon('podcast'), h('span', { tx: 'wow.podcast.make' }));
    root.append(
      h('p', { class: 'wow-lead', tx: 'wow.podcast.intro' }),
      h('div', { class: 'wp-card' },
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => fileIn.click() } }, icon('upload'), h('span', { tx: 'wow.podcast.addFiles' })), noteSel, fileIn),
        chips,
        h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'wow.podcast.length' }), mins, h('label', { class: 'wp-muted', tx: 'wow.language' }), langSel),
        h('div', { class: 'wp-row' }, make), err),
      h('h3', { tx: 'wow.podcast.past' }),
      list?.podcasts?.length
        ? h('div', { class: 'wp-list' }, list.podcasts.map((p) => h('div', { class: 'wp-item' },
          h('div', { class: 'wp-grow' }, h('b', { text: p.title }), h('span', { class: 'wp-muted', text: p.state === 'done' ? `${clock(p.seconds)} · ${p.sources.join(', ')}` : progress.get(p.id) ? phaseText(progress.get(p.id)) : t(p.state === 'error' ? 'wow.failed' : 'wow.phase.queued') })),
          h('button', { type: 'button', class: 'btn btn-sm', tx: 'wow.open', on: { click: () => { S.view = p.id; paint(); } } }),
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'wow.remove', on: { click: async () => { await call('wow.podcast.remove', { id: p.id }); paint(); } } }, icon('trash')))))
        : h('p', { class: 'wp-empty', tx: 'wow.podcast.none' }));
  }

  async function addFiles(files) {
    for (const f of files) {
      try {
        const r = await post(`/api/wow/source?name=${encodeURIComponent(f.name)}`, f);
        S.sources.push({ sourceId: r.sourceId, name: r.name });
      } catch (err) { root.prepend(h('p', { class: 'wp-err', role: 'alert', text: `${f.name}: ${err.message}` })); }
    }
    paint();
  }

  async function player(id) {
    const r = await call('wow.podcast.get', { id }, { quiet: true });
    const p = r?.podcast;
    clear(root);
    const back = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => { S.view = null; paint(); } } }, icon('chevronL'), h('span', { tx: 'wow.back' }));
    if (!p) { root.append(back, h('p', { class: 'wp-empty', tx: 'wow.gone' })); return; }
    root.append(h('div', { class: 'wp-row' }, back, h('h3', { class: 'wp-grow', text: p.title })));
    if (p.state === 'error') { root.append(errorView({ ...p.error, message: p.error?.message }, { onDone: paint })); return; }
    if (p.state !== 'done') {
      const pr = progress.get(id) || p.progress;
      root.append(h('p', { class: 'wp-muted', role: 'status', text: phaseText(pr) || t('wow.phase.queued') }), h('div', { class: 'wp-bar' }, h('i', { style: `width:${pr?.total ? Math.round((100 * pr.done) / pr.total) : 5}%` })),
        h('button', { type: 'button', class: 'btn btn-sm', tx: 'wow.cancel', on: { click: () => call('wow.podcast.cancel', { id }) } }));
      return;
    }
    const audio = h('audio', { controls: true, preload: 'metadata', src: src(`/api/wow/podcast/audio?id=${id}`) });
    const lines = h('div', { class: 'wow-lines' });
    const ex = new Map((p.excerpts || []).map((e) => [e.n, e]));
    const rows = p.lines.map((l) => {
      const b = h('button', { type: 'button', class: 'wow-line', on: { click: () => { audio.currentTime = l.t0; audio.play().catch(() => {}); } } },
        h('b', { text: p.hosts[l.host]?.name || l.host }),
        h('span', { class: 'wp-grow', text: l.text }),
        l.grounded ? h('span', { class: 'wow-cite', title: l.cites.map((n) => `[${n}] ${ex.get(n)?.source || ''}: ${(ex.get(n)?.text || '').slice(0, 200)}`).join('\n'), text: l.cites.map((n) => `[${n}]`).join(' ') })
          : h('span', { class: 'wow-cite wow-ungrounded', tx: 'wow.podcast.notFromFiles' }));
      lines.append(b);
      return { l, b };
    });
    audio.addEventListener('timeupdate', () => { for (const x of rows) x.b.setAttribute('aria-current', String(audio.currentTime >= x.l.t0 && audio.currentTime < x.l.t1 + 0.35)); });
    const answer = h('div', { class: 'wp-list', 'aria-live': 'polite' });
    const askIn = h('input', { class: 'wp-in wp-grow', tp: 'wow.podcast.askPh' });
    const status = h('span', { class: 'wp-muted', role: 'status' });
    const askText = async (q) => {
      if (!q) return;
      const resume = !audio.paused;
      audio.pause();
      status.textContent = t('wow.thinking');
      const res = await tryCall('wow.podcast.ask', { id, question: q, at: audio.currentTime }, 180000);
      status.textContent = '';
      if (!res.ok) { answer.prepend(errorView(res.err)); return; }
      const a = res.data;
      const say = h('audio', { src: src(`/api/wow/podcast/answer?id=${id}&n=${a.answer}`), controls: true });
      answer.prepend(h('div', { class: 'wp-card' }, h('p', { class: 'wp-muted', text: q }), h('p', { text: a.text }), a.grounded ? null : h('p', { class: 'wow-ungrounded wp-muted', tx: 'wow.podcast.notFromFiles' }), say));
      say.addEventListener('ended', () => { if (resume) audio.play().catch(() => {}); });
      say.play().catch(() => {});
    };
    let rec = null;
    const micBtn = h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => {
      if (rec) { const wav = rec.stop(); rec = null; micBtn.lastChild.textContent = t('wow.podcast.ask'); status.textContent = t('wow.listening'); try { const r2 = await transcribeWav(wav, p.lang, { token: net.token }); status.textContent = ''; askIn.value = r2.text || ''; await askText(r2.text); } catch (err) { status.textContent = ''; answer.prepend(errorView(err)); } return; }
      audio.pause();
      try { rec = await recordMic({}); micBtn.lastChild.textContent = t('wow.stopAsk'); } catch (err) { answer.prepend(errorView(err)); }
    } } }, icon('mic'), h('span', { tx: 'wow.podcast.ask' }));
    // barge in: while it plays, speaking stops it and the question is heard
    let watch = null;
    const bargeBox = h('input', { type: 'checkbox', on: { change: async () => {
      if (!bargeBox.checked) { watch?.cancel(); watch = null; return; }
      let loud = 0;
      try {
        watch = await recordMic({ maxSeconds: 3600, onLevel: (v) => { loud = !audio.paused && v > 0.35 ? loud + 1 : 0; if (loud > 6 && !rec) { loud = 0; micBtn.click(); setTimeout(() => { if (rec) micBtn.click(); }, 5000); } } });
      } catch (err) { bargeBox.checked = false; answer.prepend(errorView(err)); }
    } } });
    ctx.onDispose?.(() => { watch?.cancel(); rec?.cancel(); audio.pause(); });
    root.append(...[
      h('div', { class: 'wow-player' }, audio,
        h('div', { class: 'wp-row' },
          h('a', { class: 'btn btn-sm', href: src(`/api/wow/podcast/audio?id=${id}&download=1`), download: '' }, icon('download'), h('span', { text: 'WAV' })),
          p.mp3 ? h('a', { class: 'btn btn-sm', href: src(`/api/wow/podcast/audio?id=${id}&format=mp3&download=1`), download: '' }, icon('download'), h('span', { text: 'MP3' })) : h('span', { class: 'wp-muted', tx: 'wow.podcast.noMp3' }),
          h('span', { class: 'wp-muted', text: `${clock(p.seconds)} · ${t('wow.podcast.grounded', { n: p.grounded, total: p.lines.length })}` }))),
      p.hosts?.B?.pitch ? h('p', { class: 'wow-honest' }, icon('volume'), h('span', { tx: 'wow.podcast.oneVoice' })) : null,
      h('form', { class: 'wp-row', on: { submit: (e) => { e.preventDefault(); askText(askIn.value.trim()); } } }, askIn, micBtn),
      h('label', { class: 'wp-row wp-muted' }, bargeBox, h('span', { tx: 'wow.podcast.barge' })), status,
      answer, lines].filter(Boolean));
  }
  paint();
}

definePanel({ id: ID, titleKey: 'wow.podcast.title', icon: 'podcast', size: [720, 640], css: '/wow/wow.css', build });

export function open(opts = {}) { return openPanel(ID, opts); }
