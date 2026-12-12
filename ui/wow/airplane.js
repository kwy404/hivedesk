// Full airplane mode: a switch that blocks every connection of the app to other computers, a self-check that
// proves chat, voice, pictures, Wikipedia packs and files work with the network blocked, and one click to
// download what is missing before the trip. The engine does the blocking and the checks (src/wow/airplane.js).
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, fmtDateTime } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { errorView, tryCall, lang } from './common.js';

const ID = 'wow-airplane';
const CHECKS = ['chat', 'voice', 'image', 'wiki', 'files'];
const ICON = { ok: 'check', failed: 'x', missing: 'download', running: 'clock' };

/** The switch alone (Settings and the panel). */
export function toggleRow(st, onChange) {
  const box = h('input', { type: 'checkbox', checked: !!st?.on, on: { change: async () => { const r = await call('wow.airplane.set', { on: box.checked }); onChange?.(r); } } });
  return h('label', { class: 'wp-row' }, box, icon('plane'), h('span', { class: 'wp-grow', tx: 'wow.air.toggle' }));
}

export function settingsSection() {
  const sec = h('section', { class: 'set-sec set-wow-air' }, h('h3', { tx: 'wow.air.title' }));
  call('wow.airplane.status', {}, { quiet: true }).then((st) => {
    if (!st) return;
    sec.append(toggleRow(st), h('p', { class: 'small muted', tx: 'wow.air.about' }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'wow.air.open', on: { click: () => open() } }));
  });
  return sec;
}

function build(host, ctx) {
  const root = h('div', { class: 'wp wow' });
  host.append(root);
  const rows = new Map();
  const off = net.on('live', (f) => {
    if (f.type === 'wow.airplane.progress') { const el = rows.get(f.data.id); if (el) paintRow(el, { id: f.data.id, state: f.data.phase === 'running' ? 'running' : f.data.state }); }
  });
  ctx.onDispose?.(() => (typeof off === 'function' ? off() : null));

  function paintRow(el, r) {
    el.className = `wow-check ${r.state || ''}`;
    el.replaceChildren(icon(ICON[r.state] || 'clock'),
      h('div', {}, h('b', { tx: `wow.air.c.${r.id}` }), h('div', { class: 'wp-muted', text: r.state === 'missing' ? t(`wow.air.missing.${r.missing?.what || r.id}`) : r.state === 'running' ? t('wow.air.running') : r.detail || '' })),
      h('span', { class: 'wp-muted', text: r.state === 'running' ? '' : t(`wow.air.s.${r.state || 'none'}`) }));
  }

  async function paint() {
    const st = await call('wow.airplane.status', {}, { quiet: true });
    clear(root);
    if (!st) { root.append(h('p', { class: 'wp-err', tx: 'wow.failed' })); return; }
    const out = h('div', { 'aria-live': 'polite' });
    const list = h('div', { class: 'wow-checks' });
    const last = st.last;
    for (const id of CHECKS) {
      const el = h('div', { class: 'wow-check' });
      rows.set(id, el);
      paintRow(el, last?.results?.find((r) => r.id === id) || { id, state: 'none' });
      list.append(el);
    }
    const runBtn = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      runBtn.disabled = true;
      const r = await tryCall('wow.airplane.check', { lang: lang() }, 15 * 60000);
      runBtn.disabled = false;
      if (!r.ok) { out.replaceChildren(errorView(r.err)); return; }
      paint();
    } } }, icon('check'), h('span', { tx: 'wow.air.check' }));
    const prep = h('button', { type: 'button', class: 'btn btn-sm', disabled: st.on, on: { click: async () => {
      prep.disabled = true;
      const r = await tryCall('wow.airplane.prepare', { yes: true, lang: lang() }, 120000);
      prep.disabled = false;
      if (!r.ok) { out.replaceChildren(errorView(r.err)); return; }
      out.replaceChildren(h('p', { class: 'wp-muted', text: r.data.started.length ? t('wow.air.prepStarted', { list: r.data.started.join(', ') }) : t('wow.air.prepNothing') }),
        ...r.data.failed.map((f) => h('p', { class: 'wp-err', text: `${f.what}: ${f.message}` })));
    } } }, icon('download'), h('span', { tx: 'wow.air.prepare' }));
    root.append(...[h('p', { class: 'wow-lead', tx: 'wow.air.intro' }),
      h('div', { class: 'wp-card' }, toggleRow(st, paint), h('p', { class: 'wp-muted', tx: st.on ? 'wow.air.onNow' : 'wow.air.offNow' }),
        st.on ? null : h('div', { class: 'wp-row' }, prep, h('span', { class: 'wp-muted', tx: 'wow.air.prepareNote' }))),
      h('div', { class: 'wp-row' }, runBtn, last ? h('span', { class: 'wp-muted', text: t(last.ok ? 'wow.air.lastOk' : 'wow.air.lastNot', { when: fmtDateTime(last.at), n: last.blocked }) }) : null),
      list, out,
      last?.hosts?.length ? h('p', { class: 'wp-muted', text: t('wow.air.blockedHosts', { list: last.hosts.join(', ') }) }) : null,
      h('p', { class: 'wow-honest', tx: 'wow.air.honest' })].filter(Boolean));
  }
  paint();
}

definePanel({ id: ID, titleKey: 'wow.air.title', icon: 'plane', size: [640, 680], css: '/wow/wow.css', build });

export function open(opts = {}) { return openPanel(ID, opts); }
