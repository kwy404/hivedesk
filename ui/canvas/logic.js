// Pure logic of the live build canvas window, shared by the view and the tests: the state of every
// agent at any step of the timeline (cursor target, speech bubble, active or resting), who made each
// layer, which steps show on the timeline, the motion tier, and the URL of the page at a step.
// No DOM, no imports.

/** Steps a bubble stays up after the agent said it (replay), and its time limit when live. */
export const BUBBLE_STEPS = 8;
export const BUBBLE_MS = 9000;

const TARGET_KINDS = new Set(['write', 'read', 'run']);
const QUIET = new Set(['status']);

/**
 * Every agent's state right after step i (i = steps.length - 1 is live).
 * @param {any[]} steps
 * @param {number} i
 * @param {{ now?: number }} [opts] now: the clock when live, so old bubbles go away
 * @returns {Map<string, { id: string, active: boolean, target: any, bubble: { text: string, seq: number, kind: string } | null, last: any, lastSeq: number }>}
 */
export function fold(steps, i, opts = {}) {
  const out = new Map();
  const end = Math.min(i, steps.length - 1);
  let ended = false;
  for (let k = 0; k <= end; k++) {
    const s = steps[k];
    if (s.kind === 'end') ended = true;
    if (s.kind === 'job') ended = false;
    if (!s.workerId) continue;
    let a = out.get(s.workerId);
    if (!a) { a = { id: s.workerId, active: true, target: null, bubble: null, last: null, lastSeq: s.seq, index: k }; out.set(s.workerId, a); }
    a.last = s;
    a.lastSeq = s.seq;
    a.index = k;
    if (s.kind === 'status') a.active = s.status !== 'idle';
    else if (s.kind === 'task' && s.status !== 'running') a.active = false;
    else a.active = true;
    if (TARGET_KINDS.has(s.kind)) a.target = { zone: s.zone, path: s.path, targets: s.targets || [], global: !!s.global, kind: s.kind, seq: s.seq };
    if ((s.kind === 'think' || s.kind === 'say') && s.text) a.bubble = { text: s.text, seq: s.seq, index: k, kind: s.kind, ts: s.ts };
    if (s.kind === 'review') a.bubble = { text: s.text || '', seq: s.seq, index: k, kind: 'review', passed: !!s.passed, count: s.count || 0, ts: s.ts };
  }
  for (const a of out.values()) {
    if (ended) a.active = false;
    const b = a.bubble;
    if (!b) continue;
    const tooOld = end - b.index > BUBBLE_STEPS;
    const stale = opts.now && b.ts ? opts.now - Date.parse(b.ts) > BUBBLE_MS : false;
    if (tooOld || stale || !a.active) a.bubble = null;
  }
  return out;
}

const keyOf = (css, n) => `${css}|${n ?? 0}`;

/** Who made or last changed each layer up to step i: Map 'css|n' -> { workerId, seq, made }. */
export function owners(steps, i) {
  const map = new Map();
  const end = Math.min(i, steps.length - 1);
  for (let k = 0; k <= end; k++) {
    const s = steps[k];
    if (s.kind !== 'write' || s.fileKind !== 'page') continue;
    for (const p of s.pops || []) map.set(keyOf(p.css, p.n), { workerId: s.workerId, seq: s.seq, made: true });
    for (const t of s.targets || []) {
      const k2 = keyOf(t.css, t.n);
      const prev = map.get(k2);
      map.set(k2, { workerId: s.workerId, seq: s.seq, made: prev?.made || false });
    }
    for (const r of s.removed || []) map.delete(keyOf(r.css, r.n));
  }
  return map;
}

export function ownerOf(map, layer) {
  return map.get(keyOf(layer.css, layer.n)) || null;
}

/** The steps the timeline shows as ticks (status changes are folded into the agents, not shown). */
export function ticks(steps) {
  const out = [];
  steps.forEach((s, i) => { if (!QUIET.has(s.kind)) out.push(i); });
  return out;
}

/** The index of the last step at or before a seq, or -1. */
export function indexAt(steps, seq) {
  let lo = 0;
  let hi = steps.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (steps[mid].seq <= seq) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** The index of the last write step at or before i (the page version shown at i), or -1. */
export function versionIndex(steps, i) {
  for (let k = Math.min(i, steps.length - 1); k >= 0; k--) if (steps[k].kind === 'write') return k;
  return -1;
}

/**
 * The page the canvas shows at step i: the page the crew wrote last (the canvas follows the work), else
 * the job's entry page.
 * @param {any[]} steps
 * @param {number} i
 * @param {string | null} entry
 */
export function pageAt(steps, i, entry) {
  for (let k = Math.min(i, steps.length - 1); k >= 0; k--) {
    const s = steps[k];
    if (s.kind === 'write' && s.fileKind === 'page' && s.op !== 'delete') return s.path;
  }
  return entry || null;
}

/**
 * The cards of the files lane at step i: files outside the page (server, config, data, tests) in the order
 * they were first written, and the terminal when a command ran.
 * @param {any[]} steps
 * @param {number} i
 * @returns {Array<{ key: string, path?: string, kind: string, workerId: string, op?: string }>}
 */
export function laneAt(steps, i) {
  const out = new Map();
  for (let k = 0; k <= Math.min(i, steps.length - 1); k++) {
    const s = steps[k];
    if (s.kind === 'write' && s.zone === 'files') {
      const prev = out.get(s.path);
      out.set(s.path, { key: s.path, path: s.path, kind: s.fileKind, workerId: s.workerId, op: s.op === 'delete' ? 'delete' : prev ? 'modify' : s.op });
    } else if (s.kind === 'run' && !out.has('terminal')) out.set('terminal', { key: 'terminal', kind: 'terminal', workerId: s.workerId });
  }
  return [...out.values()];
}

/** Where an agent's cursor rests when its work has no place on the page yet: a row along the top. */
export function parkAt(index, width) {
  const step = Math.min(120, Math.max(70, (width - 80) / 6));
  return { x: 40 + (index % 6) * step, y: 36 + Math.floor(index / 6) * 34 };
}

/**
 * The motion tier:html[data-motion] (full | light | minimal, "reduce" is minimal) and the system's
 * reduced motion setting win; the default is full.
 * @param {string | undefined} attr
 * @param {boolean} [reduced]
 */
export function motionTier(attr, reduced = false) {
  if (reduced || attr === 'minimal' || attr === 'reduce') return 'minimal';
  if (attr === 'light') return 'light';
  return 'full';
}

/** How long a cursor glides to its next target, per tier. */
export function glideMs(tier) {
  return tier === 'minimal' ? 0 : tier === 'light' ? 220 : 620;
}

/**
 * The frame URL of a page: live from the served root (the preview's root folder) or the workspace,
 * or a replayed version at a seq.
 * @param {string | null} entry workspace relative path of the page
 * @param {string} rootRel the folder served at / (relative to the workspace, '' for the workspace)
 * @param {number | null} seq null for live
 */
export function pageUrl(entry, rootRel = '', seq = null) {
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  if (seq != null) return `/__v/${seq}/${enc(entry || 'index.html')}`;
  if (!entry) return '/';
  const root = rootRel ? rootRel.replace(/\/+$/, '') + '/' : '';
  if (!root || entry.startsWith(root)) {
    const rest = entry.slice(root.length);
    return rest === 'index.html' ? '/' : `/${enc(rest)}`;
  }
  return `/__workspace/${enc(entry)}`;
}

/** A page box (document pixels) on the stage: frame offset plus (box minus scroll) times the scale. */
export function toStage(rect, frame) {
  const s = frame.scale || 1;
  return { x: frame.x + (rect.x - (frame.sx || 0)) * s, y: frame.y + (rect.y - (frame.sy || 0)) * s, w: rect.w * s, h: rect.h * s };
}

/** Union of boxes, or null. */
export function union(rects) {
  const list = rects.filter((r) => r && r.w >= 0 && r.h >= 0);
  if (!list.length) return null;
  const x = Math.min(...list.map((r) => r.x));
  const y = Math.min(...list.map((r) => r.y));
  const x2 = Math.max(...list.map((r) => r.x + r.w));
  const y2 = Math.max(...list.map((r) => r.y + r.h));
  return { x, y, w: x2 - x, h: y2 - y };
}

/**
 * The words for what a step does, as an i18n key and its params, for bubbles without a thought and
 * for the timeline.
 */
export function stepWords(s) {
  const file = s.path ? s.path.split('/').pop() : '';
  switch (s.kind) {
    case 'job': return { key: 'canvas.do.job', params: { request: String(s.text || '').slice(0, 80) } };
    case 'plan': return { key: 'canvas.do.plan', params: { count: (s.tasks || []).length } };
    case 'task': return { key: s.status === 'running' ? 'canvas.do.task' : s.status === 'failed' ? 'canvas.do.taskFailed' : 'canvas.do.taskDone', params: { title: String(s.text || '').slice(0, 80) } };
    case 'think': return s.error ? { key: 'canvas.do.retry', params: {} } : { key: 'canvas.do.think', params: { text: s.text } };
    case 'say': return { key: 'canvas.do.think', params: { text: s.text } };
    case 'read': return { key: 'canvas.do.read', params: { file: file || '.' } };
    case 'write': return { key: s.op === 'create' ? 'canvas.do.create' : s.op === 'delete' ? 'canvas.do.delete' : 'canvas.do.edit', params: { file } };
    case 'run': return { key: 'canvas.do.run', params: { command: String(s.text || '').slice(0, 60) } };
    case 'review': return { key: s.passed ? 'canvas.do.reviewOk' : 'canvas.do.reviewIssues', params: { count: s.count || 0 } };
    case 'wait': return { key: 'canvas.do.wait', params: {} };
    case 'end': return { key: s.status === 'done' ? 'canvas.do.endDone' : s.status === 'failed' ? 'canvas.do.endFailed' : 'canvas.do.endCancelled', params: {} };
    default: return { key: 'canvas.do.other', params: {} };
  }
}

/** Initials for a cursor tag when the name is long. */
export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2)).toUpperCase();
}
