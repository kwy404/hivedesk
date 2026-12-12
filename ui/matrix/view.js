// Mission control, the parts without the page: the task tree from the steps and what they need, the state of
// a mission and a step as a tone, the live frames merged into the list, and the numbers shown for time and
// resources. No DOM here, so it is unit tested (test/matrix/ui-view.test.js).

export const ROLES = ['researcher', 'writer', 'coder', 'reviewer'];
export const ACTIVE = ['planning', 'running', 'paused'];
export const STEP_STATES = ['pending', 'running', 'waiting', 'done', 'failed', 'skipped', 'cancelled'];
export const MISSION_STATES = ['planning', 'running', 'paused', 'done', 'failed', 'cancelled', 'interrupted'];

/** A tone for a state chip: ok, bad, warn, info or quiet. */
export function toneOf(state) {
  switch (state) {
    case 'done': return 'ok';
    case 'failed': return 'bad';
    case 'waiting': case 'paused': case 'interrupted': return 'warn';
    case 'running': case 'planning': return 'info';
    default: return 'quiet';
  }
}

/** Whether a mission still works (the controls pause and cancel apply). */
export const isActive = (m) => ACTIVE.includes(m?.state);

/** Which controls a mission offers now. */
export function controlsFor(m) {
  const s = m?.state;
  return {
    pause: s === 'running' || s === 'planning',
    resume: s === 'paused' || s === 'interrupted' || s === 'failed' || s === 'cancelled',
    cancel: ACTIVE.includes(s),
    remove: !!s && !ACTIVE.includes(s)
  };
}

/**
 * The task tree: steps ordered so each comes after the steps it needs, with a depth (the longest chain of needs
 * before it). Unknown needs are ignored; a loop (the engine never makes one) is broken by input order.
 * @param {Array<{ id: string, needs?: string[] }>} steps
 * @returns {Array<{ step: object, depth: number, parents: string[] }>}
 */
export function stepTree(steps = []) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const depth = new Map();
  const visiting = new Set();
  const depthOf = (s) => {
    if (depth.has(s.id)) return depth.get(s.id);
    if (visiting.has(s.id)) return 0;
    visiting.add(s.id);
    let d = 0;
    for (const n of s.needs || []) { const p = byId.get(n); if (p && p !== s) d = Math.max(d, depthOf(p) + 1); }
    visiting.delete(s.id);
    depth.set(s.id, d);
    return d;
  };
  const out = steps.map((s, i) => ({ step: s, depth: depthOf(s), parents: (s.needs || []).filter((n) => byId.has(n) && n !== s.id), i }));
  out.sort((a, b) => a.depth - b.depth || a.i - b.i);
  return out.map(({ step, depth: d, parents }) => ({ step, depth: d, parents }));
}

/** Steps by state, for the progress bar: { total, done, running, failed, waiting, pending, ratio }. */
export function progressOf(steps = []) {
  const c = { total: steps.length, done: 0, running: 0, failed: 0, waiting: 0, pending: 0 };
  for (const s of steps) {
    if (s.state === 'done') c.done++;
    else if (s.state === 'running') c.running++;
    else if (s.state === 'waiting') c.waiting++;
    else if (['failed', 'skipped', 'cancelled'].includes(s.state)) c.failed++;
    else c.pending++;
  }
  c.ratio = c.total ? (c.done + c.failed) / c.total : 0;
  return c;
}

/** The roles working right now (a step running or waiting for an answer). */
export function activeRoles(m) {
  if (!m || !Array.isArray(m.steps)) return [];
  return [...new Set(m.steps.filter((s) => s.state === 'running' || s.state === 'waiting').map((s) => s.role))];
}

/**
 * Merges a matrix.mission frame (a summary) into the list, newest first. Keeps a full mission's step outputs
 * and its whole log when the frame is a summary of the same mission.
 */
export function mergeMission(list, m) {
  if (!m?.id) return list;
  const i = list.findIndex((x) => x.id === m.id);
  if (i < 0) return [m, ...list].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const prev = list[i];
  const next = { ...prev, ...m };
  if (prev.full) {
    next.full = true;
    next.logs = mergeLogs(prev.logs || [], m.logs || []);
    next.steps = (m.steps || []).map((s) => {
      const old = (prev.steps || []).find((x) => x.id === s.id);
      return old && old.output !== undefined && s.output === undefined ? { ...s, output: old.output } : s;
    });
  }
  const out = list.slice();
  out[i] = next;
  return out;
}

/** Adds log entries not seen yet (same time, step, kind and text are the same entry). */
export function mergeLogs(logs, more, max = 600) {
  const key = (e) => `${e.ts}|${e.step || ''}|${e.kind}|${e.text}`;
  const seen = new Set(logs.map(key));
  const out = logs.slice();
  for (const e of more) if (!seen.has(key(e))) { seen.add(key(e)); out.push(e); }
  out.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return out.length > max ? out.slice(out.length - max) : out;
}

/** A matrix.log frame applied to the mission it belongs to. */
export function applyLog(list, { id, entry } = {}) {
  const i = list.findIndex((x) => x.id === id);
  if (i < 0 || !entry) return list;
  const out = list.slice();
  out[i] = { ...out[i], logs: mergeLogs(out[i].logs || [], [entry], out[i].full ? 600 : 50) };
  return out;
}

/** Log entries of one step (or of the whole mission when step is empty). */
export function logsFor(m, step) {
  const logs = m?.logs || [];
  return step ? logs.filter((e) => e.step === step) : logs;
}

/** The elapsed time of a mission now, from its summary and the time the summary arrived. */
export function elapsedNow(m, receivedAt, now = Date.now()) {
  const base = Number(m?.elapsedMs) || 0;
  return m?.state === 'running' || m?.state === 'planning' ? base + Math.max(0, now - (receivedAt || now)) : base;
}

/** "1:05", "12:40", "1:02:03" for a duration in ms. */
export function clock(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/** A short count: 950, 1.2k, 3.4M. */
export function compact(n) {
  const v = Number(n) || 0;
  if (v < 1000) return String(Math.round(v));
  if (v < 1e6) return `${(v / 1000).toFixed(v < 10_000 ? 1 : 0)}k`;
  return `${(v / 1e6).toFixed(1)}M`;
}

/** A file's kind for its icon and whether it is shown as text in the window. */
export function fileKind(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (['md', 'txt', 'csv', 'json', 'xml', 'yml', 'yaml'].includes(ext)) return 'text';
  if (['html', 'htm', 'css', 'js', 'mjs', 'ts', 'py', 'sh', 'sql', 'jsx', 'tsx', 'svg'].includes(ext)) return 'code';
  return 'other';
}

/**
 * A schedule form to the matrix.schedule.add data; returns { ok, data } or { ok: false, error } with an i18n key.
 * @param {{ goal: string, every: string, time: string, weekday?: string|number }} f
 */
export function scheduleData(f = {}) {
  const goal = String(f.goal || '').trim();
  if (!goal) return { ok: false, error: 'matrix.err.goal' };
  const every = f.every === 'weekly' ? 'weekly' : 'daily';
  const time = String(f.time || '').trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return { ok: false, error: 'matrix.err.time' };
  const data = { goal, every, time: `${m[1].padStart(2, '0')}:${m[2]}` };
  if (every === 'weekly') {
    const wd = Number(f.weekday);
    if (!Number.isInteger(wd) || wd < 0 || wd > 6) return { ok: false, error: 'matrix.err.weekday' };
    data.weekday = wd;
  }
  return { ok: true, data };
}

/** Example goals for an empty mission control (i18n keys). */
export const EXAMPLES = ['matrix.example.semester', 'matrix.example.report', 'matrix.example.site'];
