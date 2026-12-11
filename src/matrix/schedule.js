// Scheduled Matrix missions: a goal that starts by itself every day or every week at a time of the person's
// choosing (local time). Kept in <home>/matrix/schedules.json. A schedule missed while the app was closed runs
// once when the app starts again, never several times.
import fs from 'node:fs';
import path from 'node:path';

export const EVERY = ['daily', 'weekly'];
const MAX_SCHEDULES = 50;

export class ScheduleError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** "HH:MM" as [hours, minutes], or null. */
export function parseTime(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  return hh < 24 && mm < 60 ? [hh, mm] : null;
}

/**
 * The next time a schedule is due after `from` (local time of this computer).
 * @param {{ every: 'daily'|'weekly', time: string, weekday?: number }} s weekday: 0 Sunday .. 6 Saturday
 * @param {number} from epoch ms
 */
export function nextRun(s, from) {
  const t = parseTime(s.time) || [9, 0];
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setHours(t[0], t[1]);
  if (s.every === 'weekly') {
    const wd = Number.isInteger(s.weekday) ? s.weekday : 1;
    let add = (wd - d.getDay() + 7) % 7;
    if (add === 0 && d.getTime() <= from) add = 7;
    d.setDate(d.getDate() + add);
  } else if (d.getTime() <= from) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * @param {{ home: string, start: (d: { goal: string, scheduleId: string }) => any, now?: () => number,
 *           live?: (type: string, data: object) => void, tickMs?: number }} o
 */
export function createSchedules(o) {
  const file = path.join(o.home, 'matrix', 'schedules.json');
  const now = o.now || Date.now;
  let list = [];
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); list = Array.isArray(d?.schedules) ? d.schedules : []; } catch { list = []; }
  let timer = null;
  let seq = 0;

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1, schedules: list }, null, 2));
      fs.renameSync(`${file}.tmp`, file);
    } catch { /* kept in memory */ }
    try { o.live?.('matrix.schedules', { schedules: list }); } catch { /* a viewer must not break this */ }
  }

  function clean(d, prev = {}) {
    const goal = String(d.goal ?? prev.goal ?? '').trim().slice(0, 4000);
    if (!goal) throw new ScheduleError('bad_request', 'Say what the mission should do.');
    const every = EVERY.includes(d.every) ? d.every : prev.every || 'daily';
    const time = d.time !== undefined ? String(d.time) : prev.time || '09:00';
    if (!parseTime(time)) throw new ScheduleError('bad_request', 'Use a time like 08:30.');
    const weekday = d.weekday !== undefined ? Number(d.weekday) : prev.weekday ?? 1;
    if (every === 'weekly' && !(Number.isInteger(weekday) && weekday >= 0 && weekday <= 6)) throw new ScheduleError('bad_request', 'Choose a day of the week.');
    return { goal, every, time, weekday, enabled: d.enabled !== undefined ? d.enabled !== false : prev.enabled !== false };
  }

  function tick() {
    const t = now();
    for (const s of list) {
      if (!s.enabled || !s.nextRun || s.nextRun > t) continue;
      s.lastRun = t;
      s.nextRun = nextRun(s, t);
      try {
        const m = o.start({ goal: s.goal, scheduleId: s.id });
        s.lastMission = m?.id || null;
        s.lastError = null;
      } catch (err) { s.lastError = String(err?.message || err).slice(0, 300); }
      save();
    }
  }

  return {
    list() { return list.map((s) => ({ ...s })); },
    add(d = {}) {
      if (list.length >= MAX_SCHEDULES) throw new ScheduleError('too_many', 'There are too many scheduled missions.');
      const c = clean(d);
      const s = { id: `sch${now().toString(36)}${++seq}`, ...c, createdAt: now(), lastRun: null, lastMission: null, nextRun: nextRun(c, now()) };
      list.push(s);
      save();
      return { ...s };
    },
    update(id, d = {}) {
      const s = list.find((x) => x.id === id);
      if (!s) throw new ScheduleError('not_found', 'That schedule does not exist.');
      Object.assign(s, clean(d, s));
      s.nextRun = nextRun(s, now());
      save();
      return { ...s };
    },
    remove(id) {
      const n = list.length;
      list = list.filter((x) => x.id !== id);
      if (list.length === n) throw new ScheduleError('not_found', 'That schedule does not exist.');
      save();
      return { removed: true };
    },
    /** Runs due schedules now (also called by the timer). */
    tick,
    start() {
      if (timer) return;
      tick();
      timer = setInterval(tick, o.tickMs ?? 30_000);
      timer.unref?.();
    },
    stop() { clearInterval(timer); timer = null; }
  };
}
