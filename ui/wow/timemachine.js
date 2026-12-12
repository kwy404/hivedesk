// PC time machine: off until the person turns it on here. While on it keeps a screenshot every minute or so,
// reads its words on this computer and lets the person search anything that was on screen and go back to that
// moment. Pause, skip apps and private windows, keep only some days and some space, delete everything at once.
// The pictures and the index are encrypted on disk (src/wow/timemachine.js); the red dot of wow/index.js shows
// when it is recording.
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, fmtDateTime } from '../js/i18n.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';
import { src, errorView, tryCall } from './common.js';

const ID = 'wow-tm';
const MB = 1024 * 1024;

function build(host, ctx, opts = {}) {
  const root = h('div', { class: 'wp wow' });
  host.append(root);
  const S = { q: opts.q || '', view: null, st: null };
  const off = net.on('live', (f) => { if (f.type === 'wow.tm.state' && !S.view) { S.st = f.data; paint(); } });
  ctx.onDispose?.(() => (typeof off === 'function' ? off() : null));

  async function paint() {
    S.st = S.st || await call('wow.tm.status', {}, { quiet: true });
    const st = S.st;
    clear(root);
    if (!st) { root.append(h('p', { class: 'wp-err', tx: 'wow.failed' })); return; }
    if (S.view) return moment(S.view);
    root.append(h('p', { class: 'wow-lead', tx: 'wow.tm.intro' }));
    if (!st.enabled) return consent(st);
    status(st);
    searchBox();
    settings(st);
  }

  function consent(st) {
    const yes = h('input', { type: 'checkbox' });
    const go = h('button', { type: 'button', class: 'btn btn-primary', disabled: true, on: { click: async () => {
      const r = await tryCall('wow.tm.enable', { yes: true, settings: st.settings }, 30000);
      if (!r.ok) { root.append(errorView(r.err)); return; }
      S.st = r.data;
      paint();
    } } }, icon('clock'), h('span', { tx: 'wow.tm.turnOn' }));
    yes.addEventListener('change', () => { go.disabled = !yes.checked; });
    root.append(h('div', { class: 'wp-card' },
      h('ul', { class: 'wow-steps' }, ['what', 'local', 'private', 'erase'].map((k) => h('li', { tx: `wow.tm.promise.${k}` }))),
      h('label', { class: 'wp-row' }, yes, h('span', { tx: 'wow.tm.agree' })), go));
  }

  function status(st) {
    const paused = st.pausedUntil > Date.now();
    const line = st.recording ? t('wow.tm.recording') : paused ? t('wow.tm.pausedUntil', { time: fmtDateTime(st.pausedUntil) }) : t('wow.tm.off');
    const set = (r) => { if (r) { S.st = r; paint(); } };
    root.append(h('div', { class: 'wp-card' },
      h('div', { class: 'wp-row' }, h('span', { class: `wow-dot${st.recording ? ' on' : ''}`, 'aria-hidden': 'true' }), h('b', { class: 'wp-grow', role: 'status', text: line }),
        paused ? h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => set(await call('wow.tm.resume')) } }, icon('play'), h('span', { tx: 'wow.tm.resume' }))
          : h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => set(await call('wow.tm.pause', { minutes: 60 })) } }, icon('pause'), h('span', { tx: 'wow.tm.pause' })),
        h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => { await tryCall('wow.tm.snap', {}, 120000); S.st = null; paint(); } } }, icon('camera'), h('span', { tx: 'wow.tm.snap' })),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: async () => set(await call('wow.tm.disable')) } }, icon('stop'), h('span', { tx: 'wow.tm.turnOff' }))),
      h('p', { class: 'wp-muted', text: t('wow.tm.stats', { n: st.moments || 0, size: Math.round((st.bytes || 0) / MB) }) }),
      h('p', { class: 'wp-muted' }, icon('lock'), h('span', { text: ' ' + t(`wow.tm.key.${st.key || 'file'}`) })),
      st.ocr ? (st.ocr === 'vision' ? h('p', { class: 'wow-honest', tx: 'wow.tm.ocrVision' }) : null) : h('p', { class: 'wow-honest', tx: 'wow.tm.noOcr' }),
      st.last?.error ? h('p', { class: 'wp-err', text: st.last.error.message }) : null));
  }

  function searchBox() {
    const q = h('input', { class: 'wp-in wp-grow', type: 'search', value: S.q, tp: 'wow.tm.searchPh', ta: 'wow.tm.search' });
    const hits = h('div', { class: 'wow-hits', 'aria-live': 'polite' });
    const run = async () => {
      S.q = q.value.trim();
      const r = S.q ? await call('wow.tm.search', { q: S.q }, { quiet: true }) : await call('wow.tm.timeline', { limit: 60 }, { quiet: true });
      const list = S.q ? r?.hits || [] : (r?.moments || []).slice().reverse();
      hits.replaceChildren(...(list.length ? list.map((x) => h('button', { type: 'button', class: 'wow-hit', on: { click: () => { S.view = x.id; paint(); } } },
        h('img', { src: src(`/api/wow/tm/shot?id=${x.id}`), alt: '', loading: 'lazy' }),
        h('b', { text: fmtDateTime(x.t) }), h('span', { class: 'wp-muted', text: [x.app, x.title].filter(Boolean).join(' · ') }),
        x.snippet ? h('span', { text: x.snippet }) : null)) : [h('p', { class: 'wp-empty', tx: S.q ? 'wow.tm.noHits' : 'wow.tm.empty' })]));
    };
    root.append(h('form', { class: 'wp-row', on: { submit: (e) => { e.preventDefault(); run(); } } }, q,
      h('button', { type: 'submit', class: 'btn btn-sm btn-primary' }, icon('search'), h('span', { tx: 'wow.tm.search' }))), hits);
    run();
  }

  function settings(st) {
    const s = { ...st.settings };
    const num = (k, opts) => h('select', { class: 'wp-sel', ta: `wow.tm.set.${k}`, on: { change: (e) => { s[k] = Number(e.target.value); } } }, opts.map(([v, label]) => h('option', { value: v, selected: v === s[k], text: label })));
    const apps = h('input', { class: 'wp-in wp-grow', value: (s.excludeApps || []).join(', '), tp: 'wow.tm.set.appsPh', ta: 'wow.tm.set.excludeApps' });
    const priv = h('input', { type: 'checkbox', checked: !!s.excludePrivate });
    const vis = h('input', { type: 'checkbox', checked: !!s.visionOcr });
    const saved = h('span', { class: 'wp-muted', role: 'status' });
    root.append(h('details', { class: 'wp-card' }, h('summary', { tx: 'wow.tm.settings' }),
      h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'wow.tm.set.intervalSec' }), num('intervalSec', [30, 60, 120, 300, 600].map((v) => [v, v < 60 ? t('wow.seconds', { n: v }) : t('wow.minutes', { n: v / 60 })]))),
      h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'wow.tm.set.retentionDays' }), num('retentionDays', [1, 3, 7, 14, 30, 90].map((v) => [v, t('wow.days', { n: v })]))),
      h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'wow.tm.set.maxMB' }), num('maxMB', [500, 1000, 2000, 5000, 10000].map((v) => [v, `${v / 1000} GB`]))),
      h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'wow.tm.set.excludeApps' }), apps),
      h('label', { class: 'wp-row' }, priv, h('span', { tx: 'wow.tm.set.excludePrivate' })),
      h('label', { class: 'wp-row' }, vis, h('span', { tx: 'wow.tm.set.visionOcr' })),
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: async () => {
          const r = await call('wow.tm.configure', { ...s, excludeApps: apps.value.split(',').map((x) => x.trim()).filter(Boolean), excludePrivate: priv.checked, visionOcr: vis.checked });
          if (r) { S.st = r; saved.textContent = t('wow.saved'); }
        } } }, icon('save'), h('span', { tx: 'wow.save' })), saved),
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: async () => {
          const ok = await ask({ title: t('wow.tm.eraseTitle'), text: t('wow.tm.eraseMsg'), yes: t('wow.tm.erase') });
          if (!ok) return;
          const r = await call('wow.tm.erase', { yes: true });
          if (r) { S.st = null; paint(); }
        } } }, icon('trash'), h('span', { tx: 'wow.tm.erase' })))));
  }

  async function moment(id) {
    const r = await call('wow.tm.moment', { id }, { quiet: true });
    const back = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => { S.view = null; paint(); } } }, icon('chevronL'), h('span', { tx: 'wow.back' }));
    if (!r?.moment) { root.append(back, h('p', { class: 'wp-empty', tx: 'wow.gone' })); return; }
    const m = r.moment;
    const go = (to) => h('button', { type: 'button', class: 'btn btn-sm', disabled: !to, on: { click: () => { S.view = to; paint(); } } }, h('span', { tx: to === r.prev ? 'wow.tm.before' : 'wow.tm.after' }));
    root.append(
      h('div', { class: 'wp-row' }, back, h('b', { class: 'wp-grow', text: fmtDateTime(m.t) }), go(r.prev), go(r.next),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'wow.remove', on: { click: async () => { await call('wow.tm.remove', { id }); S.view = r.next || r.prev; paint(); } } }, icon('trash'))),
      h('p', { class: 'wp-muted', text: [m.app, m.title].filter(Boolean).join(' · ') }),
      h('img', { class: 'wow-shot', src: src(`/api/wow/tm/shot?id=${id}`), alt: t('wow.tm.shotAlt', { time: fmtDateTime(m.t) }) }),
      m.text ? h('details', {}, h('summary', { tx: 'wow.tm.words' }), h('pre', { class: 'wow-text', text: m.text })) : h('p', { class: 'wp-muted', tx: m.ocr ? 'wow.tm.noWords' : 'wow.tm.reading' }));
  }
  paint();
}

definePanel({ id: ID, titleKey: 'wow.tm.title', icon: 'clock', size: [820, 720], css: '/wow/wow.css', build });

export function open(opts = {}) { return openPanel(ID, opts); }
