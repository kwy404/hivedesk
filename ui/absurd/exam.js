// Thesis defense and job interview simulator: three examiners with their own personality read your work (PDF, DOCX,
// slides) or the role, ask out loud one at a time, ask again when an answer is weak, and grade with a rubric and
// your weak points. Answer by typing or with the microphone. src/absurd/exam.js
import { h, icon, clear, append } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { post, tryCall, errorView, refusedView, honest, onLive, back, when, fileUrl, lang, langPicker, recordMic } from './common.js';

const ID = 'ab-exam';

function build(host, ctx) {
  const S = { view: null, mode: 'thesis', lang: lang(), source: null, busy: false };
  const root = h('div', { class: 'wp ab' });
  host.append(root);
  const paint = () => (S.view ? session(S.view) : home());
  onLive(ctx, ['exam.'], (type, d) => { if (S.view === d.id && !S.busy) paint(); });

  async function home() {
    const list = await call('exam.list', {}, { quiet: true });
    clear(root);
    const err = h('div');
    const fileIn = h('input', { type: 'file', hidden: true, accept: '.pdf,.docx,.pptx,.odp,.odt,.txt,.md', on: { change: async () => {
      const f = fileIn.files[0];
      if (!f) return;
      try { S.source = await post(`/api/absurd/source?name=${encodeURIComponent(f.name)}`, f); paint(); } catch (e) { err.replaceChildren(errorView(e)); }
    } } });
    const text = h('textarea', { class: 'wp-area', rows: 3, tp: S.mode === 'thesis' ? 'ab.ex.textThesis' : 'ab.ex.textJob' });
    const role = h('input', { class: 'wp-in', tp: 'ab.ex.role' });
    const mode = h('select', { class: 'wp-sel', ta: 'ab.ex.mode', on: { change: (e) => { S.mode = e.target.value; paint(); } } }, ['thesis', 'interview'].map((m) => h('option', { value: m, selected: m === S.mode, tx: `ab.ex.mode.${m}` })));
    const start = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      start.disabled = true;
      err.replaceChildren(h('p', { class: 'wp-muted', role: 'status', tx: 'ab.ex.reading' }));
      const r = await tryCall('exam.start', { ...(S.source ? { sourceId: S.source.sourceId } : { text: text.value }), mode: S.mode, role: role.value, lang: S.lang }, 180000);
      start.disabled = false;
      if (!r.ok) { err.replaceChildren(errorView(r.err, { onDone: paint })); return; }
      const no = refusedView(r.data);
      if (no) { err.replaceChildren(no); return; }
      S.source = null;
      S.view = r.data.id;
      paint();
    } } }, icon('cap'), h('span', { tx: 'ab.ex.start' }));
    append(root, [
      h('p', { class: 'ab-lead', tx: 'ab.ex.intro' }),
      h('div', { class: 'wp-card' },
        h('div', { class: 'wp-row' }, mode, langPicker(S.lang, (v) => { S.lang = v; })),
        S.mode === 'interview' ? role : null,
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => fileIn.click() } }, icon('upload'), h('span', { tx: 'ab.ex.file' })), fileIn,
          S.source ? h('span', { class: 'wp-muted', text: S.source.name }) : null),
        S.source ? null : text,
        h('div', { class: 'wp-row' }, start), err),
      honest('ab.ex.honest'),
      h('h3', { tx: 'ab.ex.past' }),
      list?.exams?.length
        ? h('div', { class: 'wp-list' }, list.exams.map((e) => h('div', { class: 'wp-item' },
          icon('cap'), h('div', { class: 'wp-grow' }, h('b', { text: e.name || t(`ab.ex.mode.${e.mode}`) }), h('span', { class: 'wp-muted', text: `${when(e.created)}${e.grade ? ` - ${t('ab.ex.overall', { n: e.grade.overall })}` : ''}` })),
          h('button', { type: 'button', class: 'btn btn-sm', tx: 'ab.open', on: { click: () => { S.view = e.id; paint(); } } }),
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'ab.remove', on: { click: () => call('exam.remove', { id: e.id }).then(paint) } }, icon('trash')))))
        : h('p', { class: 'wp-empty', tx: 'ab.ex.none' })]);
  }

  async function session(id) {
    const r = await call('exam.get', { id }, { quiet: true });
    const ex = r?.exam;
    clear(root);
    root.append(h('div', { class: 'wp-row' }, back(() => { S.view = null; paint(); }), h('h3', { class: 'wp-grow', text: ex?.name || '' })));
    if (!ex) { root.append(h('p', { class: 'wp-empty', tx: 'ab.gone' })); return; }
    const who = (tn) => t(`ab.ex.who.${tn.examiner}`);
    root.append(h('div', { class: 'ab-turns' }, ex.turns.map((tn) => [
      h('div', { class: ['ab-turn', tn.weak && 'weak'] }, h('b', { text: `${who(tn)}${tn.followUp ? ` (${t('ab.ex.followUp')})` : ''}` }), tn.question,
        tn.audio ? h('audio', { controls: true, preload: 'none', src: fileUrl('exam', id, `q-${tn.n}.wav`) }) : null),
      tn.answer !== null && tn.answer !== undefined ? h('div', { class: 'ab-turn me' }, h('b', { tx: 'ab.ex.you' }), tn.answer || t('ab.ex.silent'),
        tn.note ? h('p', { class: 'wp-muted', text: tn.note }) : null) : null])));
    if (ex.grade) { root.append(grade(ex)); return; }
    const err = h('div');
    const answer = h('textarea', { class: 'wp-area', rows: 3, tp: 'ab.ex.answer' });
    const send = async (data) => {
      S.busy = true;
      err.replaceChildren(h('p', { class: 'wp-muted', role: 'status', tx: 'ab.ex.listening' }));
      const x = await tryCall('exam.answer', { id, ...data }, 180000);
      S.busy = false;
      if (!x.ok) { err.replaceChildren(errorView(x.err)); return; }
      paint();
    };
    let mic = null;
    const micBtn = h('button', { type: 'button', class: 'btn', on: { click: async () => {
      if (mic) { const wav = mic.stop(); mic = null; send({ wav }); return; }
      try { mic = await recordMic(); micBtn.replaceChildren(icon('stop'), h('span', { tx: 'ab.ex.micStop' })); } catch (e) { err.replaceChildren(errorView(e)); }
    } } }, icon('mic'), h('span', { tx: 'ab.ex.mic' }));
    root.append(h('div', { class: 'wp-card' }, answer,
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-primary', on: { click: () => send({ text: answer.value }) } }, icon('arrow'), h('span', { tx: 'ab.ex.send' })),
        micBtn,
        h('button', { type: 'button', class: 'btn btn-quiet', on: { click: async () => { S.busy = true; const x = await tryCall('exam.finish', { id }, 180000); S.busy = false; if (!x.ok) err.replaceChildren(errorView(x.err)); else paint(); } } }, h('span', { tx: 'ab.ex.finish' }))),
      err));
  }

  function grade(ex) {
    const g = ex.grade;
    return h('div', { class: 'wp-card' },
      h('h3', { text: t('ab.ex.overall', { n: g.overall }) }),
      h('div', { class: 'ab-grade' }, g.examiners.map((e) => h('div', { class: 'wp-card' },
        h('b', { tx: `ab.ex.who.${e.id}` }), h('span', { class: 'ab-score', text: String(e.total) }),
        g.rubric.map((k) => h('span', { class: 'wp-muted', text: `${t(`ab.ex.rubric.${k}`)}: ${e.rubric[k]}` })),
        e.comment ? h('p', { text: e.comment }) : null))),
      h('h3', { tx: 'ab.ex.weak' }),
      g.weakPoints.length ? h('ul', {}, g.weakPoints.map((w) => h('li', { text: `${w.question}${w.note ? ` - ${w.note}` : ''}` }))) : h('p', { class: 'wp-muted', tx: 'ab.ex.noWeak' }));
  }
  paint();
}

definePanel({ id: ID, titleKey: 'ab.ex.title', icon: 'cap', size: [660, 700], css: '/absurd/absurd.css', build });
export const open = () => openPanel(ID);
