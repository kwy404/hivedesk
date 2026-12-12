// Overnight queue: the person leaves a list of tasks at night and the assistant works through them on this
// computer, one by one, in the order of the list, then leaves a morning report with every result.
//   - "ask" tasks are answered by the local chat model (write, plan, summarize, research from what it knows);
//   - "computer" tasks use computer control (src/control) only when the person allowed it for the night; nobody
//     is awake to say yes, so every step that cannot be undone (send, delete, pay, install) is refused and the task
//     is left for the morning with what was done so far.
// Before each task the battery, wall power and temperature are read (src/absurd/power.js); when they do not allow
// heavy work the queue waits, and gives up for the night after `waitMs`, saying why in the report.
// State: <home>/absurd/overnight.json (tasks and settings); each run: <home>/absurd/overnight/<ov_id>/ (item.json,
// report.md).
import fs from 'node:fs';
import { AbsurdError, itemStore, jsonFile, newId, str, clamp, langName, langOf } from './common.js';
import { powerAllows } from './power.js';
import path from 'node:path';

const DEFAULTS = { tasks: [], settings: { at: null, minBattery: 30, needPlugged: true, maxTempC: 85, allowControl: false, lang: 'en' }, lastAutoDay: null };
const MAX_TASKS = 40;

const hhmm = (s) => (typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : null);
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

/**
 * @param {{ home: string, ask?: Function|null, control?: { runGoal: Function }|null, power?: () => Promise<object>,
 *   check?: (text: string) => { blocked: boolean }, live?: Function, now?: () => number, tickMs?: number,
 *   waitMs?: number, recheckMs?: number, sleep?: (ms: number, signal?: AbortSignal) => Promise<void> }} o
 */
export function createOvernight(o) {
  const state = jsonFile(path.join(o.home, 'absurd', 'overnight.json'), DEFAULTS);
  const runs = itemStore(o.home, 'overnight', 'ov');
  const live = o.live || (() => {});
  const now = o.now || Date.now;
  const power = o.power || (async () => ({ battery: null, plugged: null, tempC: null, idle: null }));
  const sleep = o.sleep || ((ms, signal) => new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  }));
  let running = null; // { runId, ctrl, taskId }

  const view = () => {
    const s = state.get();
    return { tasks: s.tasks, settings: s.settings, running: running ? { runId: running.runId, taskId: running.taskId, waiting: running.waiting || null } : null, runs: runs.list().slice(0, 10).map(summary) };
  };
  const summary = (r) => ({ id: r.id, created: r.created, ended: r.ended || null, state: r.state, done: r.counts?.done || 0, failed: r.counts?.failed || 0, skipped: r.counts?.skipped || 0, summary: r.summary || '' });

  function add({ text, kind } = {}) {
    const t = str(text, 2000).trim();
    if (!t) throw new AbsurdError('bad_request', 'write the task first');
    const c = o.check?.(t);
    if (c?.blocked) return { refused: true, rule: c.rule, key: c.key };
    const s = state.get();
    if (s.tasks.filter((x) => x.state === 'waiting').length >= MAX_TASKS) throw new AbsurdError('bad_request', `at most ${MAX_TASKS} tasks a night`);
    const task = { id: newId('ot'), text: t, kind: kind === 'computer' ? 'computer' : 'ask', state: 'waiting', added: now() };
    s.tasks.push(task);
    state.set({ tasks: s.tasks });
    live('overnight.changed', {});
    return { task };
  }

  function remove({ id }) {
    const s = state.get();
    if (running?.taskId === id) throw new AbsurdError('busy', 'this task is running now');
    const tasks = s.tasks.filter((t) => t.id !== id);
    state.set({ tasks });
    live('overnight.changed', {});
    return { removed: tasks.length !== s.tasks.length };
  }

  function move({ id, to }) {
    const s = state.get();
    const i = s.tasks.findIndex((t) => t.id === id);
    if (i < 0) throw new AbsurdError('not_found', 'no such task');
    const [t] = s.tasks.splice(i, 1);
    s.tasks.splice(clamp(to, 0, s.tasks.length, s.tasks.length), 0, t);
    state.set({ tasks: s.tasks });
    live('overnight.changed', {});
    return { tasks: s.tasks };
  }

  function clearDone() {
    const s = state.get();
    const tasks = s.tasks.filter((t) => t.state === 'waiting' || t.state === 'running');
    state.set({ tasks });
    live('overnight.changed', {});
    return { removed: s.tasks.length - tasks.length };
  }

  function settings(p = {}) {
    const s = state.get().settings;
    const next = { ...s };
    if ('at' in p) next.at = p.at === null || p.at === '' ? null : hhmm(p.at) || s.at;
    if ('minBattery' in p) next.minBattery = clamp(p.minBattery, 5, 95, s.minBattery);
    if ('maxTempC' in p) next.maxTempC = clamp(p.maxTempC, 50, 100, s.maxTempC);
    if ('needPlugged' in p) next.needPlugged = p.needPlugged === true;
    if ('allowControl' in p) next.allowControl = p.allowControl === true;
    if ('lang' in p) next.lang = langOf(p.lang);
    state.set({ settings: next });
    live('overnight.changed', {});
    return { settings: next };
  }

  function patchTask(id, patch) {
    const s = state.get();
    const t = s.tasks.find((x) => x.id === id);
    if (!t) return null;
    Object.assign(t, patch);
    state.set({ tasks: s.tasks });
    live('overnight.task', { id, ...patch });
    return t;
  }

  /** Waits until power and temperature allow work; false when it gave up or was stopped. */
  async function powerGate(run, ctrl, st) {
    const t0 = now();
    for (;;) {
      const p = await power().catch(() => ({}));
      const g = powerAllows(p, st);
      run.power = { ...p, checked: g.checked };
      if (g.ok) { if (running) running.waiting = null; return { ok: true }; }
      if (running) running.waiting = g.reason;
      live('overnight.waiting', { runId: run.id, reason: g.reason, power: p });
      if (now() - t0 >= (o.waitMs ?? 30 * 60_000) || ctrl.signal.aborted) return { ok: false, reason: g.reason };
      await sleep(o.recheckMs ?? 60_000, ctrl.signal);
      if (ctrl.signal.aborted) return { ok: false, reason: 'stopped' };
    }
  }

  async function doTask(task, st, ctrl) {
    if (task.kind === 'computer') {
      if (!st.allowControl) return { state: 'skipped', error: 'not_allowed', result: '' };
      if (!o.control?.runGoal) return { state: 'skipped', error: 'unavailable', result: '' };
      const steps = [];
      const r = await o.control.runGoal({
        goal: task.text, signal: ctrl.signal,
        onStep: (s) => { if (s?.phase === 'act' && s.action?.say) steps.push(String(s.action.say).slice(0, 200)); },
        // Nobody is awake to say yes: a step that cannot be undone is refused and waits for the morning.
        confirm: async () => false
      });
      const said = steps.slice(-12).map((x) => `- ${x}`).join('\n');
      if (r?.done) return { state: 'done', result: said || 'Done.' };
      if (r?.stoppedBy === 'refused') return { state: 'needs_you', error: 'needs_you', result: said };
      return { state: 'failed', error: r?.stoppedBy || 'failed', result: said };
    }
    if (!o.ask) return { state: 'skipped', error: 'no_model', result: '' };
    const r = await o.ask({
      system: `You are working through the person's overnight task list on their computer while they sleep. Do the task completely and well, in ${langName(st.lang)}, as the final result they will read in the morning. No questions back: when something is unclear, choose the most sensible reading and say which in one line at the start.`,
      user: task.text, maxTokens: 900, temperature: 0.5, signal: ctrl.signal
    });
    if (!r.text) return { state: 'failed', error: 'empty', result: '' };
    return { state: 'done', result: r.text };
  }

  async function morningSummary(run, tasks, st, ctrl) {
    const lines = tasks.map((t, i) => `${i + 1}. [${t.state}] ${t.text}${t.result ? `\n   ${t.result.replace(/\s+/g, ' ').slice(0, 400)}` : ''}`);
    let text = '';
    if (o.ask && tasks.some((t) => t.state === 'done')) {
      try {
        const r = await o.ask({
          system: `Write a short good morning summary (3 to 5 sentences, ${langName(st.lang)}, plain words) of what was done overnight from this list. Mention anything that waits for the person. No headings.`,
          user: lines.join('\n'), maxTokens: 260, temperature: 0.4, signal: ctrl.signal
        });
        text = r.text;
      } catch { text = ''; }
    }
    if (!text) {
      const c = run.counts;
      text = `${c.done} of ${tasks.length} tasks done${c.failed ? `, ${c.failed} failed` : ''}${c.skipped ? `, ${c.skipped} left for you` : ''}.`;
    }
    return text;
  }

  function reportMarkdown(run, tasks) {
    const d = new Date(run.created);
    const out = [`# Morning report (${d.toLocaleDateString()})`, '', run.summary, ''];
    if (run.stoppedFor) out.push(`The queue stopped early: ${run.stoppedFor}.`, '');
    tasks.forEach((t, i) => {
      out.push(`## ${i + 1}. ${t.text.split('\n')[0].slice(0, 120)}`, '', `State: ${t.state}${t.error ? ` (${t.error})` : ''}${t.startedAt ? `. Started ${new Date(t.startedAt).toLocaleTimeString()}, finished ${new Date(t.endedAt || t.startedAt).toLocaleTimeString()}` : ''}.`, '');
      if (t.result) out.push(t.result, '');
    });
    const p = run.power || {};
    out.push('---', `Checked before each task: ${(p.checked || []).join(', ') || 'nothing this computer reports'}${p.battery !== null && p.battery !== undefined ? `; battery ${p.battery}%` : ''}${p.tempC !== null && p.tempC !== undefined ? `; ${p.tempC} C` : ''}.`);
    return out.join('\n');
  }

  async function execute(run, ctrl) {
    const st = state.get().settings;
    const order = state.get().tasks.filter((t) => t.state === 'waiting').map((t) => t.id);
    const done = [];
    for (const id of order) {
      if (ctrl.signal.aborted) break;
      const g = await powerGate(run, ctrl, st);
      if (!g.ok) { run.stoppedFor = g.reason; break; }
      const task = state.get().tasks.find((t) => t.id === id);
      if (!task || task.state !== 'waiting') continue;
      running.taskId = id;
      patchTask(id, { state: 'running', startedAt: now(), runId: run.id });
      let res;
      try { res = await doTask(task, st, ctrl); } catch (err) {
        res = ctrl.signal.aborted ? { state: 'waiting', error: null, result: '' } : { state: 'failed', error: err.code || 'failed', result: String(err.message || err).slice(0, 300) };
      }
      if (ctrl.signal.aborted && res.state !== 'done') { patchTask(id, { state: 'waiting', startedAt: null, runId: null }); break; }
      const t = patchTask(id, { state: res.state, result: res.result, error: res.error || null, endedAt: now() });
      if (t) {
        fs.writeFileSync(runs.file(run.id, `${id}.md`), `# ${t.text}\n\n${res.result || ''}\n`);
        done.push(t);
      }
    }
    running.taskId = null;
    run.counts = { done: done.filter((t) => t.state === 'done').length, failed: done.filter((t) => t.state === 'failed').length, skipped: done.filter((t) => t.state !== 'done' && t.state !== 'failed').length };
    run.tasks = done.map((t) => ({ id: t.id, text: t.text, kind: t.kind, state: t.state, error: t.error, startedAt: t.startedAt, endedAt: t.endedAt }));
    run.summary = await morningSummary(run, done, st, ctrl);
    run.ended = now();
    run.state = ctrl.signal.aborted ? 'stopped' : 'done';
    fs.writeFileSync(runs.file(run.id, 'report.md'), reportMarkdown(run, done));
    runs.save(run);
  }

  function start({ auto = false } = {}) {
    if (running) return { started: false, runId: running.runId, running: true };
    const waiting = state.get().tasks.filter((t) => t.state === 'waiting');
    if (!waiting.length) throw new AbsurdError('bad_request', 'the list has no waiting tasks');
    const run = runs.create({ state: 'running', auto, total: waiting.length });
    const ctrl = new AbortController();
    running = { runId: run.id, ctrl, taskId: null };
    live('overnight.started', { runId: run.id, total: waiting.length });
    const p = execute(run, ctrl).catch((err) => {
      run.state = 'failed'; run.error = String(err.message || err); run.ended = now(); runs.save(run);
    }).finally(() => {
      running = null;
      live('overnight.done', { runId: run.id, state: run.state, summary: run.summary || '', counts: run.counts || null });
    });
    return { started: true, runId: run.id, promise: p };
  }

  function stop() {
    if (!running) return { stopped: false };
    running.ctrl.abort();
    return { stopped: true };
  }

  function report({ runId } = {}) {
    const r = runId ? runs.must(runId, 'report') : runs.list().find((x) => x.state !== 'running');
    if (!r) throw new AbsurdError('not_found', 'no morning report yet');
    let markdown = '';
    try { markdown = fs.readFileSync(runs.file(r.id, 'report.md'), 'utf8'); } catch { /* still running */ }
    const results = (r.tasks || []).map((t) => {
      let text = '';
      try { text = fs.readFileSync(runs.file(r.id, `${t.id}.md`), 'utf8'); } catch { /* none */ }
      return { ...t, result: text.replace(/^# .*\n\n/, '').trim() };
    });
    return { run: r, results, markdown };
  }

  /** The night start: at the chosen time, once a day, when tasks are waiting. */
  function tick() {
    const s = state.get();
    const at = s.settings.at;
    if (!at || running) return false;
    const d = new Date(now());
    const cur = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (cur < at || s.lastAutoDay === dayKey(d)) return false;
    if (!s.tasks.some((t) => t.state === 'waiting')) return false;
    state.set({ lastAutoDay: dayKey(d) });
    start({ auto: true });
    return true;
  }
  const timer = o.tickMs === 0 ? null : setInterval(() => { try { tick(); } catch { /* next tick */ } }, o.tickMs || 30_000);
  timer?.unref?.();

  // A run cut by a closed app leaves its task "running": put it back in the queue.
  {
    const s = state.get();
    if (s.tasks.some((t) => t.state === 'running')) state.set({ tasks: s.tasks.map((t) => (t.state === 'running' ? { ...t, state: 'waiting', startedAt: null } : t)) });
  }

  return { view, add, remove, move, clearDone, settings, start, stop, report, tick, close: () => { clearInterval(timer); running?.ctrl.abort(); } };
}
