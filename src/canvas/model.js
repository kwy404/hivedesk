// The live build canvas model: crew events from the bus (job.*, task.*, worker.*, tool.called,
// file.changed, qa.report, chat.message, approval.requested) folded into canvas steps. A step says
// which agent did what and where it lands on the page (selectors), which layers pop in, which sections
// get a frame, and what the agent was thinking. The model also keeps every version of the files the
// crew wrote, so the timeline can replay the real page at any step. Pure, no I/O: the plug-in
// (src/canvas/index.js) feeds it and seeds the content a file had before the crew touched it.
import { focusOf, fileKind, PAGE_KINDS } from './focus.js';

const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'append_file', 'delete_file']);
const READ_TOOLS = new Set(['read_file', 'list_files', 'search_files', 'grep']);
const RUN_TOOLS = new Set(['run', 'check', 'preview', 'test']);
const MAX_JOBS = 6;
const MAX_STEPS = 3000;

/**
 * @param {{ crew?: () => Array<{ id: string, name: string, role?: string, color?: string }>, budgetBytes?: number }} [opts]
 */
export function createCanvasModel(opts = {}) {
  const crew = opts.crew || (() => []);
  const budget = opts.budgetBytes ?? 8 * 1024 * 1024;
  /** @type {Map<string, { id: string, request: string, status: string, seq: number, ts: string, steps: any[] }>} */
  const jobs = new Map();
  const tasks = new Map();
  const calls = new Map();
  /** path -> { content (latest known, undefined when unknown), seed, seeded, versions: [{ seq, content, dropped? }] } */
  const files = new Map();
  const lastThought = new Map();
  const lastStatus = new Map();
  let bytes = 0;

  const fileRec = (path) => {
    let f = files.get(path);
    if (!f) { f = { content: undefined, seed: undefined, seeded: false, versions: [] }; files.set(path, f); }
    return f;
  };

  function prune() {
    // Oldest contents go first; the newest version of every file stays.
    if (bytes <= budget) return;
    const all = [];
    for (const [path, f] of files) f.versions.forEach((v, i) => { if (v.content && !v.dropped && i < f.versions.length - 1) all.push({ v, path }); });
    all.sort((a, b) => a.v.seq - b.v.seq);
    for (const { v } of all) {
      if (bytes <= budget * 0.8) break;
      bytes -= v.content.length;
      v.content = undefined;
      v.dropped = true;
    }
  }

  function jobOf(ev) {
    const id = ev.jobId || ev.data?.job?.id;
    return id ? jobs.get(id) : null;
  }

  function push(ev, step) {
    const job = jobOf(ev);
    const s = { seq: ev.seq, ts: ev.ts, jobId: job ? job.id : (ev.jobId || null), ...step };
    if (job) {
      job.steps.push(s);
      if (job.steps.length > MAX_STEPS) job.steps.splice(0, job.steps.length - MAX_STEPS);
    }
    return s;
  }

  /**
   * Seeds the content a file had before the crew's first change to it (null: it did not exist).
   * Called by the plug-in when a write tool is called on a file the model has not seen.
   */
  function seed(path, content) {
    const f = fileRec(path);
    if (f.seeded || f.versions.length) return;
    f.seeded = true;
    f.seed = content == null ? null : String(content);
    f.content = f.seed;
    if (f.seed) bytes += f.seed.length;
  }

  function known(path) {
    const f = files.get(path);
    return !!f && (f.seeded || f.versions.length > 0);
  }

  /**
   * Folds one bus event. Returns the canvas step it made, or null.
   * @param {{ seq: number, ts: string, type: string, jobId?: string, data: any }} ev
   */
  function apply(ev) {
    const d = ev?.data || {};
    switch (ev?.type) {
      case 'job.created': {
        const job = d.job || {};
        if (!job.id) return null;
        jobs.set(job.id, { id: job.id, request: String(job.request || ''), status: 'planning', seq: ev.seq, ts: ev.ts, steps: [] });
        while (jobs.size > MAX_JOBS) jobs.delete(jobs.keys().next().value);
        return push(ev, { kind: 'job', workerId: 'mel', text: String(job.request || '').slice(0, 300) });
      }
      case 'job.planned': {
        const list = Array.isArray(d.tasks) ? d.tasks : [];
        for (const t of list) if (t?.id) tasks.set(t.id, { assignee: t.assignee, title: t.title, jobId: ev.jobId });
        const job = jobOf(ev);
        if (job) job.status = 'running';
        return push(ev, { kind: 'plan', workerId: 'mel', tasks: list.slice(0, 20).map((t) => ({ title: String(t.title || '').slice(0, 120), assignee: t.assignee })) });
      }
      case 'task.added': {
        const t = d.task;
        if (t?.id) tasks.set(t.id, { assignee: t.assignee, title: t.title, jobId: ev.jobId });
        return null;
      }
      case 'task.updated': {
        const t = d.task;
        if (t?.id && tasks.has(t.id) && t.assignee) tasks.get(t.id).assignee = t.assignee;
        return null;
      }
      case 'task.status': {
        const t = tasks.get(d.taskId);
        if (!t || !['running', 'done', 'failed'].includes(d.status)) return null;
        return push(ev, { kind: 'task', workerId: t.assignee, status: d.status, text: String(t.title || '').slice(0, 160) });
      }
      case 'worker.status': {
        const w = d.workerId;
        if (!w) return null;
        const thought = typeof d.thought === 'string' ? d.thought.trim() : '';
        if (d.status === 'tool' && thought && lastThought.get(w) !== thought) {
          lastThought.set(w, thought);
          return push(ev, { kind: 'think', workerId: w, text: thought.slice(0, 240) });
        }
        if (d.status === 'error') return push(ev, { kind: 'think', workerId: w, text: '', error: true });
        if ((d.status === 'idle' || d.status === 'thinking') && lastStatus.get(w) !== d.status && jobOf(ev)) {
          lastStatus.set(w, d.status);
          return push(ev, { kind: 'status', workerId: w, status: d.status });
        }
        if (d.status !== 'idle') lastStatus.set(w, d.status);
        return null;
      }
      case 'worker.note': {
        const text = String(d.text || '').trim();
        if (!text || !d.workerId) return null;
        lastThought.set(d.workerId, text);
        return push(ev, { kind: 'think', workerId: d.workerId, text: text.slice(0, 240) });
      }
      case 'chat.message': {
        const from = d.from;
        if (!from || from === 'user' || !ev.jobId || !jobs.has(ev.jobId)) return null;
        const text = String(d.text || '').trim();
        if (!text) return null;
        return push(ev, { kind: 'say', workerId: from, text: text.slice(0, 240) });
      }
      case 'tool.called': {
        const tool = String(d.tool || '');
        const path = typeof d.args?.path === 'string' ? d.args.path.replace(/\\/g, '/').replace(/^\.\//, '') : '';
        if (WRITE_TOOLS.has(tool)) {
          calls.set(d.callId, { workerId: d.workerId, tool, path });
          if (calls.size > 200) calls.delete(calls.keys().next().value);
          return null;
        }
        if (READ_TOOLS.has(tool)) {
          const kind = path ? fileKind(path) : 'other';
          return push(ev, { kind: 'read', workerId: d.workerId, tool, path, fileKind: kind, zone: path && PAGE_KINDS.has(kind) ? 'page' : 'files', global: true, targets: [] });
        }
        if (RUN_TOOLS.has(tool)) {
          const text = String(d.args?.command || d.args?.path || tool).slice(0, 200);
          return push(ev, { kind: 'run', workerId: d.workerId, tool, text, zone: 'terminal' });
        }
        return null;
      }
      case 'file.changed': {
        const path = String(d.path || '').replace(/\\/g, '/');
        if (!path) return null;
        const f = fileRec(path);
        const call = [...calls.values()].reverse().find((c) => c.path === path);
        const workerId = d.workerId || call?.workerId || 'user';
        const before = f.content;
        const hasAfter = typeof d.content === 'string';
        const after = d.op === 'delete' ? null : hasAfter ? d.content : undefined;
        let focus;
        if (after === undefined || (before === undefined && d.op === 'modify')) {
          // Too big to carry in the event, or the old content is unknown (a replay after a restart).
          const kind = fileKind(path);
          focus = { kind, zone: PAGE_KINDS.has(kind) ? 'page' : 'files', targets: [], pops: [], frames: [], removed: [], global: true };
        } else {
          focus = focusOf({ path, op: d.op, before: before ?? null, after });
        }
        if (!f.seeded && !f.versions.length) { f.seeded = true; f.seed = d.op === 'create' ? null : undefined; }
        const v = { seq: ev.seq, content: after === undefined ? undefined : after };
        if (after === undefined) v.dropped = true;
        f.versions.push(v);
        f.content = after === undefined ? undefined : after;
        if (typeof after === 'string') { bytes += after.length; prune(); }
        return push(ev, {
          kind: 'write', workerId, path, op: String(d.op || 'modify'), fileKind: focus.kind, zone: focus.zone,
          targets: focus.targets, pops: focus.pops, frames: focus.frames, removed: focus.removed, global: focus.global,
          plus: Number(d.added) || 0, minus: Number(d.removed) || 0
        });
      }
      case 'qa.report': {
        const t = tasks.get(d.taskId);
        const issues = Array.isArray(d.issues) ? d.issues.map((i) => (typeof i === 'string' ? i : i?.text || i?.issue || JSON.stringify(i))) : [];
        return push(ev, { kind: 'review', workerId: t?.assignee || 'qa', passed: !!d.passed, text: issues.slice(0, 3).join('; ').slice(0, 300), count: issues.length });
      }
      case 'approval.requested': {
        const a = d.approval || {};
        return push(ev, { kind: 'wait', workerId: a.workerId || 'mel', text: String(a.summary || '').slice(0, 200) });
      }
      case 'job.done':
      case 'job.failed':
      case 'job.cancelled': {
        const job = jobOf(ev);
        if (!job) return null;
        job.status = ev.type.slice(4);
        return push(ev, { kind: 'end', workerId: 'mel', status: job.status, text: String(d.summary || d.error || '').slice(0, 300) });
      }
      default:
        return null;
    }
  }

  /**
   * The content of a file at a seq: a string, null when it did not exist then, undefined when the model
   * does not know (the caller reads the disk).
   */
  function fileAt(path, seq) {
    const f = files.get(path);
    if (!f) return undefined;
    let v = null;
    for (const x of f.versions) { if (x.seq <= seq) v = x; else break; }
    if (v) return v.dropped ? undefined : v.content;
    return f.seeded ? f.seed : undefined;
  }

  function agentList(steps) {
    const roster = new Map(crew().map((w) => [w.id, w]));
    const ids = [];
    for (const s of steps) if (s.workerId && !ids.includes(s.workerId)) ids.push(s.workerId);
    return ids.map((id) => {
      const w = roster.get(id);
      return { id, name: w?.name || (id === 'user' ? 'You' : id), role: w?.role || '', color: w?.color || '#8A8F98' };
    });
  }

  /** The files a job touched, newest state of each, for the files lane and the layers of the page. */
  function fileList(steps) {
    const map = new Map();
    for (const s of steps) {
      if (s.kind !== 'write') continue;
      const prev = map.get(s.path);
      map.set(s.path, { path: s.path, kind: s.fileKind, zone: s.zone, workerId: s.workerId, op: s.op === 'delete' ? 'delete' : prev && prev.op !== 'delete' ? 'modify' : s.op, plus: (prev?.plus || 0) + s.plus, minus: (prev?.minus || 0) + s.minus, seq: s.seq, writes: (prev?.writes || 0) + 1 });
    }
    return [...map.values()];
  }

  /** The page the canvas shows: index.html when the crew wrote one (any folder), else the first page. */
  function entryOf(steps) {
    const pages = steps.filter((s) => s.kind === 'write' && s.fileKind === 'page' && s.op !== 'delete').map((s) => s.path);
    const idx = pages.filter((p) => /(^|\/)index\.html?$/i.test(p)).sort((a, b) => a.split('/').length - b.split('/').length);
    return idx[0] || pages[0] || null;
  }

  /** A job's canvas: its steps, agents, files and entry page. jobId defaults to the newest job. */
  function timeline(jobId) {
    const job = jobId ? jobs.get(jobId) : [...jobs.values()].pop();
    if (!job) return { job: null, steps: [], agents: [], files: [], entry: null, jobs: jobList() };
    return {
      job: { id: job.id, request: job.request, status: job.status, seq: job.seq, ts: job.ts },
      steps: job.steps.slice(),
      agents: agentList(job.steps),
      files: fileList(job.steps),
      entry: entryOf(job.steps),
      jobs: jobList()
    };
  }

  function jobList() {
    return [...jobs.values()].reverse().map((j) => ({ id: j.id, request: j.request.slice(0, 120), status: j.status, ts: j.ts, steps: j.steps.length }));
  }

  return {
    apply, seed, known, fileAt, timeline, jobList,
    agents: (jobId) => agentList(jobs.get(jobId)?.steps || []),
    get bytes() { return bytes; },
    hasJob: (id) => jobs.has(id)
  };
}
