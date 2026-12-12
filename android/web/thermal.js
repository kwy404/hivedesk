// Heat and battery: the on-device model works the processor hard, and a hot phone slows itself down anyway
// (and gets uncomfortable in the hand). The app reads the phone's thermal status and battery
// (HiveNative.power: Android PowerManager and BatteryManager; in a browser the Battery API when there is
// one) and writes with fewer threads while the phone is warm, hot or low on battery, and says so in plain
// words. Pure functions plus a small watcher; the reading function is passed in.

/** Android PowerManager.THERMAL_STATUS_*: 0 none, 1 light, 2 moderate, 3 severe, 4 critical, 5 emergency, 6 shutdown. */
export const THERMAL = Object.freeze({ NONE: 0, LIGHT: 1, MODERATE: 2, SEVERE: 3, CRITICAL: 4, EMERGENCY: 5, SHUTDOWN: 6 });

/**
 * How warm the phone is and how the battery is, from one reading of HiveNative.power.
 * @param {{ thermal?: number|null, tempC?: number|null, level?: number|null, charging?: boolean, saver?: boolean }} p
 *   level 0..1; tempC the battery temperature (the only temperature every Android phone reports)
 * @returns {{ heat: 'ok'|'warm'|'hot'|'critical', battery: 'ok'|'low'|'saver' }}
 */
export function assess(p = {}) {
  const st = Number.isFinite(p.thermal) ? p.thermal : -1;
  const t = Number.isFinite(p.tempC) ? p.tempC : null;
  let heat = 'ok';
  if (st >= THERMAL.CRITICAL || (t !== null && t >= 48)) heat = 'critical';
  else if (st >= THERMAL.SEVERE || (t !== null && t >= 44)) heat = 'hot';
  else if (st >= THERMAL.MODERATE || (t !== null && t >= 41)) heat = 'warm';
  let battery = 'ok';
  if (p.saver) battery = 'saver';
  else if (!p.charging && Number.isFinite(p.level) && p.level <= 0.15) battery = 'low';
  return { heat, battery };
}

/**
 * The thread count to write with: the tuned best when all is well, fewer when warm, hot or saving battery.
 * @param {number} best the tuned thread count
 * @param {{ heat: string, battery: string }} a from assess()
 */
export function threadsFor(best, a) {
  const b = Math.max(1, Math.round(Number(best) || 2));
  let n = b;
  if (a.heat === 'warm') n = Math.max(1, b - 1);
  else if (a.heat === 'hot') n = Math.max(1, Math.floor(b / 2));
  else if (a.heat === 'critical') n = 1;
  if (a.battery !== 'ok') n = Math.min(n, 2);
  return n;
}

/**
 * What to tell the person, as an i18n key (null when nothing to say). Heat first: it is what they feel.
 * @param {{ heat: string, battery: string }} a
 */
export function noticeKey(a) {
  if (a.heat === 'critical') return 'android.heat.critical';
  if (a.heat === 'hot' || a.heat === 'warm') return 'android.heat.hot';
  if (a.battery === 'saver') return 'android.battery.saver';
  if (a.battery === 'low') return 'android.battery.low';
  return null;
}

/** Reads the browser Battery API as a HiveNative.power answer (no temperature there). */
export async function webPower(nav = globalThis.navigator) {
  try {
    const b = await nav?.getBattery?.();
    if (!b) return {};
    return { level: b.level, charging: !!b.charging, thermal: null, tempC: null, saver: false };
  } catch {
    return {};
  }
}

/**
 * Watches heat and battery: reads now and every `intervalMs` (more often while the model writes), and calls
 * onChange({ heat, battery, threads, notice }) when the advice changes. Getting worse applies at once;
 * getting better waits for two calm readings in a row, so the threads do not flip back and forth.
 * @param {{ read: () => Promise<any>, best: () => number, onChange: (s: any) => void, intervalMs?: number,
 *   setTimer?: Function, clearTimer?: Function }} o
 */
export function createWatch(o) {
  const setT = o.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearT = o.clearTimer || ((t) => clearTimeout(t));
  const rank = { ok: 0, warm: 1, hot: 2, critical: 3 };
  let state = { heat: 'ok', battery: 'ok', threads: o.best(), notice: null };
  let calm = 0;
  let timer = null;
  let stopped = false;

  async function tick() {
    let a;
    try { a = assess((await o.read()) || {}); } catch { a = { heat: state.heat, battery: state.battery }; }
    let heat = a.heat;
    if (rank[heat] < rank[state.heat]) {
      calm += 1;
      if (calm < 2) heat = state.heat;
    } else calm = 0;
    const next = { heat, battery: a.battery };
    const threads = threadsFor(o.best(), next);
    const notice = noticeKey(next);
    if (heat !== state.heat || a.battery !== state.battery || threads !== state.threads) {
      if (heat !== state.heat) calm = 0;
      state = { ...next, threads, notice };
      o.onChange(state);
    }
    return state;
  }

  function loop() {
    if (stopped) return;
    timer = setT(async () => { await tick(); loop(); }, o.intervalMs || 30_000);
  }

  return {
    get state() { return state; },
    tick,
    start() { stopped = false; tick().finally(loop); return this; },
    stop() { stopped = true; if (timer) clearT(timer); timer = null; }
  };
}
