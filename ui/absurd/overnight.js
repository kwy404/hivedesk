// Overnight queue: write tasks for the night, choose when and under which limits (battery, heat, plugged in,
// control of the computer), and read the morning report. Runs on this computer only (src/absurd/overnight.js).
import { h, icon, clear, append } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { tryCall, errorView, refusedView, honest, onLive, back, when, fileUrl } from './common.js';

const ID = 'ab-overnight';
const STATE_CLASS = { done: 'ok', failed: 'bad', needs_you: 'warn', skipped: 'warn' };

function build(host, ctx) {
  const S = { report: null };
  const root = h('div', { class: 'wp ab' });
  host.append(root);
  const paint = () => (S.report ? report(S.report) : home());
  onLive(ctx, ['overnight.'], () => { if (!S.report) paint(); });

  async function home() {
    const [v, p] = await Promise.all([call('overnight.list', {}, { quiet: true }), call('overnight.power', {}, { quiet: true })]);
    clear(root);
    if (!v) { root.append(h('p', { class: 'wp-empty', tx: 'ab.failed' })); return; }
    const s = v.settings || {};
    const text = h('textarea', { class: 'wp-area', rows: 2, tp: 'ab.on.placeholder' });
    const kind = h('select', { class: 'wp-sel', ta: 'ab.on.kind' }, ['ask', 'computer'].map((k) => h('option', { value: k, tx: `ab.on.kind.${k}` })));
    const err = h('div');
    const add = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      const r = await tryCall('overnight.add', { text: text.value, kind: kind.value });
      if (!r.ok) { err.replaceChildren(errorView(r.err)); return; }
      const no = refusedView(r.data);
      if (no) { err.replaceChildren(no); return; }
      paint();
    } } }, icon('plus'), h('span', { tx: 'ab.on.add' }));
    const set = (patch) => call('overnight.settings', patch).then(paint);
    const at = h('input', { type: 'time', class: 'wp-in', value: s.at || '', ta: 'ab.on.at', on: { change: (e) => set({ at: e.target.value || null }) } });
    const battery = h('input', { type: 'number', class: 'wp-in', min: 5, max: 95, value: s.minBattery ?? 30, ta: 'ab.on.battery', on: { change: (e) => set({ minBattery: Number(e.target.value) }) } });
    const temp = h('input', { type: 'number', class: 'wp-in', min: 50, max: 100, value: s.maxTempC ?? 85, ta: 'ab.on.temp', on: { change: (e) => set({ maxTempC: Number(e.target.value) }) } });
    const box = (key, k) => h('label', { class: 'ab-check' }, h('input', { type: 'checkbox', checked: !!s[k], on: { change: (e) => set({ [k]: e.target.checked }) } }), h('span', { tx: key }));
    const power = p ? t('ab.on.power', { battery: p.battery == null ? '-' : `${p.battery}%`, plugged: t(p.plugged === false ? 'ab.no' : 'ab.yes'), temp: p.tempC == null ? '-' : `${Math.round(p.tempC)} C` }) : '';
    const queued = (v.tasks || []).filter((x) => x.state === 'waiting' || x.state === 'running');
    append(root, [
      h('p', { class: 'ab-lead', tx: 'ab.on.intro' }),
      h('div', { class: 'wp-card' }, text, h('div', { class: 'wp-row' }, kind, add), err),
      h('div', { class: 'wp-card' },
        h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'ab.on.at' }), at, h('label', { class: 'wp-muted', tx: 'ab.on.battery' }), battery, h('label', { class: 'wp-muted', tx: 'ab.on.temp' }), temp),
        h('div', { class: 'wp-row' }, box('ab.on.plugged', 'needPlugged'), box('ab.on.control', 'allowControl')),
        power ? h('p', { class: 'wp-muted', text: power }) : null),
      honest('ab.on.honest'),
      h('h3', { tx: 'ab.on.queue' }),
      (v.tasks || []).length
        ? h('div', { class: 'wp-list' }, v.tasks.map((x, i) => h('div', { class: 'wp-item' },
          icon(x.kind === 'computer' ? 'mouse' : 'chat'),
          h('div', { class: 'wp-grow' }, h('b', { text: x.text }), x.error ? h('span', { class: 'wp-muted', text: x.error }) : null),
          h('span', { class: ['ab-state', STATE_CLASS[x.state]], tx: `ab.state.${x.state}` }),
          x.state === 'waiting' && i > 0 ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'ab.on.up', on: { click: () => call('overnight.move', { id: x.id, to: i - 1 }).then(paint) } }, icon('arrow')) : null,
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'ab.remove', on: { click: () => call('overnight.remove', { id: x.id }).then(paint) } }, icon('trash')))))
        : h('p', { class: 'wp-empty', tx: 'ab.on.none' }),
      h('div', { class: 'wp-row' },
        v.running
          ? h('button', { type: 'button', class: 'btn', on: { click: () => call('overnight.stop').then(paint) } }, icon('stop'), h('span', { tx: 'ab.stop' }))
          : h('button', { type: 'button', class: 'btn', disabled: !queued.length, on: { click: () => call('overnight.start').then(paint) } }, icon('play'), h('span', { tx: 'ab.on.now' })),
        h('button', { type: 'button', class: 'btn btn-quiet', on: { click: () => call('overnight.clear').then(paint) } }, h('span', { tx: 'ab.on.clear' })),
        v.running?.waiting ? h('span', { class: 'wp-muted', text: t(`ab.on.wait.${v.running.waiting}`) }) : null),
      h('h3', { tx: 'ab.on.reports' }),
      (v.runs || []).length
        ? h('div', { class: 'wp-list' }, v.runs.map((r) => h('button', { type: 'button', class: 'wp-item', on: { click: () => { S.report = r.id; paint(); } } },
          icon('doc'), h('div', { class: 'wp-grow' }, h('b', { text: when(r.created) }), h('span', { class: 'wp-muted', text: t('ab.on.counts', { done: r.done, failed: r.failed, skipped: r.skipped }) })))))
        : h('p', { class: 'wp-empty', tx: 'ab.on.noReports' })]);
  }

  async function report(runId) {
    const r = await call('overnight.report', { runId }, { quiet: true });
    clear(root);
    root.append(h('div', { class: 'wp-row' }, back(() => { S.report = null; paint(); }), h('h3', { class: 'wp-grow', tx: 'ab.on.morning' }),
      h('a', { class: 'btn btn-sm', href: fileUrl('overnight', runId, 'report.md', true), download: 'report.md' }, icon('download'), h('span', { tx: 'ab.download' }))));
    if (!r) { root.append(h('p', { class: 'wp-empty', tx: 'ab.failed' })); return; }
    root.append(h('pre', { class: 'wp-pre', text: r.markdown || '' }));
  }
  paint();
}

definePanel({ id: ID, titleKey: 'ab.on.title', icon: 'clock', size: [620, 640], css: '/absurd/absurd.css', build });
export const open = () => openPanel(ID);
