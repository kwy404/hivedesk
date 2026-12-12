// Matrix missions: the person gives a goal, the assistant plans it into steps and runs them on its own in the
// background with a small team of sub-agents (researcher, writer, coder, reviewer). Steps that do not need each
// other run at the same time. Every mission keeps a task tree, a log, the files it made, its time and the
// resources it used, and can be paused, resumed and cancelled. A reviewer that asks for changes sends the
// reviewed steps back once. Missions and their files live in <home>/matrix/.
import fs from 'node:fs';
import path from 'node:path';
import { makePlan } from './plan.js';
import { runStep } from './agent.js';
import { checkContent } from '../policy/content.js';
import { cutTitle } from '../libs/text.js';

const MAX_LOGS = 600;
const MAX_MISSIONS = 200;
const SAVE_MS = 400;
const FRAME_MS = 250;
const ACTIVE = ['planning', 'running', 'paused'];
/**
 * Time limits, so a mission always ends: a slow or busy model used to keep a mission "planning" or "running"
 * for good. The plan turn falls back to the simple plan, a turn or a step that runs out fails that step with
 * the reason, and the mission ends at its deadline with what is done (partial) or failed with the reason.
 * Paused time does not count for the step and the mission limits.
 */
export const LIMITS = Object.freeze({ planMs: 4 * 60_000, turnMs: 8 * 60_000, stepMs: 12 * 60_000, missionMs: 22 * 60_000 });
const minutes = (ms) => `${Math.max(1, Math.round(ms / 60_000))} min`;

export class MatrixError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/**
 * @param {{ home: string,
 *   turn: (req: { workerId: string, messages: object[], options: object, signal?: AbortSignal }) => Promise<{ text: string, json?: any, promptTokens?: number, completionTokens?: number }>,
 *   mcp?: { listEnabledTools: Function, callTool: Function } | null,
 *   confirm?: (req: object, x?: { signal?: AbortSignal }) => Promise<boolean>,
 *   control?: { runGoal: Function } | null,
 *   live?: (type: string, data: object) => void, now?: () => number, concurrency?: number, maxRevisions?: number,
 *   maxTurns?: number, memory?: () => number }} o
 */
export function createMissions(o) {
  const dir = path.join(o.home, 'matrix');
  const missionDir = path.join(dir, 'missions');
  const filesDir = path.join(dir, 'files');
  const now = o.now || Date.now;
  const live = (type, data) => { try { o.live?.(type, data); } catch { /* a viewer must not break a mission */ } };
  const memory = o.memory || (() => process.memoryUsage().rss);
  const limits = { ...LIMITS, ...(o.limits || {}) };
  const tickMs = o.tickMs ?? 2000;
  const missions = new Map();
  const runs = new Map(); // id -> { ctrl, paused: Promise|null, release: Function|null }
  const saveTimers = new Map();
  const frameTimers = new Map();
  let seq = 0;

  load();

  function load() {
    let names = [];
    try { names = fs.readdirSync(missionDir).filter((f) => f.endsWith('.json')); } catch { return; }
    for (const f of names) {
      try {
        const m = JSON.parse(fs.readFileSync(path.join(missionDir, f), 'utf8'));
        if (!m?.id || !Array.isArray(m.steps)) continue;
        // A mission that was running when the app closed is not pretended to go on: it waits for a resume.
        if (ACTIVE.includes(m.state)) {
          m.state = 'interrupted';
          for (const s of m.steps) if (s.state === 'running') s.state = 'pending';
          pushLog(m, { kind: 'interrupted', text: 'The app closed while this mission was running. Resume it to continue.' }, false);
        }
        missions.set(m.id, m);
      } catch { /* a broken file is skipped */ }
    }
  }

  function saveNow(m) {
    clearTimeout(saveTimers.get(m.id));
    saveTimers.delete(m.id);
    try {
      fs.mkdirSync(missionDir, { recursive: true });
      const f = path.join(missionDir, `${m.id}.json`);
      fs.writeFileSync(`${f}.tmp`, JSON.stringify(m));
      fs.renameSync(`${f}.tmp`, f);
    } catch { /* the disk is full: the mission goes on in memory */ }
  }
  function save(m) {
    if (saveTimers.has(m.id)) return;
    const t = setTimeout(() => saveNow(m), SAVE_MS);
    t.unref?.();
    saveTimers.set(m.id, t);
  }
  function changed(m, { flush = false } = {}) {
    save(m);
    if (flush) { saveNow(m); sendFrame(m); return; }
    if (frameTimers.has(m.id)) return;
    const t = setTimeout(() => { frameTimers.delete(m.id); sendFrame(m); }, FRAME_MS);
    t.unref?.();
    frameTimers.set(m.id, t);
  }
  function sendFrame(m) {
    clearTimeout(frameTimers.get(m.id));
    frameTimers.delete(m.id);
    live('matrix.mission', summary(m));
  }

  function pushLog(m, e, emit = true) {
    const entry = { ts: now(), ...e, text: String(e.text || '').slice(0, 1000) };
    m.logs.push(entry);
    if (m.logs.length > MAX_LOGS) m.logs.splice(0, m.logs.length - MAX_LOGS);
    if (emit) live('matrix.log', { id: m.id, entry });
  }

  /** A mission for lists and live frames: step outputs shortened, the last log lines only. */
  function summary(m) {
    return {
      id: m.id, goal: m.goal, title: m.title, state: m.state, createdAt: m.createdAt, startedAt: m.startedAt, endedAt: m.endedAt,
      elapsedMs: elapsed(m), scheduleId: m.scheduleId || null, fallbackPlan: !!m.fallbackPlan, error: m.error || null,
      steps: m.steps.map((s) => ({ ...s, output: undefined, preview: String(s.output || '').slice(0, 240), notes: undefined })),
      files: m.files, resources: { ...m.resources }, pending: m.pending || 0, logs: m.logs.slice(-5)
    };
  }
  function elapsed(m) {
    if (!m.startedAt) return 0;
    const end = m.endedAt || now();
    const pausedNow = m.pausedAt ? end - m.pausedAt : 0;
    return Math.max(0, end - m.startedAt - (m.pausedMs || 0) - pausedNow);
  }

  function must(id) {
    const m = missions.get(String(id || ''));
    if (!m) throw new MatrixError('not_found', 'That mission does not exist.');
    return m;
  }

  function trim() {
    if (missions.size <= MAX_MISSIONS) return;
    const old = [...missions.values()].filter((m) => !ACTIVE.includes(m.state)).sort((a, b) => a.createdAt - b.createdAt);
    while (missions.size > MAX_MISSIONS && old.length) removeFiles(old.shift().id);
  }
  function removeFiles(id) {
    missions.delete(id);
    try { fs.rmSync(path.join(missionDir, `${id}.json`), { force: true }); } catch { /* gone */ }
    try { fs.rmSync(path.join(filesDir, id), { recursive: true, force: true }); } catch { /* gone */ }
  }

  /** Waits while the mission is paused; throws when it was cancelled. */
  async function gate(m) {
    const r = runs.get(m.id);
    while (r && r.paused) await r.paused;
    if (r?.ctrl.signal.aborted) throw new MatrixError('cancelled', 'cancelled');
  }

  function writeFiles(m, step, files) {
    const out = [];
    const base = path.join(filesDir, m.id);
    for (const f of files) {
      try {
        fs.mkdirSync(base, { recursive: true });
        let name = f.name;
        // Another step already made a file with that name: keep both.
        const owner = m.files.find((x) => x.name === name);
        if (owner && owner.step !== step.id) name = `${step.id}-${name}`;
        fs.writeFileSync(path.join(base, name), f.content);
        const bytes = Buffer.byteLength(f.content);
        const i = m.files.findIndex((x) => x.name === name);
        const rec = { name, step: step.id, role: step.role, bytes, at: now() };
        if (i >= 0) m.files[i] = rec; else m.files.push(rec);
        out.push(name);
        pushLog(m, { step: step.id, role: step.role, kind: 'file', text: name });
      } catch (err) {
        pushLog(m, { step: step.id, role: step.role, kind: 'error', text: `Could not save ${f.name}: ${err.message}` });
      }
    }
    return out;
  }

  /** Why a turn stopped early, as the step and the mission say it; null when it was not a time limit. */
  function overText(r, step, timedOut, ms) {
    if (r.deadline.signal.aborted) return `the mission reached its time limit (${minutes(limits.missionMs)})`;
    if (step?.ctrl?.signal.aborted) return `the step took longer than its time limit (${minutes(limits.stepMs)})`;
    if (timedOut) return `the model did not answer within ${minutes(ms)}`;
    return null;
  }

  async function turnFor(m, role, messages, options, step = null) {
    const r = runs.get(m.id);
    const ms = role === 'planner' ? limits.planMs : limits.turnMs;
    // One signal for the turn: a cancel, the mission deadline, the step limit or this turn's own limit.
    const ctrl = new AbortController();
    const sources = [r.ctrl.signal, r.deadline.signal, step?.ctrl?.signal].filter(Boolean);
    const stop = () => ctrl.abort();
    for (const x of sources) { if (x.aborted) ctrl.abort(); else x.addEventListener('abort', stop, { once: true }); }
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, ms);
    timer.unref?.();
    let res;
    try {
      // The race makes the limit hold even when a brain does not stop at the abort.
      const stopped = new Promise((_, reject) => { const fail = () => reject(new MatrixError('timeout', 'stopped')); if (ctrl.signal.aborted) fail(); else ctrl.signal.addEventListener('abort', fail, { once: true }); });
      stopped.catch(() => {});
      res = await Promise.race([o.turn({ workerId: `matrix-${role}`, messages, options: { ...options, signal: ctrl.signal }, signal: ctrl.signal }), stopped]);
    } catch (err) {
      if (r.ctrl.signal.aborted) throw err;
      const why = overText(r, step, timedOut, ms);
      if (why) throw new MatrixError('timeout', why);
      throw err;
    } finally {
      clearTimeout(timer);
      for (const x of sources) x.removeEventListener('abort', stop);
    }
    m.resources.turns++;
    m.resources.tokens += (res?.promptTokens || 0) + (res?.completionTokens || 0);
    m.resources.peakMemory = Math.max(m.resources.peakMemory || 0, memory());
    changed(m);
    return res;
  }

  async function runOne(m, step, tools) {
    const r = runs.get(m.id);
    step.state = 'running';
    step.startedAt = now();
    step.attempt = (step.attempt || 0) + 1;
    // The step limit counts the mission's running time (elapsed() leaves pauses out); the tick checks it.
    const own = { ctrl: new AbortController(), from: elapsed(m) };
    r.steps.set(step.id, own);
    const over = new Promise((_, reject) => own.ctrl.signal.addEventListener('abort', () => reject(new MatrixError('timeout', overText(r, own, false, 0) || 'stopped')), { once: true }));
    over.catch(() => {});
    pushLog(m, { step: step.id, role: step.role, kind: 'start', text: step.title });
    changed(m);
    const inputs = step.needs.map((id) => m.steps.find((s) => s.id === id)).filter(Boolean).map((s) => ({ title: s.title, role: s.role, output: s.output, files: s.fileNames }));
    try {
      const res = await Promise.race([runStep({
        goal: m.goal, step, inputs, notes: step.notes || '',
        turn: (messages, options) => turnFor(m, step.role, messages, options, own),
        tools,
        callTool: o.mcp ? (id, args) => {
          m.resources.toolCalls++;
          return o.mcp.callTool(id, args, { signal: r.ctrl.signal, confirm: (req) => ask(m, step, req) });
        } : null,
        computer: o.control ? async (goal) => {
          m.resources.toolCalls++;
          return o.control.runGoal({ goal, signal: r.ctrl.signal, confirm: (action) => ask(m, step, { kind: action.kind || 'other', reason: action.reason || '', title: action.say || action.type, tool: 'computer', args: { type: action.type, target: action.target, text: action.text } }) });
        } : null,
        gate: () => gate(m),
        log: (kind, text, extra) => { pushLog(m, { step: step.id, role: step.role, kind, text, ...(extra?.args ? { args: JSON.stringify(extra.args).slice(0, 300) } : {}) }); changed(m); },
        signal: r.ctrl.signal,
        maxTurns: o.maxTurns
      }), over]);
      step.output = res.output;
      step.fileNames = writeFiles(m, step, res.files);
      step.verdict = res.verdict;
      step.turns = (step.turns || 0) + res.turns;
      step.toolCalls = (step.toolCalls || 0) + res.toolCalls;
      step.state = 'done';
      step.endedAt = now();
      pushLog(m, { step: step.id, role: step.role, kind: 'done', text: res.output.slice(0, 200) });
    } catch (err) {
      step.endedAt = now();
      if (r.ctrl.signal.aborted || err?.code === 'cancelled') { step.state = 'cancelled'; throw err; }
      step.state = 'failed';
      step.error = String(err?.message || err).slice(0, 500);
      pushLog(m, { step: step.id, role: step.role, kind: 'error', text: step.error });
    } finally {
      r.steps.delete(step.id);
    }
    changed(m);
  }

  async function ask(m, step, req) {
    m.pending = (m.pending || 0) + 1;
    step.state = 'waiting';
    pushLog(m, { step: step.id, role: step.role, kind: 'ask', text: `${req.title || req.tool}: ${req.reason || ''}` });
    changed(m, { flush: true });
    try {
      const yes = o.confirm ? await o.confirm({ ...req, missionId: m.id, missionTitle: m.title, stepId: step.id, stepTitle: step.title, role: step.role }, { signal: runs.get(m.id)?.ctrl.signal }) : false;
      pushLog(m, { step: step.id, role: step.role, kind: yes ? 'allowed' : 'refused', text: req.title || req.tool || '' });
      return yes;
    } finally {
      m.pending--;
      if (step.state === 'waiting') step.state = 'running';
      changed(m);
    }
  }

  /** Sends the steps a reviewer asked to change back, once per reviewer step. */
  function revise(m, reviewer) {
    const max = o.maxRevisions ?? 1;
    if (reviewer.verdict !== 'revise' || (reviewer.revisions || 0) >= max) return false;
    reviewer.revisions = (reviewer.revisions || 0) + 1;
    const targets = reviewer.needs.map((id) => m.steps.find((s) => s.id === id)).filter((s) => s && s.role !== 'reviewer');
    if (!targets.length) return false;
    for (const s of targets) { s.state = 'pending'; s.notes = String(reviewer.output || '').slice(0, 3000); }
    reviewer.state = 'pending';
    pushLog(m, { step: reviewer.id, role: 'reviewer', kind: 'revise', text: `Sent back: ${targets.map((s) => s.title).join(', ')}` });
    return true;
  }

  async function execute(m) {
    const r = runs.get(m.id);
    try {
      if (!m.steps.length) {
        m.state = 'planning';
        changed(m, { flush: true });
        pushLog(m, { kind: 'plan', text: 'Planning the steps' });
        const plan = await makePlan({ goal: m.goal, turn: (messages, options) => turnFor(m, 'planner', messages, options), signal: r.ctrl.signal });
        if (r.deadline.signal.aborted) throw new MatrixError('timeout', overText(r, null, false, 0));
        m.title = plan.title || m.title;
        m.fallbackPlan = plan.fallback;
        m.steps = plan.steps.map((s) => ({ ...s, state: 'pending', output: '', fileNames: [], turns: 0, toolCalls: 0 }));
        pushLog(m, { kind: 'plan', text: `${m.steps.length} steps${plan.fallback ? ' (a simple plan: the model did not give one)' : ''}` });
      }
      m.state = r.paused ? 'paused' : 'running';
      changed(m, { flush: true });
      let tools = [];
      if (o.mcp) { try { tools = await o.mcp.listEnabledTools(); } catch { tools = []; } }
      const limit = Math.max(1, Math.min(4, o.concurrency ?? 2));
      const active = new Map();
      for (;;) {
        await gate(m);
        for (const s of m.steps) {
          if (s.state === 'pending' && r.deadline.signal.aborted) {
            s.state = 'skipped';
            pushLog(m, { step: s.id, role: s.role, kind: 'skipped', text: overText(r, null, false, 0) });
            changed(m);
            continue;
          }
          if (s.state !== 'pending' || active.size >= limit) continue;
          const deps = s.needs.map((id) => m.steps.find((x) => x.id === id));
          if (deps.some((d) => d && ['failed', 'skipped', 'cancelled'].includes(d.state))) {
            s.state = 'skipped';
            pushLog(m, { step: s.id, role: s.role, kind: 'skipped', text: 'A step it needs did not finish.' });
            changed(m);
            continue;
          }
          if (deps.every((d) => !d || d.state === 'done')) {
            const p = runOne(m, s, tools).finally(() => active.delete(s.id));
            active.set(s.id, p);
          }
        }
        if (!active.size) {
          const reviewer = m.steps.find((s) => s.role === 'reviewer' && s.state === 'done' && s.verdict === 'revise' && (s.revisions || 0) < (o.maxRevisions ?? 1));
          if (reviewer && revise(m, reviewer)) continue;
          break;
        }
        await Promise.race(active.values());
      }
      const failed = m.steps.filter((s) => s.state === 'failed' || s.state === 'skipped');
      const done = m.steps.filter((s) => s.state === 'done');
      // Some steps done is still a result (marked partial); nothing done is a failure.
      m.state = done.length ? 'done' : 'failed';
      m.partial = failed.length > 0 && done.length > 0;
      if (!done.length) m.error = (r.deadline.signal.aborted ? overText(r, null, false, 0) : null) || failed[0]?.error || 'No step finished.';
      const last = [...m.steps].reverse().find((s) => s.state === 'done' && s.role !== 'reviewer') || done[done.length - 1];
      m.summary = String(last?.output || '').slice(0, 4000);
      pushLog(m, { kind: m.state, text: m.state === 'done' ? `${done.length} of ${m.steps.length} steps done${m.files.length ? `, ${m.files.length} files` : ''}` : m.error });
    } catch (err) {
      if (r.ctrl.signal.aborted || err?.code === 'cancelled') {
        m.state = 'cancelled';
        for (const s of m.steps) if (['pending', 'running', 'waiting'].includes(s.state)) s.state = 'cancelled';
        pushLog(m, { kind: 'cancelled', text: 'Cancelled' });
      } else {
        m.state = 'failed';
        m.error = String(err?.message || err).slice(0, 500);
        pushLog(m, { kind: 'failed', text: m.error });
      }
    } finally {
      clearInterval(r.tick);
      if (m.pausedAt) { m.pausedMs = (m.pausedMs || 0) + (now() - m.pausedAt); m.pausedAt = null; }
      m.endedAt = now();
      runs.delete(m.id);
      changed(m, { flush: true });
      live('matrix.ended', { id: m.id, state: m.state, title: m.title, files: m.files.length });
    }
  }

  function launch(m) {
    m.endedAt = null;
    const r = { ctrl: new AbortController(), deadline: new AbortController(), steps: new Map(), paused: null, release: null, from: elapsed(m), tick: null };
    runs.set(m.id, r);
    // The limits are checked on a clock that ignores pauses (a resumed mission gets its full time again).
    r.tick = setInterval(() => {
      if (r.paused) return;
      const t = elapsed(m);
      if (!r.deadline.signal.aborted && t - r.from >= limits.missionMs) {
        pushLog(m, { kind: 'error', text: overText({ deadline: { signal: { aborted: true } } }, null, false, 0) });
        r.deadline.abort();
        for (const st of r.steps.values()) st.ctrl.abort();
      }
      for (const st of r.steps.values()) if (!st.ctrl.signal.aborted && t - st.from >= limits.stepMs) st.ctrl.abort();
    }, tickMs);
    r.tick.unref?.();
    execute(m).catch(() => { /* reported in the mission */ });
  }

  return {
    /**
     * Starts a mission in the background.
     * @param {{ goal: string, scheduleId?: string }} d
     */
    start(d = {}) {
      const goal = String(d.goal || '').trim().slice(0, 4000);
      if (!goal) throw new MatrixError('bad_request', 'Say what the mission should do.');
      const verdict = checkContent(goal, { kind: 'text' });
      if (verdict.blocked) throw Object.assign(new MatrixError('refused', verdict.message), { rule: verdict.rule });
      const t = now();
      const id = `m${t.toString(36)}${(++seq).toString(36)}`;
      const m = {
        id, goal, title: cutTitle(goal, 80), state: 'planning', createdAt: t, startedAt: t, endedAt: null, pausedMs: 0, pausedAt: null,
        scheduleId: d.scheduleId || null, steps: [], logs: [], files: [], resources: { turns: 0, tokens: 0, toolCalls: 0, peakMemory: 0 }, pending: 0
      };
      missions.set(id, m);
      trim();
      pushLog(m, { kind: 'start', text: goal.slice(0, 300) });
      launch(m);
      return summary(m);
    },
    pause(id) {
      const m = must(id);
      const r = runs.get(m.id);
      if (!r || r.paused) return summary(m);
      r.paused = new Promise((res) => { r.release = res; });
      m.state = 'paused';
      m.pausedAt = now();
      pushLog(m, { kind: 'paused', text: 'Paused: the steps in progress stop after their current turn.' });
      changed(m, { flush: true });
      return summary(m);
    },
    resume(id) {
      const m = must(id);
      const r = runs.get(m.id);
      if (r?.paused) {
        const release = r.release;
        r.paused = null;
        r.release = null;
        if (m.pausedAt) { m.pausedMs = (m.pausedMs || 0) + (now() - m.pausedAt); m.pausedAt = null; }
        m.state = 'running';
        pushLog(m, { kind: 'resumed', text: 'Resumed' });
        release();
        changed(m, { flush: true });
        return summary(m);
      }
      if (!r && ['interrupted', 'failed', 'cancelled'].includes(m.state)) {
        // Starts again from the steps that did not finish.
        for (const s of m.steps) if (s.state !== 'done') { s.state = 'pending'; s.error = undefined; }
        m.error = null;
        m.state = 'running';
        pushLog(m, { kind: 'resumed', text: 'Resumed from the steps that did not finish' });
        launch(m);
        changed(m, { flush: true });
      }
      return summary(m);
    },
    cancel(id) {
      const m = must(id);
      const r = runs.get(m.id);
      if (!r) return summary(m);
      r.ctrl.abort();
      if (r.paused) { const release = r.release; r.paused = null; release(); }
      return summary(m);
    },
    remove(id) {
      const m = must(id);
      if (runs.has(m.id)) throw new MatrixError('busy', 'Cancel the mission before deleting it.');
      removeFiles(m.id);
      live('matrix.removed', { id: m.id });
      return { removed: true };
    },
    list() { return [...missions.values()].sort((a, b) => b.createdAt - a.createdAt).map(summary); },
    /** The whole mission: every step output and the full log. */
    get(id) { const m = must(id); return { ...summary(m), steps: m.steps.map((s) => ({ ...s })), logs: m.logs.slice(), summary: m.summary || '', partial: !!m.partial }; },
    /** A file a mission made: its path on disk (inside the mission folder only). */
    filePath(id, name) {
      const m = must(id);
      const f = m.files.find((x) => x.name === String(name || ''));
      if (!f) throw new MatrixError('not_found', 'That file does not exist.');
      return path.join(filesDir, m.id, f.name);
    },
    folder(id) { return path.join(filesDir, must(id).id); },
    running() { return [...runs.keys()]; },
    resources() {
      const list = [...missions.values()];
      return { running: runs.size, memory: memory(), turns: list.reduce((n, m) => n + m.resources.turns, 0), tokens: list.reduce((n, m) => n + m.resources.tokens, 0) };
    },
    async close() {
      for (const r of runs.values()) { r.ctrl.abort(); if (r.paused) r.release?.(); }
      for (const m of missions.values()) if (saveTimers.has(m.id)) saveNow(m);
      for (const t of frameTimers.values()) clearTimeout(t);
    }
  };
}
