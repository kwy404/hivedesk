// Video lesson to course: open a lecture video or audio file, paste a direct link to one, or pick a class already
// recorded; this computer writes the transcript, then a course with modules, exercises, flashcards and a final
// quiz (src/wow/course.js). Flashcards go to the study deck; the course saves as Markdown or Word.
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call, saveText } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { post, errorView, tryCall, lang, phaseText } from './common.js';

const ID = 'wow-course';
const progress = new Map();
const repaint = new Set();
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  net.on('live', (f) => {
    if (!/^wow\.course\./.test(f.type || '')) return;
    const d = f.data || {};
    if (f.type === 'wow.course.progress') progress.set(d.id, d); else progress.delete(d.id);
    for (const fn of repaint) fn(f.type, d);
  });
}

function build(host, ctx, opts = {}) {
  wire();
  const S = { view: opts.id || null, tab: 'modules' };
  const root = h('div', { class: 'wp wow' });
  host.append(root);
  const paint = () => (S.view ? course(S.view) : home());
  const onLive = () => paint();
  repaint.add(onLive);
  ctx.onDispose?.(() => repaint.delete(onLive));

  const start = async (data) => {
    const r = await tryCall('wow.course.make', { ...data, lang: lang() }, 120000);
    if (!r.ok) { root.prepend(errorView(r.err)); return; }
    S.view = r.data.id;
    paint();
  };

  async function home() {
    const [list, notes] = await Promise.all([call('wow.course.list', {}, { quiet: true }), call('notes.list', {}, { quiet: true })]);
    clear(root);
    const fileIn = h('input', { type: 'file', hidden: true, accept: 'video/*,audio/*,.mp4,.mkv,.webm,.mov,.mp3,.m4a,.wav,.ogg', on: { change: async () => {
      const f = fileIn.files[0];
      if (!f) return;
      const n = await call('notes.create', { kind: 'class', lang: lang() });
      if (!n) return;
      try { await post(`/api/notes/upload?id=${encodeURIComponent(n.id)}&mode=file&name=${encodeURIComponent(f.name)}`, f); } catch (err) { root.prepend(errorView(err)); return; }
      start({ noteId: n.id });
    } } });
    const url = h('input', { class: 'wp-in wp-grow', type: 'url', tp: 'wow.course.urlPh', ta: 'wow.course.url' });
    const done = (notes?.notes || []).filter((n) => n.state === 'done');
    root.append(
      h('p', { class: 'wow-lead', tx: 'wow.course.intro' }),
      h('div', { class: 'wp-card' },
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-primary', on: { click: () => fileIn.click() } }, icon('upload'), h('span', { tx: 'wow.course.file' })), fileIn),
        h('form', { class: 'wp-row', on: { submit: (e) => { e.preventDefault(); if (url.value.trim()) start({ url: url.value.trim() }); } } }, url, h('button', { type: 'submit', class: 'btn btn-sm', tx: 'wow.course.fromUrl' })),
        h('p', { class: 'wp-muted', tx: 'wow.course.urlNote' }),
        done.length ? h('select', { class: 'wp-sel', ta: 'wow.course.fromNote', on: { change: (e) => { if (e.target.value) start({ noteId: e.target.value }); } } }, h('option', { value: '', tx: 'wow.course.fromNote' }), done.map((n) => h('option', { value: n.id, text: n.title || n.id }))) : null),
      h('h3', { tx: 'wow.course.past' }),
      list?.courses?.length ? h('div', { class: 'wp-list' }, list.courses.map((c) => h('div', { class: 'wp-item' },
        h('div', { class: 'wp-grow' }, h('b', { text: c.title || t('wow.course.untitled') }), h('span', { class: 'wp-muted', text: c.state === 'done' ? t('wow.course.counts', { m: c.modules, q: c.quiz, f: c.flashcards }) : progress.get(c.id) ? phaseText(progress.get(c.id)) : t(c.state === 'error' ? 'wow.failed' : 'wow.phase.queued') })),
        h('button', { type: 'button', class: 'btn btn-sm', tx: 'wow.open', on: { click: () => { S.view = c.id; paint(); } } }),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'wow.remove', on: { click: async () => { await call('wow.course.remove', { id: c.id }); paint(); } } }, icon('trash'))))) : h('p', { class: 'wp-empty', tx: 'wow.course.none' }));
  }

  async function course(id) {
    const r = await call('wow.course.get', { id }, { quiet: true });
    const c = r?.course;
    clear(root);
    const back = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => { S.view = null; paint(); } } }, icon('chevronL'), h('span', { tx: 'wow.back' }));
    if (!c) { root.append(back, h('p', { class: 'wp-empty', tx: 'wow.gone' })); return; }
    root.append(h('div', { class: 'wp-row' }, back, h('h3', { class: 'wp-grow', text: c.title || t('wow.course.untitled') })));
    if (c.state === 'error') { root.append(errorView(c.error, { onDone: paint })); return; }
    if (c.state !== 'done') {
      const pr = progress.get(id) || c.progress;
      root.append(h('p', { class: 'wp-muted', role: 'status', text: phaseText(pr) || t('wow.phase.queued') }), h('div', { class: 'wp-bar' }, h('i', { style: `width:${pr?.total ? Math.round((100 * pr.done) / pr.total) : 5}%` })), h('button', { type: 'button', class: 'btn btn-sm', tx: 'wow.cancel', on: { click: () => call('wow.course.cancel', { id }) } }));
      return;
    }
    const labels = { exercises: t('wow.course.exercises'), answer: t('wow.course.answer'), flashcards: t('wow.course.flashcards'), quiz: t('wow.course.quiz') };
    const md = async () => (await call('wow.course.get', { id, format: 'md', labels }))?.text || '';
    root.append(...[h('div', { class: 'wp-row' },
      h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => { const x = await call('study.cards.add', { cards: c.flashcards, subject: c.title }); if (x) notify({ title: t('wow.course.sent'), tone: 'ok' }); } } }, icon('cap'), h('span', { tx: 'wow.course.toStudy' })),
      h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => saveText(`${(c.title || 'course').replace(/[^\w-]+/g, '-')}.md`, await md(), 'text/markdown') } }, icon('download'), h('span', { tx: 'wow.course.md' })),
      h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => { const f = await call('files.make', { format: 'docx', name: `${c.title || 'course'}.docx`, title: c.title, content: await md() }, { timeout: 120000 }); if (f) location.assign(net.withToken(f.url)); } } }, icon('doc'), h('span', { tx: 'wow.course.word' }))),
    c.by?.modules === 'rules' || c.by?.review === 'rules' ? h('p', { class: 'wow-honest' }, icon('book'), h('span', { tx: 'wow.course.rules' })) : null].filter(Boolean));
    const tabs = ['modules', 'flashcards', 'quiz'];
    const body = h('div', { class: 'wp-list' });
    const bar = h('div', { class: 'wp-tabs', role: 'tablist' }, tabs.map((k) => h('button', { type: 'button', class: 'wp-tab', role: 'tab', 'aria-selected': String(S.tab === k), tx: `wow.course.${k}`, on: { click: () => { S.tab = k; for (const b of bar.children) b.setAttribute('aria-selected', String(b.dataset.tx === `wow.course.${k}`)); show(); } } })));
    const show = () => {
      clear(body);
      if (S.tab === 'modules') for (const m of c.modules) body.append(h('div', { class: 'wp-card' }, h('h3', { text: m.title }), h('p', { text: m.summary }), m.points.length ? h('ul', { class: 'wow-steps' }, m.points.map((p) => h('li', { text: p }))) : null,
        m.exercises.map((x) => h('details', {}, h('summary', { text: x.question }), h('p', { class: 'wp-muted', text: x.answer })))));
      if (S.tab === 'flashcards') for (const f of c.flashcards) body.append(h('details', { class: 'wp-card' }, h('summary', { text: f.front }), h('p', { text: f.back })));
      if (S.tab === 'quiz') {
        let right = 0;
        let answered = 0;
        const score = h('p', { class: 'wp-muted', role: 'status' });
        c.quiz.forEach((q, i) => body.append(h('div', { class: 'wp-card wp-q' }, h('b', { text: `${i + 1}. ${q.question}` }), q.options.map((o, k) => h('button', { type: 'button', class: 'wp-opt wow-quiz-opt', text: o, on: { click: (e) => {
          const card = e.currentTarget.parentNode;
          if (card.dataset.done) return;
          card.dataset.done = '1';
          answered++;
          if (k === q.answer) right++;
          card.querySelectorAll('.wp-opt').forEach((b, j) => { if (j === q.answer) b.classList.add('ok'); else if (j === k) b.classList.add('bad'); });
          if (q.why) card.append(h('p', { class: 'wp-muted', text: q.why }));
          score.textContent = t('wow.course.score', { n: right, total: answered });
        } } })))));
        body.append(score);
      }
    };
    root.append(bar, body);
    show();
  }
  paint();
}

definePanel({ id: ID, titleKey: 'wow.course.title', icon: 'cap', size: [720, 640], css: '/wow/wow.css', build });

export function open(opts = {}) { return openPanel(ID, opts); }
