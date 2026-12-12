// Self improving at night: when the computer is idle and plugged in during the hours you choose, the app measures how
// fast the model answers, tunes its settings for this computer, and tells you once when a better model that fits is
// available. It never downloads without your yes. src/absurd/nightly.js
import { h, icon, clear, append, fmtBytes } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { tryCall, honest, onLive, when } from './common.js';

const ID = 'ab-nightly';

function build(host, ctx) {
  const root = h('div', { class: 'wp ab' });
  host.append(root);
  onLive(ctx, ['nightly.'], () => paint());

  async function paint() {
    const st = await call('nightly.status', {}, { quiet: true });
    clear(root);
    if (!st) { root.append(h('p', { class: 'wp-empty', tx: 'ab.failed' })); return; }
    const s = st.settings || {};
    const set = (patch) => call('nightly.settings', patch).then(paint);
    const box = (key, k) => h('label', { class: 'ab-check' }, h('input', { type: 'checkbox', checked: !!s[k], on: { change: (e) => set({ [k]: e.target.checked }) } }), h('span', { tx: key }));
    const time = (k) => h('input', { type: 'time', class: 'wp-in', value: s[k] || '', ta: `ab.nt.${k}`, on: { change: (e) => set({ [k]: e.target.value }) } });
    const out = h('div');
    const offer = st.offers?.[0];
    const last = st.last;
    append(root, [
      h('p', { class: 'ab-lead', tx: 'ab.nt.intro' }),
      h('div', { class: 'wp-card' },
        box('ab.nt.enable', 'enabled'),
        h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'ab.nt.from' }), time('from'), h('label', { class: 'wp-muted', tx: 'ab.nt.to' }), time('to')),
        box('ab.nt.online', 'online'),
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn', disabled: st.running, on: { click: async () => { const x = await tryCall('nightly.run', { now: true }); out.replaceChildren(h('p', { class: 'wp-muted', role: 'status', tx: x.ok ? 'ab.working' : 'ab.failed' })); } } }, icon('play'), h('span', { tx: st.running ? 'ab.working' : 'ab.nt.now' }))),
        out),
      offer && !offer.told ? h('div', { class: 'wp-card ab-needs', role: 'status' },
        h('b', { text: t('ab.nt.offer', { name: offer.name || offer.id, size: offer.bytes ? fmtBytes(offer.bytes) : '' }) }),
        offer.why ? h('p', { class: 'wp-muted', text: offer.why }) : null,
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => { const x = await tryCall('nightly.download', { id: offer.id, yes: true }); out.replaceChildren(h('p', { class: 'wp-muted', role: 'status', tx: x.ok ? 'ab.downloading' : 'ab.failed' })); } } }, icon('download'), h('span', { tx: 'ab.nt.yes' })))) : null,
      honest('ab.nt.honest'),
      h('h3', { tx: 'ab.nt.history' }),
      st.history?.length
        ? h('div', { class: 'wp-list' }, st.history.map((e) => h('div', { class: 'wp-item' }, icon('chart'),
          h('div', { class: 'wp-grow' }, h('b', { text: when(e.at) }), h('span', { class: 'wp-muted', text: line(e) })))))
        : h('p', { class: 'wp-empty', tx: last ? 'ab.failed' : 'ab.nt.none' })]);
  }
  paint();
}

/** One plain line for a night: speed, what was tuned, what was found. */
function line(e) {
  const parts = [];
  if (e.bench?.tps) parts.push(t('ab.nt.speed', { n: Math.round(e.bench.tps * 10) / 10 }));
  else if (e.bench?.skipped) parts.push(t('ab.nt.skipped'));
  if (e.offer) parts.push(t('ab.nt.found', { name: e.offer.name || e.offer.id }));
  if (e.error) parts.push(e.error);
  return parts.join(' - ') || t('ab.nt.nothing');
}

definePanel({ id: ID, titleKey: 'ab.nt.title', icon: 'chart', size: [580, 600], css: '/absurd/absurd.css', build });
export const open = () => openPanel(ID);
