// Game maker: "make a 2D platform game" becomes a game you can play here, with drawn sprites, sound effects and
// music made on this computer, and a file to keep (game.zip, a single page that runs in any browser). The game runs
// in a sandbox with no access to the app or the internet. src/absurd/game.js
import { h, icon, clear, append } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { tryCall, errorView, refusedView, honest, onLive, back, when, fileUrl, lang, src } from './common.js';

const ID = 'ab-game';

function build(host, ctx) {
  const S = { view: null, difficulty: 2 };
  const root = h('div', { class: 'wp ab' });
  host.append(root);
  const paint = () => (S.view ? play(S.view) : home());
  const status = h('p', { class: 'wp-muted', role: 'status' });
  onLive(ctx, ['game.progress'], (type, d) => { status.textContent = t(`ab.gm.phase.${d.phase}`); });

  async function home() {
    const list = await call('game.list', {}, { quiet: true });
    clear(root);
    const prompt = h('textarea', { class: 'wp-area', rows: 2, tp: 'ab.gm.placeholder' });
    const diff = h('select', { class: 'wp-sel', ta: 'ab.gm.difficulty', on: { change: (e) => { S.difficulty = Number(e.target.value); } } }, [1, 2, 3].map((n) => h('option', { value: n, selected: n === S.difficulty, tx: `ab.gm.level.${n}` })));
    const err = h('div');
    const make = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      make.disabled = true;
      err.replaceChildren(status);
      status.textContent = t('ab.gm.phase.idea');
      const r = await tryCall('game.make', { prompt: prompt.value, lang: lang(), difficulty: S.difficulty }, 600000);
      make.disabled = false;
      if (!r.ok) { err.replaceChildren(errorView(r.err, { onDone: paint })); return; }
      const no = refusedView(r.data);
      if (no) { err.replaceChildren(no); return; }
      S.view = r.data.id;
      paint();
    } } }, icon('play'), h('span', { tx: 'ab.gm.make' }));
    append(root, [
      h('p', { class: 'ab-lead', tx: 'ab.gm.intro' }),
      h('div', { class: 'wp-card' }, prompt, h('div', { class: 'wp-row' }, diff, make), err),
      honest('ab.gm.honest'),
      h('h3', { tx: 'ab.gm.past' }),
      list?.games?.length
        ? h('div', { class: 'wp-list' }, list.games.map((g) => h('div', { class: 'wp-item' },
          icon('play'), h('div', { class: 'wp-grow' }, h('b', { text: g.title }), h('span', { class: 'wp-muted', text: g.state === 'done' ? when(g.created) : g.error || t(`ab.state.${g.state}`) })),
          g.state === 'done' ? h('button', { type: 'button', class: 'btn btn-sm', tx: 'ab.gm.play', on: { click: () => { S.view = g.id; paint(); } } }) : null,
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'ab.remove', on: { click: () => call('game.remove', { id: g.id }).then(paint) } }, icon('trash')))))
        : h('p', { class: 'wp-empty', tx: 'ab.gm.none' })]);
  }

  async function play(id) {
    const r = await call('game.get', { id }, { quiet: true });
    const g = r?.game;
    clear(root);
    root.append(h('div', { class: 'wp-row' }, back(() => { S.view = null; paint(); }), h('h3', { class: 'wp-grow', text: g?.spec?.title || '' }),
      g ? h('a', { class: 'btn btn-sm', href: fileUrl('game', id, 'game.zip', true), download: 'game.zip' }, icon('download'), h('span', { tx: 'ab.gm.export' })) : null));
    if (!g) { root.append(h('p', { class: 'wp-empty', tx: 'ab.gone' })); return; }
    const frame = h('iframe', { class: 'ab-frame', title: g.spec?.title || t('ab.gm.title'), sandbox: 'allow-scripts', src: src(`/api/absurd/game/play?id=${encodeURIComponent(id)}`) });
    frame.setAttribute('sandbox', 'allow-scripts');
    root.append(...[frame, h('p', { class: 'wp-muted', tx: 'ab.gm.keys' }),
      g.musicBy === 'tune' ? honest('ab.gm.simpleMusic') : null].filter(Boolean));
  }
  paint();
}

definePanel({ id: ID, titleKey: 'ab.gm.title', icon: 'play', size: [760, 660], css: '/absurd/absurd.css', build });
export const open = () => openPanel(ID);
