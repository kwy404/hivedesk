// Self improving at night: when the computer is idle and on wall power, inside the night hours the person chose,
// the app (1) runs the speed test of the loaded model (models.tune.run, the tuner that already picks the fastest
// runtime settings and applies them on the next load), and (2) checks the model catalog against this machine
// (models.analyze): when a better model that fits is there and not installed, it tells the person once. The
// catalog grows with app updates, so the first check remembers every model id it saw and later checks call the
// new ones "new". With "also look online" on, it also asks Hugging Face for GGUF models of the same families
// updated since the last check (information only). It never downloads by itself: models.install runs only on the
// person's yes (nightly.download { id, yes: true }).
// State: <home>/absurd/nightly.json.
import path from 'node:path';
import os from 'node:os';
import { AbsurdError, jsonFile, clamp } from './common.js';

const DEFAULTS = { settings: { enabled: false, from: '01:00', to: '06:00', idleMin: 20, online: false, budgetMs: 60_000 }, lastDay: null, knownIds: null, seen: [], history: [], lastOnlineAt: 0 };
const hhmm = (s) => (typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : null);
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

/** True when HH:MM is inside the window (which may cross midnight). */
export function inWindow(cur, from, to) {
  return from <= to ? cur >= from && cur < to : cur >= from || cur < to;
}

/** CPU busy share 0..1 over ~0.5 s, the "quiet" stand in when the OS does not tell idle time. */
async function cpuBusy(ms = 500) {
  const snap = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((s, v) => s + v, 0); return { idle: a.idle + c.times.idle, total: a.total + t }; }, { idle: 0, total: 0 });
  const a = snap();
  await new Promise((r) => setTimeout(r, ms));
  const b = snap();
  const total = b.total - a.total;
  return total > 0 ? 1 - (b.idle - a.idle) / total : 0;
}

/** The better model to offer from models.analyze, or null. */
export function betterModel(an) {
  if (!an) return null;
  const cur = an.current || null;
  const fits = (r) => r && r.runnable !== false && r.fitsDisk !== false && !r.installed;
  for (const r of [an.recommended, an.smarter]) {
    if (!fits(r)) continue;
    if (!cur || (r.quality || 0) > (cur.quality || 0) || (cur.score != null && (r.score || 0) > cur.score + 1)) return r;
  }
  return null;
}

/**
 * @param {{ home: string, run: (type: string, data?: object) => Promise<any>, power?: () => Promise<object>, live?: Function,
 *   now?: () => number, tickMs?: number, sleep?: Function, busy?: () => Promise<number> }} o
 */
export function createNightly(o) {
  const state = jsonFile(path.join(o.home, 'absurd', 'nightly.json'), DEFAULTS);
  const live = o.live || (() => {});
  const now = o.now || Date.now;
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const power = o.power || (async () => ({}));
  const busy = o.busy || cpuBusy;
  let running = null;

  const status = () => { const s = state.get(); return { settings: s.settings, running: !!running, last: s.history[0] || null, history: s.history.slice(0, 10), offers: s.history[0]?.offer ? [s.history[0].offer] : [] }; };

  function settings(p = {}) {
    const s = state.get().settings;
    const next = { ...s };
    if ('enabled' in p) next.enabled = p.enabled === true;
    if ('online' in p) next.online = p.online === true;
    if ('from' in p) next.from = hhmm(p.from) || s.from;
    if ('to' in p) next.to = hhmm(p.to) || s.to;
    if ('idleMin' in p) next.idleMin = clamp(p.idleMin, 5, 240, s.idleMin);
    state.set({ settings: next });
    return { settings: next };
  }

  /** Whether the night check may start now, and why not. */
  async function conditions() {
    const s = state.get().settings;
    const d = new Date(now());
    const cur = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (!inWindow(cur, s.from, s.to)) return { ok: false, reason: 'hours' };
    const p = await power().catch(() => ({}));
    // A desktop with no battery reports nothing: it is on wall power.
    const plugged = p.plugged === true || (p.plugged == null && p.battery == null);
    if (!plugged) return { ok: false, reason: 'unplugged', power: p };
    if (p.tempC != null && p.tempC >= 80) return { ok: false, reason: 'hot', power: p };
    if (p.idle != null) return p.idle >= s.idleMin * 60 ? { ok: true, power: p, idleBy: 'input' } : { ok: false, reason: 'busy', power: p };
    const b = await busy().catch(() => 1);
    return b < 0.15 ? { ok: true, power: p, idleBy: 'cpu' } : { ok: false, reason: 'busy', power: p };
  }

  async function benchmark(budgetMs) {
    let st = await o.run('models.tune.status', {}).catch(() => null);
    if (!st?.model) return { skipped: 'no_model' };
    const before = st.profile?.tps || null;
    const r = await o.run('models.tune.run', { budgetMs }).catch((err) => ({ error: err.code || 'failed' }));
    if (r?.error) return { skipped: r.error };
    const t0 = now();
    for (;;) {
      await sleep(1000);
      st = await o.run('models.tune.status', {}).catch(() => null);
      if (st && !st.running) break;
      if (now() - t0 > budgetMs + 300_000) { await o.run('models.tune.cancel', {}).catch(() => {}); return { skipped: 'timeout' }; }
    }
    const prof = st?.profile;
    if (!prof) return { skipped: st?.last?.error || 'no_result', model: st?.model || null };
    return { model: st.model, tps: prof.tps ?? null, verdict: prof.verdict || null, gain: prof.gain ?? null, before };
  }

  async function catalogCheck() {
    const an = await o.run('models.analyze', {}).catch(() => null);
    if (!an) return { checked: false };
    const s = state.get();
    const ids = (an.options || []).map((x) => x.id);
    const firstTime = !Array.isArray(s.knownIds);
    const known = new Set(firstTime ? ids : s.knownIds);
    const fresh = firstTime ? [] : ids.filter((id) => !known.has(id));
    state.set({ knownIds: [...new Set([...known, ...ids])] });
    const pick = betterModel(an);
    const offer = pick ? { id: pick.id, name: pick.name, bytes: pick.bytes, tps: pick.tps, quality: pick.quality, fresh: fresh.includes(pick.id), why: pick.why || null, current: an.current ? { id: an.current.id, name: an.current.name } : null } : null;
    return { checked: true, offer, newIds: fresh.slice(0, 20), current: an.current ? an.current.id : null, options: ids.length };
  }

  async function onlineCheck(families) {
    const s = state.get();
    const since = s.lastOnlineAt || 0;
    const found = [];
    for (const f of families.slice(0, 3)) {
      const r = await o.run('models.hf.search', { query: `${f} GGUF`, sort: 'lastModified', limit: 10 }).catch(() => null);
      for (const m of r?.results || []) {
        const id = m.id || m.repo || m.name;
        const at = Date.parse(m.lastModified || m.updatedAt || m.updated || '') || 0;
        if (id && at > since) found.push({ repo: String(id), at });
      }
    }
    state.set({ lastOnlineAt: now() });
    return found.slice(0, 6);
  }

  async function runNow({ force = false } = {}) {
    if (running) return { started: false, running: true };
    const s = state.get();
    const cond = force ? { ok: true, forced: true } : await conditions();
    if (!cond.ok) return { started: false, reason: cond.reason };
    running = (async () => {
      const entry = { at: now(), forced: !!force, idleBy: cond.idleBy || null };
      live('nightly.state', { running: true });
      try {
        entry.bench = await benchmark(s.settings.budgetMs);
        const c = await catalogCheck();
        entry.catalog = { checked: c.checked, newIds: c.newIds || [], current: c.current || null };
        const seen = new Set(state.get().seen);
        if (c.offer && !seen.has(c.offer.id)) {
          entry.offer = c.offer;
          state.set({ seen: [...seen, c.offer.id].slice(-50) });
          live('nightly.found', { offer: c.offer });
        } else if (c.offer) entry.offer = { ...c.offer, told: true };
        if (s.settings.online) {
          const fam = [c.current, c.offer?.id].filter(Boolean).map((x) => String(x).split(/[:/-]/)[0]);
          entry.online = await onlineCheck([...new Set(fam)]);
        }
      } catch (err) { entry.error = String(err.message || err).slice(0, 200); }
      entry.ended = now();
      const cur = state.get();
      state.set({ history: [entry, ...cur.history].slice(0, 30), lastDay: dayKey(new Date(entry.at)) });
      live('nightly.done', { entry });
      return entry;
    })().finally(() => { running = null; live('nightly.state', { running: false }); });
    return { started: true, promise: running };
  }

  async function download({ id, yes } = {}) {
    if (yes !== true) throw new AbsurdError('bad_request', 'a download needs your yes');
    if (typeof id !== 'string' || !id) throw new AbsurdError('bad_request', 'which model?');
    return o.run('models.install', { id, yes: true });
  }

  async function tick() {
    const s = state.get();
    if (!s.settings.enabled || running) return false;
    if (s.lastDay === dayKey(new Date(now()))) return false;
    const r = await runNow({});
    return !!r.started;
  }
  const timer = o.tickMs === 0 ? null : setInterval(() => { tick().catch(() => {}); }, o.tickMs || 5 * 60_000);
  timer?.unref?.();

  return { status, settings, conditions, runNow, download, tick, close: () => clearInterval(timer) };
}
