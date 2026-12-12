// Long projects of the coding agent: a request too big for one task ("a store with login, cart, admin and
// reports") becomes an architecture and a board of milestones (plan.js), kept in the project folder
// (store.js: .hivedesk/longrun/state.json plus ARCHITECTURE.md, BOARD.md and MEMORY.md). The runner works the
// board one task at a time with the coding agent (each task one act with its checkpoints, tests and fixes),
// writes the state after every change, and reports progress live. Pause, stop and resume at any moment; after
// the app restarts a project that was running waits as interrupted and resume goes on from the first task that
// is not finished. A task that fails is tried once more, then marked failed and the board goes on.
//
// The coding engine (src/code/index.js) exposes it as code.longrun.* commands and code.longrun live frames.
import { makeProjectPlan } from './plan.js';
import { ProjectStore } from './store.js';

const MAX_ATTEMPTS = 2;
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Every task of the board in order, with its milestone. */
export function allTasks(p) {
  const out = [];
  for (const m of p?.plan?.milestones || []) for (const t of m.tasks) out.push({ m, t });
  return out;
}

/** Counts of the board: { total, done, failed, todo }. */
export function boardCounts(p) {
  const list = allTasks(p).map((x) => x.t.status);
  return { total: list.length, done: list.filter((s) => s === 'done' || s === 'skipped').length, failed: list.filter((s) => s === 'failed').length, todo: list.filter((s) => s === 'todo' || s === 'doing').length };
}

/** The prompt the coding agent gets for one task: the task, its test, and what it must keep in mind. */
export function taskPrompt(p, m, t) {
  const a = p.plan;
  const decisions = (a.decisions || []).slice(0, 12).map((d) => `- ${d}`).join('\n');
  const memory = (p.memory || []).slice(-12).map((x) => `- ${x.text}`).join('\n');
  return [
    `Long project "${a.name}": ${clip(a.summary, 600)}`,
    decisions ? `Decisions to keep:\n${decisions}` : '',
    memory ? `Done so far:\n${memory}` : '',
    `Milestone ${m.id} "${m.title}"${m.goal ? `: ${m.goal}` : ''}`,
    `Your task now (${t.id}): ${t.title}`,
    t.detail && t.detail !== t.title ? t.detail : '',
    t.test ? `It is finished when: ${t.test}. Write or update the tests for it and run them.` : 'Run the tests before finishing.',
    'Do only this task; the next tasks of the board come after it.'
  ].filter(Boolean).join('\n\n');
}

/**
 * The runner of one project folder.
 * @param {{ root: string | null, chat: (messages: object[], options: object) => Promise<{ text?: string, json?: any }>,
 *   act: (task: string, o: { signal: AbortSignal }) => Promise<{ summary: string, changed?: string[], checks?: { ran: boolean, ok: boolean } | null, stoppedBy?: string }>,
 *   live?: (data: object) => void, store?: ProjectStore, now?: () => number }} o
 */
export function createLongRun(o) {
  const store = o.store || new ProjectStore({ root: o.root });
  const now = o.now || Date.now;
  const live = (data) => { try { o.live?.(data); } catch { /* a viewer must not stop the work */ } };
  let p = store.load();
  let ctrl = null;
  let running = null;

  // A project that was running when the app closed waits for a resume (never pretends to go on by itself).
  if (p && p.status === 'running') {
    p.status = 'interrupted';
    for (const { t } of allTasks(p)) if (t.status === 'doing') t.status = 'todo';
    logLine('interrupted', 'The app closed while the project was being built. Resume to go on.');
    store.save(p);
  }

  function logLine(kind, text, extra = {}) {
    if (!p) return;
    p.log.push({ at: new Date(now()).toISOString(), kind, text: clip(text, 400), ...extra });
  }

  function view() {
    if (!p) return { status: 'none' };
    const current = allTasks(p).find((x) => x.t.status === 'doing');
    return {
      status: p.status, pausedBy: p.pausedBy || null, request: p.request, name: p.plan?.name || '', summary: p.plan?.summary || '',
      planSource: p.planSource, planError: p.planError || null, counts: boardCounts(p),
      current: current ? { id: current.t.id, title: current.t.title, milestone: current.m.title } : null,
      milestones: (p.plan?.milestones || []).map((m) => ({ id: m.id, title: m.title, tasks: m.tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, attempts: t.attempts, tests: t.tests || null })) })),
      log: p.log.slice(-30), dir: store.dir, updatedAt: p.updatedAt
    };
  }

  const emit = () => live(view());

  async function work(mine) {
    const signal = mine.signal;
    try {
      for (;;) {
        if (signal.aborted) break;
        const next = allTasks(p).find((x) => x.t.status === 'todo');
        if (!next) break;
        const { m, t } = next;
        t.status = 'doing';
        t.attempts++;
        logLine('start', `${t.id} ${t.title}`, { task: t.id });
        store.save(p);
        emit();
        let r;
        try {
          r = await o.act(taskPrompt(p, m, t), { signal });
        } catch (err) {
          if (signal.aborted) { t.status = 'todo'; t.attempts--; break; }
          r = { summary: `failed: ${clip(err?.message || err, 300)}`, stoppedBy: 'error' };
        }
        if (signal.aborted || r.stoppedBy === 'user') { t.status = 'todo'; t.attempts = Math.max(0, t.attempts - 1); break; }
        t.files = [...new Set([...(t.files || []), ...(r.changed || [])])].slice(0, 40);
        t.tests = r.checks ? { ran: !!r.checks.ran, passed: !!r.checks.ok } : null;
        const ok = !r.stoppedBy && (!r.checks || !r.checks.ran || r.checks.ok);
        if (ok) {
          t.status = 'done';
          t.summary = clip(r.summary, 600);
          p.memory.push({ at: new Date(now()).toISOString(), text: `${t.id} ${t.title}: ${clip(r.summary, 240)}${t.files.length ? ` (files: ${t.files.slice(0, 6).join(', ')})` : ''}` });
          logLine('done', `${t.id} ${clip(r.summary, 200)}`, { task: t.id });
        } else if (t.attempts < MAX_ATTEMPTS) {
          t.status = 'todo';
          logLine('retry', `${t.id} did not finish (${r.stoppedBy || 'tests failing'}); trying again`, { task: t.id });
        } else {
          t.status = 'failed';
          t.summary = clip(r.summary, 600);
          logLine('failed', `${t.id} failed after ${t.attempts} tries: ${clip(r.summary, 200)}`, { task: t.id });
        }
        store.save(p);
        emit();
      }
      if (!signal.aborted) {
        const c = boardCounts(p);
        p.status = c.failed ? 'done_with_failures' : 'done';
        logLine('finished', `${c.done} of ${c.total} tasks done${c.failed ? `, ${c.failed} failed` : ''}`);
      }
    } finally {
      if (ctrl === mine) ctrl = null;
      store.save(p);
      emit();
    }
  }

  function startWork() {
    p.status = 'running';
    p.pausedBy = null;
    ctrl = new AbortController();
    running = work(ctrl);
    running.catch(() => {});
    return running;
  }

  return {
    get running() { return !!ctrl && !ctrl.signal.aborted; },
    /** The current project, or { status: 'none' }. */
    status: view,
    /** Promise of the work in progress (tests wait on it). */
    wait: () => running || Promise.resolve(),
    /**
     * Plans the project and starts working the board in the background.
     * @param {{ request: string, stack?: object, replace?: boolean }} d
     */
    async start(d = {}) {
      const request = clip(d.request, 4000);
      if (!request) throw Object.assign(new Error('say what to build'), { code: 'bad_request' });
      if (ctrl && !ctrl.signal.aborted) throw Object.assign(new Error('a long project is already being built here; pause or stop it first'), { code: 'conflict' });
      if (ctrl) await running;
      if (p && !d.replace && !['done', 'done_with_failures', 'stopped'].includes(p.status)) throw Object.assign(new Error('this folder has a long project that is not finished; resume it, or start again with replace'), { code: 'conflict' });
      const turn = ({ messages, options, signal }) => o.chat(messages, { ...options, signal });
      const made = await makeProjectPlan({ scheduler: { turn }, request, stack: d.stack });
      p = { request, stack: d.stack || null, plan: made.plan, planSource: made.source, planError: made.error || null, status: 'planned', memory: [], log: [], createdAt: new Date(now()).toISOString() };
      logLine('plan', `${made.source === 'model' ? 'Plan made' : 'Plan made without the model'}: ${boardCounts(p).total} tasks in ${p.plan.milestones.length} milestones${made.error ? ` (${made.error})` : ''}`);
      store.save(p);
      startWork();
      emit();
      return view();
    },
    /** Pauses after stopping the task in progress (it starts again on resume). */
    pause(reason = 'person') {
      if (!p) throw Object.assign(new Error('there is no long project here'), { code: 'not_found' });
      if (ctrl && !ctrl.signal.aborted) { ctrl.abort(); p.status = 'paused'; p.pausedBy = reason; logLine('paused', `Paused (${reason})`); store.save(p); }
      return view();
    },
    async resume() {
      if (!p) throw Object.assign(new Error('there is no long project here'), { code: 'not_found' });
      if (ctrl && !ctrl.signal.aborted) return view();
      // The paused task must have handed back before the board goes on.
      if (ctrl) await running;
      if (!allTasks(p).some((x) => x.t.status === 'todo' || x.t.status === 'doing' || x.t.status === 'failed')) return view();
      // A resume also gives failed tasks one more round.
      for (const { t } of allTasks(p)) if (t.status === 'failed' || t.status === 'doing') { t.status = 'todo'; t.attempts = 0; }
      logLine('resumed', 'Resumed');
      startWork();
      emit();
      return view();
    },
    stop() {
      if (!p) return { status: 'none' };
      ctrl?.abort();
      p.status = 'stopped';
      logLine('stopped', 'Stopped');
      store.save(p);
      return view();
    },
    close() { ctrl?.abort(); }
  };
}
