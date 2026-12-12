// Matrix mission control: give a goal, watch the team of sub-agents (researcher, writer, coder, reviewer) work
// on it in the background, with the task tree, the log, the files made, time and resources, pause, resume and
// cancel, and missions that start by themselves every day or every week. On the desk it is a window; in Chat
// mode the same view opens as a large panel. Questions before irreversible actions come through ui/mcp/confirm.js.
// The engine side is src/matrix/ (commands matrix.*, live frames matrix.mission, matrix.log, matrix.ended,
// matrix.removed, matrix.schedules).
import { h, icon } from '../js/dom.js';
import * as net from '../js/net.js';
import * as wm from '../js/wm.js';
import { t, onLocale, fmtBytes, fmtDateTime, fmtNumber } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { initConfirm } from '../mcp/confirm.js';
import { openSheet, inChat, ensureCss } from './sheet.js';
import {
  toneOf, controlsFor, stepTree, progressOf, activeRoles, mergeMission, applyLog, logsFor, elapsedNow, clock, compact,
  fileKind, scheduleData, EXAMPLES, isActive
} from './view.js';

const CSS = '/matrix/mission.css';
const S = { missions: [], schedules: [], resources: null, loaded: false, at: new Map(), listeners: new Set(), available: true };
const changed = () => { for (const fn of S.listeners) { try { fn(); } catch (err) { console.error(err); } } };
const onChange = (fn) => { S.listeners.add(fn); return () => S.listeners.delete(fn); };

async function call(type, data, quiet = false) {
  try { return await net.command(type, data, { timeout: 30000 }); } catch (err) {
    if (/unknown command/.test(err.message || '')) S.available = false;
    if (!quiet) notify({ title: t('matrix.notify.failed'), body: err.message, tone: 'bad', sound: 'error' });
    return null;
  }
}

async function refresh() {
  const r = await call('matrix.list', {}, true);
  if (!r) return;
  const now = Date.now();
  // A mission opened in full keeps its outputs and whole log.
  let list = r.missions || [];
  for (const m of S.missions.filter((x) => x.full)) list = mergeMission(list, m);
  S.missions = list.map((m) => ({ ...(S.missions.find((x) => x.id === m.id && x.full) || {}), ...m }));
  for (const m of r.missions || []) S.at.set(m.id, now);
  S.loaded = true;
  S.available = true;
  const sc = await call('matrix.schedule.list', {}, true);
  if (sc) S.schedules = sc.schedules || [];
  changed();
}

async function loadFull(id) {
  const r = await call('matrix.get', { id }, true);
  if (!r?.mission) return null;
  const m = { ...r.mission, full: true };
  const i = S.missions.findIndex((x) => x.id === id);
  if (i >= 0) S.missions[i] = m; else S.missions = mergeMission(S.missions, m);
  S.at.set(id, Date.now());
  changed();
  return m;
}

/** Starts a mission from a goal; returns its summary or null. */
export async function startMission(goal) {
  const g = String(goal || '').trim();
  if (!g) return null;
  const r = await call('matrix.start', { goal: g });
  if (!r?.mission) return null;
  S.missions = mergeMission(S.missions, r.mission);
  S.at.set(r.mission.id, Date.now());
  changed();
  return r.mission;
}

/* ---------- the view (window and chat panel) ---------- */

function chip(state, prefix) {
  return h('span', { class: `hchip mx-chip mx-${toneOf(state)}`, text: t(`${prefix}.${state}`) });
}

function mountView(host, ctx, opts = {}) {
  ensureCss(CSS);
  host.classList.add('mx');
  host.setAttribute('data-rain', '');
  let sel = opts.missionId || null;
  let stepSel = null;
  let tab = 'missions';
  let fileView = null;

  // New mission
  const goalIn = h('textarea', { class: 'mx-goal', rows: 2, maxLength: 4000, tp: 'matrix.goal.ph', 'aria-label': t('matrix.goal.label') });
  if (opts.goal) goalIn.value = opts.goal;
  const startBtn = h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: () => start() } }, icon('sparkle', 'ico-sm'), h('span', { tx: 'matrix.start' }));
  const schedBtn = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => { tab = 'schedules'; schedForm.goal.value = goalIn.value; paint(); schedForm.time.focus(); } } }, icon('clock', 'ico-sm'), h('span', { tx: 'matrix.scheduleIt' }));
  goalIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); start(); } });
  const examples = h('div', { class: 'mx-ex' }, EXAMPLES.map((k) => h('button', { type: 'button', class: 'mx-exb', tx: k, on: { click: () => { goalIn.value = t(k); goalIn.focus(); } } })));
  const newBox = h('section', { class: 'mx-new' },
    h('label', { class: 'mx-lab', tx: 'matrix.goal.label' }), goalIn,
    h('div', { class: 'row mx-new-f' }, h('p', { class: 'tiny faint grow', tx: 'matrix.goal.hint' }), schedBtn, startBtn), examples);

  async function start() {
    startBtn.disabled = true;
    const m = await startMission(goalIn.value);
    startBtn.disabled = false;
    if (m) { goalIn.value = ''; sel = m.id; stepSel = null; tab = 'missions'; paint(); }
  }

  // Tabs
  const tabBtn = (k) => h('button', { type: 'button', role: 'tab', class: 'mx-tab', dataset: { k }, on: { click: () => { tab = k; paint(); } } });
  const tabs = h('div', { class: 'mx-tabs', role: 'tablist' }, tabBtn('missions'), tabBtn('schedules'));
  const list = h('div', { class: 'mx-list', role: 'list' });
  const res = h('p', { class: 'mx-res tiny faint', 'aria-live': 'off' });
  const side = h('aside', { class: 'mx-side' }, tabs, list, res);
  const detail = h('div', { class: 'mx-detail' });
  const main = h('div', { class: 'mx-main' }, side, detail);
  host.append(newBox, main);

  // Schedules form
  const schedForm = {
    goal: h('textarea', { class: 'mx-goal', rows: 2, maxLength: 4000, tp: 'matrix.goal.ph', 'aria-label': t('matrix.goal.label') }),
    every: h('select', { class: 'field-in' }, h('option', { value: 'daily', tx: 'matrix.every.daily' }), h('option', { value: 'weekly', tx: 'matrix.every.weekly' })),
    weekday: h('select', { class: 'field-in' }, [1, 2, 3, 4, 5, 6, 0].map((d) => h('option', { value: String(d), text: weekdayName(d) }))),
    time: h('input', { class: 'field-in', type: 'time', value: '08:00', 'aria-label': t('matrix.time') }),
    err: h('p', { class: 'tiny mx-err', role: 'alert' })
  };
  schedForm.every.addEventListener('change', () => { schedForm.weekday.hidden = schedForm.every.value !== 'weekly'; });
  schedForm.weekday.hidden = true;
  const addSched = async () => {
    const r = scheduleData({ goal: schedForm.goal.value, every: schedForm.every.value, time: schedForm.time.value, weekday: schedForm.weekday.value });
    if (!r.ok) { schedForm.err.textContent = t(r.error); return; }
    schedForm.err.textContent = '';
    const x = await call('matrix.schedule.add', r.data);
    if (x) { schedForm.goal.value = ''; await refresh(); notify({ title: t('matrix.scheduled'), tone: 'ok', timeout: 2400 }); }
  };

  function missionRow(m) {
    const p = progressOf(m.steps || []);
    const roles = activeRoles(m);
    const row = h('button', { type: 'button', role: 'listitem', class: `mx-row${m.id === sel ? ' on' : ''}`, 'aria-current': m.id === sel ? 'true' : null, on: { click: () => { sel = m.id; stepSel = null; fileView = null; loadFull(m.id); paint(); } } },
      h('span', { class: 'mx-row-t ellipsis', text: m.title || m.goal }),
      h('span', { class: 'row mx-row-m' }, chip(m.state, 'matrix.state'), h('span', { class: 'tiny faint', text: clock(elapsedNow(m, S.at.get(m.id))) }), m.scheduleId ? icon('clock', 'ico-sm') : null),
      h('span', { class: 'mx-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(p.total), 'aria-valuenow': String(p.done) }, h('i', { style: `width:${Math.round(p.ratio * 100)}%` })));
    if (roles.length) row.setAttribute('data-agent-active', 'true');
    return row;
  }

  function scheduleRow(s) {
    const on = h('input', { type: 'checkbox', checked: s.enabled !== false, 'aria-label': t('matrix.schedule.on') });
    on.addEventListener('change', async () => { if (await call('matrix.schedule.update', { id: s.id, enabled: on.checked })) refresh(); });
    const del = h('button', { type: 'button', class: 'btn btn-xs btn-quiet', ta: 'matrix.remove', title: t('matrix.remove'), on: { click: async () => { if (await call('matrix.schedule.remove', { id: s.id })) refresh(); } } }, icon('x', 'ico-sm'));
    const when = s.every === 'weekly' ? t('matrix.when.weekly', { day: weekdayName(s.weekday), time: s.time }) : t('matrix.when.daily', { time: s.time });
    return h('div', { role: 'listitem', class: 'mx-row mx-sched' },
      h('span', { class: 'mx-row-t', text: s.goal }),
      h('span', { class: 'row mx-row-m' }, on, h('span', { class: 'tiny', text: when }), h('span', { class: 'grow' }), del),
      s.nextRun && s.enabled !== false ? h('span', { class: 'tiny faint', text: t('matrix.schedule.next', { when: fmtDateTime(s.nextRun) }) }) : null,
      s.lastError ? h('span', { class: 'tiny mx-err', text: s.lastError }) : null);
  }

  function paintList() {
    for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.k === tab));
    tabs.children[0].textContent = t('matrix.tab.missions', { count: S.missions.length });
    tabs.children[1].textContent = t('matrix.tab.schedules', { count: S.schedules.length });
    if (tab === 'missions') {
      list.replaceChildren(...(S.missions.length ? S.missions.map(missionRow) : [h('p', { class: 'state tiny', tx: S.available ? 'matrix.empty' : 'matrix.unavailable' })]));
    } else {
      list.replaceChildren(
        h('div', { class: 'mx-sform' }, h('label', { class: 'mx-lab', tx: 'matrix.schedule.new' }), schedForm.goal,
          h('div', { class: 'row' }, schedForm.every, schedForm.weekday, schedForm.time, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: addSched } }, h('span', { tx: 'matrix.schedule.add' }))),
          schedForm.err),
        ...(S.schedules.length ? S.schedules.map(scheduleRow) : [h('p', { class: 'state tiny', tx: 'matrix.schedule.empty' })]));
    }
    const r = S.resources;
    res.textContent = r ? t('matrix.resources', { running: r.running, memory: fmtBytes(r.memory), free: fmtBytes(r.freeMemory || 0), load: fmtNumber(Number(r.load || 0), { maximumFractionDigits: 1 }), cpus: r.cpus || 1 }) : '';
  }

  function stepNode({ step: s, depth }) {
    const live = s.state === 'running' || s.state === 'waiting';
    const el = h('button', { type: 'button', class: `mx-step${stepSel === s.id ? ' on' : ''}`, style: `--d:${depth}`, 'aria-pressed': String(stepSel === s.id), on: { click: () => { stepSel = stepSel === s.id ? null : s.id; paintDetail(); } } },
      h('span', { class: `mx-role mx-role-${s.role}`, text: t(`matrix.role.${s.role}`) }),
      h('span', { class: 'mx-step-t ellipsis', text: s.title }),
      chip(s.state, 'matrix.step'),
      s.attempt > 1 ? h('span', { class: 'tiny faint', text: t('matrix.attempt', { n: s.attempt }) }) : null);
    if (live) el.setAttribute('data-agent-active', 'true');
    return el;
  }

  function logLine(e) {
    return h('div', { class: `mx-log-l mx-log-${e.kind}` },
      h('span', { class: 'mx-log-ts', text: new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }),
      e.role ? h('span', { class: `mx-role mx-role-${e.role}`, text: t(`matrix.role.${e.role}`) }) : null,
      h('span', { class: 'mx-log-k', text: t(`matrix.log.${e.kind}`) }),
      h('span', { class: 'mx-log-x', text: e.text || '' }));
  }

  async function openFile(m, f) {
    fileView = { name: f.name, text: null, loading: true };
    paintDetail();
    const r = await call('matrix.file', { id: m.id, name: f.name });
    if (fileView?.name !== f.name) return;
    fileView = { name: f.name, text: r?.text ?? null, tooBig: r?.tooBig, loading: false };
    paintDetail();
  }

  function paintDetail() {
    const m = S.missions.find((x) => x.id === sel) || null;
    if (!m) {
      detail.replaceChildren(h('div', { class: 'mx-none' }, icon('sparkle'), h('p', { class: 'tiny faint', tx: S.missions.length ? 'matrix.pick' : 'matrix.lead' })));
      return;
    }
    const c = controlsFor(m);
    const act = (type, key, cls = 'btn-quiet', ic = null) => h('button', { type: 'button', class: `btn btn-xs ${cls}`, on: { click: async () => {
      if (type === 'matrix.remove' && !confirm(t('matrix.removeConfirm'))) return;
      const r = await call(type, { id: m.id });
      if (type === 'matrix.remove' && r) { S.missions = S.missions.filter((x) => x.id !== m.id); sel = null; changed(); return; }
      if (r?.mission) { S.missions = mergeMission(S.missions, r.mission); S.at.set(m.id, Date.now()); changed(); }
    } } }, ic ? icon(ic, 'ico-sm') : null, h('span', { tx: key }));
    const controls = h('div', { class: 'row mx-ctl' },
      c.pause ? act('matrix.pause', 'matrix.pause', 'btn-quiet', 'stop') : null,
      c.resume ? act('matrix.resume', m.state === 'paused' ? 'matrix.resume' : 'matrix.retry', 'btn-primary', 'replay') : null,
      c.cancel ? act('matrix.cancel', 'matrix.cancel', 'btn-bad', 'x') : null,
      c.remove ? act('matrix.remove', 'matrix.remove', 'btn-quiet', 'x') : null);
    const p = progressOf(m.steps || []);
    const r = m.resources || {};
    const stats = h('dl', { class: 'mx-stats' },
      stat('matrix.stat.time', clock(elapsedNow(m, S.at.get(m.id)))),
      stat('matrix.stat.steps', `${p.done}/${p.total}`),
      stat('matrix.stat.turns', compact(r.turns)),
      stat('matrix.stat.tokens', compact(r.tokens)),
      stat('matrix.stat.tools', compact(r.toolCalls)),
      stat('matrix.stat.memory', r.peakMemory ? fmtBytes(r.peakMemory) : '-'),
      stat('matrix.stat.files', String((m.files || []).length)));
    const tree = h('div', { class: 'mx-tree', role: 'list', 'aria-label': t('matrix.tree') },
      ...(m.steps?.length ? stepTree(m.steps).map(stepNode) : [h('p', { class: 'tiny faint', tx: m.state === 'planning' ? 'matrix.planning' : 'matrix.noSteps' })]));
    const step = stepSel ? (m.steps || []).find((s) => s.id === stepSel) : null;
    const stepBox = step ? h('section', { class: 'mx-out' },
      h('h4', { text: step.title }),
      h('p', { class: 'tiny faint', text: step.task || '' }),
      step.error ? h('p', { class: 'tiny mx-err', text: step.error }) : null,
      h('pre', { class: 'mx-pre', text: step.output ?? step.preview ?? '' })) : null;
    const logs = logsFor(m, stepSel);
    const logBox = h('div', { class: 'mx-log', role: 'log', 'aria-live': 'polite' }, ...(logs.length ? logs.slice(-200).map(logLine) : [h('p', { class: 'tiny faint', tx: 'matrix.noLog' })]));
    const files = h('ul', { class: 'mx-files' }, ...(m.files || []).map((f) => h('li', {},
      h('button', { type: 'button', class: `mx-file${fileView?.name === f.name ? ' on' : ''}`, on: { click: () => openFile(m, f) } }, icon(fileKind(f.name) === 'code' ? 'code' : 'words', 'ico-sm'), h('span', { class: 'ellipsis', text: f.name })),
      h('span', { class: 'tiny faint', text: `${fmtBytes(f.bytes)} ${t(`matrix.role.${f.role}`)}` }),
      h('a', { class: 'btn btn-xs btn-quiet', href: net.withToken(`/api/matrix/file?id=${encodeURIComponent(m.id)}&name=${encodeURIComponent(f.name)}&download=1`), download: f.name, ta: 'matrix.download', title: t('matrix.download') }, icon('download', 'ico-sm')))));
    const viewer = fileView ? h('section', { class: 'mx-out' }, h('h4', { text: fileView.name }),
      fileView.loading ? h('p', { class: 'tiny faint', tx: 'matrix.loading' }) : fileView.tooBig ? h('p', { class: 'tiny faint', tx: 'matrix.tooBig' }) : h('pre', { class: 'mx-pre', text: fileView.text ?? '' })) : null;
    detail.replaceChildren(...[
      h('header', { class: 'mx-dh' },
        h('div', { class: 'grow' }, h('h3', { class: 'mx-dt', text: m.title || m.goal }), h('p', { class: 'tiny faint mx-goal-t', text: m.goal })),
        chip(m.state, 'matrix.state')),
      controls,
      m.pending ? h('p', { class: 'mx-ask tiny', role: 'status' }, icon('lock', 'ico-sm'), h('span', { tx: 'matrix.waitingAnswer' })) : null,
      m.error ? h('p', { class: 'tiny mx-err', text: m.error }) : null,
      m.fallbackPlan ? h('p', { class: 'tiny faint', tx: 'matrix.fallback' }) : null,
      stats,
      h('div', { class: 'mx-cols' },
        h('section', { class: 'mx-col' }, h('h4', { tx: 'matrix.tree' }), tree, stepBox),
        h('section', { class: 'mx-col' },
          h('h4', {}, h('span', { tx: stepSel ? 'matrix.logStep' : 'matrix.logAll' })), logBox,
          h('h4', { tx: 'matrix.files' }), (m.files || []).length ? files : h('p', { class: 'tiny faint', tx: 'matrix.noFiles' }), viewer)),
      m.summary && m.state === 'done' ? h('section', { class: 'mx-out' }, h('h4', { tx: 'matrix.result' }), h('pre', { class: 'mx-pre', text: m.summary })) : null].filter(Boolean));
    logBox.scrollTop = logBox.scrollHeight;
  }

  function paint() {
    paintList();
    paintDetail();
    const running = S.missions.filter(isActive).length;
    ctx.setSub?.(running ? t('matrix.sub.running', { count: running }) : t('matrix.sub.idle', { count: S.missions.length }));
  }

  const off = onChange(paint);
  const offLang = onLocale(paint);
  // The clock of running missions and the resources line.
  const tick = setInterval(async () => {
    if (!host.isConnected) return;
    if (S.missions.some(isActive)) { paintList(); const tEl = detail.querySelector('.mx-stats dd'); const m = S.missions.find((x) => x.id === sel); if (tEl && m) tEl.textContent = clock(elapsedNow(m, S.at.get(m.id))); }
  }, 1000);
  const resTick = setInterval(async () => { if (host.isConnected) { const r = await call('matrix.resources', {}, true); if (r) { S.resources = r; paintList(); } } }, 5000);
  ctx.onDispose(() => { off(); offLang(); clearInterval(tick); clearInterval(resTick); });
  if (sel) loadFull(sel);
  call('matrix.resources', {}, true).then((r) => { if (r) { S.resources = r; paintList(); } });
  refresh();
  paint();
  if (opts.goal) goalIn.focus();
}

function stat(key, value) {
  return h('div', { class: 'mx-stat' }, h('dt', { tx: key }), h('dd', { text: value }));
}

function weekdayName(d) {
  // 2023-01-01 was a Sunday.
  return new Date(2023, 0, 1 + Number(d || 0)).toLocaleDateString(undefined, { weekday: 'long' });
}

/* ---------- opening ---------- */

/**
 * Opens mission control: a window on the desk, or a large panel in Chat mode.
 * @param {{ goal?: string, missionId?: string }} [o]
 */
export function open(o = {}) {
  if (inChat()) {
    return openSheet({ id: 'matrix', titleKey: 'matrix.title', build: (host, ctx) => mountView(host, ctx, o) });
  }
  pendingOpen = o;
  const w = wm.open('matrix');
  return w;
}
let pendingOpen = null;

wm.register('matrix', {
  title: () => t('matrix.title'), glyph: () => icon('sparkle'), icon: 'sparkle', size: [980, 640], min: [420, 360], cardH: 680,
  create: (ctx) => { const o = pendingOpen || {}; pendingOpen = null; mountView(ctx.body, ctx, o); }
});

/* ---------- live frames ---------- */

net.on('live', (f) => {
  switch (f.type) {
    case 'matrix.mission':
      S.missions = mergeMission(S.missions, f.data);
      S.at.set(f.data.id, Date.now());
      changed();
      break;
    case 'matrix.log':
      S.missions = applyLog(S.missions, f.data);
      changed();
      break;
    case 'matrix.removed':
      S.missions = S.missions.filter((x) => x.id !== f.data?.id);
      changed();
      break;
    case 'matrix.schedules':
      S.schedules = f.data?.schedules || [];
      changed();
      break;
    case 'matrix.ended': {
      const d = f.data || {};
      const tone = d.state === 'done' ? 'ok' : d.state === 'cancelled' ? 'info' : 'bad';
      notify({ title: t(`matrix.ended.${d.state === 'done' ? 'done' : d.state === 'cancelled' ? 'cancelled' : 'failed'}`, { title: d.title || '' }), body: d.files ? t('matrix.ended.files', { count: d.files }) : '', tone, timeout: 8000, actions: [{ label: t('matrix.open'), primary: true, run: () => open({ missionId: d.id }) }] });
      loadFull(d.id);
      break;
    }
    default: break;
  }
});
net.on('hello', () => { refresh(); });

/* ---------- entries: palette, dock, chat ---------- */

(globalThis.hivedeskPalette = globalThis.hivedeskPalette || []).push((q) => {
  const g = t('matrix.title');
  const out = [{ group: g, label: t('matrix.palette.open'), run: () => open(), icon: 'sparkle' }];
  if (q && q.trim().length > 8) out.push({ group: g, label: t('matrix.palette.start', { goal: q.trim().slice(0, 60) }), run: () => open({ goal: q.trim() }), icon: 'sparkle' });
  return out;
});

function addDock() {
  if (!document.querySelector('.dock-shelf')) { setTimeout(addDock, 300); return; }
  import('../js/dock.js').then(({ addDockItem }) => {
    addDockItem?.({ id: 'matrix', label: t('matrix.title'), sub: () => { const n = S.missions.filter(isActive).length; return n ? t('matrix.sub.running', { count: n }) : t('matrix.sub.idle', { count: S.missions.length }); }, content: h('span', { class: 'dk-hex' }, icon('sparkle')), onClick: () => wm.toggleFromDock('matrix') });
  }).catch(() => {});
}

/** The chat tool: the text typed so far becomes the goal. */
function chatFeatures() {
  return { matrix: ({ text } = {}) => open({ goal: text || '' }) };
}

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  initConfirm();
  addDock();
  const add = () => window.hivedeskChat?.addFeatures?.(chatFeatures());
  if (window.hivedeskChat) add(); else setTimeout(add, 0);
  window.hivedeskMatrix = { open, start: startMission, state: () => S };
  if (net.isOpen()) refresh();
}
