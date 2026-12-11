// Long coding tasks that keep going in the background: each has an id, a live progress log, a
// state (running, done, failed, stopped) and a result. The list survives a restart (a task that
// was running when the app closed shows as interrupted, ready to start again).
import fs from 'node:fs';
import path from 'node:path';

const KEEP = 100;
const LOG = 200;

/**
 * @param {{ home: string, onChange?: (task: any) => void, now?: () => number }} o
 */
export function createTaskManager(o) {
  const file = path.join(o.home, 'code', 'tasks.json');
  const now = o.now || Date.now;
  /** @type {Map<string, any>} */
  const tasks = new Map();
  const ctrls = new Map();
  let seq = 0;
  try {
    for (const t of JSON.parse(fs.readFileSync(file, 'utf8'))) tasks.set(t.id, t.state === 'running' ? { ...t, state: 'interrupted' } : t);
  } catch { /* first run */ }

  let saveTimer = null;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify([...tasks.values()].slice(-KEEP)));
      } catch { /* disk full: the list stays in memory */ }
    }, 200);
    saveTimer.unref?.();
  };
  const changed = (t) => { save(); try { o.onChange?.(view(t)); } catch { /* listener */ } };
  const view = (t) => ({ ...t, log: t.log.slice(-50) });

  const api = {
    /**
     * Starts a task. fn gets { signal, progress(text, pct?) } and returns the result.
     * @returns {string} the task id
     */
    start(kind, title, fn, meta = {}) {
      const id = `t_${now().toString(36)}_${(++seq).toString(36)}`;
      const ctrl = new AbortController();
      const t = { id, kind, title: String(title).slice(0, 200), state: 'running', startedAt: new Date(now()).toISOString(), endedAt: null, progress: 0, log: [], result: null, error: null, ...meta };
      tasks.set(id, t);
      ctrls.set(id, ctrl);
      changed(t);
      const progress = (text, pct) => {
        t.log.push({ at: new Date(now()).toISOString(), text: String(text).slice(0, 500) });
        if (t.log.length > LOG) t.log.splice(0, t.log.length - LOG);
        if (typeof pct === 'number') t.progress = Math.max(0, Math.min(100, Math.round(pct)));
        changed(t);
      };
      // Called right away, so a stop that follows the start at once still reaches the task.
      new Promise((resolve) => resolve(fn({ signal: ctrl.signal, progress }))).then((result) => {
        t.state = ctrl.signal.aborted ? 'stopped' : 'done';
        t.result = result ?? null;
        t.progress = 100;
      }, (err) => {
        t.state = ctrl.signal.aborted ? 'stopped' : 'failed';
        t.error = String(err?.message || err);
      }).finally(() => {
        t.endedAt = new Date(now()).toISOString();
        ctrls.delete(id);
        changed(t);
      });
      return id;
    },
    get: (id) => (tasks.has(id) ? view(tasks.get(id)) : null),
    list: () => [...tasks.values()].reverse().map((t) => ({ ...view(t), log: t.log.slice(-3) })),
    stop(id) {
      const c = ctrls.get(id);
      if (!c) return false;
      c.abort();
      return true;
    },
    /** Resolves when the task ends. */
    wait(id, { pollMs = 50 } = {}) {
      return new Promise((resolve) => {
        const tick = () => {
          const t = tasks.get(id);
          if (!t || t.state !== 'running') return resolve(t ? view(t) : null);
          setTimeout(tick, pollMs);
        };
        tick();
      });
    },
    close() {
      for (const c of ctrls.values()) c.abort();
      clearTimeout(saveTimer);
      try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify([...tasks.values()].slice(-KEEP))); } catch { /* ignore */ }
    }
  };
  return api;
}
