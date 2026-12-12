// Rotinas in the app: the screen (my routines, ready examples by area with one-tap "Use this", history with logs
// and outputs, cost, quiet hours, pause everything, start with the system asked once, import and export), the
// visual flow editor (trigger, conditions, actions as connected nodes, with a test run), the chat parts (a routine
// made from plain words, the routine and suggestion cards, examples on the chat start screen) and the live parts
// (notices with Open and Snooze, spoken notices, a first-week tip). The engine side is src/routines/plugin.js.
import { h, clear, icon } from '../js/dom.js';
import { t, has, locale, onLocale, fmtDateTime } from '../js/i18n.js';
import * as net from '../js/net.js';
import { definePanel, openPanel, call, ask, saveText } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { registerCardView } from '../chat/understand-view.js';

const AREAS = ['student', 'investor', 'dev', 'creator', 'home'];
const PC_EVENTS = ['login', 'unlock', 'idle', 'battery_low', 'usb', 'app_open', 'app_close', 'download_done'];
const PHONE_EVENTS = ['charging', 'unplugged', 'battery_low', 'wifi', 'notification'];
const TRIGGERS = ['time', 'interval', 'cron', 'once', 'sun', 'value', 'page', 'feed', 'mcp', 'file', 'location', 'world', 'pc', 'phone', 'chain', 'event', 'manual'];
const ACTIONS = ['notify', 'speak', 'ask', 'quote', 'report', 'sheet', 'image', 'video', 'music', 'dev', 'control', 'mcp', 'webhook', 'script', 'mission', 'chirp', 'open', 'routine'];
const CONDS = ['cmp', 'crosses', 'changed', 'movedPct', 'contains', 'time', 'weekday'];
const SOURCES = ['quote', 'indicator', 'convert', 'weather', 'page', 'feed'];
const FIRST_SEEN = 'hivedesk.routines.firstSeen';
const WEEK = 7 * 86400e3;
/** Routine text variables, shown as {{name}}: the language files write them {name} and get these values. */
const VARS = Object.freeze(Object.fromEntries(['value', 'label', 'output', 'date', 'time', 'pct', 'source'].map((k) => [k, `{{${k}}}`])));

let cache = { routines: [], settings: {} };
let templates = null;
const listeners = new Set();
const changed = () => { for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } } };
const quiet = (type, data, timeout = 30000) => call(type, data, { quiet: true, timeout });

async function refresh() {
  const r = await quiet('routines.list', {});
  if (r) { cache = r; changed(); }
  return cache;
}
async function loadTemplates() {
  if (templates) return templates;
  const prof = globalThis.hivedeskChat?.profile?.() || '';
  templates = await quiet('routines.templates', { profile: prof === 'study' ? 'student' : prof === 'dev' ? 'dev' : '' });
  return templates;
}

function ensureCss() {
  if (typeof document === 'undefined' || document.querySelector('link[data-rt-css]')) return;
  document.head.append(h('link', { rel: 'stylesheet', href: '/routines/routines.css', 'data-rt-css': '' }));
}

/* ---------- words for a routine ---------- */

const dayName = (d) => { try { return new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(new Date(Date.UTC(2023, 0, 1 + d, 12))); } catch { return String(d); } };
const hostOf = (u) => { try { return new URL(u).host; } catch { return String(u || ''); } };
const minutes = (ms) => Math.round((Number(ms) || 0) / 60e3);

function sourceLabel(s) {
  if (!s) return '';
  if (s.kind === 'quote') return s.symbol;
  if (s.kind === 'indicator') return `${String(s.name || 'rsi').toUpperCase()} ${s.symbol}`;
  if (s.kind === 'convert') return `${s.from}/${s.to}`;
  if (s.kind === 'weather') return t(`rt.w.${s.field || 'temp'}`);
  return hostOf(s.url);
}

/** "Every day at 08:00", "When BTC changes", ... for a trigger. */
export function describeTrigger(tr = {}, list = cache.routines) {
  switch (tr.type) {
    case 'time': return t('rt.d.time', { at: tr.at, days: tr.days?.length && tr.days.length < 7 ? tr.days.map(dayName).join(', ') : t('rt.d.everyDay') });
    case 'once': return t('rt.d.once', { when: fmtDateTime(tr.at) });
    case 'cron': return t('rt.d.cron', { expr: tr.expr });
    case 'interval': return t('rt.d.interval', { n: minutes(tr.everyMs) });
    case 'sun': return t(tr.event === 'sunset' ? 'rt.d.sunset' : 'rt.d.sunrise', { n: tr.offsetMin || 0 });
    case 'value': return t('rt.d.value', { what: sourceLabel(tr.source), n: minutes(tr.everyMs) });
    case 'page': return t('rt.d.page', { what: hostOf(tr.url) });
    case 'feed': return t('rt.d.feed', { what: hostOf(tr.url) });
    case 'mcp': return t('rt.d.mcp', { what: `${tr.server} ${tr.tool}` });
    case 'file': return t('rt.d.file', { what: tr.path || '' });
    case 'location': return t(tr.on === 'leave' ? 'rt.d.leave' : 'rt.d.enter', { what: tr.place?.name || '?' });
    case 'pc': return t(`rt.pc.${tr.event}`);
    case 'phone': return t(`rt.phone.${tr.event}`);
    case 'chain': return t('rt.d.chain', { what: list.find((r) => r.id === tr.after)?.name || tr.after || '?' });
    case 'world': return t('rt.d.travel');
    case 'event': return t('rt.d.event', { what: tr.name || '' });
    default: return t('rt.d.manual');
  }
}

const actionLine = (a) => `${t(`rt.a.${a.type}`)}${a.title || a.text || a.prompt || a.task || a.goal ? `: ${String(a.title || a.text || a.prompt || a.task || a.goal).slice(0, 60)}` : a.symbols ? `: ${a.symbols.join(', ')}` : a.url ? `: ${hostOf(a.url)}` : ''}`;

function condLine(c) {
  if (!c) return '';
  if (c.op) return c.items.map(condLine).filter(Boolean).join(c.op === 'or' ? ` ${t('rt.or')} ` : ` ${t('rt.and')} `);
  switch (c.kind) {
    case 'cmp': return t('rt.c.cmpLine', { op: c.op, value: c.value });
    case 'crosses': return t(c.dir === 'below' ? 'rt.c.crossBelow' : 'rt.c.crossAbove', { value: c.value });
    case 'movedPct': return t('rt.c.movedLine', { pct: c.pct });
    case 'contains': return t('rt.c.containsLine', { text: c.text });
    case 'time': return t('rt.c.timeLine', { from: c.from, to: c.to });
    case 'weekday': return (c.days || []).map(dayName).join(', ');
    default: return t(`rt.c.${c.kind}`);
  }
}

/* ---------- templates in the person's language ---------- */

const clone = (x) => JSON.parse(JSON.stringify(x));
/** A template as a routine: the title, the notice text and the prompt in the app's language. */
export function fromTemplate(tpl) {
  const r = clone(tpl.def);
  const k = `rt.tpl.${tpl.id}`;
  r.name = has(`${k}.t`) ? t(`${k}.t`) : tpl.id;
  r.area = tpl.area;
  r.lang = locale();
  r.template = tpl.id;
  const msg = has(`${k}.m`) ? t(`${k}.m`, VARS) : null;
  if (msg) {
    const a = r.actions.find((x) => ['notify', 'ask', 'report', 'image', 'music', 'video', 'dev'].includes(x.type));
    if (a?.type === 'notify') { a.text = msg; a.title = r.name; } else if (a?.type === 'dev') a.task = msg; else if (a) a.prompt = msg;
  }
  if (tpl.needs?.length) r.needs = [...tpl.needs];
  return r;
}

async function useTemplate(tpl) {
  const r = fromTemplate(tpl);
  if (r.needs?.length) { open({ edit: r }); return; }
  const out = await call('routines.create', { routine: r });
  if (out?.routine) {
    notify({ title: t('rt.created', { name: out.routine.name }), body: describeTrigger(out.routine.trigger), tone: 'ok', actions: [{ label: t('rt.edit'), run: () => open({ edit: out.routine }) }] });
    refresh();
  }
}

/* ---------- small form helpers ---------- */

const lbl = (key, el, hint) => h('label', { class: 'rt-f' }, h('span', { tx: key }), el, hint ? h('small', { class: 'wp-muted', tx: hint }) : null);
function input(obj, key, { type = 'text', ph, num, onChange } = {}) {
  const v = obj[key];
  const el = h('input', { class: 'wp-in', type, value: v == null ? '' : String(num === 'min' ? minutes(v) : v), ...(ph ? { tp: ph, txArgs: VARS } : {}) });
  el.addEventListener('change', () => {
    const s = el.value.trim();
    obj[key] = num === 'min' ? Math.max(1, Number(s) || 1) * 60e3 : num ? (s === '' ? undefined : Number(s)) : s;
    onChange?.();
  });
  return el;
}
function area(obj, key, { ph, mono } = {}) {
  const el = h('textarea', { class: `wp-area${mono ? ' rt-mono' : ''}`, rows: mono ? 8 : 3, ...(ph ? { tp: ph } : {}) });
  el.value = obj[key] == null ? '' : typeof obj[key] === 'object' ? JSON.stringify(obj[key], null, 2) : String(obj[key]);
  el.addEventListener('change', () => { obj[key] = el.value; });
  return el;
}
function jsonArea(obj, key) {
  const el = area(obj, key, { mono: true });
  el.rows = 3;
  el.addEventListener('change', () => { try { obj[key] = el.value.trim() ? JSON.parse(el.value) : {}; el.removeAttribute('aria-invalid'); } catch { el.setAttribute('aria-invalid', 'true'); } });
  return el;
}
function select(obj, key, values, prefix, onChange) {
  const el = h('select', { class: 'wp-sel' }, values.map((v) => h('option', { value: v, selected: String(obj[key]) === String(v), ...(prefix ? { tx: `${prefix}${v}` } : { text: v }) })));
  el.addEventListener('change', () => { obj[key] = el.value; onChange?.(); });
  return el;
}
function check(obj, key, labelKey, def = false) {
  const el = h('input', { type: 'checkbox', checked: obj[key] == null ? def : !!obj[key] });
  el.addEventListener('change', () => { obj[key] = el.checked; });
  return h('label', { class: 'rt-chk' }, el, h('span', { tx: labelKey }));
}
function daysPick(obj, key) {
  const set = new Set(obj[key] || []);
  return h('div', { class: 'rt-days', role: 'group', ta: 'rt.f.days' }, [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const b = h('button', { type: 'button', class: 'mk-chip rt-day', 'aria-pressed': String(set.has(d)), text: dayName(d) });
    b.addEventListener('click', () => { if (set.has(d)) set.delete(d); else set.add(d); b.setAttribute('aria-pressed', String(set.has(d))); obj[key] = [...set].sort(); });
    return b;
  }));
}
const listIn = (obj, key, ph) => {
  const el = h('input', { class: 'wp-in', value: (obj[key] || []).join(', '), ...(ph ? { tp: ph, txArgs: VARS } : {}) });
  el.addEventListener('change', () => { obj[key] = el.value.split(',').map((s) => s.trim()).filter(Boolean); });
  return el;
};
function routinePick(obj, key, skipId) {
  const list = cache.routines.filter((r) => r.id !== skipId);
  const el = h('select', { class: 'wp-sel' }, h('option', { value: '', tx: 'rt.pickRoutine' }), list.map((r) => h('option', { value: r.id, selected: obj[key] === r.id, text: r.name })));
  el.addEventListener('change', () => { obj[key] = el.value; });
  return el;
}

/* ---------- the flow editor ---------- */

function sourceForm(tr, repaint) {
  tr.source ||= { kind: 'quote', symbol: 'BTC' };
  const s = tr.source;
  const parts = [lbl('rt.f.sourceKind', select(s, 'kind', SOURCES, 'rt.src.', repaint))];
  if (s.kind === 'quote' || s.kind === 'indicator') parts.push(lbl('rt.f.symbol', input(s, 'symbol', { ph: 'rt.ph.symbol' })));
  if (s.kind === 'indicator') parts.push(lbl('rt.f.indicator', select(s, 'name', ['rsi', 'sma20', 'sma50', 'ema20', 'macd'], 'rt.ind.')), lbl('rt.f.range', select(s, 'range', ['1m', '3m', '6m', '1y'], 'mk.range.')));
  if (s.kind === 'convert') parts.push(lbl('rt.f.from', input(s, 'from')), lbl('rt.f.to', input(s, 'to')), lbl('rt.f.amount', input(s, 'amount', { type: 'number', num: true })));
  if (s.kind === 'weather') parts.push(lbl('rt.f.field', select(s, 'field', ['temp', 'feels', 'rainChance', 'rain', 'wind', 'aqi', 'min', 'max'], 'rt.w.')), lbl('rt.f.place', input(s, 'place', { ph: 'rt.ph.place' })));
  if (s.kind === 'page' || s.kind === 'feed') parts.push(lbl('rt.f.url', input(s, 'url', { type: 'url', ph: 'rt.ph.url' })));
  if (s.kind === 'page') parts.push(lbl('rt.f.near', input(s, 'near', { ph: 'rt.ph.near' }), 'rt.h.near'), lbl('rt.f.pattern', input(s, 'pattern'), 'rt.h.pattern'));
  return parts;
}

function triggerForm(r, repaint) {
  const tr = r.trigger;
  const typeSel = select(tr, 'type', TRIGGERS, 'rt.tr.', () => { r.trigger = defaultTrigger(tr.type); repaint(); });
  const f = [lbl('rt.f.trigger', typeSel)];
  switch (tr.type) {
    case 'time': f.push(lbl('rt.f.at', input(tr, 'at', { type: 'time' })), lbl('rt.f.days', daysPick(tr, 'days'), 'rt.h.days')); break;
    case 'once': {
      const el = h('input', { class: 'wp-in', type: 'datetime-local', value: tr.at ? new Date(tr.at - new Date(tr.at).getTimezoneOffset() * 60e3).toISOString().slice(0, 16) : '' });
      el.addEventListener('change', () => { tr.at = new Date(el.value).getTime(); });
      f.push(lbl('rt.f.when', el));
      break;
    }
    case 'cron': f.push(lbl('rt.f.cron', input(tr, 'expr', { ph: 'rt.ph.cron' }), 'rt.h.cron')); break;
    case 'interval': f.push(lbl('rt.f.everyMin', input(tr, 'everyMs', { type: 'number', num: 'min' }))); break;
    case 'sun': f.push(lbl('rt.f.sunEvent', select(tr, 'event', ['sunrise', 'sunset'], 'rt.sun.')), lbl('rt.f.offset', input(tr, 'offsetMin', { type: 'number', num: true }), 'rt.h.offset')); break;
    case 'value': f.push(...sourceForm(tr, repaint), lbl('rt.f.everyMin', input(tr, 'everyMs', { type: 'number', num: 'min' }))); break;
    case 'page': f.push(lbl('rt.f.url', input(tr, 'url', { type: 'url', ph: 'rt.ph.url' })), lbl('rt.f.pageMode', select(tr, 'mode', ['change', 'contains'], 'rt.pm.', repaint)),
      tr.mode === 'contains' ? lbl('rt.f.text', input(tr, 'text')) : null, lbl('rt.f.everyMin', input(tr, 'everyMs', { type: 'number', num: 'min' })), h('p', { class: 'wp-muted', tx: 'rt.h.pageNumber' })); break;
    case 'feed': f.push(lbl('rt.f.url', input(tr, 'url', { type: 'url', ph: 'rt.ph.feed' })), lbl('rt.f.everyMin', input(tr, 'everyMs', { type: 'number', num: 'min' }))); break;
    case 'mcp': f.push(lbl('rt.f.server', input(tr, 'server', { ph: 'rt.ph.server' })), lbl('rt.f.tool', input(tr, 'tool', { ph: 'rt.ph.tool' })), lbl('rt.f.args', jsonArea(tr, 'args')), lbl('rt.f.everyMin', input(tr, 'everyMs', { type: 'number', num: 'min' })), h('p', { class: 'wp-muted', tx: 'rt.h.mcp' })); break;
    case 'file': f.push(lbl('rt.f.folder', input(tr, 'path', { ph: 'rt.ph.folder' })), lbl('rt.f.pattern', input(tr, 'pattern', { ph: 'rt.ph.glob' })), lbl('rt.f.fileOn', select(tr, 'on', ['add', 'change'], 'rt.fo.'))); break;
    case 'location': {
      tr.place ||= { name: '', lat: null, lon: null, radiusM: 300 };
      const here = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'rt.here', on: { click: async () => {
        try { const p = await globalThis.hivedeskWorld?.readPosition?.(); if (p) { tr.place.lat = Math.round(p.lat * 1e5) / 1e5; tr.place.lon = Math.round(p.lon * 1e5) / 1e5; repaint(); } } catch { notify({ title: t('rt.noPosition'), tone: 'warn' }); }
      } } });
      f.push(lbl('rt.f.locOn', select(tr, 'on', ['enter', 'leave'], 'rt.lo.')), lbl('rt.f.placeName', input(tr.place, 'name')),
        h('div', { class: 'rt-grid' }, lbl('rt.f.lat', input(tr.place, 'lat', { type: 'number', num: true })), lbl('rt.f.lon', input(tr.place, 'lon', { type: 'number', num: true })), lbl('rt.f.radius', input(tr.place, 'radiusM', { type: 'number', num: true }))),
        here, h('p', { class: 'wp-muted', tx: 'rt.h.location' }));
      break;
    }
    case 'pc': f.push(lbl('rt.f.pcEvent', select(tr, 'event', PC_EVENTS, 'rt.pc.', repaint)),
      tr.event === 'app_open' || tr.event === 'app_close' ? lbl('rt.f.app', input(tr, 'app', { ph: 'rt.ph.app' })) : null,
      tr.event === 'idle' ? lbl('rt.f.idleMin', input(tr, 'idleMin', { type: 'number', num: true })) : null,
      tr.event === 'battery_low' ? lbl('rt.f.pct', input(tr, 'pct', { type: 'number', num: true })) : null); break;
    case 'phone': f.push(lbl('rt.f.phoneEvent', select(tr, 'event', PHONE_EVENTS, 'rt.phone.', repaint)), tr.event === 'notification' ? lbl('rt.f.match', input(tr, 'match')) : null, h('p', { class: 'wp-muted', tx: 'rt.h.phone' })); break;
    case 'chain': f.push(lbl('rt.f.after', routinePick(tr, 'after', r.id)), lbl('rt.f.chainOn', select(tr, 'on', ['success', 'fail', 'any'], 'rt.co.'))); break;
    case 'event': f.push(lbl('rt.f.eventName', input(tr, 'name', { ph: 'rt.ph.event' }))); break;
    case 'world': tr.event = 'travel'; f.push(h('p', { class: 'wp-muted', tx: 'rt.h.travel', txArgs: VARS })); break;
    default: f.push(h('p', { class: 'wp-muted', tx: 'rt.h.manual' }));
  }
  if (['time', 'interval', 'cron', 'sun'].includes(tr.type)) {
    const add = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: tr.source ? 'rt.noSource' : 'rt.addSource', on: { click: () => { if (tr.source) delete tr.source; else tr.source = { kind: 'quote', symbol: 'BTC' }; repaint(); } } });
    f.push(h('p', { class: 'wp-muted', tx: 'rt.h.source', txArgs: VARS }), add, ...(tr.source ? sourceForm(tr, repaint) : []));
  }
  return f.filter(Boolean);
}

function defaultTrigger(type) {
  return ({
    time: { type, at: '08:00' }, interval: { type, everyMs: 3600e3 }, cron: { type, expr: '0 9 * * 1-5' }, once: { type, at: Date.now() + 3600e3 },
    sun: { type, event: 'sunset', offsetMin: 0 }, value: { type, everyMs: 5 * 60e3, source: { kind: 'quote', symbol: 'BTC' } },
    page: { type, url: '', everyMs: 3600e3, mode: 'change' }, feed: { type, url: '', everyMs: 3600e3 }, mcp: { type, server: '', tool: '', args: {}, everyMs: 15 * 60e3 },
    file: { type, path: '~/Downloads', on: 'add' }, location: { type, on: 'enter', place: { name: '', lat: null, lon: null, radiusM: 300 } },
    world: { type, event: 'travel' }, pc: { type, event: 'login' }, phone: { type, event: 'charging' }, chain: { type, after: '', on: 'success' }, event: { type, name: '' }, manual: { type }
  })[type] || { type: 'manual' };
}
const defaultAction = (type) => ({ notify: { type, title: '', text: '' }, quote: { type, symbols: ['BTC'] }, webhook: { type, url: '', method: 'POST' }, report: { type, prompt: '', format: 'pdf' }, script: { type, code: 'return input.value;' } })[type] || { type };

function condItemForm(c, repaint, remove) {
  const f = [select(c, 'kind', CONDS, 'rt.c.', () => { for (const k of Object.keys(c)) if (k !== 'kind') delete c[k]; repaint(); })];
  if (c.kind === 'cmp') { c.op ||= '>'; f.push(select(c, 'op', ['>', '>=', '<', '<=', '==', '!='], null), input(c, 'value', { type: 'number', num: true })); }
  if (c.kind === 'crosses') { c.dir ||= 'above'; f.push(select(c, 'dir', ['above', 'below'], 'rt.dir.'), input(c, 'value', { type: 'number', num: true })); }
  if (c.kind === 'movedPct') { c.dir ||= 'any'; c.since ||= 'notified'; f.push(input(c, 'pct', { type: 'number', num: true }), select(c, 'dir', ['any', 'up', 'down'], 'rt.mv.'), select(c, 'since', ['notified', 'last'], 'rt.since.')); }
  if (c.kind === 'contains') f.push(input(c, 'text'), check(c, 'not', 'rt.c.not'));
  if (c.kind === 'time') { c.from ||= '08:00'; c.to ||= '22:00'; f.push(input(c, 'from', { type: 'time' }), input(c, 'to', { type: 'time' })); }
  if (c.kind === 'weekday') f.push(daysPick(c, 'days'));
  return h('div', { class: 'rt-cond' }, ...f, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', title: t('rt.remove'), 'aria-label': t('rt.remove'), on: { click: remove } }, icon('x')));
}

function condForm(r, repaint) {
  let c = r.conditions;
  if (c && !c.op) c = r.conditions = { op: 'and', items: [c] };
  const g = c || { op: 'and', items: [] };
  const items = g.items.map((it, i) => condItemForm(it, repaint, () => { g.items.splice(i, 1); r.conditions = g.items.length ? g : null; repaint(); }));
  return [
    h('p', { class: 'wp-muted', tx: 'rt.h.conditions' }),
    g.items.length > 1 ? lbl('rt.f.join', select(g, 'op', ['and', 'or'], 'rt.join.')) : null,
    ...items,
    h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => { g.items.push({ kind: 'crosses', dir: 'above', value: 0 }); r.conditions = g; repaint(); } } }, icon('plus'), h('span', { tx: 'rt.addCondition' }))
  ].filter(Boolean);
}

function actionForm(r, a, repaint) {
  const f = [lbl('rt.f.action', select(a, 'type', ACTIONS, 'rt.a.', () => { const i = r.actions.indexOf(a); r.actions[i] = defaultAction(a.type); repaint(r.actions[i]); }))];
  const P = (k = 'prompt') => lbl(`rt.f.${k}`, area(a, k, { ph: `rt.ph.${k}` }));
  switch (a.type) {
    case 'notify': f.push(lbl('rt.f.title', input(a, 'title')), lbl('rt.f.text', area(a, 'text')), h('p', { class: 'wp-muted', tx: 'rt.h.vars', txArgs: VARS }), check(a, 'phone', 'rt.f.toPhone', true), check(a, 'pc', 'rt.f.toPc', true)); break;
    case 'speak': f.push(lbl('rt.f.text', area(a, 'text'))); break;
    case 'ask': f.push(P(), check(a, 'web', 'rt.f.web', true), check(a, 'notify', 'rt.f.notifyOut', true), h('p', { class: 'wp-muted', tx: 'rt.h.model' })); break;
    case 'quote': f.push(lbl('rt.f.symbols', listIn(a, 'symbols', 'rt.ph.symbols'))); break;
    case 'report': f.push(P(), lbl('rt.f.format', select(a, 'format', ['pdf', 'docx', 'md'], 'rt.fmt.')), lbl('rt.f.name', input(a, 'name'))); break;
    case 'sheet': f.push(lbl('rt.f.path', input(a, 'path', { ph: 'rt.ph.sheet' })), lbl('rt.f.columns', listIn(a, 'columns')), lbl('rt.f.values', listIn(a, 'values', 'rt.ph.values'))); break;
    case 'image': f.push(P()); break;
    case 'video': case 'music': f.push(P(), lbl('rt.f.seconds', input(a, 'seconds', { type: 'number', num: true }))); break;
    case 'dev': f.push(lbl('rt.f.folder', input(a, 'folder')), lbl('rt.f.task', area(a, 'task'))); break;
    case 'control': {
      r.options ||= {}; r.options.permissions ||= {};
      f.push(lbl('rt.f.task', area(a, 'task')), lbl('rt.f.app', input(a, 'app')), check(a, 'confirm', 'rt.f.confirm', true), check(r.options.permissions, 'control', 'rt.f.allowControl'), h('p', { class: 'wp-muted', tx: 'rt.h.control' }));
      break;
    }
    case 'mcp': f.push(lbl('rt.f.server', input(a, 'server')), lbl('rt.f.tool', input(a, 'tool')), lbl('rt.f.args', jsonArea(a, 'args'))); break;
    case 'webhook': f.push(lbl('rt.f.url', input(a, 'url', { type: 'url' })), lbl('rt.f.method', select(a, 'method', ['POST', 'GET', 'PUT'], null)), lbl('rt.f.body', area(a, 'body', { mono: true }))); break;
    case 'script': f.push(lbl('rt.f.code', area(a, 'code', { mono: true })), h('p', { class: 'wp-muted', tx: 'rt.h.script' })); break;
    case 'mission': f.push(lbl('rt.f.goal', area(a, 'goal'))); break;
    case 'chirp': f.push(lbl('rt.f.text', area(a, 'text')), h('p', { class: 'wp-muted', tx: 'rt.h.chirp' })); break;
    case 'open': f.push(lbl('rt.f.target', input(a, 'target', { ph: 'rt.ph.target' }))); break;
    case 'routine': f.push(lbl('rt.f.routine', routinePick(a, 'id', r.id))); break;
    default: break;
  }
  f.push(check(a, 'continueOnError', 'rt.f.continue'));
  return f;
}

function node(kind, title, sub, { selected, onPick, tools } = {}) {
  const ic = { trigger: 'clock', cond: 'branch', action: 'play' }[kind];
  return h('div', { class: `rt-node rt-node-${kind}`, 'aria-current': selected ? 'true' : undefined },
    h('button', { type: 'button', class: 'rt-node-b', on: { click: onPick } }, icon(ic), h('span', { class: 'rt-node-t' }, h('b', { text: title }), h('span', { class: 'wp-muted', text: sub || '' }))),
    tools ? h('div', { class: 'rt-node-tools' }, tools) : null);
}

/**
 * The editor of one routine: the flow on the left (trigger, conditions, actions), the form of the picked node on
 * the right, the options, and Test and Save.
 */
function editor(host, start, done) {
  const r = clone(start);
  r.trigger ||= { type: 'time', at: '08:00' };
  r.actions = r.actions?.length ? r.actions : [{ type: 'notify', title: '', text: '' }];
  r.options ||= { retries: 2, catchUp: true, urgent: false, permissions: { control: false, script: true, webhook: true } };
  r.options.permissions ||= {};
  let pick = { kind: 'trigger' };
  const flow = h('div', { class: 'rt-flow', role: 'list', ta: 'rt.flow' });
  const form = h('div', { class: 'rt-form wp-card' });
  const out = h('div', { class: 'rt-out' });
  const name = input(r, 'name', { ph: 'rt.ph.name' });
  const needs = h('div');
  const repaint = (focusAction) => {
    if (focusAction) pick = { kind: 'action', i: r.actions.indexOf(focusAction) };
    clear(needs).append(...(r.needs?.length ? [h('p', { class: 'rt-needs', text: t('rt.needs', { list: r.needs.map((n) => t(`rt.need.${n}`)).join(', ') }) })] : []));
    const items = [
      node('trigger', t('rt.when'), describeTrigger(r.trigger), { selected: pick.kind === 'trigger', onPick: () => { pick = { kind: 'trigger' }; repaint(); } }),
      node('cond', t('rt.if'), condLine(r.conditions) || t('rt.always'), { selected: pick.kind === 'cond', onPick: () => { pick = { kind: 'cond' }; repaint(); } }),
      ...r.actions.map((a, i) => node('action', `${t('rt.then')} ${i + 1}`, actionLine(a), {
        selected: pick.kind === 'action' && pick.i === i,
        onPick: () => { pick = { kind: 'action', i }; repaint(); },
        tools: [
          i > 0 ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', title: t('rt.up'), 'aria-label': t('rt.up'), on: { click: () => { [r.actions[i - 1], r.actions[i]] = [r.actions[i], r.actions[i - 1]]; pick = { kind: 'action', i: i - 1 }; repaint(); } } }, icon('arrow')) : null,
          r.actions.length > 1 ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', title: t('rt.remove'), 'aria-label': t('rt.remove'), on: { click: () => { r.actions.splice(i, 1); pick = { kind: 'trigger' }; repaint(); } } }, icon('trash')) : null
        ].filter(Boolean)
      })),
      r.actions.length < 10 ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet rt-add', on: { click: () => { r.actions.push({ type: 'notify', title: '', text: '{{output}}' }); pick = { kind: 'action', i: r.actions.length - 1 }; repaint(); } } }, icon('plus'), h('span', { tx: 'rt.addAction' })) : null
    ].filter(Boolean);
    clear(flow).append(...items.map((el) => h('div', { class: 'rt-step', role: 'listitem' }, el)));
    const body = pick.kind === 'trigger' ? triggerForm(r, repaint) : pick.kind === 'cond' ? condForm(r, repaint) : actionForm(r, r.actions[pick.i] || r.actions[0], repaint);
    clear(form).append(...body);
  };
  const opts = h('details', { class: 'wp-card rt-opts' }, h('summary', { tx: 'rt.options' }),
    h('div', { class: 'rt-grid' }, lbl('rt.f.area', select(r, 'area', [...AREAS, 'other'], 'rt.area.')), lbl('rt.f.retries', input(r.options, 'retries', { type: 'number', num: true }))),
    check(r.options, 'catchUp', 'rt.f.catchUp', true), check(r.options, 'urgent', 'rt.f.urgent'),
    check(r.options.permissions, 'script', 'rt.f.allowScript', true), check(r.options.permissions, 'webhook', 'rt.f.allowWebhook', true), check(r.options.permissions, 'control', 'rt.f.allowControl'));
  const err = h('p', { class: 'wp-err', role: 'status' });
  const test = async () => {
    clear(out).append(h('p', { class: 'wp-muted', tx: 'rt.testing' }));
    const res = await call('routines.dryRun', { routine: r }, { timeout: 120000 });
    clear(out);
    if (res?.run) out.append(runView(res.run));
  };
  const save = async () => {
    err.textContent = '';
    if (!String(r.name || '').trim()) r.name = describeTrigger(r.trigger);
    const clean = clone(r);
    delete clean.state;
    delete clean.needs;
    const res = start.id && cache.routines.some((x) => x.id === start.id) ? await call('routines.update', { id: start.id, patch: clean }) : await call('routines.create', { routine: clean });
    if (res?.routine) { notify({ title: t('rt.saved', { name: res.routine.name }), tone: 'ok' }); await refresh(); done?.(res.routine); }
  };
  host.append(h('div', { class: 'wp rt-editor' },
    h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => done?.() } }, icon('chevronL'), h('span', { tx: 'rt.back' })), h('div', { class: 'wp-grow' }, name)),
    needs,
    h('div', { class: 'rt-split' }, flow, form), opts, err,
    h('div', { class: 'wp-row rt-bar' },
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: test } }, icon('play'), h('span', { tx: 'rt.test' })),
      h('span', { class: 'wp-grow wp-muted', tx: 'rt.testHelp' }),
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: save } }, icon('check'), h('span', { tx: 'rt.save' }))),
    out));
  repaint();
}

/* ---------- runs, history, cost ---------- */

function runView(run) {
  return h('div', { class: `wp-card rt-run${run.ok ? '' : ' rt-bad'}` },
    h('div', { class: 'wp-row' }, h('b', { text: fmtDateTime(run.at) }),
      h('span', { class: run.ok ? 'rt-ok' : 'rt-fail', tx: run.skipped ? 'rt.run.skipped' : run.ok ? 'rt.run.ok' : 'rt.run.fail' }),
      run.dryRun ? h('span', { class: 'rt-tag', tx: 'rt.run.dry' }) : null, run.caughtUp ? h('span', { class: 'rt-tag', text: t('rt.run.caught', { n: run.missed || 1 }) }) : null,
      run.attempt ? h('span', { class: 'rt-tag', text: t('rt.run.attempt', { n: run.attempt + 1 }) }) : null,
      run.retryAt ? h('span', { class: 'rt-tag', text: t('rt.run.retry', { at: fmtDateTime(run.retryAt) }) }) : null,
      h('span', { class: 'wp-muted', text: `${run.ms ?? 0} ms` })),
    run.trigger?.value != null || run.trigger?.label ? h('p', { class: 'wp-muted', text: [run.trigger.label, run.trigger.value != null ? String(run.trigger.value) : ''].filter(Boolean).join(': ') }) : null,
    run.why ? h('p', { class: 'wp-muted', text: run.why }) : null,
    ...(run.steps || []).map((s) => h('div', { class: 'rt-stepout' },
      h('span', { class: s.ok ? 'rt-ok' : 'rt-fail', text: `${t(`rt.a.${s.type}`)}${s.ms != null ? ` · ${s.ms} ms` : ''}` }),
      s.text ? h('pre', { class: 'wp-pre', text: s.text }) : null, s.file ? h('p', { class: 'wp-muted', text: s.file.name || s.file.path || '' }) : null,
      s.error ? h('p', { class: 'wp-err', text: s.error }) : null)));
}

async function historyTab(host, id) {
  const pick = h('select', { class: 'wp-sel', 'aria-label': t('rt.pickRoutine') }, cache.routines.map((r) => h('option', { value: r.id, selected: r.id === id, text: r.name })));
  const list = h('div', { class: 'wp-list' });
  const paint = async () => {
    if (!pick.value) { clear(list).append(h('p', { class: 'wp-empty', tx: 'rt.empty' })); return; }
    const r = await quiet('routines.history', { id: pick.value, n: 40 });
    clear(list).append(...((r?.runs || []).length ? r.runs.map(runView) : [h('p', { class: 'wp-empty', tx: 'rt.noRuns' })]));
  };
  pick.addEventListener('change', paint);
  host.append(h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: 'rt.pickRoutine' }), pick), list);
  paint();
}

async function costTab(host) {
  const r = await quiet('routines.cost', {});
  if (!r) return;
  const tot = r.total || {};
  host.append(h('p', { class: 'wp-muted', tx: 'rt.cost.help' }),
    h('div', { class: 'wp-stats' }, ...[['rt.cost.runs', tot.runs], ['rt.cost.model', tot.model], ['rt.cost.cpu', `${Math.round((tot.cpuMs || 0) / 1000)} s`], ['rt.cost.polls', tot.polls]].map(([k, v]) => h('div', { class: 'wp-stat' }, h('b', { text: String(v ?? 0) }), h('span', { class: 'wp-muted', tx: k })))),
    h('div', { class: 'rt-table', role: 'table' },
      h('div', { class: 'rt-tr rt-th', role: 'row' }, ['rt.cost.name', 'rt.cost.runs', 'rt.cost.fails', 'rt.cost.avg', 'rt.cost.model', 'rt.cost.polls'].map((k) => h('span', { role: 'columnheader', tx: k }))),
      ...(r.rows || []).map((x) => h('div', { class: 'rt-tr', role: 'row' }, [x.name, x.runs, x.fails, `${x.avgMs} ms`, x.model, x.polls].map((v) => h('span', { role: 'cell', text: String(v ?? 0) }))))));
}

/* ---------- settings: quiet hours, pause, catch-up, start with the system ---------- */

function settingsCard() {
  const s = { ...(cache.settings || {}) };
  s.quiet ||= { on: false, from: '22:00', to: '07:00' };
  const card = h('details', { class: 'wp-card rt-set' }, h('summary', { tx: 'rt.settings' }));
  const save = async (patch) => { const r = await call('routines.settings', patch); if (r?.settings) { cache.settings = r.settings; changed(); } };
  const qOn = h('input', { type: 'checkbox', checked: !!s.quiet.on });
  const qFrom = h('input', { class: 'wp-in', type: 'time', value: s.quiet.from || '22:00' });
  const qTo = h('input', { class: 'wp-in', type: 'time', value: s.quiet.to || '07:00' });
  const saveQuiet = () => save({ quiet: { on: qOn.checked, from: qFrom.value, to: qTo.value } });
  for (const el of [qOn, qFrom, qTo]) el.addEventListener('change', saveQuiet);
  const toggle = (key, def) => { const el = h('input', { type: 'checkbox', checked: s[key] == null ? def : !!s[key] }); el.addEventListener('change', () => save({ [key]: el.checked })); return el; };
  const auto = h('div', { class: 'wp-row' });
  quiet('routines.autostart', {}).then((a) => {
    if (!a?.supported) { auto.append(h('span', { class: 'wp-muted', tx: 'rt.auto.unsupported' })); return; }
    const el = h('input', { type: 'checkbox', checked: !!a.on });
    el.addEventListener('change', async () => { await call('routines.autostart', { on: el.checked }); });
    auto.append(h('label', { class: 'rt-chk' }, el, h('span', { tx: 'rt.auto.label' })));
  });
  card.append(
    h('label', { class: 'rt-chk' }, qOn, h('span', { tx: 'rt.quiet.label' })),
    h('div', { class: 'rt-grid' }, lbl('rt.quiet.from', qFrom), lbl('rt.quiet.to', qTo)),
    h('p', { class: 'wp-muted', tx: 'rt.quiet.help' }),
    h('label', { class: 'rt-chk' }, toggle('catchUp', true), h('span', { tx: 'rt.set.catchUp' })),
    h('label', { class: 'rt-chk' }, toggle('proactive', true), h('span', { tx: 'rt.set.proactive' })),
    auto);
  return card;
}

/** Start with the system: asked once, the first time the person opens Rotinas or saves a routine. */
async function askAutostartOnce() {
  const a = await quiet('routines.autostart', {});
  if (!a?.supported || a.asked || a.on) return;
  const yes = await ask({ title: t('rt.auto.title'), text: t('rt.auto.text'), yes: t('rt.auto.yes') });
  if (yes) await call('routines.autostart', { on: true }); else await quiet('routines.autostart.dismiss', {});
}

/* ---------- the screen ---------- */

function routineRow(r, go) {
  const st = r.state || {};
  const status = st.running ? t('rt.running') : !r.enabled ? t('rt.paused') : st.nextRun ? t('rt.next', { when: fmtDateTime(st.nextRun) }) : st.nextPoll ? t('rt.watching') : t('rt.waiting');
  const sw = h('input', { type: 'checkbox', checked: r.enabled, 'aria-label': t('rt.on') });
  sw.addEventListener('change', async () => { await call('routines.toggle', { id: r.id, enabled: sw.checked }); refresh(); });
  return h('div', { class: 'wp-item rt-row' },
    h('label', { class: 'rt-sw' }, sw),
    h('button', { type: 'button', class: 'rt-main', on: { click: () => go({ edit: r }) } },
      h('b', { text: r.name }), h('span', { class: 'wp-muted', text: describeTrigger(r.trigger) }),
      h('span', { class: 'wp-muted rt-meta' }, h('span', { text: status }),
        st.lastRun ? h('span', { class: st.lastOk === false ? 'rt-fail' : 'rt-ok', text: ` · ${t(st.lastOk === false ? 'rt.lastFail' : 'rt.lastOk', { when: fmtDateTime(st.lastRun) })}` }) : null)),
    h('div', { class: 'rt-acts' },
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', title: t('rt.runNow'), 'aria-label': t('rt.runNow'), on: { click: async () => { const x = await call('routines.run', { id: r.id }, { timeout: 120000 }); if (x?.run) notify({ title: r.name, body: t(x.run.ok ? 'rt.run.ok' : 'rt.run.fail'), tone: x.run.ok ? 'ok' : 'bad' }); refresh(); } } }, icon('play')),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', title: t('rt.history'), 'aria-label': t('rt.history'), on: { click: () => go({ tab: 'history', id: r.id }) } }, icon('replay')),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', title: t('rt.remove'), 'aria-label': t('rt.remove'), on: { click: async () => { if (await ask({ title: t('rt.removeQ', { name: r.name }), text: t('rt.removeText'), yes: t('rt.remove') })) { await call('routines.remove', { id: r.id }); refresh(); } } } }, icon('trash'))));
}

function templateCard(tpl) {
  const k = `rt.tpl.${tpl.id}`;
  return h('div', { class: 'wp-card rt-tpl' },
    h('b', { text: has(`${k}.t`) ? t(`${k}.t`) : tpl.id }),
    h('p', { class: 'wp-muted', text: has(`${k}.d`) ? t(`${k}.d`) : '' }),
    h('span', { class: 'wp-muted rt-meta', text: describeTrigger(tpl.def.trigger, []) }),
    h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: () => useTemplate(tpl) } }, h('span', { tx: 'rt.use' })));
}

async function templatesTab(host, area) {
  const tp = await loadTemplates();
  if (!tp) return;
  let cur = area || tp.profile || 'home';
  const grid = h('div', { class: 'rt-tpls' });
  const chips = h('div', { class: 'mk-ranges', role: 'group', ta: 'rt.areas' });
  const paint = () => {
    clear(chips).append(...AREAS.map((a) => h('button', { type: 'button', class: 'mk-chip', 'aria-pressed': String(a === cur), tx: `rt.area.${a}`, on: { click: () => { cur = a; paint(); } } })));
    clear(grid).append(...tp.templates.filter((x) => x.area === cur).map(templateCard));
  };
  host.append(chips, grid);
  paint();
}

function build(host, ctx, opts = {}) {
  ensureCss();
  let state = { tab: opts.tab || 'mine', edit: opts.edit || null, id: opts.id, area: opts.area };
  const root = h('div', { class: 'wp rt-panel' });
  host.append(root);
  const go = (o) => { state = { tab: o.tab || (o.edit ? state.tab : 'mine'), edit: o.edit || null, id: o.id, area: o.area }; paint(); };
  const words = h('input', { class: 'wp-in', tp: 'rt.words.ph', 'aria-label': t('rt.words.label') });
  const fromWords = async () => {
    const text = words.value.trim();
    if (!text) return;
    const r = await call('routines.fromText', { text, lang: locale() }, { timeout: 90000 });
    if (!r) return;
    if (r.understood === false) { notify({ title: t('rt.words.no'), body: t('rt.words.noBody'), tone: 'warn' }); return; }
    words.value = '';
    if (r.draft) go({ edit: { ...r.draft, needs: r.needs } });
    else { notify({ title: t('rt.created', { name: r.routine.name }), body: describeTrigger(r.routine.trigger), tone: 'ok' }); await refresh(); askAutostartOnce(); }
  };
  words.addEventListener('keydown', (e) => { if (e.key === 'Enter') fromWords(); });
  const importFile = () => {
    const f = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    f.addEventListener('change', async () => {
      const file = f.files?.[0];
      f.remove();
      if (!file) return;
      try { const r = await call('routines.import', { data: JSON.parse(await file.text()) }); if (r?.routines) { notify({ title: t('rt.imported', { n: r.routines.length }), body: t('rt.importedBody'), tone: 'ok' }); refresh(); } } catch { notify({ title: t('rt.badFile'), tone: 'bad' }); }
    });
    document.body.append(f);
    f.click();
  };
  const exportAll = async () => { const r = await call('routines.export', {}); if (r) saveText('hivedesk-routines.json', JSON.stringify(r, null, 2)); };
  const paint = () => {
    clear(root);
    if (state.edit) { editor(root, state.edit, () => go({ tab: 'mine' })); return; }
    const paused = !!cache.settings?.paused;
    root.append(
      ...[h('div', { class: 'wp-row' }, h('div', { class: 'wp-grow' }, words), h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: fromWords } }, icon('wand'), h('span', { tx: 'rt.words.go' }))),
      h('p', { class: 'wp-muted', tx: 'rt.words.help' }),
      h('div', { class: 'wp-row' },
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => go({ edit: { name: '', trigger: { type: 'time', at: '08:00' }, actions: [{ type: 'notify', title: '', text: '' }] } }) } }, icon('plus'), h('span', { tx: 'rt.new' })),
        h('button', { type: 'button', class: `btn btn-sm ${paused ? 'btn-primary' : 'btn-quiet'}`, on: { click: async () => { await call('routines.settings', { paused: !paused }); refresh(); } } }, icon(paused ? 'play' : 'pause'), h('span', { tx: paused ? 'rt.resumeAll' : 'rt.pauseAll' })),
        h('span', { class: 'wp-grow' }),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: importFile } }, icon('upload'), h('span', { tx: 'rt.import' })),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: exportAll } }, icon('download'), h('span', { tx: 'rt.export' }))),
      paused ? h('p', { class: 'rt-needs', tx: 'rt.pausedAll' }) : null,
      h('div', { class: 'wp-tabs', role: 'tablist' }, ['mine', 'templates', 'history', 'cost'].map((k) => h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(k === state.tab), tx: `rt.tab.${k}`, on: { click: () => go({ tab: k }) } })))].filter((x) => x != null && x !== false));
    const body = h('div', { class: 'wp-list' });
    root.append(body);
    if (state.tab === 'mine') {
      if (!cache.routines.length) {
        body.append(h('p', { class: 'wp-empty', tx: 'rt.empty' }));
        loadTemplates().then((tp) => { if (tp) body.append(h('h3', { tx: 'rt.examples' }), h('div', { class: 'rt-tpls' }, tp.examples.map((id) => tp.templates.find((x) => x.id === id)).filter(Boolean).map(templateCard))); });
      } else body.append(...cache.routines.map((r) => routineRow(r, go)));
      body.append(settingsCard());
    } else if (state.tab === 'templates') templatesTab(body, state.area);
    else if (state.tab === 'history') historyTab(body, state.id || cache.routines[0]?.id);
    else costTab(body);
  };
  const onChange = () => { if (!state.edit) paint(); };
  listeners.add(onChange);
  ctx?.onDispose?.(() => listeners.delete(onChange));
  ctx?.onDispose?.(onLocale(() => { if (!state.edit) paint(); }));
  paint();
  refresh();
  if (!opts.edit) askAutostartOnce();
}

export function open(opts = {}) { return openPanel('routines', opts); }

/* ---------- chat ---------- */

/** "Quando o dolar passar de 6 me avisa", "every monday at 9 send me...", "create a routine that ..." */
export function looksLikeRoutine(text) {
  const s = String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (s.length < 8 || s.length > 600) return false;
  if (/\b(rotina|routine|automati[sz]|automacao|automation|rutina|automatiza)\b/.test(s)) return true;
  const when = /\b(quando|sempre que|toda vez que|se o|se a|when|whenever|every time|if the|cuando|siempre que|lorsque|quand|wenn|sobald|quando|ogni volta)\b/.test(s);
  const tell = /\b(me avis|avise|me alert|me notifi|me manda|manda|notify me|alert me|tell me|let me know|ping me|avisame|avisa|preven|benachrichtig|avvisami|send me)\w*/.test(s);
  const every = /\b(todo dia|toda (segunda|terca|quarta|quinta|sexta)|todas as|a cada|every (day|morning|monday|tuesday|wednesday|thursday|friday|week|hour)|cada (dia|hora|semana)|ogni giorno|chaque jour|jeden tag)\b/.test(s);
  return (when && tell) || (every && tell && /\b(cotacao|preco|dolar|bitcoin|btc|price|rsi|clima|tempo|weather|resumo|summary|noticias|news|planilha|sheet|relatorio|report)\b/.test(s));
}

async function routeRoutine({ text, chat }) {
  if (!looksLikeRoutine(text)) return false;
  const r = await quiet('routines.fromText', { text, lang: locale() }, 90000);
  if (!r || r.understood === false) return false;
  await chat.addUser?.(text);
  if (r.draft) await chat.addAssistant({ content: t('rt.chat.draft', { list: r.needs.map((n) => t(`rt.need.${n}`)).join(', ') }), world: [{ kind: 'routine', draft: r.draft, needs: r.needs }] });
  else {
    await chat.addAssistant({ content: t('rt.chat.made', { name: r.routine.name, when: describeTrigger(r.routine.trigger) }), world: [{ kind: 'routine', routine: r.routine }] });
    refresh();
    askAutostartOnce();
  }
  return true;
}

function routineCard(c) {
  ensureCss();
  const sec = h('section', { class: 'und-card rt-card', dataset: { kind: 'routine' } });
  if (c.draft) {
    sec.append(h('h4', { class: 'und-ct', text: c.draft.name || t('rt.draft') }), h('p', { class: 'und-line', text: describeTrigger(c.draft.trigger) }),
      h('p', { class: 'und-m', text: t('rt.needs', { list: (c.needs || []).map((n) => t(`rt.need.${n}`)).join(', ') }) }),
      h('div', { class: 'und-acts' }, h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'rt.finish', on: { click: () => open({ edit: { ...c.draft, needs: c.needs } }) } })));
    return sec;
  }
  const r = c.routine || {};
  const live = cache.routines.find((x) => x.id === r.id) || r;
  sec.append(...[h('h4', { class: 'und-ct' }, icon('clock'), h('span', { text: ` ${live.name}` })),
    h('p', { class: 'und-line', text: describeTrigger(live.trigger) }),
    live.conditions ? h('p', { class: 'und-m', text: condLine(live.conditions) }) : null,
    h('ul', { class: 'und-list' }, (live.actions || []).map((a) => h('li', { text: actionLine(a) }))),
    live.state?.nextRun ? h('p', { class: 'und-m', text: t('rt.next', { when: fmtDateTime(live.state.nextRun) }) }) : null,
    h('div', { class: 'und-acts' },
      h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'rt.edit', on: { click: () => open({ edit: live }) } }),
      h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'rt.test', on: { click: async () => { const x = await call('routines.dryRun', { id: live.id }, { timeout: 120000 }); if (x?.run) notify({ title: live.name, body: (x.run.steps || []).map((s) => s.text || s.error || '').filter(Boolean).join('\n').slice(0, 300) || t(x.run.ok ? 'rt.run.ok' : 'rt.run.fail'), tone: x.run.ok ? 'ok' : 'bad' }); } } }),
      h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'rt.pause', on: { click: async (e) => { await call('routines.toggle', { id: live.id, enabled: false }); e.target.disabled = true; refresh(); } } }))].filter((x) => x != null && x !== false));
  return sec;
}

function suggestCard(c) {
  ensureCss();
  const sec = h('section', { class: 'und-card rt-card', dataset: { kind: 'routine-suggest' } });
  sec.append(h('h4', { class: 'und-ct' }, icon('loop'), h('span', { tx: 'rt.sug.title' })),
    h('p', { class: 'und-line', text: t('rt.sug.text', { when: describeTrigger(c.routine?.trigger || {}) }) }),
    h('div', { class: 'und-acts' },
      h('button', { type: 'button', class: 'cx-btn cx-btn-s', tx: 'rt.sug.yes', on: { click: async () => {
        const r = await call('routines.create', { routine: { ...c.routine, name: c.routine.name || t('rt.sug.title'), lang: locale() } });
        if (r?.routine) { sec.replaceWith(routineCard({ routine: r.routine })); refresh(); askAutostartOnce(); }
      } } }),
      h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'rt.sug.edit', on: { click: () => open({ edit: c.routine }) } }),
      h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'rt.sug.no', on: { click: async () => { await quiet('routines.suggest.dismiss', { key: c.key }); sec.remove(); } } })));
  return sec;
}

/** Example cards on the chat start screen, picked by profile, each with "Use this". */
function routineExamples() {
  const box = h('div', { class: 'rt-start', hidden: true });
  loadTemplates().then((tp) => {
    if (!tp || cache.routines.length > 3) return;
    const list = tp.examples.slice(0, 3).map((id) => tp.templates.find((x) => x.id === id)).filter(Boolean);
    if (!list.length) return;
    box.append(h('p', { class: 'rt-start-h' }, icon('clock'), h('span', { tx: 'rt.start' })), h('div', { class: 'rt-start-l' }, list.map((tpl) => h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s rt-start-b', on: { click: () => useTemplate(tpl) } },
      h('span', { text: t(`rt.tpl.${tpl.id}.t`) }), h('b', { tx: 'rt.use' })))),
    h('button', { type: 'button', class: 'cx-btn cx-btn-q cx-btn-s', tx: 'rt.seeAll', on: { click: () => open({ tab: 'templates' }) } }));
    box.hidden = false;
  });
  return box;
}

/* ---------- live notices ---------- */

function speak(text) {
  if (!text) return;
  try { if (globalThis.hivedeskVoice?.say) { globalThis.hivedeskVoice.say(text); return; } } catch { /* the browser voice below */ }
  try { const u = new SpeechSynthesisUtterance(text); u.lang = locale(); speechSynthesis.speak(u); } catch { /* no voice here */ }
}

function onNotice(d) {
  const acts = [];
  acts.push({ label: t('rt.n.open'), primary: true, run: () => { if (d.file?.id) window.open(net.withToken(`/api/files/file?id=${encodeURIComponent(d.file.id)}`), '_blank', 'noopener'); else if (d.routineId) open({ tab: 'history', id: d.routineId }); else open(); } });
  if ((d.actions || []).includes('snooze')) acts.push({ label: t('rt.n.snooze'), run: () => call('routines.snooze', { title: d.title, text: d.text, minutes: 10 }) });
  notify({ title: d.title || t('rt.title'), body: d.text || '', actions: acts, key: d.id ? `rt-${d.id}` : undefined });
}

function firstWeekTip() {
  let first = 0;
  try { first = Number(localStorage.getItem(FIRST_SEEN)) || 0; if (!first) { first = Date.now(); localStorage.setItem(FIRST_SEEN, String(first)); } } catch { return; }
  setTimeout(async () => {
    const r = await refresh();
    if (r.settings?.tipSeen || r.routines.length || Date.now() - first > WEEK || Date.now() - first < 10 * 60e3) return;
    notify({ title: t('rt.tip.title'), body: t('rt.tip.body'), sticky: true, actions: [{ label: t('rt.tip.go'), primary: true, run: () => open({ tab: 'templates' }) }] });
    quiet('routines.settings', { tipSeen: true });
  }, 20000);
}

let installed = false;
export function install() {
  if (installed) return;
  installed = true;
  definePanel({ id: 'routines', titleKey: 'rt.title', icon: 'clock', size: [880, 640], css: '/routines/routines.css', build });
  registerCardView('routine', routineCard);
  registerCardView('routine-suggest', suggestCard);
  ensureCss();
  net.on('live', (f) => {
    const d = f?.data || {};
    if (f?.type === 'routines.notify') onNotice(d);
    else if (f?.type === 'routines.speak') speak(d.text);
    else if (f?.type === 'live.hotkey' && d.id === 'routines') open(d.routineId ? { tab: 'history', id: d.routineId } : {});
    else if (f?.type === 'live.hotkey' && d.id === 'newChat') { globalThis.hivedeskChat?.setMode?.('chat'); globalThis.hivedeskChat?.chat?.newChat?.(); }
    else if (f?.type === 'routines.changed' || f?.type === 'routines.settings' || f?.type === 'routines.ran') refresh();
    else if (f?.type === 'routines.open' && d.target) { if (/^https?:/.test(d.target)) window.open(d.target, '_blank', 'noopener'); else notify({ title: t('rt.title'), body: d.target }); }
    else if (f?.type === 'routines.suggest' && d.routine) notify({ title: t('rt.sug.title'), body: t('rt.sug.text', { when: describeTrigger(d.routine.trigger) }), actions: [{ label: t('rt.sug.yes'), primary: true, run: async () => { await call('routines.create', { routine: d.routine }); refresh(); } }, { label: t('rt.sug.no'), run: () => quiet('routines.suggest.dismiss', { key: d.key }) }] });
  });
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('rt.title'), label: t('rt.title'), icon: 'clock', chat: true, run: () => open() },
    { group: t('rt.title'), label: t('rt.tab.templates'), icon: 'clock', chat: true, run: () => open({ tab: 'templates' }) },
    { group: t('rt.title'), label: t(cache.settings?.paused ? 'rt.resumeAll' : 'rt.pauseAll'), icon: 'pause', chat: true, run: async () => { await call('routines.settings', { paused: !cache.settings?.paused }); refresh(); } }
  ]);
  globalThis.hivedeskChat?.addFeatures?.({ route: routeRoutine, routineExamples, routines: (o) => open(o) });
  globalThis.hivedeskRoutines = { open, refresh, describeTrigger, fromTemplate };
  refresh();
  firstWeekTip();
}
