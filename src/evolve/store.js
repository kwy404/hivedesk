// The versions of the self-improvement loop: every promoted setup is a version (what changed, the score before
// and after, when), the active one is what the app uses, and any earlier one comes back with one click. Also
// the dashboard history: scores per area over time, rejected candidates and why, resources of each cycle.
// Kept in <home>/evolve/state.json, written atomically.
import fs from 'node:fs';
import path from 'node:path';

const KEEP_EVENTS = 400;
const KEEP_POINTS = 300;

/** The empty setup: no extra instruction, the app's own routing. */
export const BASE_SETUP = Object.freeze({ tasks: {}, adapter: null, tools: [] });

const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * @param {{ file?: string | null, now?: () => number }} [o]
 */
export function createEvolveStore(o = {}) {
  const now = o.now || Date.now;
  const fresh = () => ({
    versions: [{ id: 'v0', at: now(), parent: null, setup: clone(BASE_SETUP), change: null, scores: {}, note: 'start' }],
    active: 'v0',
    points: [],
    events: [],
    cycles: [],
    traces: 0,
    settings: { enabled: false, idleMinutes: 10, needPlugged: true, caps: {}, areas: [] }
  });
  let data = fresh();
  if (o.file) {
    try {
      const d = JSON.parse(fs.readFileSync(o.file, 'utf8'));
      if (Array.isArray(d.versions) && d.versions.length) data = { ...fresh(), ...d, settings: { ...fresh().settings, ...(d.settings || {}) } };
    } catch { /* new */ }
  }
  const save = () => {
    if (!o.file) return;
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    fs.writeFileSync(`${o.file}.tmp`, JSON.stringify(data));
    fs.renameSync(`${o.file}.tmp`, o.file);
  };
  const event = (e) => {
    data.events.push({ at: now(), ...e });
    if (data.events.length > KEEP_EVENTS) data.events.splice(0, data.events.length - KEEP_EVENTS);
  };
  const byId = (id) => data.versions.find((v) => v.id === id) || null;

  return {
    get settings() { return { ...data.settings }; },
    setSettings(patch = {}) {
      const s = data.settings;
      if (typeof patch.enabled === 'boolean') s.enabled = patch.enabled;
      if (Number.isFinite(Number(patch.idleMinutes))) s.idleMinutes = Math.max(1, Math.min(240, Math.round(Number(patch.idleMinutes))));
      if (typeof patch.needPlugged === 'boolean') s.needPlugged = patch.needPlugged;
      if (patch.caps && typeof patch.caps === 'object') s.caps = { ...patch.caps };
      if (Array.isArray(patch.areas)) s.areas = patch.areas.map((a) => String(a).slice(0, 40)).filter(Boolean).slice(0, 12);
      event({ type: 'settings', enabled: s.enabled });
      save();
      return { ...s };
    },
    /** The setup the app uses now. */
    active() { return clone(byId(data.active)?.setup || BASE_SETUP); },
    activeId: () => data.active,
    version: (id) => (byId(id) ? clone(byId(id)) : null),
    versions: () => data.versions.map((v) => ({ id: v.id, at: v.at, parent: v.parent, change: v.change, scores: v.scores, note: v.note, active: v.id === data.active })),
    /**
     * Keeps a candidate that scored better as the new active version.
     * @param {{ setup: object, change: object, scores: Record<string, { before: number, after: number }>, note?: string }} c
     */
    promote(c) {
      const id = `v${data.versions.length}`;
      data.versions.push({ id, at: now(), parent: data.active, setup: clone(c.setup), change: c.change, scores: c.scores || {}, note: c.note || '' });
      data.active = id;
      event({ type: 'promoted', version: id, change: c.change, scores: c.scores });
      save();
      return id;
    },
    /** Records a candidate that was not kept, and why. */
    reject(c) {
      event({ type: 'rejected', change: c.change, scores: c.scores || {}, why: String(c.why || '').slice(0, 300) });
      save();
    },
    /** Goes back to a version (the one before the active by default). */
    rollback(id) {
      const target = id ? byId(id) : byId(byId(data.active)?.parent);
      if (!target) throw Object.assign(new Error('there is no earlier version'), { code: 'not_found' });
      const from = data.active;
      data.active = target.id;
      event({ type: 'rollback', from, to: target.id });
      save();
      return target.id;
    },
    /** One score point of an area (the curves of the dashboard). */
    point(area, score, versionId) {
      data.points.push({ at: now(), area: String(area), score: Math.round(Number(score) * 1000) / 1000, v: versionId || data.active });
      if (data.points.length > KEEP_POINTS) data.points.splice(0, data.points.length - KEEP_POINTS);
      save();
    },
    cycle(rec) {
      data.cycles.push({ at: now(), ...rec });
      if (data.cycles.length > 100) data.cycles.splice(0, data.cycles.length - 100);
      save();
    },
    cyclesToday() {
      const d = new Date(now()).toDateString();
      return data.cycles.filter((c) => new Date(c.at).toDateString() === d).length;
    },
    addTraces(n) { data.traces += n; save(); },
    event(e) { event(e); save(); },
    dashboard() {
      return {
        active: data.active, settings: { ...data.settings }, traces: data.traces,
        versions: this.versions(), points: [...data.points], events: data.events.slice(-80), cycles: data.cycles.slice(-30)
      };
    }
  };
}
