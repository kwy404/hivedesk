// Expert debate: several experts with different points of view argue your question in rounds you can watch, then a
// judge picks the best answer and says why. The effort picker sets how many experts and rounds. src/absurd/debate.js
import { h, icon, clear, append } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { tryCall, errorView, refusedView, onLive, back, when, lang } from './common.js';

const ID = 'ab-debate';
const EFFORTS = ['fast', 'auto', 'think', 'max'];

function build(host, ctx) {
  const S = { view: null, effort: 'auto', thinking: null };
  const root = h('div', { class: 'wp ab' });
  host.append(root);
  const paint = () => (S.view ? debate(S.view) : home());
  onLive(ctx, ['debate.'], (type, d) => {
    if (d.id !== S.view) return;
    S.thinking = type === 'debate.thinking' ? d : null;
    paint();
  });

  async function home() {
    const list = await call('debate.list', {}, { quiet: true });
    clear(root);
    const q = h('textarea', { class: 'wp-area', rows: 2, tp: 'ab.db.placeholder' });
    const effort = h('select', { class: 'wp-sel', ta: 'ab.db.effort', on: { change: (e) => { S.effort = e.target.value; } } }, EFFORTS.map((e) => h('option', { value: e, selected: e === S.effort, tx: `ab.db.effort.${e}` })));
    const err = h('div');
    const go = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      const r = await tryCall('debate.start', { question: q.value, effort: S.effort, lang: lang() });
      if (!r.ok) { err.replaceChildren(errorView(r.err, { onDone: paint })); return; }
      const no = refusedView(r.data);
      if (no) { err.replaceChildren(no); return; }
      S.view = r.data.id;
      paint();
    } } }, icon('people'), h('span', { tx: 'ab.db.start' }));
    append(root, [
      h('p', { class: 'ab-lead', tx: 'ab.db.intro' }),
      h('div', { class: 'wp-card' }, q, h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'ab.db.effort' }), effort, go), h('p', { class: 'wp-muted', tx: `ab.db.effortHelp` }), err),
      h('h3', { tx: 'ab.db.past' }),
      list?.debates?.length
        ? h('div', { class: 'wp-list' }, list.debates.map((d) => h('div', { class: 'wp-item' },
          icon('people'), h('div', { class: 'wp-grow' }, h('b', { text: d.question }), h('span', { class: 'wp-muted', text: `${when(d.created)}${d.winner ? ` - ${t('ab.db.winner', { name: d.winner })}` : ''}` })),
          h('button', { type: 'button', class: 'btn btn-sm', tx: 'ab.open', on: { click: () => { S.view = d.id; paint(); } } }),
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'ab.remove', on: { click: () => call('debate.remove', { id: d.id }).then(paint) } }, icon('trash')))))
        : h('p', { class: 'wp-empty', tx: 'ab.db.none' })]);
  }

  async function debate(id) {
    const r = await call('debate.get', { id }, { quiet: true });
    const d = r?.debate;
    clear(root);
    root.append(h('div', { class: 'wp-row' }, back(() => { S.view = null; paint(); }), h('h3', { class: 'wp-grow', text: d?.question || '' }),
      d?.running ? h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => call('debate.stop', { id }).then(paint) } }, icon('stop'), h('span', { tx: 'ab.stop' })) : null));
    if (!d) { root.append(h('p', { class: 'wp-empty', tx: 'ab.gone' })); return; }
    const winner = d.verdict?.winner;
    const rounds = [...new Set(d.turns.map((x) => x.round))];
    append(root, [
      d.roles?.length ? h('p', { class: 'wp-muted', text: d.roles.map((x) => `${x.name}: ${x.view}`).join(' | ') }) : null,
      h('div', { class: 'ab-turns' }, rounds.map((n) => [
        h('p', { class: 'ab-round', text: t('ab.db.round', { n }) }),
        d.turns.filter((x) => x.round === n).map((x) => h('div', { class: ['ab-turn', x.role === winner && 'win'] }, h('b', { text: x.role }), x.text))])),
      S.thinking ? h('p', { class: 'wp-muted', role: 'status', text: S.thinking.judge ? t('ab.db.judging') : t('ab.db.thinking', { name: S.thinking.role }) }) : null,
      d.verdict ? h('div', { class: 'wp-card' },
        h('h3', { text: t('ab.db.winner', { name: winner || '-' }) }),
        h('p', { text: d.verdict.why || '' }),
        h('b', { tx: 'ab.db.answer' }), h('p', { text: d.verdict.answer || '' })) : null,
      d.error ? h('p', { class: 'wp-err', text: d.error }) : null]);
  }
  paint();
}

definePanel({ id: ID, titleKey: 'ab.db.title', icon: 'people', size: [660, 700], css: '/absurd/absurd.css', build });
export const open = () => openPanel(ID);
