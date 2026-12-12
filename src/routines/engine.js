// The routines engine: what runs by itself in the background ("todo dia as 10h me manda o preco do BTC",
// "me avisa se o dolar passar de 6 reais"). A routine is { trigger, conditions, actions, options }; the engine
// knows when time triggers are due (clock, cron, interval, sunrise and sunset), polls value, page, feed and
// connector triggers at their own pace, receives event triggers (PC, phone, files, location, chains, the AI
// world), checks the conditions with memory of the last value, runs the actions with retries and backoff,
// catches up runs missed while the computer was off, holds notifications in quiet hours, keeps a history with
// logs and outputs, and a cost view. It knows nothing about the network or the model: value readers
// (`sources.read`) and action runners (`actions[type]`) are given by the plug-in, so tests use fakes and a
// fixed clock (`now`). Saved in <home>/routines/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { nextTime, missedRuns, inWindow } from './time.js';
import { evaluate } from './conditions.js';
import { cleanRoutine, TIME_TRIGGERS, POLL_TRIGGERS } from './schema.js';

export { cleanRoutine };
const HISTORY_MAX = 60;
const fail = (code, message) => Object.assign(new Error(message), { code });

export const DEFAULT_SETTINGS = Object.freeze({ paused: false, quiet: { on: false, from: '22:00', to: '07:00' }, catchUp: true, proactive: true, firstSeen: 0 });

/** Fills {{name}} with values; unknown names stay empty. */
export function render(text, vars = {}) {
  return String(text ?? '').replace(/\{\{\s*([a-zA-Z_.]+)\s*\}\}/g, (_, k) => {
    const v = k.split('.').reduce((o, p) => (o == null ? o : o[p]), vars);
    if (v == null) return '';
    return typeof v === 'number' ? String(Math.round(v * 1e6) / 1e6) : String(v);
  });
}

/**
 * @param {{
 *   home?: string|null, now?: () => number, tz?: () => string|undefined,
 *   sources?: { read: (source: object, ctx: object) => Promise<{ value?: number|null, text?: string, label?: string, unit?: string, at?: string, source?: string, items?: object[] }> },
 *   actions?: Record<string, (action: object, ctx: object) => Promise<{ text?: string, file?: object, output?: any, model?: boolean }>>,
 *   place?: () => Promise<{ lat: number, lon: number } | null>,
 *   live?: (type: string, data: object) => void, log?: (line: string) => void, tickMs?: number, autoStart?: boolean
 * }} o
 */
export function createRoutines(o = {}) {
  const now = o.now || Date.now;
  const tz = () => (o.tz ? o.tz() : undefined);
  const dir = o.home ? path.join(o.home, 'routines') : null;
  const live = (type, data) => { try { o.live?.(type, data); } catch { /* no viewers */ } };
  const log = o.log || (() => {});
  const actions = o.actions || {};
  let routines = new Map();
  let state = {}; // id -> { lastRun, nextRun, nextPoll, memory, retry, runs, fails, totalMs, cpuMs, model, lastOk }
  let settings = { ...DEFAULT_SETTINGS, quiet: { ...DEFAULT_SETTINGS.quiet } };
  let held = []; // notifications held in quiet hours
  const history = new Map();
  const running = new Set();
  let lastAlive = 0;

  const file = (n) => path.join(dir, n);
  const readJson = (n, d) => { if (!dir) return d; try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch { return d; } };
  const writeJson = (n, v) => {
    if (!dir) return;
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${file(n)}.tmp`, JSON.stringify(v, null, 1)); fs.renameSync(`${file(n)}.tmp`, file(n)); } catch (err) { log(`routines: could not save ${n}: ${err.message}`); }
  };
  if (dir) {
    for (const r of readJson('routines.json', [])) { try { const c = cleanRoutine(r); routines.set(c.id, c); } catch { /* a broken entry is dropped */ } }
    state = readJson('state.json', {});
    settings = { ...settings, ...readJson('settings.json', {}) };
    held = readJson('held.json', []);
    lastAlive = Number(readJson('alive.json', {}).at) || 0;
    try {
      for (const f of fs.readdirSync(file('runs'))) {
        if (!f.endsWith('.jsonl')) continue;
        const lines = fs.readFileSync(path.join(file('runs'), f), 'utf8').trim().split('\n').filter(Boolean).slice(-HISTORY_MAX);
        history.set(f.slice(0, -6), lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
      }
    } catch { /* no history yet */ }
  }
  if (!settings.firstSeen) settings.firstSeen = now();
  const saveRoutines = () => writeJson('routines.json', [...routines.values()]);
  let stateTimer = null;
  const saveState = () => {
    if (!dir || stateTimer) return;
    stateTimer = setTimeout(() => { stateTimer = null; writeJson('state.json', state); writeJson('alive.json', { at: now() }); }, 200);
    stateTimer.unref?.();
  };
  const st = (id) => (state[id] ||= { lastRun: 0, nextRun: null, nextPoll: null, memory: {}, runs: 0, fails: 0, totalMs: 0, cpuMs: 0, model: 0, retry: null });

  function appendRun(id, run) {
    const list = history.get(id) || [];
    list.push(run);
    while (list.length > HISTORY_MAX) list.shift();
    history.set(id, list);
    if (!dir) return;
    try {
      fs.mkdirSync(file('runs'), { recursive: true });
      const f = path.join(file('runs'), `${id}.jsonl`);
      fs.appendFileSync(f, `${JSON.stringify(run)}\n`);
      if (fs.statSync(f).size > 400_000) fs.writeFileSync(f, `${list.map((x) => JSON.stringify(x)).join('\n')}\n`);
    } catch { /* history is best effort */ }
  }

  async function placeOf() { try { return (await o.place?.()) || null; } catch { return null; } }

  /** Plans the next time of a time trigger and the next poll of a polled one. */
  async function plan(r, from = now()) {
    const s = st(r.id);
    const tr = r.trigger;
    if (TIME_TRIGGERS.has(tr.type)) s.nextRun = nextTime(tr, from, { tz: tz(), lastRun: tr.type === 'interval' ? 0 : s.lastRun, place: tr.type === 'sun' ? (tr.place || await placeOf()) : undefined });
    else s.nextRun = null;
    if (POLL_TRIGGERS.has(tr.type)) s.nextPoll = s.nextPoll && s.nextPoll > from ? s.nextPoll : from + (tr.firstDelayMs ?? 1000);
    else s.nextPoll = null;
  }

  const view = (r) => {
    const s = st(r.id);
    return { ...r, state: { lastRun: s.lastRun || null, nextRun: s.nextRun, nextPoll: s.nextPoll, lastOk: s.lastOk ?? null, runs: s.runs, fails: s.fails, running: running.has(r.id), retryAt: s.retry?.at || null, memory: s.memory } };
  };
  const changed = (id) => live('routines.changed', { id });

  function quietNow() { return !!settings.quiet?.on && inWindow(now(), settings.quiet.from, settings.quiet.to, tz()); }

  /**
   * Runs a routine once: conditions, then actions. payload: what the trigger saw ({ value, text, items, label, ... }).
   * @returns {Promise<object>} the run record
   */
  async function execute(r, payload = {}, how = {}) {
    const s = st(r.id);
    const started = now();
    const cpu0 = typeof process !== 'undefined' && process.cpuUsage ? process.cpuUsage() : null;
    const run = { id: crypto.randomBytes(5).toString('hex'), routineId: r.id, at: new Date(started).toISOString(), trigger: { type: r.trigger.type, ...(payload.value != null ? { value: payload.value } : {}), ...(payload.label ? { label: payload.label } : {}), ...(payload.text ? { text: String(payload.text).slice(0, 300) } : {}) }, dryRun: !!how.dryRun, caughtUp: !!how.caughtUp, missed: how.missed || 0, attempt: how.attempt || 0, steps: [], ok: false };
    const ctxCond = { value: payload.value, text: payload.text, memory: s.memory, now: started, tz: tz() };
    const cond = evaluate(r.conditions, ctxCond);
    run.why = cond.why;
    if (!how.dryRun && payload.value !== undefined) s.memory.last = payload.value;
    else if (!how.dryRun && payload.text !== undefined && r.trigger.type !== 'event') s.memory.last = payload.text;
    if (!cond.ok && !how.force) {
      run.skipped = 'conditions';
      run.ok = true;
      run.ms = now() - started;
      if (!how.quietSkip) appendRun(r.id, run);
      saveState();
      return run;
    }
    const vars = {
      ...payload, routine: r.name, value: payload.value, label: payload.label || '', unit: payload.unit || '', source: payload.source || '',
      date: new Date(started).toLocaleDateString(r.lang || 'pt-BR', { timeZone: tz() }), time: new Date(started).toLocaleTimeString(r.lang || 'pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: tz() }),
      missed: how.missed || 0, output: payload.output ?? ''
    };
    let ok = true;
    let modelUsed = 0;
    for (const a of r.actions) {
      const t0 = now();
      const step = { type: a.type, ok: false };
      try {
        if (a.type === 'control' && !r.options?.permissions?.control) throw fail('forbidden', 'PC control is not allowed for this routine. Allow it in the routine options.');
        const fn = actions[a.type];
        if (!fn) throw fail('unsupported', `no action "${a.type}" on this computer`);
        const res = await fn(a, { routine: r, vars, payload, dryRun: !!how.dryRun, quiet: quietNow() && !r.options?.urgent, hold: (n) => { held.push({ ...n, routineId: r.id, at: now() }); writeJson('held.json', held); }, render: (x) => render(x, vars), now: started, attempt: how.attempt || 0 });
        step.ok = true;
        if (res?.text) step.text = String(res.text).slice(0, 4000);
        if (res?.file) step.file = res.file;
        if (res?.held) step.held = true;
        if (res?.model) modelUsed += 1;
        vars.output = res?.text ?? vars.output;
        vars[`step${run.steps.length + 1}`] = res?.text ?? '';
      } catch (err) {
        ok = false;
        step.error = String(err?.message || err).slice(0, 400);
        step.code = err?.code || 'failed';
      }
      step.ms = now() - t0;
      run.steps.push(step);
      if (!ok && !a.continueOnError) break;
    }
    run.ok = ok;
    run.ms = now() - started;
    if (cpu0) { const d = process.cpuUsage(cpu0); run.cpuMs = Math.round((d.user + d.system) / 1000); }
    run.model = modelUsed;
    if (!how.dryRun) {
      s.lastRun = started;
      s.runs += 1;
      s.totalMs += run.ms;
      s.cpuMs += run.cpuMs || 0;
      s.model += modelUsed;
      s.lastOk = ok;
      if (ok) {
        s.retry = null;
        if (payload.value !== undefined) s.memory.notified = payload.value;
        s.memory.notifiedAt = started;
      } else {
        s.fails += 1;
        const max = r.options?.retries ?? 2;
        const attempt = (how.attempt || 0) + 1;
        if (attempt <= max) {
          const wait = Math.min(3600e3, (r.options?.backoffMs ?? 60e3) * 2 ** (attempt - 1));
          s.retry = { at: started + wait, attempt, payload };
          run.retryAt = new Date(started + wait).toISOString();
        } else s.retry = null;
      }
      appendRun(r.id, run);
      saveState();
      live('routines.ran', { id: r.id, run });
      // chains: "when routine A finishes, run B"
      if (!how.chainDepth || how.chainDepth < 5) setTimeoutSafe(() => fireEvent('chain', { routineId: r.id, ok, output: vars.output }, (how.chainDepth || 0) + 1), 0);
    }
    return run;
  }

  const setTimeoutSafe = (fn, ms) => { const t = setTimeout(() => { Promise.resolve().then(fn).catch((err) => log(`routines: ${err.message}`)); }, ms); t.unref?.(); return t; };

  async function guarded(r, payload, how) {
    if (running.has(r.id)) return null;
    running.add(r.id);
    changed(r.id);
    try { return await execute(r, payload, how); } catch (err) { log(`routine ${r.id} failed: ${err.message}`); return null; } finally { running.delete(r.id); changed(r.id); }
  }

  /** Reads the value of a polled or value trigger. */
  async function readTrigger(r) {
    if (!o.sources?.read) throw fail('unsupported', 'no value sources');
    return o.sources.read(r.trigger.source || r.trigger, { routine: r, memory: st(r.id).memory, now: now() });
  }

  /** One pass: due time triggers, polls, retries, held notifications. Safe to call often. */
  async function tick() {
    if (settings.paused) return [];
    const t = now();
    const done = [];
    if (held.length && !quietNow() && actions.notifyDigest) {
      const list = held.splice(0);
      writeJson('held.json', held);
      try { await actions.notifyDigest({ items: list }, { now: t }); } catch (err) { log(`routines: digest failed: ${err.message}`); }
    }
    for (const r of routines.values()) {
      if (!r.enabled) continue;
      const s = st(r.id);
      if (s.retry && s.retry.at <= t) {
        const rt = s.retry;
        s.retry = null;
        done.push(guarded(r, rt.payload, { attempt: rt.attempt }));
        continue;
      }
      if (TIME_TRIGGERS.has(r.trigger.type) && s.nextRun != null && s.nextRun <= t) {
        const due = s.nextRun;
        const late = t - due;
        const missed = late > 10 * 60e3 ? missedRuns(r.trigger, due - 1, t, { tz: tz() }) : 0;
        if (r.trigger.type === 'once') { s.nextRun = null; } else await plan(r, t);
        if (missed > 0 && (r.options?.catchUp === false || settings.catchUp === false)) {
          appendRun(r.id, { id: crypto.randomBytes(5).toString('hex'), routineId: r.id, at: new Date(t).toISOString(), trigger: { type: r.trigger.type }, skipped: 'missed', missed, ok: true, steps: [] });
          continue;
        }
        let payload = {};
        if (r.trigger.source) { try { payload = await readTrigger(r); } catch (err) { payload = { error: err.code || 'failed', text: '' }; } }
        done.push(guarded(r, payload, { caughtUp: missed > 0, missed }));
        if (r.trigger.type === 'once') { r.enabled = false; saveRoutines(); }
        continue;
      }
      if (POLL_TRIGGERS.has(r.trigger.type) && s.nextPoll != null && s.nextPoll <= t) {
        s.nextPoll = t + r.trigger.everyMs;
        done.push((async () => {
          let payload;
          try { payload = await readTrigger(r); } catch (err) {
            s.lastError = { code: err.code || 'failed', at: t, message: String(err.message || err).slice(0, 200) };
            return null;
          }
          s.lastError = null;
          if (payload?.skip) { if (payload.value !== undefined) s.memory.last = payload.value; return null; }
          return guarded(r, payload, { quietSkip: true });
        })());
      }
    }
    saveState();
    return (await Promise.all(done)).filter(Boolean);
  }

  /** An event from outside: pc.*, phone.*, file, location, chain, world.*, mcp.* */
  async function fireEvent(name, data = {}, chainDepth = 0) {
    if (settings.paused) return [];
    const out = [];
    for (const r of routines.values()) {
      if (!r.enabled) continue;
      const tr = r.trigger;
      let hit = false;
      let payload = { ...data, text: data.text ?? '' };
      if (name === 'chain' && tr.type === 'chain') hit = tr.after === data.routineId && (tr.on === 'any' || (tr.on === 'fail' ? !data.ok : data.ok)) && data.routineId !== r.id;
      else if (tr.type === 'pc' && name === `pc.${tr.event}`) hit = !tr.app || String(data.app || '').toLowerCase().includes(String(tr.app).toLowerCase());
      else if (tr.type === 'phone' && name === `phone.${tr.event}`) hit = !tr.match || JSON.stringify(data).toLowerCase().includes(String(tr.match).toLowerCase());
      else if (tr.type === 'file' && name === 'file') hit = String(data.dir || '') === String(tr.path || data.dir) && (!tr.pattern || globMatch(tr.pattern, data.name)) && (!tr.on || tr.on === data.on);
      else if (tr.type === 'location' && name === 'location') hit = data.routineId === r.id && data.on === (tr.on || 'enter');
      else if (tr.type === 'world' && name.startsWith('world.')) hit = (!tr.event || name === `world.${tr.event}`) && (!tr.match || String(data.text || '').toLowerCase().includes(String(tr.match).toLowerCase()));
      else if (tr.type === 'event' && name === tr.name) hit = true;
      if (!hit) continue;
      if (name === 'file') payload = { ...payload, text: data.name, label: data.name, file: data.path };
      out.push(guarded(r, payload, { chainDepth }));
    }
    return (await Promise.all(out)).filter(Boolean);
  }

  function globMatch(pattern, name) {
    const re = new RegExp(`^${String(pattern).split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
    return re.test(String(name || ''));
  }

  let timer = null;
  /** Catch-up of runs missed while the computer was off, then the clock. */
  async function start() {
    const t = now();
    const offFor = lastAlive ? t - lastAlive : 0;
    for (const r of routines.values()) {
      const s = st(r.id);
      if (!r.enabled) { s.nextRun = null; continue; }
      if (TIME_TRIGGERS.has(r.trigger.type) && s.nextRun != null && s.nextRun <= t) {
        // left due: tick() runs it once with caughtUp and the number missed
        continue;
      }
      await plan(r, t);
    }
    saveState();
    if (o.autoStart !== false && !timer) {
      timer = setInterval(() => { tick().catch((err) => log(`routines tick: ${err.message}`)); writeJson('alive.json', { at: now() }); }, o.tickMs || 20e3);
      timer.unref?.();
    }
    const runs = await tick();
    return { offFor, caughtUp: runs.filter((x) => x.caughtUp).length };
  }

  function stop() { if (timer) clearInterval(timer); timer = null; if (stateTimer) { clearTimeout(stateTimer); stateTimer = null; } writeJson('state.json', state); writeJson('alive.json', { at: now() }); }

  async function create(def) {
    const r = cleanRoutine({ ...def, id: undefined, createdAt: now() });
    routines.set(r.id, r);
    await plan(r);
    saveRoutines();
    saveState();
    changed(r.id);
    return view(r);
  }

  async function update(id, patch = {}) {
    const old = routines.get(id);
    if (!old) throw fail('not_found', 'no such routine');
    const r = cleanRoutine({ ...old, ...patch, id, createdAt: old.createdAt, updatedAt: now() });
    routines.set(id, r);
    const s = st(id);
    if (JSON.stringify(old.trigger) !== JSON.stringify(r.trigger)) { s.nextPoll = null; s.memory = {}; }
    if (r.enabled) await plan(r); else { s.nextRun = null; s.nextPoll = null; }
    saveRoutines();
    saveState();
    changed(id);
    return view(r);
  }

  function remove(id) {
    const had = routines.delete(id);
    delete state[id];
    history.delete(id);
    if (dir) { try { fs.rmSync(path.join(file('runs'), `${id}.jsonl`), { force: true }); } catch { /* gone */ } }
    saveRoutines();
    saveState();
    changed(id);
    return had;
  }

  /** Runs now (the "Run now" button) or a dry run of a saved routine or a draft: real readings, no side effects. */
  async function runNow(id, { dryRun = false } = {}) {
    const r = routines.get(id);
    if (!r) throw fail('not_found', 'no such routine');
    let payload = {};
    if (r.trigger.source || POLL_TRIGGERS.has(r.trigger.type)) { try { payload = await readTrigger(r); } catch (err) { payload = { error: err.code || 'failed' }; } }
    return guarded(r, payload, { dryRun, force: !dryRun }) || { busy: true };
  }

  async function dryRun(def) {
    const r = def.id && routines.get(def.id) ? routines.get(def.id) : cleanRoutine({ ...def, id: 'draft' });
    let payload = {};
    let readError = null;
    if (r.trigger.source || POLL_TRIGGERS.has(r.trigger.type)) { try { payload = await readTrigger(r); } catch (err) { readError = { code: err.code || 'failed', message: String(err.message || err).slice(0, 200) }; } }
    const run = await execute(r, payload, { dryRun: true });
    const next = TIME_TRIGGERS.has(r.trigger.type) ? nextTime(r.trigger, now(), { tz: tz(), place: r.trigger.type === 'sun' ? (r.trigger.place || await placeOf()) : undefined }) : null;
    return { ...run, reading: payload, readError, next };
  }

  function cost(id) {
    const ids = id ? [id] : [...routines.keys()];
    const rows = ids.filter((x) => routines.has(x)).map((x) => {
      const s = st(x);
      const r = routines.get(x);
      return { id: x, name: r.name, runs: s.runs, fails: s.fails, totalMs: s.totalMs, avgMs: s.runs ? Math.round(s.totalMs / s.runs) : 0, cpuMs: s.cpuMs, model: s.model, polls: POLL_TRIGGERS.has(r.trigger.type) ? Math.round(86400e3 / r.trigger.everyMs) : 0 };
    });
    return { rows, total: rows.reduce((a, b) => ({ runs: a.runs + b.runs, totalMs: a.totalMs + b.totalMs, cpuMs: a.cpuMs + b.cpuMs, model: a.model + b.model, polls: a.polls + b.polls }), { runs: 0, totalMs: 0, cpuMs: 0, model: 0, polls: 0 }) };
  }

  function exportAll(ids) {
    const list = [...routines.values()].filter((r) => !ids?.length || ids.includes(r.id)).map(({ id, createdAt, updatedAt, ...r }) => r);
    return { format: 'hivedesk.routines', version: 1, exportedAt: new Date(now()).toISOString(), routines: list };
  }

  async function importAll(data) {
    const doc = typeof data === 'string' ? JSON.parse(data) : data;
    if (!doc || doc.format !== 'hivedesk.routines' || !Array.isArray(doc.routines)) throw fail('bad_request', 'this is not a routines file');
    const out = [];
    for (const r of doc.routines.slice(0, 200)) {
      // imported PC control never keeps its permission: the person allows it again here
      const def = { ...r, options: { ...(r.options || {}), permissions: { ...(r.options?.permissions || {}), control: false } } };
      try { out.push(await create(def)); } catch (err) { out.push({ error: err.message, name: r?.name || '' }); }
    }
    return out;
  }

  return {
    create, update, remove, runNow, dryRun, tick, start, stop, cost, exportAll, importAll,
    event: (name, data) => fireEvent(String(name), data || {}),
    list: () => [...routines.values()].map(view),
    get: (id) => (routines.has(id) ? view(routines.get(id)) : null),
    history: (id, n = 30) => (history.get(id) || []).slice(-n).reverse(),
    settings: () => ({ ...settings, quiet: { ...settings.quiet }, quietNow: quietNow(), held: held.length }),
    setSettings(p = {}) {
      if (typeof p.paused === 'boolean') settings.paused = p.paused;
      if (typeof p.catchUp === 'boolean') settings.catchUp = p.catchUp;
      if (typeof p.proactive === 'boolean') settings.proactive = p.proactive;
      if (p.quiet && typeof p.quiet === 'object') {
        const hhmm = (x, d) => (/^\d{1,2}:\d{2}$/.test(String(x || '')) ? String(x).padStart(5, '0') : d);
        settings.quiet = { on: p.quiet.on === undefined ? settings.quiet.on : !!p.quiet.on, from: hhmm(p.quiet.from, settings.quiet.from), to: hhmm(p.quiet.to, settings.quiet.to) };
      }
      if (p.tipSeen) settings.tipSeen = now();
      writeJson('settings.json', settings);
      live('routines.settings', this.settings());
      return this.settings();
    },
    quietNow
  };
}
