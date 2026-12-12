// When time based triggers run next: daily or weekly clock times, cron expressions (5 fields), intervals, one
// time, and sunrise or sunset computed locally (NOAA solar equations, no network). Pure: every function takes
// `now` (ms) so tests use a fixed clock. Local clock times use the computer's time zone (or a tz given).

const DAY = 86400e3;

/** Parts of a date in a time zone: { y, mo, d, h, mi, wd }. */
export function partsIn(ms, tz) {
  if (!tz) { const d = new Date(ms); return { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), mi: d.getMinutes(), wd: d.getDay() }; }
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, mi: Number(p.minute), wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}

/** The ms of a local wall clock time (y, mo, d, h, mi) in a zone. */
export function wallToMs(y, mo, d, h, mi, tz) {
  if (!tz) return new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 3; i++) {
    const p = partsIn(guess, tz);
    const diff = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Date.UTC(y, mo - 1, d, h, mi);
    if (!diff) break;
    guess -= diff;
  }
  return guess;
}

/* ---------------- cron ---------------- */

function field(spec, min, max, names) {
  const out = new Set();
  for (let part of String(spec).toLowerCase().split(',')) {
    if (names) for (const [k, v] of Object.entries(names)) part = part.replace(new RegExp(`\\b${k}\\b`, 'g'), String(v));
    const [range, stepS] = part.split('/');
    const step = stepS ? Number(stepS) : 1;
    let a, b;
    if (range === '*' || range === '?') { a = min; b = max; } else if (range.includes('-')) { [a, b] = range.split('-').map(Number); } else { a = Number(range); b = stepS ? max : a; }
    if (![a, b, step].every(Number.isFinite) || step < 1 || a < min || b > max || a > b) throw Object.assign(new Error(`bad cron field ${spec}`), { code: 'bad_request' });
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DOWS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** Parses "m h dom mon dow" (also @daily, @hourly, @weekly, @monthly). */
export function parseCron(expr) {
  const e = String(expr || '').trim().toLowerCase();
  const alias = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *', '@yearly': '0 0 1 1 *' }[e];
  const parts = (alias || e).split(/\s+/);
  if (parts.length !== 5) throw Object.assign(new Error('a cron expression has 5 fields: minute hour day month weekday'), { code: 'bad_request' });
  const dow = field(parts[4], 0, 7, DOWS);
  if (dow.has(7)) { dow.delete(7); dow.add(0); }
  return { min: field(parts[0], 0, 59), hour: field(parts[1], 0, 23), dom: field(parts[2], 1, 31), mon: field(parts[3], 1, 12, MONTHS), dow, domStar: parts[2] === '*' || parts[2] === '?', dowStar: parts[4] === '*' || parts[4] === '?' };
}

/** The next time after `now` a cron expression matches (minute precision), or null within a year. */
export function nextCron(expr, now, tz) {
  const c = typeof expr === 'string' ? parseCron(expr) : expr;
  let t = Math.floor(now / 60e3) * 60e3 + 60e3;
  const end = now + 366 * DAY;
  while (t < end) {
    const p = partsIn(t, tz);
    if (!c.mon.has(p.mo)) { t = wallToMs(p.mo === 12 ? p.y + 1 : p.y, p.mo === 12 ? 1 : p.mo + 1, 1, 0, 0, tz); continue; }
    const dayOk = c.domStar && c.dowStar ? true : c.domStar ? c.dow.has(p.wd) : c.dowStar ? c.dom.has(p.d) : c.dom.has(p.d) || c.dow.has(p.wd);
    if (!dayOk) { const q = partsIn(wallToMs(p.y, p.mo, p.d, 12, 0, tz) + DAY, tz); t = wallToMs(q.y, q.mo, q.d, 0, 0, tz); continue; }
    if (!c.hour.has(p.h)) { t += (60 - p.mi) * 60e3; continue; }
    if (!c.min.has(p.mi)) { t += 60e3; continue; }
    return t;
  }
  return null;
}

/* ---------------- sunrise and sunset ---------------- */

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/**
 * Sunrise and sunset (ms, UTC based) of the UTC calendar day of `dayMs` at a place, or null in polar day or night.
 * NOAA general solar position equations; good to about a minute.
 */
export function sunTimes(dayMs, lat, lon) {
  const d = new Date(dayMs);
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  const n = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - start) / DAY) + 1;
  const g = (2 * Math.PI / 365) * (n - 1);
  const eqtime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosH = Math.cos(rad(90.833)) / (Math.cos(rad(lat)) * Math.cos(decl)) - Math.tan(rad(lat)) * Math.tan(decl);
  if (cosH > 1 || cosH < -1) return null;
  const ha = deg(Math.acos(cosH));
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const rise = 720 - 4 * (lon + ha) - eqtime;
  const set = 720 - 4 * (lon - ha) - eqtime;
  return { sunrise: midnight + rise * 60e3, sunset: midnight + set * 60e3 };
}

/** The next sunrise or sunset (plus offset minutes) after now at a place. */
export function nextSun(event, now, lat, lon, offsetMin = 0) {
  for (let k = -1; k < 3; k++) {
    const s = sunTimes(now + k * DAY, lat, lon);
    if (!s) continue;
    const t = s[event === 'sunset' ? 'sunset' : 'sunrise'] + offsetMin * 60e3;
    if (t > now) return Math.round(t / 60e3) * 60e3;
  }
  return null;
}

/* ---------------- the next run of a time trigger ---------------- */

/**
 * @param {object} tr the trigger: { type: 'time', at: 'HH:MM', days?: number[] } | { type: 'once', at: ms } |
 *   { type: 'cron', expr } | { type: 'interval', everyMs, from? } | { type: 'sun', event, offsetMin? }
 * @param {number} now
 * @param {{ tz?: string, lastRun?: number, place?: { lat: number, lon: number } }} [o]
 * @returns {number|null}
 */
export function nextTime(tr, now, o = {}) {
  if (!tr) return null;
  if (tr.type === 'once') return o.lastRun ? null : Number(tr.at) || null;
  if (tr.type === 'interval') {
    const every = Math.max(60e3, Number(tr.everyMs) || 0);
    const base = o.lastRun || Number(tr.from) || now;
    let t = base + every;
    if (o.lastRun && t <= now) return t; // missed: due now (catch up decides)
    if (!o.lastRun) t = now + every;
    return t;
  }
  if (tr.type === 'cron') return nextCron(tr.expr, now, o.tz);
  if (tr.type === 'time') {
    const [h, mi] = String(tr.at || '08:00').split(':').map(Number);
    const days = Array.isArray(tr.days) && tr.days.length ? new Set(tr.days.map(Number)) : null;
    const p = partsIn(now, o.tz);
    for (let k = 0; k < 8; k++) {
      const base = wallToMs(p.y, p.mo, p.d, 12, 0, o.tz) + k * DAY;
      const q = partsIn(base, o.tz);
      const t = wallToMs(q.y, q.mo, q.d, h || 0, mi || 0, o.tz);
      if (t > now && (!days || days.has(q.wd))) return t;
    }
    return null;
  }
  if (tr.type === 'sun') {
    if (!o.place || !Number.isFinite(o.place.lat)) return null;
    return nextSun(tr.event, now, o.place.lat, o.place.lon, Number(tr.offsetMin) || 0);
  }
  return null;
}

/** Times a time trigger was due between `from` (exclusive) and `to` (inclusive): how many runs were missed. */
export function missedRuns(tr, from, to, o = {}) {
  let n = 0;
  let t = from;
  let guard = 0;
  while (guard++ < 1000) {
    const next = tr.type === 'interval' ? (t === from ? from + Math.max(60e3, Number(tr.everyMs) || 0) : t + Math.max(60e3, Number(tr.everyMs) || 0)) : nextTime(tr, t, { ...o, lastRun: tr.type === 'once' ? 0 : t });
    if (next == null || next > to) break;
    n += 1;
    t = next;
    if (tr.type === 'once') break;
  }
  return n;
}

/** "HH:MM" of a time, for the quiet hours check. */
export function inWindow(now, from, to, tz) {
  const p = partsIn(now, tz);
  const m = p.h * 60 + p.mi;
  const toMin = (s) => { const [h, mi] = String(s).split(':').map(Number); return (h || 0) * 60 + (mi || 0); };
  const a = toMin(from), b = toMin(to);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}
