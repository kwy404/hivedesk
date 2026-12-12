// "Evolucao": the self-improvement dashboard. It shows the on and off switch, when a cycle may run (idle and on
// power), score curves per area, every version with a one-click rollback, what was kept and what was rejected
// and why, the tools waiting for a yes, the proposed repairs as diffs (never applied by the app), the resources
// each cycle used and the hard limits that no change can touch. The engine is src/evolve.
import { h, clear, fmtTime, fmtDuration } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale } from '../js/i18n.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';

const TRAIN_STATES = ['needs_gpu', 'needs_examples', 'needs_disk', 'ready', 'needs_trainer', 'needs_model', 'train_failed', 'bad_adapter', 'trained_untested', 'promoted', 'rejected', 'unavailable'];
const AREA_COLORS = ['var(--accent)', 'var(--ok)', 'var(--warn)', 'var(--info)', 'var(--violet)', 'var(--honey)'];

/** A small line chart of score points per area (0..1), one line per area. */
export function curves(points, { width = 320, height = 120 } = {}) {
  const areas = [...new Set(points.map((p) => p.area))].slice(0, AREA_COLORS.length);
  const svg = h('svg:svg', { attrs: { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none' }, class: 'ev-chart', role: 'img', 'aria-label': t('evolve.curves') });
  for (const y of [0, 0.5, 1]) svg.append(h('svg:line', { attrs: { x1: 0, x2: width, y1: (1 - y) * (height - 8) + 4, y2: (1 - y) * (height - 8) + 4 }, class: 'ev-grid' }));
  areas.forEach((area, i) => {
    const ps = points.filter((p) => p.area === area).slice(-40);
    if (!ps.length) return;
    const step = ps.length > 1 ? width / (ps.length - 1) : 0;
    const d = ps.map((p, j) => `${j ? 'L' : 'M'}${(j * step).toFixed(1)},${((1 - Math.max(0, Math.min(1, p.score))) * (height - 8) + 4).toFixed(1)}`).join(' ');
    svg.append(h('svg:path', { attrs: { d }, class: 'ev-line', style: `stroke:${AREA_COLORS[i]}` }));
  });
  const legend = h('div', { class: 'ev-legend' }, areas.map((a, i) => {
    const last = points.filter((p) => p.area === a).at(-1);
    return h('span', {}, h('i', { style: `background:${AREA_COLORS[i]}`, 'aria-hidden': 'true' }), `${a} ${last ? Math.round(last.score * 100) : 0}%`);
  }));
  return h('div', { class: 'ev-curves' }, svg, legend);
}

/** One change in plain words: "math: prompt (instruction)". */
export function changeText(c) {
  if (!c) return t('evolve.change.none');
  const keys = Object.keys(c.set || {}).join(', ');
  return `${c.taskType || ''}: ${t(`evolve.kind.${['prompt', 'routing', 'strategy', 'retrieval', 'adapter', 'tool'].includes(c.kind) ? c.kind : 'prompt'}`)}${keys ? ` (${keys})` : ''}`;
}

const scoreText = (scores) => Object.entries(scores || {}).map(([k, v]) => `${k} ${Math.round((v.before || 0) * 100)}% > ${Math.round((v.after || 0) * 100)}%`).join(', ');

function eventLine(e) {
  const when = h('time', { class: 'ev-when', text: fmtTime(e.at) });
  let text = '';
  let tone = '';
  switch (e.type) {
    case 'promoted': text = t('evolve.ev.promoted', { v: e.version, change: changeText(e.change), scores: scoreText(e.scores) }); tone = 'ok'; break;
    case 'rejected': text = t('evolve.ev.rejected', { change: changeText(e.change), why: e.why || '' }); tone = 'bad'; break;
    case 'rollback': text = t('evolve.ev.rollback', { from: e.from, to: e.to }); break;
    case 'practice': text = t('evolve.ev.practice', { n: e.tasks || 0, kept: e.kept || 0 }); break;
    case 'train': text = t('evolve.ev.train', { state: t(`evolve.train.${TRAIN_STATES.includes(e.state) ? e.state : 'unavailable'}`) }); break;
    case 'tool': text = t('evolve.ev.tool', { name: e.name, status: t(`evolve.tool.${e.status === 'waiting' ? 'waiting' : 'failed'}`) }); break;
    case 'tool_approved': text = t('evolve.ev.toolApproved', { name: e.name }); tone = 'ok'; break;
    case 'tool_rejected': case 'tool_refused': text = t('evolve.ev.toolRejected', { name: e.name || e.area || '', why: e.why || '' }); tone = 'bad'; break;
    case 'repair': text = t('evolve.ev.repair', { status: t(`evolve.repair.${e.status === 'proposed' ? 'proposed' : 'none'}`), why: e.why || '' }); break;
    case 'stopped': text = t('evolve.ev.stopped', { why: e.why || '' }); tone = 'warn'; break;
    case 'settings': text = t(e.enabled ? 'evolve.ev.on' : 'evolve.ev.off'); break;
    default: text = e.type;
  }
  return h('li', { class: `ev-ev ${tone}` }, when, h('span', { text }));
}

function build(host, ctx) {
  const root = h('div', { class: 'wp ev' });
  host.append(root);
  let s = null;
  let step = null;
  let tab = 'overview';
  let scan = null;
  let openDiff = null;

  async function refresh() {
    const r = await call('evolve.status', {}, { quiet: true });
    if (r) s = r;
    paint();
  }

  const set = async (patch) => { await call('evolve.settings', patch); refresh(); };

  function section(key, ...kids) { return h('section', { class: 'ev-sec' }, h('h3', { class: 'ev-h', tx: key }), ...kids); }

  function overview() {
    const caps = s.limits?.caps || {};
    const today = (s.cycles || []).filter((c) => new Date(c.at).toDateString() === new Date().toDateString()).length;
    const last = (s.cycles || []).at(-1);
    return [
      section('evolve.curves', (s.points || []).length ? curves(s.points) : h('p', { class: 'wp-empty', tx: 'evolve.noPoints' })),
      section('evolve.resources',
        h('div', { class: 'ev-stats' },
          stat('evolve.stat.cycles', `${today} / ${caps.cyclesPerDay ?? '-'}`),
          stat('evolve.stat.traces', String(s.traces || 0)),
          stat('evolve.stat.lastTurns', last ? `${last.turns} / ${caps.turnsPerCycle ?? '-'}` : '-'),
          stat('evolve.stat.lastTime', last ? fmtDuration(last.ms || 0) : '-'),
          stat('evolve.stat.active', s.active || 'v0'))),
      section('evolve.events', (s.events || []).length ? h('ul', { class: 'ev-events' }, [...s.events].reverse().slice(0, 40).map(eventLine)) : h('p', { class: 'wp-empty', tx: 'evolve.noEvents' }))
    ];
  }

  function stat(key, value) { return h('div', { class: 'ev-stat' }, h('span', { tx: key }), h('b', { text: value })); }

  function versions() {
    return [section('evolve.versions', h('ul', { class: 'ev-list' }, [...(s.versions || [])].reverse().map((v) => h('li', { class: `ev-item${v.active ? ' on' : ''}` },
      h('div', { class: 'ev-item-main' },
        h('b', { text: v.id }), h('time', { class: 'ev-when', text: fmtTime(v.at) }),
        h('span', { class: 'ev-muted', text: v.change ? `${changeText(v.change)}  ${scoreText(v.scores)}` : t('evolve.base') })),
      v.active ? h('span', { class: 'ev-badge', tx: 'evolve.inUse' })
        : h('button', { type: 'button', class: 'btn btn-sm', tx: 'evolve.useThis', on: { click: async () => { await call('evolve.rollback', { id: v.id }); refresh(); } } })))))];
  }

  function tools() {
    const list = s.tools || [];
    return [section('evolve.tools', h('p', { class: 'wp-muted', tx: 'evolve.tools.intro' }),
      list.length ? h('ul', { class: 'ev-list' }, list.map((x) => h('li', { class: 'ev-item col' },
        h('div', { class: 'ev-item-main' }, h('b', { text: x.name }), h('span', { class: `ev-badge ${x.status}`, tx: `evolve.tool.${['waiting', 'approved', 'rejected', 'failed'].includes(x.status) ? x.status : 'failed'}` })),
        h('p', { class: 'ev-muted', text: x.description || '' }),
        h('details', {}, h('summary', { tx: 'evolve.tools.code' }), h('pre', { class: 'wp-pre', text: x.code || '' })),
        x.status === 'waiting' ? h('div', { class: 'wp-row' },
          h('button', { type: 'button', class: 'btn btn-primary btn-sm', tx: 'evolve.tools.approve', on: { click: async () => { await call('evolve.tool.approve', { id: x.id }); refresh(); } } }),
          h('button', { type: 'button', class: 'btn btn-sm', tx: 'evolve.tools.reject', on: { click: async () => { await call('evolve.tool.reject', { id: x.id }); refresh(); } } })) : null)))
        : h('p', { class: 'wp-empty', tx: 'evolve.tools.none' }))];
  }

  function repairs() {
    const list = s.repairs || [];
    const groups = scan?.groups || [];
    return [section('evolve.repairs', h('p', { class: 'wp-muted', tx: 'evolve.repairs.intro' }),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm', tx: 'evolve.repairs.scan', on: { click: async () => { scan = await call('evolve.repair.scan', {}); paint(); } } })),
      scan ? (groups.length ? h('ul', { class: 'ev-list' }, groups.map((g) => h('li', { class: 'ev-item' },
        h('div', { class: 'ev-item-main' }, h('b', { text: `${g.count}x ${g.where}` }), h('span', { class: 'ev-muted', text: `${g.message}${g.file ? `  ${g.file}:${g.line}` : ''}` })),
        h('button', { type: 'button', class: 'btn btn-sm', tx: 'evolve.repairs.propose', on: { click: async (e) => { e.target.disabled = true; e.target.textContent = t('evolve.repairs.working'); await call('evolve.repair.propose', { key: g.key }, { timeout: 300000 }); refresh(); } } }))))
        : h('p', { class: 'wp-empty', tx: 'evolve.repairs.clean' })) : null,
      list.length ? h('ul', { class: 'ev-list' }, list.map((r) => h('li', { class: 'ev-item col' },
        h('div', { class: 'ev-item-main' }, h('b', { text: r.file || r.group || r.id }), h('span', { class: `ev-badge ${r.status === 'proposed' ? 'ok' : ''}`, tx: `evolve.repair.${r.status === 'proposed' ? 'proposed' : 'none'}` }),
          r.reproduced != null ? h('span', { class: 'ev-muted', tx: r.reproduced ? 'evolve.repairs.reproduced' : 'evolve.repairs.notReproduced' }) : null),
        h('p', { class: 'ev-muted', text: r.explanation || r.why || '' }),
        r.diff ? h('button', { type: 'button', class: 'btn btn-sm', tx: openDiff === r.id ? 'evolve.repairs.hide' : 'evolve.repairs.show', on: { click: () => { openDiff = openDiff === r.id ? null : r.id; paint(); } } }) : null,
        openDiff === r.id ? h('pre', { class: 'wp-pre ev-diff' }, String(r.diff).split('\n').map((ln) => h('span', { class: ln.startsWith('+') ? 'add' : ln.startsWith('-') ? 'del' : '', text: `${ln}\n` }))) : null,
        openDiff === r.id && r.test ? h('details', {}, h('summary', { tx: 'evolve.repairs.test' }), h('pre', { class: 'wp-pre', text: r.test })) : null)))
        : null)];
  }

  function limits() {
    const caps = s.limits?.caps || {};
    const adapters = s.adapters || [];
    return [
      section('evolve.limits', h('p', { class: 'wp-muted', tx: 'evolve.limits.intro' }),
        h('ul', { class: 'ev-limits' }, Object.entries(caps).map(([k, v]) => h('li', {}, h('span', { tx: `evolve.cap.${k}` }), h('b', { text: k === 'diskBytes' ? `${Math.round(v / 1e9 * 10) / 10} GB` : k === 'ramShare' ? `${Math.round(v * 100)}%` : String(v) })))),
        h('p', { class: 'wp-muted', tx: 'evolve.limits.never' }),
        h('p', { class: 'wp-muted', text: `${t('evolve.limits.tunable')} ${(s.limits?.tunable || []).join(', ')}` })),
      section('evolve.adapters', adapters.length ? h('ul', { class: 'ev-list' }, adapters.map((a) => h('li', { class: 'ev-item' }, h('b', { text: a.name || a.id || '' }), h('span', { class: 'ev-muted', text: a.state || a.status || '' }))))
        : h('p', { class: 'wp-empty', tx: 'evolve.adapters.none' }))
    ];
  }

  function paint() {
    clear(root);
    if (!s) { root.append(h('p', { class: 'wp-empty', tx: 'evolve.loading' })); return; }
    const on = !!s.settings?.enabled;
    const sw = h('input', { type: 'checkbox', id: 'ev-on', role: 'switch', checked: on, on: { change: (e) => set({ enabled: e.target.checked }) } });
    const gateWhy = s.gate?.ok ? 'ready' : (s.gate?.why || 'off');
    root.append(
      ...[h('div', { class: 'ev-top' },
        h('label', { class: 'ev-switch', for: 'ev-on' }, sw, h('b', { tx: on ? 'evolve.on' : 'evolve.off' })),
        h('span', { class: `ev-badge ${s.gate?.ok ? 'ok' : ''}`, tx: `evolve.gate.${['ready', 'off', 'daily_cap', 'unplugged', 'in_use'].includes(gateWhy) ? gateWhy : 'off'}` }),
        s.running ? h('button', { type: 'button', class: 'btn btn-sm', tx: 'evolve.stop', on: { click: async () => { await call('evolve.stop'); refresh(); } } })
          : h('button', { type: 'button', class: 'btn btn-primary btn-sm', disabled: !on, tx: 'evolve.runNow', on: { click: async () => { await call('evolve.run'); step = { phase: 'start' }; refresh(); } } })),
      h('p', { class: 'wp-muted', tx: 'evolve.intro' }),
      s.running || step ? h('p', { class: 'ev-step', role: 'status', text: step ? t(`evolve.phase.${['start', 'practice', 'optimize', 'train', 'tool', 'done'].includes(step.phase) ? step.phase : 'start'}`, { type: step.type || step.area || '' }) : t('evolve.phase.start') }) : null,
      h('div', { class: 'wp-row ev-set' },
        h('label', { for: 'ev-idle', tx: 'evolve.idleMinutes' }),
        h('input', { class: 'wp-in ev-num', id: 'ev-idle', type: 'number', min: 1, max: 240, value: s.settings?.idleMinutes ?? 10, on: { change: (e) => set({ idleMinutes: Number(e.target.value) }) } }),
        h('input', { type: 'checkbox', id: 'ev-plug', checked: s.settings?.needPlugged !== false, on: { change: (e) => set({ needPlugged: e.target.checked }) } }),
        h('label', { for: 'ev-plug', tx: 'evolve.needPlugged' })),
      h('div', { class: 'wp-row ev-set' },
        h('label', { for: 'ev-areas', tx: 'evolve.areas' }),
        h('input', { class: 'wp-in', id: 'ev-areas', type: 'text', tp: 'evolve.areas.ph', value: (s.settings?.areas || []).join(', '), on: { change: (e) => set({ areas: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) }) } })),
      h('div', { class: 'wp-tabs', role: 'tablist' }, ['overview', 'versions', 'tools', 'repairs', 'limits'].map((id) => h('button', {
        type: 'button', role: 'tab', class: `wp-tab${tab === id ? ' on' : ''}`, 'aria-selected': String(tab === id), tx: `evolve.tab.${id}`,
        on: { click: () => { tab = id; paint(); } }
      }))),
      ...({ overview, versions, tools, repairs, limits }[tab])()].filter((x) => x != null && x !== false));
  }

  paint();
  refresh();
  const off = net.on('live', (f) => {
    if (f?.type === 'evolve.step') { step = f.data || null; if (step?.phase === 'done') step = null; paint(); }
    else if (f?.type === 'evolve.changed') refresh();
  });
  const offL = onLocale(paint);
  ctx.onDispose?.(() => { off(); offL(); });
}

definePanel({ id: 'evolve', titleKey: 'evolve.title', icon: 'sparkle', size: [720, 640], min: [300, 360], css: '/evolve/evolve.css', build });

export const open = () => openPanel('evolve');

let installed = false;
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('evolve.title'), label: t('evolve.open'), icon: 'sparkle', chat: true, run: open },
    { group: t('evolve.title'), label: t('evolve.rollbackLast'), icon: 'undo', chat: true, run: async () => {
      if (await ask({ title: t('evolve.rollbackLast'), text: t('evolve.rollbackAsk'), yes: t('evolve.rollbackLast') })) await call('evolve.rollback', {});
    } }
  ]);
}
