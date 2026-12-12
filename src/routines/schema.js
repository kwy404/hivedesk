// The shape of a routine, checked and cleaned before it is saved (from the chat model, the parser, the editor
// or an imported file). Unknown fields are dropped, numbers are bounded, strings are cut.
//
// { id, name, enabled, lang, area, createdAt, updatedAt,
//   trigger: one of
//     { type: 'time', at: 'HH:MM', days?: [0..6] }        { type: 'once', at: ms }        { type: 'cron', expr }
//     { type: 'interval', everyMs }                         { type: 'sun', event: 'sunrise'|'sunset', offsetMin?, place? }
//     { type: 'value', source, everyMs }                    { type: 'page', url, everyMs, mode: 'change'|'contains', text?, selector? }
//     { type: 'feed', url, everyMs }                        { type: 'mcp', server, tool, args, everyMs }
//     { type: 'file', path, pattern?, on?: 'add'|'change' } { type: 'location', place: { name, lat, lon, radiusM }, on: 'enter'|'leave' }
//     { type: 'pc', event: 'login'|'idle'|'battery_low'|'usb'|'app_open'|'app_close'|'download_done', app?, idleMin?, pct? }
//     { type: 'phone', event: 'charging'|'wifi'|'notification'|'unplugged', match? }
//     { type: 'chain', after: routineId, on: 'success'|'fail'|'any' }   { type: 'world', event?, match? }   { type: 'manual' }
//     time triggers may carry a `source` too: its value is read when they fire ("todo dia as 10h o preco do BTC")
//   conditions: null | condition tree (src/routines/conditions.js)
//   actions: [{ type, ...params, continueOnError? }] (1..10)
//   options: { retries, backoffMs, catchUp, quiet, urgent, permissions: { control, script, webhook }, timeoutMs } }
// Value sources: { kind: 'quote', symbol } | { kind: 'indicator', symbol, name, range } | { kind: 'weather', field, place? }
//   | { kind: 'page', url, pattern?, near? } | { kind: 'convert', from, to }
import crypto from 'node:crypto';

export const TIME_TRIGGERS = new Set(['time', 'once', 'cron', 'interval', 'sun']);
export const POLL_TRIGGERS = new Set(['value', 'page', 'feed', 'mcp']);
export const EVENT_TRIGGERS = new Set(['file', 'location', 'pc', 'phone', 'chain', 'world', 'manual', 'event']);
export const TRIGGER_TYPES = new Set([...TIME_TRIGGERS, ...POLL_TRIGGERS, ...EVENT_TRIGGERS]);
export const ACTION_TYPES = new Set(['notify', 'speak', 'ask', 'quote', 'report', 'sheet', 'image', 'video', 'music', 'dev', 'control', 'mcp', 'webhook', 'script', 'mission', 'chirp', 'open', 'routine']);
export const PC_EVENTS = new Set(['login', 'idle', 'battery_low', 'usb', 'app_open', 'app_close', 'download_done', 'unlock']);
export const PHONE_EVENTS = new Set(['charging', 'unplugged', 'wifi', 'notification', 'battery_low']);
export const SOURCE_KINDS = new Set(['quote', 'indicator', 'weather', 'page', 'convert', 'feed']);

const fail = (msg) => Object.assign(new Error(msg), { code: 'bad_request' });
const str = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n);
const clampNum = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const url = (v) => {
  const s = str(v, 2000).trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) throw fail('the address must start with http:// or https://');
  return s;
};
const hhmm = (v) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || ''));
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw fail('a time is HH:MM');
  return `${m[1].padStart(2, '0')}:${m[2]}`;
};
const MIN_POLL = 60e3;

export function cleanSource(s) {
  if (!s || typeof s !== 'object') return null;
  if (!SOURCE_KINDS.has(s.kind)) throw fail(`unknown value source ${s.kind}`);
  const out = { kind: s.kind };
  if (s.symbol) out.symbol = str(s.symbol, 40).trim();
  if (s.kind === 'quote' || s.kind === 'indicator') { if (!out.symbol) throw fail('a price needs a symbol'); }
  if (s.kind === 'indicator') { out.name = str(s.name || 'rsi', 20).toLowerCase(); out.range = ['1m', '3m', '6m', '1y'].includes(s.range) ? s.range : '6m'; }
  if (s.kind === 'weather') { out.field = ['temp', 'rainChance', 'rain', 'wind', 'aqi', 'feels', 'min', 'max'].includes(s.field) ? s.field : 'temp'; if (s.place) out.place = str(s.place, 80); if (s.day) out.day = s.day === 'tomorrow' ? 'tomorrow' : 'today'; }
  if (s.kind === 'page' || s.kind === 'feed') { out.url = url(s.url); if (!out.url) throw fail('a page needs its address'); if (s.pattern) out.pattern = str(s.pattern, 200); if (s.near) out.near = str(s.near, 80); }
  if (s.kind === 'convert') { out.from = str(s.from, 6).toUpperCase(); out.to = str(s.to, 6).toUpperCase(); out.amount = clampNum(s.amount, 0, 1e12, 1); }
  return out;
}

export function cleanTrigger(t) {
  if (!t || !TRIGGER_TYPES.has(t.type)) throw fail(`unknown trigger ${t?.type}`);
  const out = { type: t.type };
  switch (t.type) {
    case 'time': out.at = hhmm(t.at || '08:00'); if (Array.isArray(t.days) && t.days.length) out.days = [...new Set(t.days.map(Number).filter((d) => d >= 0 && d <= 6))].sort(); break;
    case 'once': out.at = clampNum(t.at, 0, 8e15, 0); if (!out.at) throw fail('a one time routine needs a date'); break;
    case 'cron': out.expr = str(t.expr, 80).trim(); break;
    case 'interval': out.everyMs = clampNum(t.everyMs, MIN_POLL, 31 * 86400e3, 3600e3); break;
    case 'sun': out.event = t.event === 'sunset' ? 'sunset' : 'sunrise'; out.offsetMin = clampNum(t.offsetMin, -180, 180, 0); if (t.place && Number.isFinite(Number(t.place.lat))) out.place = { lat: Number(t.place.lat), lon: Number(t.place.lon), name: str(t.place.name, 80) }; break;
    case 'value': out.everyMs = clampNum(t.everyMs, MIN_POLL, 86400e3, 5 * 60e3); break;
    case 'page': out.url = url(t.url); if (!out.url) throw fail('a page needs its address'); out.everyMs = clampNum(t.everyMs, 5 * MIN_POLL, 7 * 86400e3, 3600e3); out.mode = t.mode === 'contains' ? 'contains' : 'change'; if (t.text) out.text = str(t.text, 200); if (t.selector) out.selector = str(t.selector, 120); break;
    case 'feed': out.url = url(t.url); out.everyMs = clampNum(t.everyMs, 5 * MIN_POLL, 7 * 86400e3, 3600e3); if (!out.url) throw fail('a feed needs its address'); break;
    case 'mcp': out.server = str(t.server, 80); out.tool = str(t.tool, 80); out.args = t.args && typeof t.args === 'object' ? JSON.parse(JSON.stringify(t.args).slice(0, 4000)) : {}; out.everyMs = clampNum(t.everyMs, 5 * MIN_POLL, 7 * 86400e3, 15 * MIN_POLL); if (!out.server || !out.tool) throw fail('a connector trigger needs a server and a tool'); break;
    case 'file': out.path = str(t.path, 1000); if (t.pattern) out.pattern = str(t.pattern, 80); out.on = t.on === 'change' ? 'change' : 'add'; break;
    case 'location': {
      const p = t.place || {};
      out.place = { name: str(p.name, 80), lat: Number(p.lat), lon: Number(p.lon), radiusM: clampNum(p.radiusM, 50, 50000, 300) };
      out.on = t.on === 'leave' ? 'leave' : 'enter';
      if (t.placeId) out.placeId = str(t.placeId, 40);
      break;
    }
    case 'pc': if (!PC_EVENTS.has(t.event)) throw fail(`unknown PC event ${t.event}`); out.event = t.event; if (t.app) out.app = str(t.app, 80); if (t.event === 'idle') out.idleMin = clampNum(t.idleMin, 1, 600, 10); if (t.event === 'battery_low') out.pct = clampNum(t.pct, 5, 80, 20); break;
    case 'phone': if (!PHONE_EVENTS.has(t.event)) throw fail(`unknown phone event ${t.event}`); out.event = t.event; if (t.match) out.match = str(t.match, 80); break;
    case 'chain': out.after = str(t.after, 40); out.on = ['success', 'fail', 'any'].includes(t.on) ? t.on : 'success'; break;
    case 'world': if (t.event) out.event = str(t.event, 40); if (t.match) out.match = str(t.match, 80); break;
    case 'event': out.name = str(t.name, 60); break;
    default: break;
  }
  if (t.source) out.source = cleanSource(t.source);
  if (t.type === 'value' && !out.source) throw fail('a value trigger needs what to watch');
  if (out.type === 'cron') { if (!/^(@\w+|(\S+\s+){4}\S+)$/.test(out.expr)) throw fail('a cron expression has 5 fields'); }
  return out;
}

function cleanCondition(c, depth = 0) {
  if (!c) return null;
  if (depth > 4) throw fail('conditions nest too deep');
  if (Array.isArray(c)) return cleanCondition({ op: 'and', items: c }, depth);
  if (c.op === 'and' || c.op === 'or') return { op: c.op, items: (c.items || []).slice(0, 12).map((x) => cleanCondition(x, depth + 1)).filter(Boolean) };
  const k = c.kind;
  switch (k) {
    case 'cmp': return { kind: k, op: ['>', '>=', '<', '<=', '==', '!='].includes(c.op) ? c.op : '>', value: Number(c.value) };
    case 'crosses': return { kind: k, dir: c.dir === 'below' ? 'below' : 'above', value: Number(c.value) };
    case 'changed': return { kind: k };
    case 'movedPct': return { kind: k, pct: clampNum(c.pct, 0.01, 1000, 5), dir: ['up', 'down'].includes(c.dir) ? c.dir : 'any', since: c.since === 'last' ? 'last' : 'notified' };
    case 'contains': return { kind: k, text: str(c.text, 120), ...(c.not ? { not: true } : {}) };
    case 'time': return { kind: k, from: hhmm(c.from || '00:00'), to: hhmm(c.to || '23:59') };
    case 'weekday': return { kind: k, days: (c.days || []).map(Number).filter((d) => d >= 0 && d <= 6) };
    case 'not': return { kind: k, item: cleanCondition(c.item, depth + 1) };
    default: throw fail(`unknown condition ${k}`);
  }
}

const ACTION_FIELDS = {
  notify: ['title', 'text', 'phone', 'pc'], speak: ['text', 'voice'], ask: ['prompt', 'notify', 'web'], quote: ['symbols', 'notify'],
  report: ['prompt', 'format', 'name', 'template', 'folder'], sheet: ['path', 'sheet', 'columns', 'values'], image: ['prompt', 'size'], video: ['prompt', 'seconds'], music: ['prompt', 'seconds'],
  dev: ['folder', 'task'], control: ['task', 'app', 'confirm'], mcp: ['server', 'tool', 'args'], webhook: ['url', 'method', 'body', 'headers'],
  script: ['code', 'language'], mission: ['goal'], chirp: ['text', 'as'], open: ['target'], routine: ['id']
};

export function cleanAction(a) {
  if (!a || !ACTION_TYPES.has(a.type)) throw fail(`unknown action ${a?.type}`);
  const out = { type: a.type };
  for (const k of ACTION_FIELDS[a.type] || []) {
    const v = a[k];
    if (v === undefined || v === null) continue;
    if (typeof v === 'boolean' || typeof v === 'number') out[k] = v;
    else if (Array.isArray(v)) out[k] = v.slice(0, 20).map((x) => (typeof x === 'object' ? JSON.parse(JSON.stringify(x).slice(0, 2000)) : str(x, 400)));
    else if (typeof v === 'object') out[k] = JSON.parse(JSON.stringify(v).slice(0, 4000));
    else out[k] = str(v, k === 'code' ? 20000 : k === 'prompt' || k === 'text' || k === 'task' || k === 'goal' || k === 'body' ? 4000 : 400);
  }
  if (a.type === 'webhook') out.url = url(a.url);
  if (a.type === 'webhook' && !out.url) throw fail('a webhook needs an address');
  if (a.continueOnError) out.continueOnError = true;
  return out;
}

/**
 * @param {object} r
 * @returns {object} the clean routine with an id
 */
export function cleanRoutine(r) {
  if (!r || typeof r !== 'object') throw fail('no routine');
  const actions = (Array.isArray(r.actions) ? r.actions : []).slice(0, 10).map(cleanAction);
  if (!actions.length) throw fail('a routine needs at least one action');
  const o = r.options || {};
  return {
    id: /^[a-z0-9-]{4,40}$/.test(String(r.id || '')) ? r.id : `r-${crypto.randomBytes(5).toString('hex')}`,
    name: str(r.name || 'Rotina', 120).trim() || 'Rotina',
    enabled: r.enabled !== false,
    lang: str(r.lang || '', 10),
    area: ['student', 'investor', 'dev', 'creator', 'home', 'other'].includes(r.area) ? r.area : 'other',
    text: str(r.text || '', 400),
    createdAt: Number(r.createdAt) || Date.now(),
    ...(r.updatedAt ? { updatedAt: Number(r.updatedAt) } : {}),
    trigger: cleanTrigger(r.trigger),
    conditions: cleanCondition(r.conditions),
    actions,
    options: {
      retries: clampNum(o.retries, 0, 5, 2), backoffMs: clampNum(o.backoffMs, 5e3, 3600e3, 60e3), catchUp: o.catchUp !== false, urgent: !!o.urgent,
      permissions: { control: !!o.permissions?.control, script: o.permissions?.script !== false, webhook: o.permissions?.webhook !== false }
    },
    ...(r.needs?.length ? { needs: r.needs.slice(0, 5).map((x) => str(x, 40)) } : {})
  };
}
