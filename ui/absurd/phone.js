// Phone as the remote control of the PC agent: off until you turn it on here. A paired phone with the "Phone sends
// tasks to the computer" permission can then send a task, watch the screen and press Stop; everything travels on the
// end to end encrypted phone link (src/phone). This panel shows what the phone asked and can stop it too.
import { h, icon, clear, append } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { honest, onLive, when } from './common.js';

const ID = 'ab-phone';

function build(host, ctx) {
  const root = h('div', { class: 'wp ab' });
  host.append(root);
  onLive(ctx, ['phoneagent.'], () => paint());

  async function paint() {
    const st = await call('phoneagent.status', {}, { quiet: true });
    clear(root);
    if (!st) { root.append(h('p', { class: 'wp-empty', tx: 'ab.failed' })); return; }
    const task = st.task;
    append(root, [
      h('p', { class: 'ab-lead', tx: 'ab.ph.intro' }),
      h('div', { class: 'wp-card' },
        h('label', { class: 'ab-check' }, h('input', { type: 'checkbox', checked: !!st.enabled, on: { change: (e) => call('phoneagent.set', { enabled: e.target.checked }).then(paint) } }), h('span', { tx: 'ab.ph.enable' })),
        h('p', { class: 'wp-muted', tx: st.enabled ? 'ab.ph.on' : 'ab.ph.off' }),
        st.paired ? null : h('p', { class: 'wp-muted', tx: 'ab.ph.pair' }),
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => globalThis.hivedeskPhone?.open?.() } }, icon('qr'), h('span', { tx: 'ab.ph.openPhone' })))),
      task ? h('div', { class: 'wp-card', role: 'status' },
        h('b', { text: t('ab.ph.task', { phone: task.phone || '', text: task.text }) }),
        h('span', { class: 'ab-state', tx: `ab.state.${task.state}` }),
        task.steps?.length ? h('ol', { class: 'ab-steps' }, task.steps.map((s) => h('li', { text: String(s.say || s.text || s.phase || '') }))) : null,
        task.result ? h('p', { text: task.result }) : null,
        task.pending ? h('div', { class: 'wp-row' }, h('span', { class: 'wp-grow', text: t('ab.tw.confirm', { what: task.pending.say || task.pending.kind }) }),
          h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'ab.yes', on: { click: () => call('phoneagent.answer', { confirmId: task.pending.confirmId, yes: true }).then(paint) } }),
          h('button', { type: 'button', class: 'btn btn-sm', tx: 'ab.no', on: { click: () => call('phoneagent.answer', { confirmId: task.pending.confirmId, yes: false }).then(paint) } })) : null,
        task.state === 'running' ? h('button', { type: 'button', class: 'btn', on: { click: () => call('phoneagent.stop').then(paint) } }, icon('stop'), h('span', { tx: 'ab.stop' })) : null) : null,
      honest('ab.ph.honest'),
      h('h3', { tx: 'ab.ph.log' }),
      st.log?.length
        ? h('div', { class: 'wp-list' }, st.log.map((x) => h('div', { class: 'wp-item' }, icon('phone'), h('div', { class: 'wp-grow' }, h('b', { text: x.text || '' }), h('span', { class: 'wp-muted', text: `${x.phone || ''} ${when(x.started || x.at)}` })), h('span', { class: 'ab-state', tx: `ab.state.${x.state || 'done'}` }))))
        : h('p', { class: 'wp-empty', tx: 'ab.ph.none' })]);
  }
  paint();
}

definePanel({ id: ID, titleKey: 'ab.ph.title', icon: 'phone', size: [560, 600], css: '/absurd/absurd.css', build });
export const open = () => openPanel(ID);
